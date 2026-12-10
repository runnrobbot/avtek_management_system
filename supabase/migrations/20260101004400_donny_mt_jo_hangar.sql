-- Revisi Pak Donny (lanjutan): JO Hangar Cap Civil/Cap Military, MT Support, Priority bebas, pembuat MT dibatasi.

-- ---------- JO Hangar: kategori Sipil (HS) / Militer (HM), bukan Caplist / No Caplist
alter table public.job_orders drop constraint if exists job_orders_jo_type_check;
update public.job_orders set jo_type = case jo_type when 'HC' then 'HS' else 'HM' end where jo_type in ('HC', 'HN');
update public.job_orders set civ_mil = case jo_type when 'HS' then 'Civil'::public.civ_mil else 'Military'::public.civ_mil end where jo_type in ('HS', 'HM');
alter table public.job_orders add constraint job_orders_jo_type_check check (jo_type in ('CS', 'MC', 'CN', 'INT', 'HS', 'HM'));
create or replace function public._jo_type_label(t text) returns text language sql immutable as $$
  select case t when 'CS' then 'JO.Civil Caplist' when 'MC' then 'JO.Militer Caplist/No Cap' when 'CN' then 'JO.Civil No Cap' when 'INT' then 'JO.Int'
    when 'HS' then 'JO Hangar Cap Civil' when 'HM' then 'JO Hangar Cap Military' end
$$;

-- Kode lokasi 3 karakter; register pesawat sampai 20 karakter (registrasi militer lebih panjang, mis. HR3604360)
create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; cu public.customers; rn public.receiving_notices;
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
  -- RQ opsional
  if coalesce(p ->> 'quotation_id', '') <> '' then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type <> 'RQ' then perform public._fail('RQ yang dirujuk tidak ditemukan.'); end if;
    if q.status in ('Rejected', 'Cancelled') then perform public._fail(format('RQ %s berstatus %s.', q.no, q.status)); end if;
    select * into f from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted') order by forwarded_at desc limit 1 for update;
    if f.id is not null and f.target_role <> me.role then perform public._fail('RQ ini diteruskan ke PPIC jalur lain.'); end if;
    select * into it from public.quotation_items where quotation_id = q.id order by line_no limit 1;
  end if;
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
  -- semua jenis JO, termasuk JO Internal (INT), wajib merujuk RN (dikonfirmasi)
  if rn.id is null then perform public._fail('JO wajib merujuk RN (RN US saat barang/pesawat customer diterima).'); end if;
  if q.id is null and c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: RQ → US Component → pilihan langsung dari Master Customer
  if q.id is null and c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa RQ dan tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(q.customer_snapshot ->> 'name', c.customer_name, cu.name);
  -- Workshop: JO.0001/MM/YY (satu counter untuk semua jenis) · Hangar: JO-HR.0001/<LOKASI>/<REG>/MM/YY
  if v_shop = 'Hangar' then
    v_no := 'JO-HR.' || public._pad(public._next_no('JO-HR:' || to_char(v_date, 'YYYY')), 4) || '/' || v_loc || '/' || v_reg || '/' || to_char(v_date, 'MM/YY');
  else
    v_no := 'JO.' || public._pad(public._next_no('JO:' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'MM/YY');
  end if;
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id, location_code, ac_reg)
  values (v_no, v_date, nullif(p ->> 'ecd', '')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'HM' then 'Military'::public.civ_mil when 'HS' then 'Civil'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(q.civ_mil, c.civ_mil, cu.category) end,
    v_shop::public.shop_line, coalesce(p ->> 'wo', ''), me.id, v_type, rn.id, case when v_shop = 'Hangar' then v_loc else '' end, v_reg)
  returning id into v_id;
  if f.id is not null and f.status = 'Pending' then
    update public.quotation_forwards set status = 'Accepted', responded_by = me.id, responded_at = now(), response_note = 'JO ' || v_no where id = f.id;
  end if;
  if c.id is not null then
    update public.us_components set jo_id = v_id, quotation_id = coalesce(q.id, quotation_id), scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', coalesce(q.no, 'Tanpa RQ'), jsonb_build_object('us_component', c.id, 'type', public._jo_type_label(v_type), 'rn', rn.no));
  return v_id;
end $$;

-- ---------- MT: Jenis Stock → Support (pembelian tools, test bench, pendukung produksi); nomor tetap MT.SUP.…
alter table public.material_tickets drop constraint if exists material_tickets_mt_kind_check;
update public.material_tickets set mt_kind = 'Support' where mt_kind = 'Stock';
alter table public.material_tickets add constraint material_tickets_mt_kind_check check (mt_kind in ('Support', 'Repair'));

-- Priority isian bebas (mis. STOK, TOOLS, AOG), bukan pilihan tetap
alter table public.material_tickets drop constraint if exists material_tickets_priority_check;

-- Pembuat MT hanya Store, Production, dan PPIC Hangar (Engineering & PPIC Workshop tidak)
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  if not (
    me.role = 'maintenance_manager' or
    (v_src in ('SQ', 'RQ', 'PPIC_HANGAR') and me.role = 'ppic_hangar') or
    (v_src in ('PRODUCTION', 'RQ', 'SQ') and me.role = 'production') or (v_src in ('FLOATING', 'SQ') and me.role = 'store')
  ) then perform public._fail(format('Role %s tidak dapat menerbitkan MT sumber %s.', me.role, v_src)); end if;
  if v_kind = 'Stock' then v_kind := 'Support'; end if;
  if v_kind is null then perform public._fail('Jenis MT wajib dipilih: Support atau Repair.'); end if;
  if v_kind not in ('Support', 'Repair') then perform public._fail('Jenis MT wajib Support atau Repair.'); end if;
  if v_req_type is null or v_req_type not in ('Procure', 'Repair', 'Support', 'Other') then perform public._fail('Requirement wajib dipilih: Procure, Repair, Support, atau Other.'); end if;
  v_unit := upper(btrim(coalesce(p ->> 'unit_code', '')));
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  if v_unit = 'SUP' then perform public._fail('Seri SUP tidak dipakai lagi. Untuk MT pendukung pilih Jenis MT Support (nomor MT.SUP.…), lalu pilih seri unitnya.'); end if;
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

  -- Support: MT.SUP.0001/MM/YY/<SERI> · Repair: MT.0001/MM/YY/<SERI> (satu counter MT)
  v_no := 'MT.' || case when v_kind = 'Support' then 'SUP.' else '' end || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
  -- (5) Customer, (6) Description, (7) P/N / S/N: isian form; bila kosong diambil dari JO / quotation.
  insert into public.material_tickets (no, mt_kind, requirement, source, unit_code, quotation_id, jo_id, priority, ecd, header_customer, header_description, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_kind, v_req_type, v_src, v_unit, q.id, j.id, left(coalesce(nullif(btrim(p ->> 'priority'), ''), 'Normal'), 100), (p ->> 'ecd')::date,
    coalesce(nullif(btrim(p ->> 'customer'), ''), nullif(j.customer_name, ''), q.customer_snapshot ->> 'name', ''),
    coalesce(nullif(btrim(p ->> 'description'), ''), j.part_description, ''),
    coalesce(nullif(btrim(p ->> 'header_pn'), ''), j.pn, ''), coalesce(nullif(btrim(p ->> 'header_sn'), ''), j.sn, ''),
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
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), coalesce(nullif(upper(btrim(x -> 'new_pn' ->> 'uom')), ''), 'EA'),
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
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), mp.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), r.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;
