-- Product Discrepancy Report (PDR) · Form AT-059R1 (June 05, 2024).
-- Tujuan (Completion Guide): melaporkan kondisi tidak normal yang ditemukan pada part.
-- Blok form (penomoran mengikuti FORM; Completion Guide bergeser +2 mulai blok 21 — pending confirmation):
--   (1) JO  (2) WO  (3) Part Name  (4) Part Number  (5) Serial Number
--   (6) Part Requisition Number  (7) Supplier Name  (8) Buyer Code  (9) PO Number  (10) Total Received  (11) Total Rejected
--   (12) Inspection Stamp  (13) Area  (14) Description of Discrepancy
--   (15) Quality & Safety  (16) Logistic In Charge
--   (17) Retest  (18) RTS  (19) Scrap  (20) Cust. Disp  (21) Completed  (22) Routing To   — Quality & Safety recommendation & routing
--   (21) Test & Inspection Result  (22) Disposition  (23) Corrective Action
--   (24) Quality & Safety stamp, name & signature  (25) Date  (26) Additional approval name & signature  (27) Date
-- PIC: Inspection Personnel (Store / Material Inspector, Quality) mengisi; Logistic (Store) blok 16;
--      Quality & Safety Manager (Quality) blok 24–25 dan menutup PDR; blok 26–27 = customer (Completion Guide no. 28–29).
-- Dokumen laporan: tidak mengubah stok, PO, maupun status RN (keputusan stok tetap di inspeksi RN).

create table public.pdrs (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,                                 -- nomor referensi sistem (form tidak memiliki kolom nomor)
  pdr_date date not null default current_date,
  status text not null default 'Open' check (status in ('Open', 'Closed', 'Cancelled')),
  -- tautan opsional ke data sumber
  rn_id uuid references public.receiving_notices (id),
  rn_item_id uuid references public.rn_items (id),
  po_id uuid references public.purchase_orders (id),
  jo_id uuid references public.job_orders (id),
  us_component_id uuid references public.us_components (id),
  part_number_id uuid references public.part_numbers (id),
  -- (1)–(14)
  jo_no text not null default '',
  wo_no text not null default '',
  part_name text not null check (btrim(part_name) <> ''),
  pn text not null check (btrim(pn) <> ''),
  sn text not null default '',
  part_req_no text not null default '',
  supplier text not null default '',
  buyer_code text not null default '',
  po_no text not null default '',
  total_received numeric(14, 3) check (total_received is null or total_received >= 0),
  total_rejected numeric(14, 3) check (total_rejected is null or total_rejected >= 0),
  inspection_stamp text not null default '',
  area text not null default '',
  description text not null check (btrim(description) <> ''),
  -- (17)–(22) rekomendasi & routing
  rec_retest boolean not null default false,
  rec_rts boolean not null default false,
  rec_scrap boolean not null default false,
  rec_cust_disp boolean not null default false,
  rec_completed boolean not null default false,
  routing_to text not null default '',
  -- (21)–(23)
  test_result text not null default '',
  disposition text not null default '',
  corrective_action text not null default '',
  -- tanda tangan: (15) Q&S, (16) Logistic, (24)/(25) Q&S stamp & date, (26)/(27) additional approval & date
  qs_name text not null default '', qs_signature text, qs_by uuid references public.profiles (id), qs_at timestamptz,
  logistic_name text not null default '', logistic_signature text, logistic_by uuid references public.profiles (id), logistic_at timestamptz,
  qa_name text not null default '', qa_signature text, qa_date date, qa_by uuid references public.profiles (id),
  add_name text not null default '', add_signature text, add_date date, add_by uuid references public.profiles (id),
  cancel_reason text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  check (total_rejected is null or total_received is null or total_rejected <= total_received),
  check (status <> 'Closed' or qa_date is not null)
);
create index pdrs_rn_item_idx on public.pdrs (rn_item_id);
create index pdrs_status_idx on public.pdrs (status);
-- Satu PDR aktif per item RN.
create unique index pdrs_rn_item_active_uq on public.pdrs (rn_item_id) where rn_item_id is not null and status <> 'Cancelled';

