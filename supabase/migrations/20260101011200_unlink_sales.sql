-- 0112 (Firman, 22 Des): alur RQ/SQ berdiri sendiri di menu Sales, tidak lagi tersambung ke halaman lain.
--   1. MT sumber Production kembali tanpa jenis Inspection (membatalkan 0111 bagian 1). MT yang sudah terbit tidak berubah.
--   2. MT sumber "Project dari SQ / RQ" tetap dapat dibuat, tanpa referensi SQ/RQ.
--   3. JO, MT, PO, RO, DO, US Component, Pick List, dan stok tidak lagi membaca atau menulis referensi RQ/SQ.
--   4. DO selalu merujuk US Component (barang customer) atau Repair Order (vendor); DO untuk RQ/SQ dihapus.
--   5. Cadangan stok RQ/SQ dan pinjam cadangan dihapus: Available = stok fisik − dikunci MT.
--   6. Penerusan RQ ke PPIC, dokumen lanjutan quotation, dan Laporan Biaya per Proyek dihapus.
-- File ini belum menghapus data. Data RQ/SQ lama dan kolom tautannya dihapus permanen oleh 0113.

-- ------------------------------------------------------------------ (1)(2) mt_create: disalin dari 20260101011100

do $$
declare r record;
begin
  -- MT sumber SQ/RQ semula wajib punya quotation_id
  for r in select conname from pg_constraint where conrelid = 'public.material_tickets'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%quotation_id%' loop
    execute format('alter table public.material_tickets drop constraint %I', r.conname);
  end loop;
end $$;
drop trigger if exists mt_sq_once on public.material_tickets;

