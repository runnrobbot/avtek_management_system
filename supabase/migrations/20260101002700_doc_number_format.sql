-- 0027: format nomor dokumen (ditetapkan Maintenance Manager).
--  * Kode dokumen di depan, nomor urut 4 digit, pemisah garis miring: <KODE>.0001/MM/YY.
--    MT.<SERI>.0001/MM/YY (seri: SUP = stok/Store, BRK/PRP/... = unit repair Produksi)
--    PO.0001/MM/YY · RO.0001/MM/YY · RN.SS / RN.RO / RN.US.0001/MM/YY · DO.0001/MM/YY
--    PL.0001/MM/YY (return: PL.R.0001/MM/YY) · PDR.0001/MM/YY · SO.0001/MM/YY · JO.<jenis>.0001/DD/MM/YY
--  * Counter tidak berubah (urutan tetap berlanjut, reset tiap tahun). RQ/SQ mengikuti nomor Sales yang sudah ada.
--  * Dokumen yang sudah terbit tidak diubah nomornya.

-- mt_create: dari 20260101002400_demo_readiness.sql
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  if not (
    (v_src in ('SQ', 'RQ', 'PPIC_WORKSHOP') and me.role = 'ppic_workshop') or (v_src in ('SQ', 'RQ', 'PPIC_HANGAR') and me.role = 'ppic_hangar') or
    (v_src = 'PRODUCTION' and me.role = 'production') or (v_src in ('FLOATING', 'SQ') and me.role = 'store')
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

  v_no := 'MT.' || v_unit || '.' || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.material_tickets (no, source, unit_code, quotation_id, jo_id, priority, ecd, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_src, v_unit, q.id, j.id, coalesce(nullif(p ->> 'priority', ''), 'Normal'), (p ->> 'ecd')::date,
    coalesce(j.pn, ''), coalesce(j.sn, ''), coalesce(p ->> 'note', ''), me.id, public._uname(me))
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

-- po_create: dari 20260101000400_rpc_inventory.sql
create or replace function public.po_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}';
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0), coalesce(p ->> 'internal_note', ''), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; m := null;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      select * into m from public.material_tickets where id = mi.mt_id;
      if m.stage <> 'Approved' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
      need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
      if q > need then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan pembelian yang belum dipesan (%s) pada MT %s.', mi.pn, public._q(q), public._q(greatest(need, 0)), m.no)); end if;
      update public.mt_items set qty_ordered = qty_ordered + q where id = mi.id;
      select * into mp from public.part_numbers where id = mi.part_number_id;
      if not (m.no = any (mts)) then mts := mts || m.no; end if;
    else
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    end if;
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, mp.uom,
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id);
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name'));
  return v_id;
end $$;

