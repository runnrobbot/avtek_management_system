-- 0146 (Pak Donny lewat Firman, 31 Des): JO.H, material hangar tanpa RN, daftar Capability / Shop.
--   1. Jenis JO baru di jalur Hangar: "JO.Civil Caplist Hide", nomor JO.H0001/DD/MM/YY (counter JO-H:YYYY). Tanpa kode lokasi; RN dan A/C Reg opsional.
--   2. Material hangar: diterima langsung di JO Hangar tanpa RN, tersimpan sebagai saldo per JO, keluar lewat Pick List (AT-074).
--      Hanya untuk monitoring: tidak membuat lot, tidak mengubah Inventory Stock, Stock Ledger, maupun qty MT.
--   3. Capability dan Shop pada JO memakai daftar jo_options; hanya PPIC Workshop dan Maintenance Manager yang menambah / menghapus.

-- ---------- 1. Jenis JO dan nomor JO.H
alter table public.job_orders drop constraint if exists job_orders_jo_type_check;
alter table public.job_orders add constraint job_orders_jo_type_check check (jo_type in ('CS', 'MC', 'CN', 'INT', 'HS', 'HM', 'HH'));
CREATE OR REPLACE FUNCTION public._jo_type_label(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case t when 'CS' then 'JO.Civil Caplist' when 'MC' then 'JO.Militer Caplist/No Cap' when 'CN' then 'JO.Civil No Cap' when 'INT' then 'JO.Int'
    when 'HS' then 'JO Hangar Cap Civil' when 'HM' then 'JO Hangar Cap Military' when 'HH' then 'JO.Civil Caplist Hide' end
$function$;

CREATE OR REPLACE FUNCTION public.admin_set_counter(p_key text, p_last_no integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|RN-RO|PL|DO|RQ|SQ|SO|ADJ|PDR|JO|JO-HR|JO-H|JOW-CS|JOW-MC|JOW-CN|JOW-INT):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $function$;

CREATE OR REPLACE FUNCTION public.jo_create(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  c public.us_components; cu public.customers; rn public.receiving_notices;
  v_id uuid; v_no text; v_cust text; v_type text := upper(btrim(coalesce(p ->> 'jo_type', ''))); v_date date := coalesce(nullif(p ->> 'jo_date', '')::date, current_date);
  -- Jalur dipilih di form JO (hanya di sistem, tidak dicetak); bawaan mengikuti role
  v_shop text := coalesce(nullif(btrim(p ->> 'shop'), ''), case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end);
  v_loc text := upper(btrim(coalesce(p ->> 'location_code', ''))); v_reg text := upper(btrim(coalesce(p ->> 'ac_reg', '')));
begin
  if v_shop not in ('Workshop', 'Hangar') then perform public._fail('Jalur JO wajib Workshop atau Hangar.'); end if;
  if v_shop = 'Workshop' and v_type not in ('CS', 'MC', 'CN', 'INT') then perform public._fail('Jenis JO wajib dipilih (Civil Caplist, Militer Caplist/No Cap, Civil No Cap, atau Internal).'); end if;
  if v_shop = 'Hangar' and v_type not in ('HS', 'HM', 'HH') then perform public._fail('Jenis JO Hangar wajib dipilih: Cap Civil, Cap Military, atau JO.Civil Caplist Hide.'); end if;
  if v_type = 'HH' then v_loc := ''; end if;   -- 0146: nomor JO.H tanpa kode lokasi
  if v_shop = 'Hangar' and v_type <> 'HH' and v_loc !~ '^[A-Z0-9]{3}$' then perform public._fail('Kode lokasi JO Hangar wajib 3 karakter (mis. CGK).'); end if;
  if v_shop = 'Hangar' and v_type <> 'HH' and v_reg !~ '^[A-Z0-9-]{1,20}$' then perform public._fail('Register pesawat JO Hangar wajib diisi (mis. PK-ABC atau HR3604360).'); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if cardinality(regexp_split_to_array(btrim(p ->> 'main_work'), '\s+')) > 1000 then perform public._fail('Main work maksimal 1000 kata.'); end if;
  -- ECD opsional saat JO dibuat; dapat diisi/diubah kemudian (jo_set_ecd) dan saat JO ditutup
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.jo_id is not null then perform public._fail('Komponen sudah memiliki JO.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  end if;
  -- RN referensi: dari komponen, atau dipilih langsung (RN US saat pesawat/komponen masuk). Wajib untuk JO Hangar.
  select * into rn from public.receiving_notices where id = coalesce(c.rn_id, nullif(p ->> 'rn_id', '')::uuid);
  if coalesce(p ->> 'rn_id', '') <> '' and rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if rn.id is not null and rn.source <> 'US' then perform public._fail(format('RN %s bukan penerimaan barang customer (US).', rn.no)); end if;
  -- JO hanya setelah inspeksi Store / Material Inspector: item RN (komponen) harus Accepted. RN US lama (N/A) tetap berlaku.
  if c.id is not null and not exists (select 1 from public.rn_items where id = c.rn_item_id and inspection_status in ('Accepted', 'N/A')) then
    perform public._fail(format('Komponen %s belum lolos inspeksi penerimaan Store (item RN harus Accepted).', c.pn));
  end if;
  if c.id is null and rn.id is not null and not exists (select 1 from public.rn_items where rn_id = rn.id and inspection_status in ('Accepted', 'N/A')) then
    perform public._fail(format('RN %s belum lolos inspeksi penerimaan Store (minimal satu item Accepted).', rn.no));
  end if;
  -- JO Workshop juga wajib RN (dikonfirmasi), kecuali JO Internal yang tidak berasal dari barang customer.
  -- semua jenis JO wajib merujuk RN, kecuali JO Internal (INT) yang boleh tanpa RN (0088)
  if rn.id is null and v_type not in ('INT', 'HH') then perform public._fail('JO wajib merujuk RN (RN US saat barang/pesawat customer diterima). Hanya JO Internal dan JO.Civil Caplist Hide yang boleh tanpa RN.'); end if;
  if c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: US Component → RN → pilihan langsung dari Master Customer
  if c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(c.customer_name, cu.name);
  -- Workshop: JO.<M|N|I kosong untuk Civil Caplist>0001/DD/MM/YY, counter per jenis per tahun · Hangar: JO-HR.0001/<LOKASI>/<REG>/MM/YY
  if v_type = 'HH' then   -- 0146: JO.H0001/DD/MM/YY, urutan sendiri, reset tiap tahun
    v_no := 'JO.H' || public._pad(public._next_no('JO-H:' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'DD/MM/YY');
  elsif v_shop = 'Hangar' then
    v_no := 'JO-HR.' || public._pad(public._next_no('JO-HR:' || to_char(v_date, 'YYYY')), 4) || '/' || v_loc || '/' || v_reg || '/' || to_char(v_date, 'MM/YY');
  else
    v_no := 'JO.' || case v_type when 'MC' then 'M' when 'CN' then 'N' when 'INT' then 'I' else '' end
      || public._pad(public._next_no('JOW-' || v_type || ':' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'DD/MM/YY');
  end if;
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id, location_code, ac_reg)
  values (v_no, v_date, nullif(p ->> 'ecd', '')::date, c.id, coalesce(c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'HM' then 'Military'::public.civ_mil when 'HS' then 'Civil'::public.civ_mil when 'HH' then 'Civil'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(c.civ_mil, cu.category) end,
    v_shop::public.shop_line, coalesce(p ->> 'wo', ''), me.id, v_type, rn.id, case when v_shop = 'Hangar' then v_loc else '' end, v_reg)
  returning id into v_id;
  if c.id is not null then
    update public.us_components set jo_id = v_id, scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', coalesce(rn.no, ''), jsonb_build_object('us_component', c.id, 'type', public._jo_type_label(v_type), 'rn', rn.no));
  return v_id;
end $function$;

-- ---------- 2. Material hangar
create table if not exists public.hangar_receipts (
  id uuid primary key default gen_random_uuid(),
  jo_id uuid not null references public.job_orders (id),
  received_date date not null default current_date,
  part_number_id uuid not null references public.part_numbers (id),
  mt_item_id uuid references public.mt_items (id),            -- bila diisi dari MT milik JO ini
  pn text not null, description text not null default '', sn text not null default '', batch_lot text not null default '',
  qty numeric(14, 3) not null check (qty > 0), uom text not null,
  remarks text not null default '',
  received_by uuid not null references public.profiles (id), received_by_name text not null default '',
  created_at timestamptz not null default now(),
  cancelled_at timestamptz, cancelled_by_name text not null default '', cancel_reason text not null default ''
);
create index if not exists hangar_receipts_jo_idx on public.hangar_receipts (jo_id);
alter table public.hangar_receipts enable row level security;
revoke all on public.hangar_receipts from public, anon, authenticated;
grant select on public.hangar_receipts to authenticated;
drop policy if exists hangar_receipts_read on public.hangar_receipts;
create policy hangar_receipts_read on public.hangar_receipts for select to authenticated using (public.can_read_doc('jo'));

alter table public.pick_lists add column if not exists hangar boolean not null default false;
alter table public.pick_list_items add column if not exists hangar_receipt_id uuid references public.hangar_receipts (id);
create index if not exists pick_list_items_hangar_idx on public.pick_list_items (hangar_receipt_id) where hangar_receipt_id is not null;
alter table public.pick_lists drop constraint if exists pick_lists_ref_chk;
alter table public.pick_lists add constraint pick_lists_ref_chk check (mt_id is not null or (rn_id is not null and kind = 'ISSUE') or (hangar and jo_id is not null and kind = 'ISSUE'));
-- Pick List hangar terbaca oleh yang membuka JO (PPIC Hangar tidak punya halaman Pick List)
drop policy if exists pick_lists_hangar_read on public.pick_lists;
create policy pick_lists_hangar_read on public.pick_lists for select to authenticated using (hangar and public.can_read_doc('jo'));
drop policy if exists pick_list_items_hangar_read on public.pick_list_items;
create policy pick_list_items_hangar_read on public.pick_list_items for select to authenticated using (hangar_receipt_id is not null and public.can_read_doc('jo'));

CREATE OR REPLACE FUNCTION public._pl_return_not_rn()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.kind = 'RETURN' and exists (select 1 from public.pick_lists where id = new.ref_issue_id and rn_id is not null) then
    perform public._fail('Pick List lanjutan RN RO (stok sementara) tidak dapat dibuatkan Material Return.');
  end if;
  if new.kind = 'RETURN' and exists (select 1 from public.pick_lists where id = new.ref_issue_id and hangar) then
    perform public._fail('Pick List material hangar tidak dapat dibuatkan Material Return ke stok Store. Catat material yang kembali lewat Terima material di JO Hangar.');
  end if;
  return new;
end $function$;

create or replace view public.v_hangar_material with (security_invoker = true) as
select h.*, coalesce(t.taken, 0) as taken, case when h.cancelled_at is null then h.qty - coalesce(t.taken, 0) else 0 end as balance
from public.hangar_receipts h
left join (select hangar_receipt_id, sum(qty) as taken from public.pick_list_items where hangar_receipt_id is not null group by 1) t on t.hangar_receipt_id = h.id;
revoke all on public.v_hangar_material from public, anon, authenticated;
grant select on public.v_hangar_material to authenticated;

create or replace function public._hangar_jo(p_jo uuid) returns public.job_orders
language plpgsql security definer set search_path = public as $$
declare j public.job_orders;
begin
  select * into j from public.job_orders where id = p_jo for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if j.shop <> 'Hangar' then perform public._fail(format('JO %s bukan JO Hangar. Material workshop diterima lewat RN.', j.jo_no)); end if;
  if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  return j;
end $$;

create or replace function public.hangar_receive(p_jo_id uuid, p_date date, p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_hangar'); j public.job_orders := public._hangar_jo(p_jo_id);
  x jsonb; mp public.part_numbers; v_mi uuid; q numeric; n integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Minimal satu item material.'); end if;
  if p_date > current_date + 1 then perform public._fail('Tanggal terima tidak boleh di masa depan.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; q := coalesce(nullif(x ->> 'qty', '')::numeric, 0);
    select * into mp from public.part_numbers where id = nullif(x ->> 'part_number_id', '')::uuid;
    if mp.id is null then perform public._fail(format('Baris %s: pilih PN dari Master Part Number.', n)); end if;
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    v_mi := nullif(x ->> 'mt_item_id', '')::uuid;
    if v_mi is not null and not exists (select 1 from public.mt_items i join public.material_tickets m on m.id = i.mt_id where i.id = v_mi and m.jo_id = j.id and i.part_number_id = mp.id) then
      perform public._fail(format('Baris %s: item MT tidak sesuai dengan JO ini.', n));
    end if;
    insert into public.hangar_receipts (jo_id, received_date, part_number_id, mt_item_id, pn, description, sn, batch_lot, qty, uom, remarks, received_by, received_by_name)
    values (j.id, coalesce(p_date, current_date), mp.id, v_mi, mp.pn, mp.description, btrim(coalesce(x ->> 'sn', '')), btrim(coalesce(x ->> 'batch_lot', '')),
      q, public._uom_pick(x ->> 'uom', mp.uom), btrim(coalesce(x ->> 'remarks', '')), me.id, public._uname(me));
  end loop;
  perform public._audit('Terima Material Hangar', 'jo', j.id, j.jo_no, null, null, null, jsonb_build_object('items', p_items));
  return n;
end $$;

create or replace function public.hangar_issue(p_jo_id uuid, p jsonb, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_hangar'); j public.job_orders := public._hangar_jo(p_jo_id);
  x jsonb; h public.hangar_receipts; q numeric; v_bal numeric; n integer := 0; v_id uuid; v_no text;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'receipt_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;
  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, hangar, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', true, j.id, btrim(p ->> 'name'), coalesce(nullif(btrim(p ->> 'wo'), ''), j.cust_ro, ''), to_char(now() at time zone 'Asia/Jakarta', 'HH24:MI'),
    cats, btrim(p ->> 'name'), public._uname(me), 'Issued', coalesce(nullif(btrim(p ->> 'note'), ''), 'Material hangar ' || j.jo_no), me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce(nullif(x ->> 'qty', '')::numeric, 0);
    select * into h from public.hangar_receipts where id = (x ->> 'receipt_id')::uuid and jo_id = j.id and cancelled_at is null for update;
    if h.id is null then perform public._fail('Material hangar tidak ditemukan pada JO ini.'); end if;
    if q <= 0 then perform public._fail(format('Qty %s harus lebih dari 0.', h.pn)); end if;
    select h.qty - coalesce(sum(i.qty), 0) into v_bal from public.pick_list_items i where i.hangar_receipt_id = h.id;
    if q > v_bal then perform public._fail(format('Qty %s (%s) melebihi sisa material hangar (%s).', h.pn, public._q(q), public._q(v_bal))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, hangar_receipt_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, h.id, h.part_number_id, h.pn, h.description, q, h.uom, btrim(coalesce(x ->> 'remarks', '')));
  end loop;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', j.jo_no, jsonb_build_object('items', n, 'hangar', true, 'stock_changed', false));
  return v_id;
end $$;

create or replace function public.hangar_receipt_cancel(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_hangar'); h public.hangar_receipts; j public.job_orders;
begin
  select * into h from public.hangar_receipts where id = p_id;
  if h.id is null then perform public._fail('Material hangar tidak ditemukan.'); end if;
  j := public._hangar_jo(h.jo_id);
  select * into h from public.hangar_receipts where id = p_id for update;
  if h.cancelled_at is not null then perform public._fail('Penerimaan ini sudah dibatalkan.'); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  if exists (select 1 from public.pick_list_items where hangar_receipt_id = h.id) then perform public._fail(format('%s sudah diambil lewat Pick List dan tidak dapat dibatalkan.', h.pn)); end if;
  update public.hangar_receipts set cancelled_at = now(), cancelled_by_name = public._uname(me), cancel_reason = btrim(p_reason) where id = h.id;
  perform public._audit('Batal Terima Material Hangar', 'jo', j.id, j.jo_no, null, null, btrim(p_reason), jsonb_build_object('pn', h.pn, 'qty', h.qty, 'uom', h.uom));
end $$;

-- ---------- 3. Daftar Capability dan Shop
create table if not exists public.jo_options (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('capability', 'shop')),
  label text not null check (btrim(label) <> '' and length(label) <= 60),
  created_at timestamptz not null default clock_timestamp()
);
create unique index if not exists jo_options_uq on public.jo_options (kind, upper(label));
alter table public.jo_options enable row level security;
revoke all on public.jo_options from public, anon, authenticated;
grant select on public.jo_options to authenticated;
drop policy if exists jo_options_read on public.jo_options;
create policy jo_options_read on public.jo_options for select to authenticated using (public.my_role() is not null);
-- isi awal = pilihan yang berlaku sekarang; tidak diisi ulang bila migrasi dijalankan lagi
insert into public.jo_options (kind, label)
select v.kind, v.label from (values ('capability', 'Cap Civil'), ('capability', 'Cap Military'), ('capability', 'No Cap'),
  ('shop', 'PROPELLER'), ('shop', 'ACCESSORIES'), ('shop', 'INSTRUMENT'), ('shop', 'AVIONIC'), ('shop', 'WHEEL'), ('shop', 'BRAKE')) v(kind, label)
where not exists (select 1 from public.jo_options);

create or replace function public.jo_option_add(p_kind text, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop'); v text := btrim(coalesce(p_label, ''));
begin
  if p_kind is null or p_kind not in ('capability', 'shop') then perform public._fail('Daftar tidak dikenal.'); end if;
  if v = '' then perform public._fail('Nama pilihan wajib diisi.'); end if;
  if length(v) > 60 then perform public._fail('Nama pilihan maksimal 60 karakter.'); end if;
  if exists (select 1 from public.jo_options where kind = p_kind and upper(label) = upper(v)) then perform public._fail(format('%s sudah ada di daftar.', v)); end if;
  insert into public.jo_options (kind, label) values (p_kind, v);
  perform public._audit('Tambah Pilihan JO', 'jo', null, p_kind, null, v);
end $$;
create or replace function public.jo_option_remove(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop'); o public.jo_options;
begin
  delete from public.jo_options where id = p_id returning * into o;
  if o.id is null then perform public._fail('Pilihan tidak ditemukan.'); end if;
  perform public._audit('Hapus Pilihan JO', 'jo', null, o.kind, o.label, null);
end $$;

CREATE OR REPLACE FUNCTION public.jo_set_extra(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  -- 0146: Capability memakai daftar jo_options dan boleh diketik
  if length(btrim(coalesce(p ->> 'capability', ''))) > 60 then perform public._fail('Capability maksimal 60 karakter.'); end if;
  update public.job_orders set
    ac_reg = public._jtxt(p, 'ac_reg', ac_reg), msn = public._jtxt(p, 'msn', msn), ac_hours = public._jtxt(p, 'ac_hours', ac_hours),
    capability = public._jtxt(p, 'capability', capability), manual_ref = public._jtxt(p, 'manual_ref', manual_ref),
    shop_name = public._jtxt(p, 'shop_name', shop_name), pic_sales = public._jtxt(p, 'pic_sales', pic_sales), pic_shop = public._jtxt(p, 'pic_shop', pic_shop), scope = public._jtxt(p, 'scope', scope),
    mh_plan = public._jnum(p, 'mh_plan', mh_plan), mh_actual = public._jnum(p, 'mh_actual', mh_actual), progress = public._jtxt(p, 'progress', progress)
  where id = j.id;
  perform public._audit('Update Additional', 'jo', j.id, j.jo_no, j.status, j.status, null, p);
end $function$;

revoke all on function public._hangar_jo(uuid) from public, anon, authenticated;
revoke all on function public.hangar_receive(uuid, date, jsonb), public.hangar_issue(uuid, jsonb, jsonb), public.hangar_receipt_cancel(uuid, text), public.jo_option_add(text, text), public.jo_option_remove(uuid) from public, anon;
grant execute on function public.hangar_receive(uuid, date, jsonb), public.hangar_issue(uuid, jsonb, jsonb), public.hangar_receipt_cancel(uuid, text), public.jo_option_add(text, text), public.jo_option_remove(uuid) to authenticated;
