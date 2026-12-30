-- 0143 (Firman, 30 Des):
--   (1) Seri MT (kode unit) sumber Production berupa dropdown: PRP, BRK, AVI didaftarkan di Penomoran Dokumen. Kode yang sudah ada
--       (aktif maupun nonaktif) tidak diubah. Daftar hanya berlaku untuk sumber Production; sumber Store tetap mengetik kode.
--   (2) PO tidak memakai alasan MOQ dari MT: po_create dan po_update tidak lagi mewajibkan alasan. Approval MOQ oleh MM tetap wajib.
--       PO lama beserta Comments-nya tidak diubah.
-- Isi lain ketiga fungsi sama dengan yang terakhir di database. Jalankan setelah 0142. Aman dijalankan ulang.

insert into public.number_series (doc_type, code) values ('mt', 'PRP'), ('mt', 'BRK'), ('mt', 'AVI') on conflict (doc_type, code) do nothing;

CREATE OR REPLACE FUNCTION public.mt_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
  v_note text := '';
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
  -- Sumber Production: kode wajib salah satu seri aktif di Penomoran Dokumen (0143). Sumber Store tetap diketik.
  if v_src = 'PRODUCTION' and v_kind in ('Repair', 'Support') and exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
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
      v_npn := btrim(coalesce(x -> 'new_pn' ->> 'pn', '')); v_note := btrim(coalesce(x -> 'new_pn' ->> 'note', ''));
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
        elsif v_note <> '' then
          -- 0139: PN yang sama sudah diajukan dan masih Open: catatan pemohon ini ditambahkan, tidak hilang
          update public.pn_requests set request_note = concat_ws(E'\n', nullif(btrim(request_note), ''), format('%s (%s): %s', public._uname(me), v_no, v_note))
          where id = v_req and strpos(coalesce(request_note, ''), v_note) = 0;
        end if;
      end if;
    else
      perform public._fail(format('Baris %s: pilih PN dari Master Part Number atau isi PN baru.', n));
    end if;
    if mp.id is not null and not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if mp.id is not null then
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', mp.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(nullif(btrim(coalesce(x ->> 'remarks', '')), ''), nullif(btrim(coalesce(x -> 'new_pn' ->> 'note', '')), ''), ''));   -- 0139: PN yang diketik ternyata sudah ada di Master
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
end $function$;

CREATE OR REPLACE FUNCTION public.po_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}'; iv public.vendors; v_hdr text := btrim(coalesce(p ->> 'vendor_name', '')); v_iname text; names text[] := '{}';
  v_mtq numeric; v_moq text;