create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  -- Pembuat MT: divisi yang halaman MT-nya aktif di User & Roles (Maintenance Manager selalu), kecuali Engineering
  if me.role <> 'maintenance_manager' and (me.role = 'engineering' or not public._page_on(me.role, 'mt')) then
    raise exception 'Akses ditolak: role % tidak berwenang menerbitkan MT.', me.role using errcode = '42501';
  end if;
  -- Sumber permintaan: Store (floating stock), Production, Project dari SQ / RQ (PPIC Hangar / PPIC Workshop tidak dipakai lagi)
  if v_src is null or v_src not in ('FLOATING', 'PRODUCTION', 'SQ', 'RQ') then
    perform public._fail('Sumber permintaan wajib Store, Production, Project dari SQ, atau Project dari RQ.');
  end if;
  if v_kind = 'Stock' then v_kind := 'Support'; end if;
  if v_kind is null then perform public._fail('Jenis MT wajib dipilih: Repair, Support, Inspection, Sales, atau RO.'); end if;
  if v_kind not in ('Repair', 'Support', 'Inspection', 'Sales', 'RO') then perform public._fail('Jenis MT wajib Repair, Support, Inspection, Sales, atau RO.'); end if;
  -- Jenis MT per sumber: Production → Repair / Support / RO · Store → Support · Project SQ → Sales · Project RQ → Inspection
  if not ((v_src = 'PRODUCTION' and v_kind in ('Repair', 'Support', 'RO')) or (v_src = 'FLOATING' and v_kind = 'Support')
    or (v_src = 'SQ' and v_kind = 'Sales') or (v_src = 'RQ' and v_kind = 'Inspection')) then
    perform public._fail(format('Jenis MT %s tidak tersedia untuk sumber %s.', v_kind, v_src));
  end if;
  if v_req_type = 'Other' then v_req_type := 'Others'; end if;
  if v_req_type is null or v_req_type not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others') then perform public._fail('Requirement wajib dipilih: Repair, Support, RO, Inspection, Sales, atau Others.'); end if;
  if v_req_type = 'Others' and btrim(coalesce(p ->> 'requirement_other', '')) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  -- Seri dikunci untuk jenis tertentu: Inspection (hangar) → HGR, Sales → SQ, RO → RO
  v_unit := case v_kind when 'Inspection' then 'HGR' when 'Sales' then 'SQ' when 'RO' then 'RO' else upper(btrim(coalesce(p ->> 'unit_code', ''))) end;
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  if v_unit = 'SUP' then perform public._fail('Seri SUP tidak dipakai lagi. Untuk MT pendukung pilih Jenis MT Support (nomor MT.SUP.…), lalu pilih seri unitnya.'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if v_kind in ('Repair', 'Support') and exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
    perform public._fail(format('Kode unit %s tidak terdaftar sebagai seri MT aktif. Pilih dari daftar seri.', v_unit));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
    if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  end if;

  -- Support: MT.SUP.0001/MM/YY/<SERI> · Repair: MT.0001/MM/YY/<SERI> (satu counter MT)
  v_no := 'MT.' || case when v_kind = 'Support' then 'SUP.' else '' end || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
  -- (5) Customer, (6) Description, (7) P/N / S/N: isian form; bila kosong diambil dari JO.
  insert into public.material_tickets (no, mt_kind, requirement, requirement_other, source, unit_code, jo_id, priority, ecd, header_customer, header_description, header_pn, header_sn, header_wo, note, requested_by, requested_by_name)
  values (v_no, v_kind, v_req_type, case when v_req_type = 'Others' then left(btrim(p ->> 'requirement_other'), 100) else '' end, v_src, v_unit, j.id, left(coalesce(nullif(btrim(p ->> 'priority'), ''), 'Normal'), 100), (p ->> 'ecd')::date,
    coalesce(nullif(btrim(p ->> 'customer'), ''), nullif(j.customer_name, ''), ''),
    coalesce(nullif(btrim(p ->> 'description'), ''), j.part_description, ''),
    coalesce(nullif(btrim(p ->> 'header_pn'), ''), j.pn, ''), coalesce(nullif(btrim(p ->> 'header_sn'), ''), j.sn, ''),
    -- WO customer: isian form; bila kosong dari Customer RO/WO JO
    left(coalesce(nullif(btrim(p ->> 'header_wo'), ''), nullif(btrim(j.cust_ro), ''), ''), 200),
    coalesce(p ->> 'note', ''), me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; v_req := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    elsif jsonb_typeof(x -> 'new_pn') = 'object' then
      -- PN diketik pemohon: bila ternyata sudah ada di Master, langsung dipakai; bila belum, diajukan ke Engineering (PENDING).
      v_npn := btrim(coalesce(x -> 'new_pn' ->> 'pn', ''));
      if v_npn = '' or btrim(coalesce(x -> 'new_pn' ->> 'description', '')) = '' then perform public._fail(format('Baris %s: PN baru wajib diisi Part Number dan Description.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' limit 1;
        if v_req is null then
          insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), public._uom_pick(x -> 'new_pn' ->> 'uom', null),
            nullif(x -> 'new_pn' ->> 'category', '')::public.mat_category, btrim(coalesce(x -> 'new_pn' ->> 'manufacturer', '')),
            btrim(coalesce(x -> 'new_pn' ->> 'note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', 'MT ' || v_no);
        end if;
      end if;
    else
      perform public._fail(format('Baris %s: pilih PN dari Master Part Number atau isi PN baru.', n));
    end if;
    if mp.id is not null and not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if mp.id is not null then
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', mp.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', r.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', j.jo_no, jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;

-- ------------------------------------------------------------------ (3) jo_create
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
  if rn.id is null and v_type <> 'INT' then perform public._fail('JO wajib merujuk RN (RN US saat barang/pesawat customer diterima). Hanya JO Internal yang boleh tanpa RN.'); end if;
  if c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: US Component → RN → pilihan langsung dari Master Customer
  if c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(c.customer_name, cu.name);
  -- Workshop: JO.<M|N|I kosong untuk Civil Caplist>0001/DD/MM/YY, counter per jenis per tahun · Hangar: JO-HR.0001/<LOKASI>/<REG>/MM/YY
  if v_shop = 'Hangar' then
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
    case v_type when 'MC' then 'Military'::public.civ_mil when 'HM' then 'Military'::public.civ_mil when 'HS' then 'Civil'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(c.civ_mil, cu.category) end,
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

-- ------------------------------------------------------------------ (4) do_create
CREATE OR REPLACE FUNCTION public.do_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('store');
  c public.us_components; c1 public.us_components; r public.repair_orders; j public.job_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean; v_comps uuid[] := '{}';
  v_us boolean := false;   -- DO komponen customer: merujuk US Component langsung
begin
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
    if coalesce(p ->> 'us_component_id', '') <> '' then perform public._fail('Pilih salah satu referensi: US Component atau RO.'); end if;
  else
    if coalesce(p ->> 'us_component_id', '') = '' then perform public._fail('Pilih referensi DO: US Component atau Repair Order.'); end if;
    select * into c1 from public.us_components where id = (p ->> 'us_component_id')::uuid;
    if c1.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    v_us := true;
  end if;

  -- item bawaan bila tidak diisi
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    if r.id is not null then
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
        'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
    else
      p_items := jsonb_build_array(jsonb_build_object('us_component_id', c1.id));
    end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('DO minimal berisi satu item.'); end if;

  -- Mengurangi stok hanya DO ke vendor untuk barang AVTEK (RO tanpa US Component); US Component = barang customer.
  v_out := r.id is not null and r.us_component_id is null;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end,
    nullif(btrim(c1.customer_name), ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;

  -- US Component: validasi komponen lebih dulu (kolom us_component_id DO = komponen pertama)
  if v_us then
    for x in select * from jsonb_array_elements(p_items) loop
      if coalesce(x ->> 'us_component_id', '') = '' then
        perform public._fail('DO US Component: setiap item wajib komponen US Component yang dirujuk.');
      end if;
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid for update;
      if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      if c.id <> c1.id then perform public._fail(format('Komponen %s / SN %s bukan US Component yang dirujuk DO ini.', c.pn, c.sn)); end if;
      if c.id = any (v_comps) then perform public._fail(format('Komponen %s / SN %s tercantum dua kali.', c.pn, c.sn)); end if;
      if c.status = 'Delivered' then perform public._fail(format('Komponen %s / SN %s sudah dikirim.', c.pn, c.sn)); end if;
      if c.status <> 'Completed' then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
      if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then format('Serviceability komponen %s / SN %s belum dinilai.', c.pn, c.sn) else format('Komponen %s / SN %s %s tidak dapat dikirim sebagai serviceable.', c.pn, c.sn, c.svc) end); end if;
      v_comps := v_comps || c.id;
    end loop;
    select * into c from public.us_components where id = v_comps[1];
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;

  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to),
    coalesce(nullif(p ->> 'your_ref', ''), nullif(c.customer_wo, ''), ''),
    coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if v_us then
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(c.pn)) limit 1;
      insert into public.do_items (do_id, line_no, part_number_id, us_component_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, c.id, c.pn, coalesce(nullif(btrim(x ->> 'description'), ''), c.description), c.sn, 1, 'Each', coalesce(x ->> 'remarks', ''));
      update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
      continue;
    end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
    end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_out and mp.id is null then
      perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO ke vendor untuk barang milik AVTEK mengurangi stok, jadi PN wajib terdaftar dan ada stoknya.', n, btrim(x ->> 'pn')));
    end if;
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', ''))
    returning * into di;
    if v_out then
      -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
      left_q := di.qty;
      for l in select id, qty from public.stock_lots
               where part_number_id = mp.id and uom = di.uom and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
               order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
        exit when left_q <= 0;
        take := least(l.qty, left_q);
        perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null, 'Dikirim ke vendor (' || r.no || ')');
        left_q := left_q - take;
      end loop;
      if left_q > 0 then
        perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn || ' (' || di.uom || ')', public._q(di.qty), public._q(di.qty - left_q)));
      end if;
    end if;
  end loop;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(r.no, j.jo_no, c1.pn, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'stock_out', v_out));
  return v_id;
