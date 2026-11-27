-- Keputusan Pak Donny (Maintenance Manager):
-- * Akses halaman bawaan per divisi sesuai tugas; data pendukung form tetap terbaca (mis. Store membaca PO/RO untuk Receiving).
-- * MT diterbitkan PPIC Bizhub/Hangar, Production, Store (bukan Sales). Seri/kode unit MT dipilih dari daftar yang diatur MM.
-- * JO boleh diterbitkan sebelum approval customer. Semua PO wajib berasal dari MT.
-- * Release komponen (8130-3/CRS) di luar lingkup sistem material: DO komponen tidak menunggu release.
-- * PDR menempel pada RN: selama PDR Open, item RN tidak dapat di-Accept (tidak masuk stok).
-- * PN baru dapat diajukan requester MT; Engineering mereview dan mendaftarkannya di Master PN.

-- ---------------------------------------------------------------------------------------------- akses
create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case
    when r = 'maintenance_manager' then true
    when p in ('part_number', 'customer') then true          -- menu master (data tetap terbaca semua)
    else case r
      when 'sales' then p in ('quotation')
      when 'store' then p in ('rn', 'pdr', 'mt', 'pl', 'do', 'stock', 'ledger', 'so')
      when 'ppic_workshop' then p in ('jo', 'us', 'mt')
      when 'ppic_hangar' then p in ('mt', 'jo', 'us')
      when 'engineering' then p in ('mt')
      when 'production' then p in ('mt', 'pl')
      when 'purchasing' then p in ('po', 'ro', 'stock', 'ledger')
      when 'quality' then p in ('qs', 'pdr', 'rn')
      else false
    end
  end
$$;
-- Data yang dibutuhkan form divisi walau halamannya tidak tampil di menu (hanya baca).
create or replace function public._data_needed(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case r
    when 'store' then p in ('po', 'ro', 'us', 'jo')                 -- Receiving dari PO/RO, RN & DO US Component
    when 'ppic_workshop' then p in ('quotation', 'stock')           -- JO dari RQ, ketersediaan pada MT
    when 'ppic_hangar' then p in ('quotation', 'stock')
    when 'production' then p in ('jo', 'stock')                     -- MT produksi merujuk JO
    when 'engineering' then p in ('stock')
    when 'purchasing' then p in ('mt', 'rn')                        -- PO dari MT, outstanding dari RN
    when 'quality' then p in ('po', 'us', 'jo')                     -- PDR merujuk PO / US Component / JO
    else false
  end
$$;
create or replace function public.can_read_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.my_role() is null then false
    when doc_type = 'profile' then public.my_role() = 'maintenance_manager'
    when doc_type in ('part_number', 'customer', 'pn_request') then true
    else public._page_on(public.my_role(), doc_type) or public._data_needed(public.my_role(), doc_type)
  end
$$;

-- ---------------------------------------------------------------------------------------------- seri penomoran
create table public.number_series (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('mt', 'jo', 'rn', 'pdr', 'po', 'ro', 'do', 'rq', 'sq', 'pl')),
  code text not null check (code ~ '^[A-Z0-9]{2,8}$'),
  label text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now(),
  unique (doc_type, code)
);
create or replace function public._normalize_series() returns trigger language plpgsql as $$
begin new.code := upper(btrim(new.code)); new.label := btrim(new.label); return new; end $$;
create or replace function public._audit_series() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public._audit(case when tg_op = 'INSERT' then 'Create Series' else 'Update Series' end, 'profile', new.id, new.doc_type || ' ' || new.code,
    case when tg_op = 'UPDATE' then (case when old.active then 'Active' else 'Inactive' end) end, case when new.active then 'Active' else 'Inactive' end, new.label);
  return new;
end $$;
create trigger number_series_norm before insert or update on public.number_series for each row execute function public._normalize_series();
create trigger number_series_stamp before insert or update on public.number_series for each row execute function public._stamp();
create trigger number_series_audit after insert or update on public.number_series for each row execute function public._audit_series();
alter table public.number_series enable row level security;
revoke all on public.number_series from anon, public;
revoke delete, truncate on public.number_series from authenticated;
grant select, insert, update on public.number_series to authenticated;
create policy number_series_read on public.number_series for select to authenticated using (public.is_active_user());
create policy number_series_insert on public.number_series for insert to authenticated with check (public.has_role('maintenance_manager'));
create policy number_series_update on public.number_series for update to authenticated using (public.has_role('maintenance_manager')) with check (public.has_role('maintenance_manager'));