alter table public.pdrs enable row level security;
revoke all on public.pdrs from anon, public;
revoke insert, update, delete, truncate on public.pdrs from authenticated;
grant select on public.pdrs to authenticated;

-- Simpan (buat / ubah) PDR. Hanya Inspection Personnel; hanya selama Open dan belum ditandatangani Q&S (blok 24).
create or replace function public.pdr_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store', 'quality');
  d public.pdrs; ri public.rn_items; rn public.receiving_notices; mp public.part_numbers; j public.job_orders; o public.purchase_orders;
  v_id uuid; v_no text; v_pn text; v_pn_id uuid; v_name text; v_jo text; v_po_id uuid;
  rec numeric := nullif(btrim(coalesce(p ->> 'total_received', '')), '')::numeric;
  rej numeric := nullif(btrim(coalesce(p ->> 'total_rejected', '')), '')::numeric;
begin
  if p_id is not null then
    select * into d from public.pdrs where id = p_id for update;
    if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
    if d.status <> 'Open' then perform public._fail(format('PDR %s berstatus %s dan tidak dapat diubah.', d.no, d.status)); end if;
    if d.qa_date is not null then perform public._fail('PDR sudah ditandatangani Quality & Safety (blok 24) dan tidak dapat diubah.'); end if;
  end if;
  if btrim(coalesce(p ->> 'description', '')) = '' then perform public._fail('(14) Description of Discrepancy wajib diisi.'); end if;
  if rec is not null and rej is not null and rej > rec then perform public._fail('(11) Total Rejected tidak boleh melebihi (10) Total Received.'); end if;

  -- Part Number: dari item RN, dari Master Part Number, atau NPN (no Part Number) sesuai catatan form.
  if coalesce(p ->> 'rn_item_id', '') <> '' then
    select * into ri from public.rn_items where id = (p ->> 'rn_item_id')::uuid;
    if ri.id is null then perform public._fail('Item Receiving Notice tidak ditemukan.'); end if;
    select * into rn from public.receiving_notices where id = ri.rn_id;
    v_pn := ri.pn; v_pn_id := ri.part_number_id; v_name := ri.description; v_po_id := rn.po_id;
  elsif coalesce(p ->> 'part_number_id', '') <> '' then
    select * into mp from public.part_numbers where id = (p ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail('(4) Part Number tidak ditemukan di Master Part Number.'); end if;
    v_pn := mp.pn; v_pn_id := mp.id; v_name := mp.description;
  elsif coalesce((p ->> 'npn')::boolean, false) then
    v_pn := 'NPN'; v_pn_id := null;
  else
    perform public._fail('(4) Part Number wajib dipilih dari Master Part Number, atau tandai NPN (no Part Number).');
  end if;
  v_name := coalesce(nullif(btrim(p ->> 'part_name'), ''), v_name);
  if coalesce(btrim(v_name), '') = '' then perform public._fail('(3) Part Name wajib diisi.'); end if;

  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('(1) Job Order tidak ditemukan.'); end if;
    v_jo := j.jo_no;
  else v_jo := btrim(coalesce(p ->> 'jo_no', ''));
  end if;
  if v_po_id is null and coalesce(p ->> 'po_id', '') <> '' then v_po_id := (p ->> 'po_id')::uuid; end if;
  if v_po_id is not null then select * into o from public.purchase_orders where id = v_po_id; end if;

  if p_id is null then
    v_no := public._pad(public._next_no('PDR:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/PDR';
    insert into public.pdrs (no, part_name, pn, description, created_by) values (v_no, v_name, v_pn, btrim(p ->> 'description'), me.id) returning * into d;
  end if;
  update public.pdrs set
    pdr_date = coalesce((p ->> 'pdr_date')::date, pdr_date),
    rn_id = ri.rn_id, rn_item_id = ri.id, po_id = o.id, jo_id = j.id,
    us_component_id = coalesce(nullif(p ->> 'us_component_id', '')::uuid, (select c.id from public.us_components c where c.rn_item_id = ri.id)),
    part_number_id = v_pn_id,
    jo_no = coalesce(v_jo, ''), wo_no = btrim(coalesce(p ->> 'wo_no', '')),
    part_name = btrim(v_name), pn = v_pn, sn = btrim(coalesce(p ->> 'sn', '')),
    part_req_no = btrim(coalesce(p ->> 'part_req_no', '')), supplier = btrim(coalesce(p ->> 'supplier', '')),
    buyer_code = btrim(coalesce(p ->> 'buyer_code', '')), po_no = coalesce(nullif(btrim(p ->> 'po_no'), ''), o.no, ''),
    total_received = rec, total_rejected = rej,
    inspection_stamp = btrim(coalesce(p ->> 'inspection_stamp', '')), area = btrim(coalesce(p ->> 'area', '')),
    description = btrim(p ->> 'description'),
    rec_retest = coalesce((p ->> 'rec_retest')::boolean, false), rec_rts = coalesce((p ->> 'rec_rts')::boolean, false),
    rec_scrap = coalesce((p ->> 'rec_scrap')::boolean, false), rec_cust_disp = coalesce((p ->> 'rec_cust_disp')::boolean, false),
    rec_completed = coalesce((p ->> 'rec_completed')::boolean, false), routing_to = btrim(coalesce(p ->> 'routing_to', '')),
    test_result = coalesce(p ->> 'test_result', ''), disposition = coalesce(p ->> 'disposition', ''), corrective_action = coalesce(p ->> 'corrective_action', ''),
    updated_by = me.id, updated_at = now()
  where id = d.id;
  perform public._audit(case when p_id is null then 'Create' else 'Update' end, 'pdr', d.id, d.no, case when p_id is null then null else 'Open' end, 'Open',
    coalesce(nullif(v_pn, ''), v_name), jsonb_build_object('rn_item', ri.id));
  return d.id;
exception when unique_violation then
  perform public._fail('Item Receiving Notice ini sudah memiliki PDR aktif.');
end $$;

-- Tanda tangan blok: qs (15), logistic (16), qa (24/25 — menutup PDR), additional (26/27).
create or replace function public.pdr_sign(p_id uuid, p_block text, p_name text, p_signature text, p_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles; d public.pdrs; v_name text := btrim(coalesce(p_name, '')); v_sig text := nullif(p_signature, '');
begin
  me := case p_block
    when 'qs' then public._require('store', 'quality')
    when 'logistic' then public._require('store')
    when 'qa' then public._require('quality')
    when 'additional' then public._require('store', 'quality')
  end;
  if me.id is null then perform public._fail('Blok tanda tangan tidak dikenal.'); end if;
  select * into d from public.pdrs where id = p_id for update;
  if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
  if d.status = 'Cancelled' then perform public._fail(format('PDR %s dibatalkan.', d.no)); end if;
  if d.status = 'Closed' and p_block <> 'additional' then perform public._fail(format('PDR %s sudah Closed.', d.no)); end if;
  if v_name = '' then perform public._fail('Nama penanda tangan wajib diisi.'); end if;
  if v_sig is not null and v_sig not like 'data:image/png;base64,%' then perform public._fail('Format tanda tangan tidak valid.'); end if;
  if p_block = 'qs' then
    update public.pdrs set qs_name = v_name, qs_signature = v_sig, qs_by = me.id, qs_at = now(), updated_by = me.id, updated_at = now() where id = d.id;
  elsif p_block = 'logistic' then
    update public.pdrs set logistic_name = v_name, logistic_signature = v_sig, logistic_by = me.id, logistic_at = now(), updated_by = me.id, updated_at = now() where id = d.id;
  elsif p_block = 'qa' then
    if not (d.rec_retest or d.rec_rts or d.rec_scrap or d.rec_cust_disp or d.rec_completed or btrim(d.routing_to) <> '') then
      perform public._fail('Isi minimal satu rekomendasi (17)–(22) sebelum ditandatangani Quality & Safety.');
    end if;
    update public.pdrs set qa_name = v_name, qa_signature = v_sig, qa_date = coalesce(p_date, current_date), qa_by = me.id,
      status = 'Closed', updated_by = me.id, updated_at = now() where id = d.id;
  else
    update public.pdrs set add_name = v_name, add_signature = v_sig, add_date = coalesce(p_date, current_date), add_by = me.id, updated_by = me.id, updated_at = now() where id = d.id;
  end if;
  perform public._audit(case p_block when 'qs' then 'Sign (15) Quality & Safety' when 'logistic' then 'Sign (16) Logistic' when 'qa' then 'Sign (24) Quality & Safety — Closed' else 'Sign (26) Additional Approval' end,
    'pdr', d.id, d.no, d.status, case when p_block = 'qa' then 'Closed' else d.status end, v_name);
end $$;

create or replace function public.pdr_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('quality', 'maintenance_manager'); d public.pdrs;
begin
  select * into d from public.pdrs where id = p_id for update;
  if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
  if d.status <> 'Open' then perform public._fail(format('PDR %s berstatus %s.', d.no, d.status)); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.pdrs set status = 'Cancelled', cancel_reason = btrim(p_reason), updated_by = me.id, updated_at = now() where id = d.id;
  perform public._audit('Cancel', 'pdr', d.id, d.no, 'Open', 'Cancelled', btrim(p_reason));
end $$;

revoke all on function public.pdr_save(uuid, jsonb), public.pdr_sign(uuid, text, text, text, date), public.pdr_cancel(uuid, text) from public, anon;
grant execute on function public.pdr_save(uuid, jsonb), public.pdr_sign(uuid, text, text, text, date), public.pdr_cancel(uuid, text) to authenticated;

-- Halaman PDR pada pengaturan akses per divisi.
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr']
$$;
create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case p
    when 'part_number' then true
    when 'customer' then true
    when 'pn_request' then true
    when 'mt' then true
    when 'jo' then true
    when 'us' then true
    when 'stock' then true
    when 'quotation' then r in ('sales', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'store', 'engineering')
    when 'po' then r in ('purchasing', 'store', 'maintenance_manager')
    when 'ro' then r in ('purchasing', 'store', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'rn' then r in ('store', 'purchasing', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering', 'quality')
    when 'pl' then r in ('store', 'production', 'maintenance_manager')
    when 'do' then r in ('store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager')
    when 'ledger' then r in ('store', 'purchasing', 'maintenance_manager', 'engineering')
    when 'so' then r in ('store', 'maintenance_manager')
    when 'qs' then r in ('quality', 'maintenance_manager')
    when 'pdr' then r in ('store', 'quality', 'engineering', 'purchasing', 'maintenance_manager')
    else false
  end
$$;
create policy pdrs_read on public.pdrs for select to authenticated using (public.can_read_doc('pdr'));

-- Lampiran PDR (foto temuan, laporan uji).
alter table public.attachments drop constraint if exists attachments_doc_type_check;
alter table public.attachments add constraint attachments_doc_type_check
  check (doc_type in ('part_number', 'customer', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'jo', 'us', 'so', 'pdr'));
create or replace function public.can_attach_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_read_doc(doc_type) and case doc_type
    when 'part_number' then public.has_role('engineering')
    when 'customer' then public.has_role('maintenance_manager')
    when 'quotation' then public.has_role('sales')
    when 'mt' then public.has_role('store', 'sales', 'ppic_hangar', 'production', 'maintenance_manager')
    when 'po' then public.has_role('purchasing')
    when 'ro' then public.has_role('purchasing')
    when 'rn' then public.has_role('store')
    when 'pl' then public.has_role('store', 'production')
    when 'do' then public.has_role('store')
    when 'jo' then public.has_role('ppic_workshop', 'ppic_hangar')
    when 'us' then public.has_role('store', 'engineering', 'ppic_workshop', 'ppic_hangar', 'production')
    when 'so' then public.has_role('store')
    when 'pdr' then public.has_role('store', 'quality')
    else false
  end
$$;