begin
  -- vendor per item: satu PO dapat berisi material dari beberapa vendor. Item tanpa vendor memakai vendor utama (header).
  if jsonb_typeof(p_items) = 'array' then
    for x in select * from jsonb_array_elements(p_items) loop
      v_iname := btrim(coalesce(x ->> 'vendor_name', ''));
      if coalesce(x ->> 'vendor_id', '') <> '' then
        select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid;
        if iv.id is null then perform public._fail('Vendor item tidak ditemukan di Master Vendor.'); end if;
        if not iv.active then perform public._fail(format('Vendor %s berstatus Deactive.', iv.name)); end if;
        v_iname := iv.name;
      end if;
      if v_iname = '' and v_hdr = '' then perform public._fail('Vendor wajib diisi: pilih vendor utama atau vendor pada setiap item.'); end if;
      v_iname := coalesce(nullif(v_iname, ''), v_hdr);
      if not (v_iname = any (names)) then names := names || v_iname; end if;
    end loop;
  end if;
  if v_hdr = '' then v_hdr := case when cardinality(names) = 1 then names[1] else 'Multi vendor' end; end if;
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  if coalesce((p ->> 'other_amount')::numeric, 0) < 0 or coalesce((p ->> 'shipping_cost')::numeric, 0) < 0
     or coalesce((p ->> 'bank_fee')::numeric, 0) < 0 or coalesce((p ->> 'misc_charges')::numeric, 0) < 0 then
    perform public._fail('Disc, Shipping Cost, Bank fee, dan Misc Charges / Hazmat Fee tidak boleh negatif.');
  end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, shipping_cost, bank_fee, misc_charges, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), v_hdr,
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    coalesce((p ->> 'shipping_cost')::numeric, 0), coalesce((p ->> 'bank_fee')::numeric, 0), coalesce((p ->> 'misc_charges')::numeric, 0),
    coalesce(p ->> 'internal_note', ''), me.id)
  returning id into v_id;
  if vd.id is not null then update public.purchase_orders set vendor_id = vd.id where id = v_id; end if;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; m := null; iv := null; v_mtq := null; v_moq := btrim(coalesce(x ->> 'moq_note', ''));
    if coalesce(x ->> 'vendor_id', '') <> '' then select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid; end if;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      select * into m from public.material_tickets where id = mi.mt_id;
      if m.stage <> 'Approved' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
      need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
      if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
      -- MOQ: kelebihan di atas kebutuhan MT wajib disetujui MM (trigger po_item_mt_guard), tanpa alasan di PO (0143); hanya kebutuhan MT yang tercatat dipesan
      if q <= need then v_moq := ''; end if;
      v_mtq := least(q, need);
      update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
      select * into mp from public.part_numbers where id = mi.part_number_id;
      if not (m.no = any (mts)) then mts := mts || m.no; end if;
    else
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      v_moq := '';
    end if;
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)),
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id,
      coalesce(iv.id, case when nullif(btrim(coalesce(x ->> 'vendor_name', '')), '') is null then vd.id end),
      coalesce(iv.name, nullif(btrim(coalesce(x ->> 'vendor_name', '')), ''), v_hdr), v_mtq, v_moq, btrim(coalesce(x ->> 'remarks', '')));
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', v_hdr, 'vendors', to_jsonb(names)));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.po_update(p_id uuid, p jsonb, p_items jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; h jsonb := coalesce(p -> 'header', '{}'::jsonb); v_has_rn boolean; vd public.vendors;
  x jsonb; it public.po_items; mi public.mt_items; m public.material_tickets; mp public.part_numbers;
  q numeric; v_price numeric; need numeric; v_mtq numeric; v_ex numeric; v_moq text; v_keep uuid[] := '{}'; n integer; v_before jsonb; k text;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.status = 'Cancelled' then perform public._fail(format('PO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  v_has_rn := exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id);
  v_before := to_jsonb(o);

  -- ---------- header
  foreach k in array array['other_amount', 'shipping_cost', 'bank_fee', 'misc_charges', 'vat_rate'] loop
    if h ? k and coalesce(public._jnum(h, k, 0), 0) < 0 then perform public._fail('Disc, Shipping Cost, Bank fee, Misc Charges / Hazmat Fee, dan Vat tidak boleh negatif.'); end if;
  end loop;
  if coalesce(public._jnum(h, 'vat_rate', 0), 0) > 100 then perform public._fail('Vat maksimal 100%.'); end if;
  if coalesce(h ->> 'vendor_id', '') <> '' and (h ->> 'vendor_id')::uuid is distinct from o.vendor_id then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; vendor tidak dapat diganti.', o.no)); end if;
    select * into vd from public.vendors where id = (h ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
    update public.purchase_orders set vendor_id = vd.id, vendor_name = vd.name where id = o.id;
    update public.po_items set vendor_id = vd.id, vendor_name = vd.name where po_id = o.id;
  end if;
  if coalesce(h ->> 'currency', '') <> '' and h ->> 'currency' <> o.currency then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; currency tidak dapat diubah.', o.no)); end if;
    if not public._currency_ok(h ->> 'currency') then perform public._fail('Mata uang harus USD, EUR, GBP, IDR, SGD, atau AUD.'); end if;
    -- mata uang cetak & kurs biaya mengikuti currency lama: dikosongkan (diisi ulang lewat isian currency di bawah)
    update public.purchase_orders set currency = h ->> 'currency', print_currency = null, cost_fx_rate = null where id = o.id;
  end if;
  if h ? 'vendor_lines' and jsonb_typeof(h -> 'vendor_lines') <> 'array' then perform public._fail('Alamat vendor tidak valid.'); end if;
  update public.purchase_orders set
    reference = public._jtxt(h, 'reference', reference), buyer = public._jtxt(h, 'buyer', buyer), ship_via = public._jtxt(h, 'ship_via', ship_via),
    method = public._jtxt(h, 'method', method), terms = public._jtxt(h, 'terms', terms), fob = public._jtxt(h, 'fob', fob),
    comments = case when h ? 'comments' then coalesce(h ->> 'comments', '') else comments end,
    internal_ref = public._jtxt(h, 'internal_ref', internal_ref), internal_note = case when h ? 'internal_note' then coalesce(h ->> 'internal_note', '') else internal_note end,
    vendor_lines = case when h ? 'vendor_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'vendor_lines') l where btrim(l) <> '') else vendor_lines end,
    vat_rate = coalesce(public._jnum(h, 'vat_rate', vat_rate), 0), other_amount = coalesce(public._jnum(h, 'other_amount', other_amount), 0),
    shipping_cost = coalesce(public._jnum(h, 'shipping_cost', shipping_cost), 0), bank_fee = coalesce(public._jnum(h, 'bank_fee', bank_fee), 0),
    misc_charges = coalesce(public._jnum(h, 'misc_charges', misc_charges), 0)
  where id = o.id;
  select * into o from public.purchase_orders where id = p_id;

  -- ---------- item
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    -- hapus item yang tidak ada lagi
    for it in select * from public.po_items where po_id = o.id and not (id = any (v_keep)) loop
      if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; item tidak dapat dihapus.', o.no)); end if;
      if it.mt_item_id is not null then
        update public.mt_items set qty_ordered = greatest(0, qty_ordered - coalesce(it.mt_qty, it.qty)),
          moq_extra = moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty)) where id = it.mt_item_id;
      end if;
      delete from public.po_items where id = it.id;
    end loop;
    n := 0;
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1;
      q := coalesce(public._jnum(x, 'qty', 0), 0); v_price := coalesce(public._jnum(x, 'unit_price', 0), 0); v_moq := btrim(coalesce(x ->> 'moq_note', ''));
      if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if coalesce(x ->> 'id', '') <> '' then
        select * into it from public.po_items where id = (x ->> 'id')::uuid and po_id = o.id for update;
        if it.id is null then perform public._fail(format('Baris %s: item tidak ada pada PO ini.', n)); end if;
        if v_has_rn and (q <> it.qty or v_price <> it.unit_price or public._uom_pick(x ->> 'uom', it.uom) <> it.uom) then
          perform public._fail(format('PO %s sudah ada penerimaan barang; qty, harga, dan UOM %s tidak dapat diubah.', o.no, it.pn));
        end if;
        v_mtq := it.mt_qty;
        if q <> it.qty and it.mt_item_id is not null then
          select * into mi from public.mt_items where id = it.mt_item_id for update;
          select * into m from public.material_tickets where id = mi.mt_id;
          -- kembalikan bagian item ini, lalu hitung ulang seperti saat PO dibuat
          mi.qty_ordered := greatest(0, mi.qty_ordered - coalesce(it.mt_qty, it.qty));
          mi.moq_extra := mi.moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty));
          need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
          if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
          v_mtq := least(q, need); v_ex := q - v_mtq;
          if v_ex > mi.moq_extra then
            perform public._fail(format('Qty PO %s melebihi kebutuhan MT sebanyak %s: kelebihan (MOQ) wajib diajukan dan disetujui Maintenance Manager (disetujui: %s).',
              mi.pn, public._q(v_ex), public._q(mi.moq_extra)));
          end if;
          update public.mt_items set qty_ordered = mi.qty_ordered + v_mtq, moq_extra = mi.moq_extra - v_ex where id = mi.id;
        end if;
        update public.po_items set qty = q, unit_price = v_price, mt_qty = v_mtq, uom = public._uom_pick(x ->> 'uom', uom),
          condition = coalesce(nullif(btrim(x ->> 'condition'), ''), condition), lead_time = public._jtxt(x, 'lead_time', lead_time),
          remarks = public._jtxt(x, 'remarks', remarks), moq_note = case when it.mt_item_id is not null and q - coalesce(v_mtq, q) > 0 then v_moq else '' end,
          line_no = -n
        where id = it.id;
      else
        -- item baru dari MT Approved (seperti saat membuat PO)
        if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; tambah item lewat PO baru.', o.no)); end if;
        if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item baru harus dari Material Ticket.', n)); end if;
        select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
        if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
        select * into m from public.material_tickets where id = mi.mt_id;
        if m.stage <> 'Approved' or m.mt_kind = 'RO' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
        need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
        if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
        v_mtq := least(q, need);
        update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
        select * into mp from public.part_numbers where id = mi.part_number_id;
        -- MOQ & pengajuan ganti PN diperiksa trigger po_item_mt_guard
        insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
        values (o.id, -n, mp.id, mi.pn, mi.description, q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)), coalesce(nullif(btrim(x ->> 'condition'), ''), 'NEW'), coalesce(x ->> 'lead_time', ''), v_price,
          m.id, mi.id, o.vendor_id, o.vendor_name, v_mtq, case when q > need then v_moq else '' end, btrim(coalesce(x ->> 'remarks', '')));
      end if;
    end loop;
    update public.po_items set line_no = -line_no where po_id = o.id;
    -- Internal REF otomatis (nomor MT) bila tidak diisi
    if not (h ? 'internal_ref') then
      update public.purchase_orders set internal_ref = coalesce((select string_agg(distinct t.no, ', ') from public.po_items i join public.material_tickets t on t.id = i.mt_id where i.po_id = o.id), '') where id = o.id;
    end if;
  end if;

  -- ---------- bagian lain (validasi & audit masing-masing)
  if p ? 'currency' then perform public.doc_set_currency('po', o.id, p -> 'currency'); end if;
  if p ? 'print' then perform public.po_ro_set_print_fields('po', o.id, p -> 'print'); end if;
  if p ? 'extra' then perform public.po_ro_set_extra('po', o.id, p -> 'extra'); end if;
  if p ? 'exim' then perform public.exim_update('po', o.id, p -> 'exim'); end if;
  if p ? 'costs' then perform public.po_ro_set_costs('po', o.id, p -> 'costs'); end if;

  select * into o from public.purchase_orders where id = p_id;
  perform public._audit('Edit', 'po', o.id, o.no, null, null, null,
    jsonb_build_object('by', me.id, 'items', p_items is not null, 'changes', (select coalesce(jsonb_agg(jsonb_build_object('field', e.key, 'from', v_before -> e.key, 'to', e.value)), '[]'::jsonb)
      from jsonb_each(to_jsonb(o)) e where e.key in ('vendor_name', 'currency', 'reference', 'buyer', 'ship_via', 'method', 'terms', 'fob', 'comments', 'internal_ref', 'vat_rate', 'other_amount', 'shipping_cost', 'bank_fee', 'misc_charges')
        and (v_before -> e.key) is distinct from e.value)));
end $function$;