-- ---------------------------------------------------------------------------------------------- PO wajib dari MT
-- Baris lama tetap tersimpan; setiap item PO baru wajib merujuk item MT yang disetujui.
create or replace function public._po_item_requires_mt() returns trigger language plpgsql as $$
begin
  if new.mt_item_id is null then
    raise exception 'Semua item PO wajib berasal dari Material Ticket yang disetujui Maintenance Manager (%).', new.pn using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger po_items_requires_mt before insert on public.po_items for each row execute function public._po_item_requires_mt();

-- ---------------------------------------------------------------------------------------------- PDR menahan RN
create or replace function public._rn_item_pdr_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.inspection_status = 'Accepted' and old.inspection_status is distinct from 'Accepted'
     and exists (select 1 from public.pdrs where rn_item_id = new.id and status = 'Open') then
    raise exception 'Item % memiliki PDR yang masih Open. Selesaikan konfirmasi ke pengirim dan tutup PDR sebelum barang diterima ke stok.', new.pn using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger rn_items_pdr_guard before update on public.rn_items for each row execute function public._rn_item_pdr_guard();

-- ---------------------------------------------------------------------------------------------- PN baru via MT
alter table public.pn_requests alter column quotation_id drop not null;
alter table public.pn_requests alter column quotation_item_id drop not null;
alter table public.pn_requests add column if not exists source text not null default 'quotation' check (source in ('quotation', 'mt'));
alter table public.pn_requests add column if not exists category public.mat_category;
alter table public.pn_requests add column if not exists manufacturer text not null default '';
alter table public.pn_requests add column if not exists requested_by_name text not null default '';
alter table public.pn_requests add constraint pn_requests_source_ref check (source = 'mt' or quotation_id is not null) not valid;
create or replace function public.pn_request_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store'); v_id uuid; v_pn text := btrim(coalesce(p ->> 'pn', ''));
begin
  if v_pn = '' or btrim(coalesce(p ->> 'description', '')) = '' then perform public._fail('PN dan Description wajib diisi.'); end if;
  if exists (select 1 from public.part_numbers where upper(btrim(pn)) = upper(v_pn)) then perform public._fail(format('PN %s sudah ada di Master Part Number. Pilih dari master.', v_pn)); end if;
  if exists (select 1 from public.pn_requests where upper(btrim(pn)) = upper(v_pn) and status = 'Open') then perform public._fail(format('PN %s sudah diajukan dan menunggu review Engineering.', v_pn)); end if;
  insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
  values ('mt', v_pn, btrim(p ->> 'description'), coalesce(nullif(upper(btrim(p ->> 'uom')), ''), 'EA'), nullif(p ->> 'category', '')::public.mat_category,
    btrim(coalesce(p ->> 'manufacturer', '')), btrim(coalesce(p ->> 'note', '')), me.id, public._uname(me))
  returning id into v_id;
  perform public._audit('Create', 'pn_request', v_id, v_pn, null, 'Open', 'MT');
  return v_id;