end $function$;

-- ------------------------------------------------------------------ (5) stok: hanya kunci MT
drop trigger if exists stock_ledger_reserve on public.stock_ledger;
drop trigger if exists quotations_sq_reserve on public.quotations;
drop function if exists public._stock_free(uuid, text, uuid, uuid);

-- Stok bebas satu PN + UOM = stok fisik − dikunci MT lain (p_mt = MT sendiri, tidak dihitung)
create or replace function public._stock_free(p_pn uuid, p_uom text, p_mt uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  select public.stock_available(p_pn, p_uom) - coalesce((
    select sum(public._mt_item_promise(i)) from public.mt_items i join public.material_tickets m on m.id = i.mt_id
    where i.part_number_id = p_pn and i.uom = public._uom_norm(p_uom) and m.stage in ('Pending Approval', 'Approved') and m.id is distinct from p_mt), 0)
$$;
revoke all on function public._stock_free(uuid, text, uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mt_stock_check(p_id uuid, p_lines jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric; k text;
  used jsonb := '{}'::jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Submitted' then perform public._fail(format('Stock check hanya untuk MT berstatus Submitted (saat ini %s).', m.stage)); end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Pending') then
    perform public._fail(format('MT %s masih berisi PN baru yang menunggu verifikasi Engineering (PENDING).', m.no));
  end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Rejected') then
    perform public._fail(format('MT %s berisi PN baru yang ditolak Engineering. Pemohon perlu membatalkan dan membuat MT baru.', m.no));
  end if;
  perform public._lock_pns(array(select distinct part_number_id from public.mt_items where mt_id = m.id and part_number_id is not null));
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    k := i.part_number_id::text || '|' || public._uom_norm(i.uom);
    sys := public._stock_free(i.part_number_id, i.uom, m.id) - coalesce((used ->> k)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then
      perform public._fail(format('%s: qty tersedia (%s) melebihi stok bebas sistem (%s). Stok lainnya sudah dijanjikan ke MT lain; muat ulang stock check.', i.pn || ' (' || i.uom || ')', public._q(v), public._q(greatest(sys, 0))));
    end if;
    used := used || jsonb_build_object(k, coalesce((used ->> k)::numeric, 0) + v);
    update public.mt_items set qty_available = v, qty_stock = greatest(sys, 0) where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $function$;

CREATE OR REPLACE FUNCTION public.mt_stock_free(p_mt uuid)
 RETURNS TABLE(part_number_id uuid, uom text, available numeric, free numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not (public.can_read_doc('mt') or public.can_read_doc('stock')) then perform public._fail('Akses ditolak: Material Ticket.'); end if;
  return query
  select d.part_number_id, d.uom, public.stock_available(d.part_number_id, d.uom), greatest(0, public._stock_free(d.part_number_id, d.uom, p_mt))
  from (select distinct i.part_number_id, public._uom_norm(i.uom) as uom from public.mt_items i where i.mt_id = p_mt and i.part_number_id is not null) d;
end $function$;

drop function if exists public.stock_free(uuid, text, uuid);
create function public.stock_free(p_pn uuid, p_uom text) returns numeric
language sql stable security definer set search_path = public as $$ select greatest(0, public._stock_free(p_pn, p_uom)) $$;
revoke all on function public.stock_free(uuid, text) from public, anon;
grant execute on function public.stock_free(uuid, text) to authenticated;

-- Kolom reserved dipertahankan (selalu 0) karena dibaca v_stock_summary
create or replace function public._stock_commit() returns table (part_number_id uuid, uom text, locked_mt numeric, reserved numeric)
language sql stable security definer set search_path = public as $$
  select i.part_number_id, i.uom, sum(public._mt_item_promise(i)), 0::numeric
  from public.mt_items i join public.material_tickets m on m.id = i.mt_id
  where i.part_number_id is not null and m.stage in ('Pending Approval', 'Approved') and public.can_read_doc('stock')
  group by 1, 2 having sum(public._mt_item_promise(i)) > 0
$$;

CREATE OR REPLACE FUNCTION public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('store', 'production');
  m public.material_tickets; x jsonb; mi public.mt_items; l record; v_id uuid; v_no text; v_line uuid; n integer := 0; q numeric; left_q numeric; take numeric;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  select * into m from public.material_tickets where id = p_mt_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail(format('Material hanya dapat dikeluarkan dari MT yang sudah disetujui (saat ini %s).', m.stage)); end if;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'mt_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', m.id, m.jo_id, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), coalesce(nullif(btrim(p ->> 'on_duty'), ''), case when me.role = 'store' then public._uname(me) else '' end), 'Issued', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid and mt_id = m.id for update;
    if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty %s harus lebih dari 0.', mi.pn)); end if;
    if q > mi.qty_request - mi.qty_issued then perform public._fail(format('Qty %s (%s) melebihi saldo MT (%s).', mi.pn, public._q(q), public._q(mi.qty_request - mi.qty_issued))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, mi.id, mi.part_number_id, mi.pn, mi.description, q, mi.uom, coalesce(nullif(x ->> 'remarks', ''), 'MT ' || m.no))
    returning id into v_line;
    -- FEFO: expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
    left_q := q;
    for l in select id, qty from public.stock_lots
             where part_number_id = mi.part_number_id and uom = public._uom_norm(mi.uom) and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mi.pn || ' (' || mi.uom || ')', public._q(q), public._q(q - left_q))); end if;
    update public.mt_items set qty_issued = qty_issued + q where id = mi.id;
  end loop;

  if not exists (select 1 from public.mt_items where mt_id = m.id and qty_issued < qty_request) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
    perform public._audit('Auto Close', 'mt', m.id, m.no, 'Approved', 'Closed', v_no);
    if m.jo_id is not null then
      update public.us_components set status = 'WIP', stage_note = 'Material lengkap (' || m.no || ')', updated_at = now()
      where jo_id = m.jo_id and status = 'Awaiting Parts';
    end if;
  end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', m.no, jsonb_build_object('items', n));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.pl_issue_rn(p_rn_id uuid, p jsonb, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('store');
  rn public.receiving_notices; ro public.repair_orders; it public.rn_items; x jsonb; l record; v_id uuid; v_no text; v_line uuid;
  n integer := 0; q numeric; left_q numeric; take numeric; v_avail numeric; v_uom text; v_jo uuid;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  select * into rn from public.receiving_notices where id = p_rn_id for update;
  if rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if rn.source <> 'RO' then perform public._fail('Pick List lanjutan hanya untuk RN dari RO.'); end if;
  select * into ro from public.repair_orders where id = rn.ro_id;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'rn_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;
  -- JO dari MT RO asal (informasi cetak), bila ada
  select t.jo_id into v_jo from public.ro_items ri join public.mt_items mi on mi.id = ri.mt_item_id join public.material_tickets t on t.id = mi.mt_id
  where ri.ro_id = ro.id and t.jo_id is not null limit 1;

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, rn_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', null, rn.id, v_jo, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), public._uname(me), 'Issued', coalesce(nullif(btrim(p ->> 'note'), ''), 'Stok sementara RO ' || coalesce(ro.no, '') || ' / ' || rn.no), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q = 0 then continue; end if;
    n := n + 1;
    select * into it from public.rn_items where id = (x ->> 'rn_item_id')::uuid and rn_id = rn.id;
    if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
    if q < 0 then perform public._fail(format('Qty %s harus lebih dari 0.', it.pn)); end if;
    select coalesce(sum(qty), 0), min(uom) into v_avail, v_uom from public.stock_lots where rn_item_id = it.id and status = 'Available' and qty > 0;
    if q > v_avail then perform public._fail(format('Qty %s (%s) melebihi sisa stok dari %s (%s).', it.pn, public._q(q), rn.no, public._q(v_avail))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, rn_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, null, it.id, it.part_number_id, it.pn, it.description, q, v_uom, coalesce(nullif(btrim(x ->> 'remarks'), ''), 'RO ' || coalesce(ro.no, '') || ' / ' || rn.no))
    returning id into v_line;
    left_q := q;
    for l in select id, qty from public.stock_lots where rn_item_id = it.id and status = 'Available' and qty > 0 order by created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, v_jo, null, 'Pick List lanjutan RN RO (stok sementara)');
      left_q := left_q - take;
    end loop;
  end loop;
  if n = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', rn.no, jsonb_build_object('items', n, 'rn', rn.no, 'ro', ro.no));
  return v_id;
