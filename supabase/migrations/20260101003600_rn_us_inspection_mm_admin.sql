-- 0036
-- 1) Receiving Notice barang customer (US) juga melalui inspeksi Store / Material Inspector (Accepted / Hold / Rejected),
--    sehingga PDR dapat dibuat untuk item US yang bermasalah. Tidak ada pergerakan stok untuk barang customer.
--    RN US lama (status Recorded, item N/A) tidak diubah.
-- 2) Maintenance Manager berakses penuh (admin): lolos semua pemeriksaan role pada RPC dan dapat mengelola master data.
alter table public.us_components
  add column if not exists location text not null default '',
  add column if not exists location_rack text not null default '';

-- Maintenance Manager = admin: _require selalu mengizinkan MM (akun tetap wajib aktif)
create or replace function public._require(variadic r public.app_role[]) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or not p.active or p.role is null then
    raise exception 'Akun belum aktif atau belum memiliki role.' using errcode = '42501';
  end if;
  if not (p.role = any (r) or p.role = 'maintenance_manager') then
    raise exception 'Akses ditolak: role % tidak berwenang untuk aksi ini.', p.role using errcode = '42501';
  end if;
  return p;
end $$;
-- Master Part Number: Engineering dan Maintenance Manager
drop policy if exists part_numbers_insert on public.part_numbers;
drop policy if exists part_numbers_update on public.part_numbers;
create policy part_numbers_insert on public.part_numbers for insert to authenticated with check (public.has_role('engineering', 'maintenance_manager'));
create policy part_numbers_update on public.part_numbers for update to authenticated using (public.has_role('engineering', 'maintenance_manager')) with check (public.has_role('engineering', 'maintenance_manager'));

create or replace function public._rn_refresh(p_rn uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.receiving_notices set status = case
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Pending') then 'Pending Inspection'
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Hold') then 'Hold'
      else 'Completed' end
  where id = p_rn;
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
    coalesce(p ->> 'nonconformity', ''), coalesce(p ->> 'suggestion', ''), 'Pending Inspection',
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
        (x ->> 'qty')::numeric, mp.uom, coalesce((x ->> 'conform')::boolean, true), 'Pending')
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, mp.description, mp.pn, coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, 'Pending Inspection',
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

create or replace function public.rn_inspect(p_item_id uuid, p_decision public.inspection_status, p_note text default '',
  p_store text default '', p_rack text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  it public.rn_items; rn public.receiving_notices; pi public.po_items; ri public.ro_items; lot uuid; prev public.inspection_status;
begin
  select * into it from public.rn_items where id = p_item_id for update;
  if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
  select * into rn from public.receiving_notices where id = it.rn_id for update;
  if p_decision not in ('Accepted', 'Hold', 'Rejected') then perform public._fail('Keputusan inspeksi tidak valid.'); end if;
  prev := it.inspection_status;
  if not (prev = 'Pending' or (prev = 'Hold' and p_decision <> 'Hold')) then
    perform public._fail(format('Item %s sudah diproses (%s) — tidak dapat diinspeksi ulang.', it.pn, prev));
  end if;
  if p_decision <> 'Accepted' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk keputusan Hold / Rejected.'); end if;
  if p_decision = 'Accepted' and rn.source <> 'US' and it.expiry_date is not null and it.expiry_date < current_date then
    perform public._fail(format('Item %s sudah kedaluwarsa (%s) dan tidak dapat diterima sebagai stok tersedia.', it.pn, it.expiry_date));
  end if;

  if rn.source = 'US' then
    -- barang/pesawat customer: hasil inspeksi Store dicatat pada US Component; TIDAK menambah stok AVTEK
    update public.us_components set
      stage_note = case p_decision when 'Accepted' then 'Lolos inspeksi penerimaan (' || rn.no || ')'
        when 'Hold' then 'Hold inspeksi penerimaan: ' || btrim(p_note) else 'Ditolak inspeksi penerimaan: ' || btrim(p_note) end,
      location = coalesce(nullif(p_store, ''), location), location_rack = coalesce(nullif(p_rack, ''), location_rack), updated_at = now()
    where rn_item_id = it.id;
  elsif rn.source = 'PO' then
    select * into pi from public.po_items where id = it.po_item_id for update;
    select id into lot from public.stock_lots where rn_item_id = it.id;        -- lot Hold dari keputusan sebelumnya
    if p_decision = 'Accepted' then
      if lot is null then
        lot := public._lot_new(it.part_number_id, 'Available', 'RN', rn.no, it.sn, it.batch_lot, it.condition, it.expiry_date, p_store, p_rack, it.id);
        perform public._lot_move(lot, 'RECEIPT', it.qty, 'Available', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, 'Accepted setelah Material Inspection');
      else
        update public.stock_lots set store_location = coalesce(nullif(p_store, ''), store_location), rack = coalesce(nullif(p_rack, ''), rack) where id = lot;
        perform public._lot_move(lot, 'HOLD_RELEASE', 0, 'Available', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, coalesce(nullif(p_note, ''), 'Hold dilepas: Accepted'));
      end if;
      update public.po_items set qty_received = qty_received + it.qty where id = pi.id;
      if pi.mt_item_id is not null then update public.mt_items set qty_received = qty_received + it.qty where id = pi.mt_item_id; end if;
    elsif p_decision = 'Hold' then
      lot := public._lot_new(it.part_number_id, 'Hold', 'RN', rn.no, it.sn, it.batch_lot, it.condition, it.expiry_date, p_store, coalesce(nullif(p_rack, ''), 'HOLD'), it.id);
      perform public._lot_move(lot, 'RECEIPT_HOLD', it.qty, 'Hold', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, p_note);
    elsif lot is not null then   -- Hold → Rejected: barang keluar dari lot Hold
      perform public._lot_move(lot, 'REJECT', -it.qty, 'Rejected', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, p_note);
    end if;
    update public.purchase_orders set status = case
        when not exists (select 1 from public.po_items where po_id = pi.po_id and qty_received < qty) then 'Received'
        when exists (select 1 from public.po_items where po_id = pi.po_id and qty_received > 0) then 'Partially Received'
        else 'Issued' end
    where id = pi.po_id;
  else
    -- RO: komponen yang kembali dari vendor bukan stok AVTEK; hanya status RO & komponen yang diperbarui.
    select * into ri from public.ro_items where id = it.ro_item_id for update;
    if p_decision = 'Accepted' then
      update public.ro_items set qty_received = qty_received + it.qty where id = ri.id;
      update public.repair_orders set status = case
          when not exists (select 1 from public.ro_items where ro_id = ri.ro_id and qty_received < qty) then 'Received' else 'Partially Received' end
      where id = ri.ro_id;
      update public.us_components set status = 'WIP', stage_note = 'Kembali dari vendor (' || rn.no || ') — proses lanjutan', updated_at = now()
      where id = (select us_component_id from public.repair_orders where id = ri.ro_id) and status = 'At Vendor'
        and (select status from public.repair_orders where id = ri.ro_id) = 'Received';
    end if;
  end if;

  update public.rn_items set inspection_status = p_decision, inspection_note = coalesce(p_note, ''), inspected_by = me.id, inspected_at = now(),
    hold_decided = (prev = 'Hold') where id = it.id;
  perform public._rn_refresh(rn.id);
  perform public._audit('Inspection', 'rn', rn.id, rn.no, prev::text, p_decision::text, it.pn, jsonb_build_object('line', it.line_no, 'qty', it.qty, 'note', p_note));
end $$;

create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  if not (
    me.role = 'maintenance_manager' or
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

  v_no := 'MT.' || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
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