end $$;
revoke all on function public.pn_request_create(jsonb) from public, anon;
grant execute on function public.pn_request_create(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------------- RPC yang disesuaikan
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text;
begin
  if not (
    (v_src in ('SQ', 'RQ', 'PPIC_WORKSHOP') and me.role = 'ppic_workshop') or (v_src in ('SQ', 'RQ', 'PPIC_HANGAR') and me.role = 'ppic_hangar') or
    (v_src = 'PRODUCTION' and me.role = 'production') or (v_src = 'FLOATING' and me.role = 'store')
  ) then perform public._fail(format('Role %s tidak dapat menerbitkan MT sumber %s.', me.role, v_src)); end if;
  v_unit := upper(btrim(coalesce(p ->> 'unit_code', '')));
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
    perform public._fail(format('Kode unit %s tidak terdaftar sebagai seri MT aktif. Pilih dari daftar seri.', v_unit));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  if v_src in ('SQ', 'RQ') then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type::text <> v_src::text then perform public._fail(format('MT sumber %s wajib merujuk %s yang terdaftar.', v_src, v_src)); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s %s belum disetujui customer — belum dapat diteruskan ke proses material.', q.type, q.no)); end if;
  end if;
  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
    if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  end if;

  v_no := public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/MT/' || v_unit;
  insert into public.material_tickets (no, source, unit_code, quotation_id, jo_id, priority, ecd, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_src, v_unit, q.id, j.id, coalesce(nullif(p ->> 'priority', ''), 'Normal'), (p ->> 'ecd')::date,
    coalesce(j.pn, ''), coalesce(j.sn, ''), coalesce(p ->> 'note', ''), me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number. PN baru didaftarkan Engineering.', n)); end if;
    if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
    values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), mp.uom, (x ->> 'qty')::numeric,
      coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_kind text := p ->> 'kind'; c public.us_components; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
begin
  if v_kind not in ('Material', 'US Component') then perform public._fail('Jenis DO tidak valid.'); end if;
  if btrim(coalesce(p ->> 'deliver_to', '')) = '' then perform public._fail('Deliver To wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;
  if v_kind = 'US Component' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('Komponen wajib dipilih.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
    if c.status <> 'Completed' then perform public._fail(format('Komponen belum selesai proses (status %s).', c.status)); end if;
    if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then 'Serviceability belum dinilai.' else format('Komponen %s tidak dapat dikirim sebagai serviceable.', c.svc) end); end if;
  elsif jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    perform public._fail('DO minimal berisi satu item.');
  end if;
  v_no := public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/DO';
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id)
  values (v_no, v_kind, btrim(p ->> 'deliver_to'), coalesce(p ->> 'your_ref', c.customer_wo, ''), coalesce(p ->> 'our_ref', ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id)
  returning id into v_id;
  if c.id is not null and (p_items is null or jsonb_array_length(p_items) = 0) then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'EA', 'SVC');
    n := 1;
  else
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''));
    end loop;
  end if;
  if c.id is not null then
    update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, p ->> 'our_ref'), jsonb_build_object('items', n, 'kind', v_kind));
  return v_id;
end $$;

create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; v_id uuid; v_no text;
begin
  v_no := btrim(coalesce(p ->> 'jo_no', ''));
  if v_no = '' then perform public._fail('Nomor JO wajib diisi.'); end if;
  if exists (select 1 from public.job_orders where upper(btrim(jo_no)) = upper(v_no)) then perform public._fail(format('Nomor JO %s sudah dipakai.', v_no)); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if (p ->> 'ecd') is null then perform public._fail('ECD wajib diisi.'); end if;
  select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
  if q.id is null or q.type <> 'RQ' then perform public._fail('JO wajib merujuk RQ yang terdaftar.'); end if;
  if q.status in ('Rejected', 'Cancelled') then perform public._fail(format('RQ %s berstatus %s.', q.no, q.status)); end if;
  select * into f from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted') order by forwarded_at desc limit 1 for update;
  if f.id is not null and f.target_role <> me.role then perform public._fail('RQ ini diteruskan ke PPIC jalur lain.'); end if;

  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.jo_id is not null then perform public._fail('Komponen sudah memiliki JO.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  end if;
  select * into it from public.quotation_items where quotation_id = q.id order by line_no limit 1;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by)
  values (v_no, coalesce((p ->> 'jo_date')::date, current_date), (p ->> 'ecd')::date, q.id, f.id, c.id, q.customer_id, q.customer_snapshot ->> 'name',
    coalesce(nullif(p ->> 'cust_ro', ''), c.customer_wo, q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, ''), coalesce(c.pn, it.pn, ''), coalesce(c.sn, ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' else trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'), q.civ_mil,
    case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end::public.shop_line, coalesce(p ->> 'wo', ''), me.id)
  returning id into v_id;

  if f.id is not null and f.status = 'Pending' then
    update public.quotation_forwards set status = 'Accepted', responded_by = me.id, responded_at = now(), response_note = 'JO ' || v_no where id = f.id;
  end if;
  if c.id is not null then
    update public.us_components set jo_id = v_id, quotation_id = q.id, scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', q.no, jsonb_build_object('us_component', c.id));
  return v_id;
end $$;