-- ro_create: dari 20260101002400_demo_readiness.sql
create or replace function public.ro_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  c public.us_components; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text;
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RO minimal berisi satu item.'); end if;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Komponen berstatus %s tidak dapat dibuatkan RO.', c.status)); end if;
    if exists (select 1 from public.repair_orders where us_component_id = c.id and status in ('Issued', 'Partially Received')) then
      perform public._fail('Komponen ini masih memiliki RO aktif.');
    end if;
  end if;
  v_no := 'RO.' || public._pad(public._next_no('RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.repair_orders (no, reference, vendor_name, vendor_lines, bill_lines, ship_lines, buyer, ship_via, method, terms, fob, scope, comments,
    discount, vat_rate, us_component_id, jo_id, eo_no, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(array(select jsonb_array_elements_text(p -> 'bill_lines')), '{}'),
    coalesce(array(select jsonb_array_elements_text(p -> 'ship_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'scope', ''),
    coalesce(array(select jsonb_array_elements_text(p -> 'comments')), '{}'), coalesce((p ->> 'discount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    c.id, c.jo_id, btrim(coalesce(p ->> 'eo_no', '')), me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null then perform public._fail(format('Baris %s: Part Number wajib dipilih dari Master Part Number.', n)); end if;
    if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.ro_items (ro_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks, unit_price)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''), coalesce((x ->> 'unit_price')::numeric, 0));
  end loop;
  if c.id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Di vendor (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'ro', v_id, v_no, null, 'Issued', c.pn, jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name'));
  return v_id;
end $$;

-- rn_create: dari 20260101002400_demo_readiness.sql
create or replace function public.rn_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_src public.rn_source := (p ->> 'source')::public.rn_source;
  o public.purchase_orders; r public.repair_orders; cu public.customers; x jsonb; pi public.po_items; ri public.ro_items;
  mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_item uuid; outst numeric; tot numeric; v_supplier text; docs jsonb; v_docs text[];
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  perform public._rn_missing(p -> 'missing_items');   -- validasi Missing Item lebih dulu
  docs := coalesce(p -> 'docs_received', '{}'::jsonb);
  if v_src = 'PO' then
    select * into o from public.purchase_orders where id = (p ->> 'po_id')::uuid for update;
    if o.id is null then perform public._fail('PO terkait wajib dipilih.'); end if;
    if o.status in ('Cancelled', 'Received') then perform public._fail(format('PO %s berstatus %s.', o.no, o.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), o.vendor_name);
    -- total per baris PO dihitung dulu (beberapa baris RN dapat merujuk baris PO yang sama)
    for x in select jsonb_build_object('po_item_id', e ->> 'po_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'po_item_id' loop
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid and po_id = o.id for update;
      if pi.id is null then perform public._fail('Item tidak ada pada PO terpilih.'); end if;
      select pi.qty - coalesce(sum(qty), 0) into outst from public.rn_items where po_item_id = pi.id and inspection_status <> 'Rejected';
      tot := (x ->> 'qty')::numeric;
      if tot > outst then perform public._fail(format('Total qty %s untuk %s melebihi outstanding PO (%s) setelah memperhitungkan penerimaan sebelumnya dan barang yang masih diinspeksi/Hold.', public._q(tot), pi.pn, public._q(outst))); end if;
    end loop;
  elsif v_src = 'RO' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid for update;
    if r.id is null then perform public._fail('RO terkait wajib dipilih.'); end if;
    if r.status in ('Cancelled', 'Received') then perform public._fail(format('RO %s berstatus %s.', r.no, r.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), r.vendor_name);
    for x in select jsonb_build_object('ro_item_id', e ->> 'ro_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'ro_item_id' loop
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid and ro_id = r.id for update;
      if ri.id is null then perform public._fail('Item tidak ada pada RO terpilih.'); end if;
      select ri.qty - coalesce(sum(qty), 0) into outst from public.rn_items where ro_item_id = ri.id and inspection_status <> 'Rejected';
      if (x ->> 'qty')::numeric > outst then perform public._fail(format('Qty %s melebihi sisa RO (%s).', ri.pn, public._q(outst))); end if;
    end loop;
  else
    select * into cu from public.customers where id = (p ->> 'customer_id')::uuid;
    if cu.id is null then perform public._fail('Customer pemilik komponen wajib dipilih dari Master Customer.'); end if;
    v_supplier := cu.name;
    v_docs := array_remove(array[
      case when (docs ->> 'po')::boolean then 'PO/RO/WO' end, case when (docs ->> 'dn')::boolean then 'Delivery Note' end,
      case when (docs ->> 'tag')::boolean then 'Unserviceable Tag' end, case when (docs ->> 'other')::boolean then 'Other' end], null);
  end if;

  v_no := case v_src when 'US'
    then 'RN.US.' || public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY')
    when 'RO' then 'RN.RO.' || public._pad(public._next_no('RN-RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY')
    else 'RN.SS.' || public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') end;
  insert into public.receiving_notices (no, source, po_id, ro_id, customer_id, supplier, your_ref, your_ref_date, our_ref, our_ref_date, missing_items,
    docs_received, nonconformity, suggestion, status, received_by, received_by_name)
  values (v_no, v_src, o.id, r.id, cu.id, v_supplier, coalesce(p ->> 'your_ref', ''), (p ->> 'your_ref_date')::date,
    coalesce(p ->> 'our_ref', coalesce(o.no, r.no, '')), coalesce((p ->> 'our_ref_date')::date, o.po_date, r.ro_date),
    public._rn_missing(p -> 'missing_items'),
    jsonb_build_object('po', coalesce((docs ->> 'po')::boolean, false), 'dn', coalesce((docs ->> 'dn')::boolean, false),
      'tag', coalesce((docs ->> 'tag')::boolean, false), 'other', coalesce((docs ->> 'other')::boolean, false)),
    coalesce(p ->> 'nonconformity', ''), coalesce(p ->> 'suggestion', ''), case when v_src = 'US' then 'Recorded' else 'Pending Inspection' end,
    me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; pi := null; ri := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_src = 'PO' then
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, po_item_id, batch_lot, condition, shelf_life, expiry_date)
      values (v_id, n, pi.part_number_id, pi.pn, pi.description, coalesce(x ->> 'sn', ''), (x ->> 'qty')::numeric, pi.uom, coalesce((x ->> 'conform')::boolean, true),
        pi.id, coalesce(x ->> 'batch_lot', ''), coalesce(nullif(x ->> 'condition', ''), pi.condition), coalesce(x ->> 'shelf_life', ''), (x ->> 'expiry_date')::date);
    elsif v_src = 'RO' then
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, ro_item_id)
      values (v_id, n, ri.part_number_id, ri.pn, ri.description, coalesce(nullif(x ->> 'sn', ''), ri.sn), (x ->> 'qty')::numeric, ri.uom, coalesce((x ->> 'conform')::boolean, true), ri.id);
    else
      mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if mp.id is null then perform public._fail(format('Baris %s: Part Number komponen wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, inspection_status)
      values (v_id, n, mp.id, mp.pn, mp.description, coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, mp.uom, coalesce((x ->> 'conform')::boolean, true), 'N/A')
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, mp.description, mp.pn, coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, case when v_src = 'US' then 'Recorded' else 'Pending Inspection' end,
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

-- stock_opening_create: dari 20260101000400_rpc_inventory.sql
create or replace function public.stock_opening_create(p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); x jsonb; mp public.part_numbers; v_id uuid; v_no text; lot uuid; n integer := 0; st public.lot_status;
begin
  if btrim(coalesce(p ->> 'reference', '')) = '' then perform public._fail('Referensi stock opname / saldo awal wajib diisi.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu baris stok.'); end if;
  v_no := 'SO.' || public._pad(public._next_no('SO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.stock_openings (no, so_date, reference, note, created_by)
  values (v_no, coalesce((p ->> 'so_date')::date, current_date), btrim(p ->> 'reference'), coalesce(p ->> 'note', ''), me.id) returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail(format('Baris %s: PN wajib dari Master Part Number.', n)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    st := coalesce(nullif(x ->> 'status', ''), 'Available')::public.lot_status;
    if st = 'Rejected' then perform public._fail('Saldo awal hanya untuk status Available atau Hold.'); end if;
    lot := public._lot_new(mp.id, st, 'SO', v_no, x ->> 'sn', x ->> 'batch_lot', x ->> 'condition', (x ->> 'expiry_date')::date, x ->> 'store_location', x ->> 'rack');
    perform public._lot_move(lot, 'OPENING', (x ->> 'qty')::numeric, st, 'so', v_id, v_no, null, null, null, btrim(p ->> 'reference'));
  end loop;
  perform public._audit('Create', 'so', v_id, v_no, null, 'Posted', btrim(p ->> 'reference'), jsonb_build_object('lines', n));
  return v_id;
end $$;

-- pl_issue: dari 20260101000900_quotation_fields_picklist_roles.sql
create or replace function public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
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
    -- FEFO: lot dengan expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
    left_q := q;
    for l in select id, qty from public.stock_lots
             where part_number_id = mi.part_number_id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mi.pn, public._q(q), public._q(q - left_q))); end if;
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
end $$;

-- pl_return_create: dari 20260101000900_quotation_fields_picklist_roles.sql
create or replace function public.pl_return_create(p_issue_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('production', 'store');
  iss public.pick_lists; x jsonb; it public.pick_list_items; v_id uuid; v_no text; n integer := 0; q numeric; maxq numeric;
begin
  select * into iss from public.pick_lists where id = p_issue_id for update;
  if iss.id is null or iss.kind <> 'ISSUE' then perform public._fail('Pick List asal (Issue) tidak ditemukan.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item return dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'ref_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Return.'); end if;
  v_no := 'PL.R.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, ref_issue_id, name, wo, return_at, categories, received_by_name, status, note, created_by)
  values (v_no, 'RETURN', iss.mt_id, iss.jo_id, iss.id, coalesce(nullif(btrim(p ->> 'name'), ''), public._uname(me)), iss.wo,
    coalesce(nullif(p ->> 'return_at', ''), to_char(now(), 'HH24:MI')), iss.categories, '', 'Pending Verification', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into it from public.pick_list_items where id = (x ->> 'ref_item_id')::uuid and pick_list_id = iss.id for update;
    if it.id is null then perform public._fail('Item Pick List asal tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty return %s harus lebih dari 0.', it.pn)); end if;
    select it.qty - coalesce(sum(r.qty), 0) into maxq from public.pick_list_items r where r.ref_item_id = it.id;
    if q > maxq then perform public._fail(format('Qty return %s (%s) melebihi yang dapat dikembalikan (%s).', it.pn, public._q(q), public._q(maxq))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, ref_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, it.mt_item_id, it.id, it.part_number_id, it.pn, it.description, q, it.uom, coalesce(nullif(x ->> 'remarks', ''), 'Kelebihan material'));
  end loop;
  perform public._audit('Create Return', 'pl', v_id, v_no, null, 'Pending Verification', iss.no, jsonb_build_object('items', n));
  return v_id;
end $$;

-- do_create: dari 20260101002500_jo_rn_do_ro.sql
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_kind text := p ->> 'kind'; c public.us_components; r public.repair_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
begin
  if v_kind not in ('Material', 'US Component') then perform public._fail('Jenis DO tidak valid.'); end if;
  -- DO ke vendor untuk RO: tujuan, Our Ref, dan item diambil dari RO bila tidak diisi.
  if coalesce(p ->> 'ro_id', '') <> '' then
    if v_kind <> 'Material' then perform public._fail('DO US Component tidak dapat merujuk RO.'); end if;
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
  end if;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end);
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Deliver To wajib diisi.'); end if;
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
  elsif r.id is null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    perform public._fail('DO minimal berisi satu item.');
  end if;
  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id)
  values (v_no, v_kind, btrim(v_to), coalesce(p ->> 'your_ref', c.customer_wo, ''), coalesce(nullif(p ->> 'our_ref', ''), r.no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id)
  returning id into v_id;
  if c.id is not null and (p_items is null or jsonb_array_length(p_items) = 0) then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'EA', 'SVC');
    n := 1;
  elsif r.id is not null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    select v_id, ri.line_no, ri.part_number_id, ri.pn, ri.description, ri.sn, ri.qty, ri.uom, coalesce(nullif(ri.remarks, ''), 'Untuk ' || r.no) from public.ro_items ri where ri.ro_id = r.id order by ri.line_no;
    get diagnostics n = row_count;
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
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, p ->> 'our_ref'), jsonb_build_object('items', n, 'kind', v_kind, 'ro', r.no));
  return v_id;
end $$;

-- pdr_save: dari 20260101002400_demo_readiness.sql
create or replace function public.pdr_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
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
    v_no := 'PDR.' || public._pad(public._next_no('PDR:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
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

-- jo_create: dari 20260101002500_jo_rn_do_ro.sql
create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; cu public.customers; rn public.receiving_notices;
  v_id uuid; v_no text; v_cust text; v_type text := upper(btrim(coalesce(p ->> 'jo_type', ''))); v_date date := coalesce(nullif(p ->> 'jo_date', '')::date, current_date);
begin
  -- nomor otomatis: JO.<jenis>.nnnn/DD/MM/YY, urut per jenis dan per tahun
  if v_type not in ('CS', 'MC', 'CN', 'INT') then perform public._fail('Jenis JO wajib dipilih (Civil Caplist, Militer Caplist/No Cap, Civil No Cap, atau Internal).'); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if (p ->> 'ecd') is null then perform public._fail('ECD wajib diisi.'); end if;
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
  if me.role = 'ppic_hangar' and rn.id is null then perform public._fail('JO Hangar wajib merujuk RN saat pesawat/komponen masuk hangar.'); end if;
  -- JO Workshop juga wajib RN (dikonfirmasi), kecuali JO Internal yang tidak berasal dari barang customer.
  if v_type <> 'INT' and rn.id is null then perform public._fail('JO wajib merujuk RN saat komponen customer diterima (RN US). Hanya JO Internal yang boleh tanpa RN.'); end if;
  if q.id is null and c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: RQ → US Component → pilihan langsung dari Master Customer
  if q.id is null and c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa RQ dan tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(q.customer_snapshot ->> 'name', c.customer_name, cu.name);
  v_no := 'JO.' || v_type || '.' || public._pad(public._next_no('JO-' || v_type || ':' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'DD/MM/YY');
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id)
  values (v_no, v_date, (p ->> 'ecd')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(q.civ_mil, c.civ_mil, cu.category) end,
    case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end::public.shop_line, coalesce(p ->> 'wo', ''), me.id, v_type, rn.id)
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