end $function$;

-- ------------------------------------------------------------------ (3) isian tambahan PO/RO dan monitoring produksi
CREATE OR REPLACE FUNCTION public.po_ro_set_extra(p_doc text, p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('purchasing'); v_no text;
begin
  if p_doc = 'po' then
    update public.purchase_orders set project_name = public._jtxt(p, 'project_name', project_name), project_code = public._jtxt(p, 'project_code', project_code),
      pib_cn = public._jtxt(p, 'pib_cn', pib_cn), ph_storage_cost = coalesce(public._jnum(p, 'ph_storage_cost', ph_storage_cost), 0)
    where id = p_id returning no into v_no;
  elsif p_doc = 'ro' then
    update public.repair_orders set pib_cn = public._jtxt(p, 'pib_cn', pib_cn), ph_storage_cost = coalesce(public._jnum(p, 'ph_storage_cost', ph_storage_cost), 0)
    where id = p_id returning no into v_no;
  else perform public._fail('Dokumen harus PO atau RO.'); end if;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  perform public._audit('Update Additional', p_doc, p_id, v_no, null, null, null, p);
end $function$;

drop function if exists public.production_monitor(text);
CREATE OR REPLACE FUNCTION public.production_monitor(p_status text DEFAULT 'Open'::text)
 RETURNS TABLE(id uuid, jo_no text, jo_date date, ecd date, status text, shop shop_line, customer_name text, part_description text, pn text, sn text, main_work text, us_component_id uuid, us_status text, mh_plan numeric, mh_actual numeric, mt_total integer, mt_waiting integer, mt_approved integer, mt_closed integer, po_open integer, ro_open integer, pdr_open integer, delivered boolean, late boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.can_read_doc('jo') then perform public._fail('Akses ditolak.'); end if;
  return query
  select j.id, j.jo_no, j.jo_date, j.ecd, j.status, j.shop, j.customer_name, j.part_description, j.pn, j.sn, j.main_work,
    j.us_component_id, c.status::text, c.mh_plan, c.mh_actual,
    coalesce(m.total, 0), coalesce(m.waiting, 0), coalesce(m.approved, 0), coalesce(m.closed, 0),
    (select count(distinct o.id)::int from public.purchase_orders o join public.po_items pi on pi.po_id = o.id
      join public.material_tickets mt on mt.id = pi.mt_id where mt.jo_id = j.id and o.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.repair_orders r where (r.jo_id = j.id or (j.us_component_id is not null and r.us_component_id = j.us_component_id))
      and r.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.pdrs d where (d.jo_id = j.id or (j.us_component_id is not null and d.us_component_id = j.us_component_id)) and d.status = 'Open'),
    coalesce(c.status = 'Delivered', false),
    j.status = 'Open' and j.ecd < current_date and coalesce(c.status::text, '') <> 'Delivered'
  from public.job_orders j
  left join public.us_components c on c.id = j.us_component_id
  left join lateral (
    select count(*)::int total,
      count(*) filter (where x.stage in ('Submitted', 'Pending Approval'))::int waiting,
      count(*) filter (where x.stage = 'Approved')::int approved,
      count(*) filter (where x.stage = 'Closed')::int closed
    from public.material_tickets x where x.jo_id = j.id
  ) m on true
  where p_status is null or p_status = '' or j.status = p_status
  order by j.ecd, j.jo_no
  limit 1000;
end $function$;
revoke all on function public.production_monitor(text) from public, anon;
grant execute on function public.production_monitor(text) to authenticated;

CREATE OR REPLACE FUNCTION public._jo_block(p_jo uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'jo', jsonb_build_object('id', j.id, 'jo_no', j.jo_no, 'jo_date', j.jo_date, 'ecd', j.ecd, 'status', j.status, 'shop', j.shop, 'customer_name', j.customer_name,
      'part_description', j.part_description, 'pn', j.pn, 'sn', j.sn, 'main_work', j.main_work),
    'us', (select jsonb_build_object('id', c.id, 'status', c.status, 'svc', c.svc, 'mh_plan', c.mh_plan, 'mh_actual', c.mh_actual, 'stages', c.production_stages,
        'stage_note', c.stage_note, 'target_svc', c.target_svc, 'description', c.description, 'sn', c.sn)
      from public.us_components c where c.id = j.us_component_id),
    'ros', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'no', r.no, 'ro_date', r.ro_date, 'status', r.status, 'vendor_name', r.vendor_name,
        'exp_awb', r.exp_awb, 'imp_awb', r.imp_awb, 'qty', s.qty, 'qty_received', s.qty_received) order by r.created_at)
      from public.repair_orders r
      cross join lateral (select coalesce(sum(qty), 0) qty, coalesce(sum(qty_received), 0) qty_received from public.ro_items where ro_id = r.id) s
      where r.jo_id = j.id or (j.us_component_id is not null and r.us_component_id = j.us_component_id)), '[]'::jsonb),
    'pdrs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'no', d.no, 'pdr_date', d.pdr_date, 'status', d.status, 'part_name', d.part_name, 'pn', d.pn) order by d.created_at)
      from public.pdrs d where d.jo_id = j.id or (j.us_component_id is not null and d.us_component_id = j.us_component_id)), '[]'::jsonb),
    'dos', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'do_date', o.do_date, 'deliver_to', o.deliver_to) order by o.created_at)
      from public.delivery_orders o where j.us_component_id is not null and o.us_component_id = j.us_component_id), '[]'::jsonb)
  ) || public._mt_block(array(select id from public.material_tickets where jo_id = j.id))
  from public.job_orders j where j.id = p_jo
