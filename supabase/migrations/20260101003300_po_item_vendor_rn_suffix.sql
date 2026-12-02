-- 0033: keputusan lanjutan.
--  * Satu PO dapat berisi material dari beberapa vendor: vendor disimpan per item (po_items.vendor_id / vendor_name).
--    Item tanpa vendor memakai vendor utama; header PO bernama vendor tunggal atau "Multi vendor".
--  * Nomor RN: kode sumber di akhir, RN.0001/MM/YY/SS · /RO · /US (counter tidak berubah).
--  * Main work JO maksimal 1000 kata.
alter table public.po_items add column if not exists vendor_id uuid references public.vendors (id);
alter table public.po_items add column if not exists vendor_name text not null default '';
create index if not exists po_items_vendor_idx on public.po_items (vendor_id);
update public.po_items i set vendor_id = o.vendor_id, vendor_name = o.vendor_name from public.purchase_orders o where o.id = i.po_id and i.vendor_name = '';

create or replace function public.po_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}'; iv public.vendors; v_hdr text := btrim(coalesce(p ->> 'vendor_name', '')); v_iname text; names text[] := '{}';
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
  -- vendor dari Master Vendor (opsional untuk dokumen lama); vendor Deactive tidak dapat dipakai
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), v_hdr,
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0), coalesce(p ->> 'internal_note', ''), me.id)
  returning id into v_id;
  if vd.id is not null then update public.purchase_orders set vendor_id = vd.id where id = v_id; end if;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; m := null; iv := null;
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
      if q > need then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan pembelian yang belum dipesan (%s) pada MT %s.', mi.pn, public._q(q), public._q(greatest(need, 0)), m.no)); end if;
      update public.mt_items set qty_ordered = qty_ordered + q where id = mi.id;
      select * into mp from public.part_numbers where id = mi.part_number_id;
      if not (m.no = any (mts)) then mts := mts || m.no; end if;
    else
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    end if;
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, mp.uom,
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id,
      coalesce(iv.id, case when nullif(btrim(coalesce(x ->> 'vendor_name', '')), '') is null then vd.id end),
      coalesce(iv.name, nullif(btrim(coalesce(x ->> 'vendor_name', '')), ''), v_hdr));
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', v_hdr, 'vendors', to_jsonb(names)));
  return v_id;
end $$;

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
    then 'RN.' || public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/US'
    when 'RO' then 'RN.' || public._pad(public._next_no('RN-RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/RO'
    else 'RN.' || public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/SS' end;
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
  if cardinality(regexp_split_to_array(btrim(p ->> 'main_work'), '\s+')) > 1000 then perform public._fail('Main work maksimal 1000 kata.'); end if;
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
