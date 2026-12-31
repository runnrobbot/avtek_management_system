-- 0153 (Firman, 31 Des):
--   1. JO.Civil Caplist Hide (JO.H) berada di jalur Workshop, bukan Hangar (koreksi 0146). Nomor dan urutannya tidak berubah.
--      Material hangar pada JO.H tetap ada dan dapat dicatat PPIC Workshop maupun PPIC Hangar.
--   2. Engineering dapat menambah UOM. Mengaktifkan / menonaktifkan tetap oleh Maintenance Manager.

-- ---------- 1. JO.H di jalur Workshop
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
  if v_shop = 'Workshop' and v_type not in ('CS', 'MC', 'CN', 'INT', 'HH') then perform public._fail('Jenis JO wajib dipilih (Civil Caplist, Militer Caplist/No Cap, Civil No Cap, Internal, atau JO.Civil Caplist Hide).'); end if;
  if v_shop = 'Hangar' and v_type not in ('HS', 'HM') then perform public._fail('Jenis JO Hangar wajib dipilih: Cap Civil atau Cap Military.'); end if;
  if v_shop = 'Hangar' and v_loc !~ '^[A-Z0-9]{3}$' then perform public._fail('Kode lokasi JO Hangar wajib 3 karakter (mis. CGK).'); end if;
  if v_shop = 'Hangar' and v_reg !~ '^[A-Z0-9-]{1,20}$' then perform public._fail('Register pesawat JO Hangar wajib diisi (mis. PK-ABC atau HR3604360).'); end if;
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
  if v_type = 'HH' then   -- 0146, jalur Workshop sejak 0153: JO.H0001/DD/MM/YY, urutan sendiri, reset tiap tahun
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

create or replace function public._hangar_jo(p_jo uuid) returns public.job_orders
language plpgsql security definer set search_path = public as $$
declare j public.job_orders;
begin
  select * into j from public.job_orders where id = p_jo for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  -- 0153: JO.H (jalur Workshop) juga memuat material hangar; dicatat PPIC Workshop atau PPIC Hangar. JO Hangar tetap hanya PPIC Hangar.
  if j.jo_type is distinct from 'HH' then
    perform public._require('ppic_hangar');
    if j.shop <> 'Hangar' then perform public._fail(format('JO %s bukan JO Hangar maupun JO.Civil Caplist Hide. Material workshop diterima lewat RN.', j.jo_no)); end if;
  end if;
  if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  return j;
end $$;

create or replace function public.hangar_receive(p_jo_id uuid, p_date date, p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders := public._hangar_jo(p_jo_id);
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
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders := public._hangar_jo(p_jo_id);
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
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); h public.hangar_receipts; j public.job_orders;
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

-- JO.H yang sudah terbit di jalur Hangar dipindah; nomornya tetap
update public.job_orders set shop = 'Workshop' where jo_type = 'HH' and shop <> 'Workshop';

-- ---------- 2. Engineering menambah UOM
create or replace function public.uom_save(p_name text, p_active boolean default true, p_sort integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering'); v text := btrim(coalesce(p_name, '')); r public.uoms;
begin
  if me.role <> 'maintenance_manager' then p_active := true; p_sort := null; end if;   -- Engineering hanya menambah
  if v = '' then perform public._fail('Nama UOM wajib diisi.'); end if;
  if length(v) > 20 then perform public._fail('Nama UOM maksimal 20 karakter.'); end if;
  select * into r from public.uoms where upper(name) = upper(v);
  if r.name is null then
    insert into public.uoms (name, sort, active) values (v, coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from public.uoms)), coalesce(p_active, true));
    perform public._audit('Create', 'uom', null, v, null, 'Active', null);
  else
    if me.role <> 'maintenance_manager' then
      if r.active then perform public._fail(format('UOM %s sudah ada di daftar.', r.name)); end if;
      perform public._fail(format('UOM %s sudah ada di daftar tetapi nonaktif. Pengaktifan dilakukan Maintenance Manager.', r.name));
    end if;
    update public.uoms set active = coalesce(p_active, active), sort = coalesce(p_sort, sort) where name = r.name;
    perform public._audit('Update', 'uom', null, r.name, case when r.active then 'Active' else 'Inactive' end, case when coalesce(p_active, r.active) then 'Active' else 'Inactive' end, null);
  end if;
end $$;

create or replace function public._normalize_pn() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.pn := btrim(new.pn); new.description := btrim(new.description); new.alt_pn := btrim(new.alt_pn);
  new.uom := public._uom_pick(new.uom, null);
  if (tg_op = 'INSERT' or new.uom is distinct from old.uom) and not exists (select 1 from public.uoms where name = new.uom and active) then
    perform public._fail(format('UOM "%s" tidak ada di daftar UOM. Pilih dari daftar (mis. Each, Kit, Liter) atau tambahkan lewat Daftar UOM (Engineering / Maintenance Manager).', new.uom));
  end if;
  return new;
end $$;