$function$;

CREATE OR REPLACE FUNCTION public.production_progress(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if p_kind = 'jo' then
    if not public.can_read_doc('jo') then perform public._fail('Akses ditolak.'); end if;
    if not exists (select 1 from public.job_orders where id = p_id) then perform public._fail('JO tidak ditemukan.'); end if;
    return jsonb_build_object('jobs', jsonb_build_array(public._jo_block(p_id)), 'direct', null);
  end if;
  perform public._fail('Jenis progres tidak dikenal.');
end $function$;

-- ------------------------------------------------------------------ (6) fungsi penghubung yang tidak dipakai lagi
drop function if exists public._stock_reserve_trg();
drop function if exists public._sq_reserve_trg();
drop function if exists public._sq_reserve(uuid);
drop function if exists public._mt_sq_once();
drop function if exists public.stock_reservation_list(uuid);
drop function if exists public.stock_reserve_set(uuid, uuid, numeric, text, text);
drop function if exists public.quotation_stock(uuid);
drop function if exists public._reservation_active(uuid);
drop function if exists public.do_quotation_head(uuid);
drop function if exists public.do_quotation_lines(uuid);
drop function if exists public.do_quotation_options(text, text);
drop function if exists public._rq_components(uuid);
drop function if exists public._sq_pick_outstanding(uuid);
drop function if exists public.jo_set_quotation(uuid, uuid);
drop function if exists public.mt_set_extra(uuid, jsonb);
drop function if exists public.mt_quote_lines(uuid);
drop function if exists public.mt_quote_options(text, text, uuid);
drop function if exists public._mt_quote_reader();
drop function if exists public.mt_sq_options(text);
drop function if exists public.mt_sq_used(uuid[]);
drop function if exists public.quotation_forward(uuid, text);
drop function if exists public.forward_return(uuid, text);
drop function if exists public.quotation_linked_docs(uuid);
drop function if exists public.project_cost_report(text, date, date);
drop function if exists public.project_cost_idr(uuid);
drop function if exists public.project_cost_lines(uuid);
drop function if exists public._project_doc_lines();
drop function if exists public._quotation_of_mt(uuid);
drop function if exists public.quotation_refs(public.quotation_type, text, uuid[], boolean);
drop function if exists public._quotation_ref(jsonb, text, uuid, public.quotation_type);

delete from public.role_access where page = 'project_cost';
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr']
$$;
