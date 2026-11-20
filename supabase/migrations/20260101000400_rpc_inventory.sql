-- RPC Inventory: Material Ticket, PO, RO, Receiving Notice + inspeksi, saldo awal, Pick List, Material Return, Delivery Order.
-- Seluruh perubahan stok melewati _lot_move → selalu tercatat di stock_ledger dengan dokumen sumber.

-- ============================================ HELPER STOK =======================================================
create or replace function public._q(n numeric) returns text language sql immutable as $$ select trim_scale(n)::text $$;
create or replace function public._lot_new(p_pn uuid, p_status public.lot_status, p_doc_type text, p_doc_no text,
  p_sn text default '', p_batch text default '', p_condition text default 'NEW', p_expiry date default null,
  p_store text default '', p_rack text default '', p_rn_item uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  insert into public.stock_lots (part_number_id, sn, batch_lot, condition, expiry_date, store_location, rack, status, qty, source_doc_type, source_doc_no, rn_item_id)
  values (p_pn, coalesce(p_sn, ''), coalesce(p_batch, ''), coalesce(nullif(p_condition, ''), 'NEW'), p_expiry, coalesce(p_store, ''), coalesce(p_rack, ''), p_status, 0, p_doc_type, p_doc_no, p_rn_item)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public._lot_move(p_lot uuid, p_mv public.movement_type, p_qty numeric, p_status public.lot_status,
  p_doc_type text, p_doc_id uuid, p_doc_no text, p_line uuid default null, p_jo uuid default null, p_mt uuid default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare l public.stock_lots;
begin
  update public.stock_lots set qty = qty + p_qty, status = p_status, updated_at = now() where id = p_lot returning * into l;
  if l.id is null then perform public._fail('Lot stok tidak ditemukan.'); end if;
  insert into public.stock_ledger (part_number_id, lot_id, movement, qty, lot_status_after, lot_qty_after, doc_type, doc_id, doc_no, doc_line_id, jo_id, mt_id, note, created_by)
  values (l.part_number_id, l.id, p_mv, p_qty, l.status, l.qty, p_doc_type, p_doc_id, p_doc_no, p_line, p_jo, p_mt, coalesce(p_note, ''), auth.uid());
end $$;

-- Stok tersedia (eligible): status Available dan belum kedaluwarsa. Hold/Rejected/Expired tidak pernah dihitung.
create or replace function public.stock_available(p_pn uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0) from public.stock_lots
  where part_number_id = p_pn and status = 'Available' and (expiry_date is null or expiry_date >= current_date)
$$;

-- ============================================ MATERIAL TICKET (AT-011) ==========================================
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text;
begin
  if not (
    (v_src in ('SQ', 'RQ') and me.role = 'sales') or (v_src = 'PPIC_HANGAR' and me.role = 'ppic_hangar') or
    (v_src = 'PRODUCTION' and me.role = 'production') or (v_src = 'FLOATING' and me.role = 'store')
  ) then perform public._fail(format('Role %s tidak dapat menerbitkan MT sumber %s.', me.role, v_src)); end if;
  v_unit := upper(btrim(coalesce(p ->> 'unit_code', '')));
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2–5 huruf (contoh STR, PRD, BRK).'); end if;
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

-- Store memeriksa ketersediaan stok; hasil dicatat per item lalu MT diteruskan ke Maintenance Manager.
create or replace function public.mt_stock_check(p_id uuid, p_lines jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric;
  used jsonb := '{}'::jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Submitted' then perform public._fail(format('Stock check hanya untuk MT berstatus Submitted (saat ini %s).', m.stage)); end if;
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    sys := public.stock_available(i.part_number_id) - coalesce((used ->> i.part_number_id::text)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then perform public._fail(format('%s: qty tersedia (%s) melebihi stok eligible sistem (%s).', i.pn, public._q(v), public._q(greatest(sys, 0)))); end if;
    used := used || jsonb_build_object(i.part_number_id::text, coalesce((used ->> i.part_number_id::text)::numeric, 0) + v);
    update public.mt_items set qty_available = v where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $$;

create or replace function public.mt_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Pending Approval' then perform public._fail(format('MT tidak sedang menunggu approval (saat ini %s).', m.stage)); end if;
  if p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  if p_decision = 'Rejected' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
  update public.material_tickets set stage = p_decision::public.mt_stage, approved_by = me.id, approved_by_name = public._uname(me),
    approved_at = now(), approval_note = coalesce(p_note, ''), updated_at = now()
  where id = m.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'mt', m.id, m.no, 'Pending Approval', p_decision, null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.mt_cancel(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'ppic_hangar', 'production', 'store'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.requested_by <> me.id then perform public._fail('Hanya pemohon yang dapat membatalkan MT.'); end if;
  if m.stage not in ('Submitted', 'Pending Approval') then perform public._fail(format('MT berstatus %s tidak dapat dibatalkan.', m.stage)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.material_tickets set stage = 'Cancelled', approval_note = p_note, updated_at = now() where id = m.id;
  perform public._audit('Cancel', 'mt', m.id, m.no, m.stage::text, 'Cancelled', null, jsonb_build_object('note', p_note));
end $$;

-- Menutup MT yang masih bersaldo (sisa tidak lagi dibutuhkan). Tidak boleh bila masih ada pesanan PO yang belum diterima.
create or replace function public.mt_close(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store', 'maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail('Hanya MT Approved yang dapat ditutup.'); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penutupan wajib diisi.'); end if;
  if exists (select 1 from public.po_items pi join public.purchase_orders po on po.id = pi.po_id
             where pi.mt_id = m.id and po.status in ('Issued', 'Partially Received') and pi.qty_received < pi.qty) then
    perform public._fail('Masih ada item PO dari MT ini yang belum diterima.');
  end if;
  update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
  perform public._audit('Close', 'mt', m.id, m.no, 'Approved', 'Closed', null, jsonb_build_object('note', p_note, 'by_role', me.role));
end $$;

-- ============================================ PURCHASE ORDER (AT-069) ===========================================
create or replace function public.po_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}';
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 3) || '.' || to_char(current_date, 'MM.YYYY');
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

create or replace function public.po_update_note(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.purchase_orders;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  update public.purchase_orders set internal_note = coalesce(p_note, '') where id = o.id;
  perform public._audit('Update Internal Note', 'po', o.id, o.no, null, null, null, jsonb_build_object('from', o.internal_note, 'to', p_note, 'by', me.id));
end $$;

create or replace function public.po_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.purchase_orders;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.status <> 'Issued' then perform public._fail(format('PO berstatus %s tidak dapat dibatalkan.', o.status)); end if;
  if exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id) then
    perform public._fail('PO sudah memiliki Receiving Notice dan tidak dapat dibatalkan.');
  end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.mt_items mi set qty_ordered = mi.qty_ordered - i.qty from public.po_items i where i.po_id = o.id and i.mt_item_id = mi.id;
  update public.purchase_orders set status = 'Cancelled', cancel_reason = p_reason where id = o.id;
  perform public._audit('Cancel', 'po', o.id, o.no, 'Issued', 'Cancelled', null, jsonb_build_object('reason', p_reason, 'by', me.id));
end $$;

-- ============================================ REPAIR ORDER (AT-TBA) =============================================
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
  v_no := 'RO.' || public._pad(public._next_no('RO:' || to_char(current_date, 'YYYY')), 3) || '.' || to_char(current_date, 'MM.YYYY');
  insert into public.repair_orders (no, reference, vendor_name, vendor_lines, bill_lines, ship_lines, buyer, ship_via, method, terms, fob, scope, comments,
    discount, vat_rate, us_component_id, jo_id, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(array(select jsonb_array_elements_text(p -> 'bill_lines')), '{}'),
    coalesce(array(select jsonb_array_elements_text(p -> 'ship_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'scope', ''),
    coalesce(array(select jsonb_array_elements_text(p -> 'comments')), '{}'), coalesce((p ->> 'discount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    c.id, c.jo_id, me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then
      perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n));
    end if;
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

-- ============================================ RECEIVING NOTICE (AT-008R1) =======================================
create or replace function public.rn_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_src public.rn_source := (p ->> 'source')::public.rn_source;
  o public.purchase_orders; r public.repair_orders; cu public.customers; x jsonb; pi public.po_items; ri public.ro_items;
  n integer := 0; v_id uuid; v_no text; v_item uuid; outst numeric; tot numeric; v_supplier text; docs jsonb; v_docs text[];
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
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
    then public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/RN/US'
    else public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/RN/SS' end;
  insert into public.receiving_notices (no, source, po_id, ro_id, customer_id, supplier, your_ref, your_ref_date, our_ref, our_ref_date, missing_items,
    docs_received, nonconformity, suggestion, status, received_by, received_by_name)
  values (v_no, v_src, o.id, r.id, cu.id, v_supplier, coalesce(p ->> 'your_ref', ''), (p ->> 'your_ref_date')::date,
    coalesce(p ->> 'our_ref', coalesce(o.no, r.no, '')), coalesce((p ->> 'our_ref_date')::date, o.po_date, r.ro_date),
    coalesce(p -> 'missing_items', '[]'::jsonb),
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
      if btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '' then perform public._fail(format('Baris %s: PN dan Description komponen wajib diisi.', n)); end if;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, inspection_status)
      values (v_id, n, nullif(x ->> 'part_number_id', '')::uuid, btrim(x ->> 'pn'), btrim(x ->> 'description'), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, coalesce(nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'conform')::boolean, true), 'N/A')
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, btrim(x ->> 'description'), btrim(x ->> 'pn'), coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, case when v_src = 'US' then 'Recorded' else 'Pending Inspection' end,
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

create or replace function public._rn_refresh(p_rn uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.receiving_notices set status = case
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Pending') then 'Pending Inspection'
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Hold') then 'Hold'
      else 'Completed' end
  where id = p_rn and source <> 'US';
end $$;

-- Inspeksi per item. Pending → Accepted/Hold/Rejected; Hold → Accepted/Rejected (satu kali). Hasil final tidak dapat diproses ulang.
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
  if rn.source = 'US' then perform public._fail('Penerimaan US Component tidak melalui keputusan stok.'); end if;
  if p_decision not in ('Accepted', 'Hold', 'Rejected') then perform public._fail('Keputusan inspeksi tidak valid.'); end if;
  prev := it.inspection_status;
  if not (prev = 'Pending' or (prev = 'Hold' and p_decision <> 'Hold')) then
    perform public._fail(format('Item %s sudah diproses (%s) — tidak dapat diinspeksi ulang.', it.pn, prev));
  end if;
  if p_decision <> 'Accepted' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk keputusan Hold / Rejected.'); end if;
  if p_decision = 'Accepted' and it.expiry_date is not null and it.expiry_date < current_date then
    perform public._fail(format('Item %s sudah kedaluwarsa (%s) dan tidak dapat diterima sebagai stok tersedia.', it.pn, it.expiry_date));
  end if;

  if rn.source = 'PO' then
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

-- ============================================ SALDO AWAL / STOCK OPNAME =========================================
create or replace function public.stock_opening_create(p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); x jsonb; mp public.part_numbers; v_id uuid; v_no text; lot uuid; n integer := 0; st public.lot_status;
begin
  if btrim(coalesce(p ->> 'reference', '')) = '' then perform public._fail('Referensi stock opname / saldo awal wajib diisi.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu baris stok.'); end if;
  v_no := 'SO-' || public._pad(public._next_no('SO:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY');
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

-- ============================================ PICK LIST (AT-074) ================================================
create or replace function public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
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

  v_no := 'PL-' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', m.id, m.jo_id, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), public._uname(me), 'Issued', coalesce(p ->> 'note', ''), me.id)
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

create or replace function public.pl_return_create(p_issue_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('production', 'ppic_hangar');
  iss public.pick_lists; x jsonb; it public.pick_list_items; v_id uuid; v_no text; n integer := 0; q numeric; maxq numeric;
begin
  select * into iss from public.pick_lists where id = p_issue_id for update;
  if iss.id is null or iss.kind <> 'ISSUE' then perform public._fail('Pick List asal (Issue) tidak ditemukan.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item return dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'ref_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Return.'); end if;
  v_no := 'PL-' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '-R';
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

create or replace function public.pl_return_verify(p_id uuid, p_condition text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  rt public.pick_lists; it record; lot uuid; src public.stock_lots;
begin
  select * into rt from public.pick_lists where id = p_id for update;
  if rt.id is null or rt.kind <> 'RETURN' then perform public._fail('Dokumen return tidak ditemukan.'); end if;
  if rt.status <> 'Pending Verification' then perform public._fail(format('Return %s sudah diverifikasi — tidak dapat menambah stok lagi.', rt.no)); end if;
  if p_condition not in ('Available', 'Hold') then perform public._fail('Kondisi verifikasi harus Available atau Hold.'); end if;
  if p_condition = 'Hold' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib bila material return di-Hold.'); end if;
  for it in select * from public.pick_list_items where pick_list_id = rt.id order by line_no loop
    lot := null; src := null;
    select s.* into src from public.stock_ledger g join public.stock_lots s on s.id = g.lot_id
    where g.doc_line_id = it.ref_item_id and g.movement = 'ISSUE' order by g.id desc limit 1;
    if p_condition = 'Available' and src.id is not null and src.status = 'Available' and (src.expiry_date is null or src.expiry_date >= current_date) then
      lot := src.id;
    else
      lot := public._lot_new(it.part_number_id, p_condition::public.lot_status, 'PL', rt.no, src.sn, src.batch_lot, src.condition, src.expiry_date,
        src.store_location, case when p_condition = 'Hold' then 'HOLD' else src.rack end);
    end if;
    perform public._lot_move(lot, case when p_condition = 'Available' then 'RETURN' else 'RETURN_HOLD' end::public.movement_type, it.qty,
      p_condition::public.lot_status, 'pl', rt.id, rt.no, it.id, rt.jo_id, rt.mt_id, coalesce(nullif(p_note, ''), 'Material return diverifikasi'));
    update public.mt_items set qty_returned = qty_returned + it.qty where id = it.mt_item_id;
  end loop;
  update public.pick_lists set status = 'Verified', verified_condition = p_condition, verified_by = me.id, verified_at = now(),
    on_duty_name = public._uname(me), received_by_name = public._uname(me) where id = rt.id;
  perform public._audit('Verify Return', 'pl', rt.id, rt.no, 'Pending Verification', 'Verified – ' || p_condition, null, jsonb_build_object('note', p_note));
end $$;

-- ============================================ DELIVERY ORDER (AT-031) ===========================================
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
    if c.release_docs_at is null then perform public._fail('Dokumen release belum diverifikasi Engineering.'); end if;
    if c.release_auth_at is null then perform public._fail('Release belum diotorisasi Maintenance Manager.'); end if;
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
