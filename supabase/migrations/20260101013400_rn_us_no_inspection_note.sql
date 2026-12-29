-- 0134 (Firman, 29 Des): catatan inspeksi dihapus dari RN US Component.
--   Hold / Reject pada RN US tidak lagi mewajibkan catatan; RN PO dan RN RO tetap wajib.
-- Catatan yang sudah tersimpan tidak dihapus. Jalankan setelah 0133. Aman dijalankan ulang.

-- rn_inspect: dari 0063, hanya kewajiban catatan dan teks stage_note RN US yang berubah
create or replace function public.rn_inspect(p_item_id uuid, p_decision public.inspection_status, p_note text default '',
  p_store text default '', p_rack text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  it public.rn_items; rn public.receiving_notices; pi public.po_items; ri public.ro_items; ro public.repair_orders; mi public.mt_items;
  lot uuid; prev public.inspection_status; v_out numeric; v_in numeric;
begin
  select * into it from public.rn_items where id = p_item_id for update;
  if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
  select * into rn from public.receiving_notices where id = it.rn_id for update;
  if p_decision not in ('Accepted', 'Hold', 'Rejected') then perform public._fail('Keputusan inspeksi tidak valid.'); end if;
  prev := it.inspection_status;
  if not (prev = 'Pending' or (prev = 'Hold' and p_decision <> 'Hold')) then
    perform public._fail(format('Item %s sudah diproses (%s) — tidak dapat diinspeksi ulang.', it.pn, prev));
  end if;
  if rn.source <> 'US' and p_decision <> 'Accepted' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk keputusan Hold / Rejected.'); end if;
  if p_decision = 'Accepted' and rn.source <> 'US' and it.expiry_date is not null and it.expiry_date < current_date then
    perform public._fail(format('Item %s sudah kedaluwarsa (%s) dan tidak dapat diterima sebagai stok tersedia.', it.pn, it.expiry_date));
  end if;

  if rn.source = 'US' then
    -- barang/pesawat customer: hasil inspeksi Store dicatat pada US Component; TIDAK menambah stok AVTEK
    update public.us_components set
      stage_note = case p_decision when 'Accepted' then 'Lolos inspeksi penerimaan (' || rn.no || ')'
        when 'Hold' then 'Hold inspeksi penerimaan' else 'Ditolak inspeksi penerimaan' end
        || case when p_decision <> 'Accepted' and btrim(coalesce(p_note, '')) <> '' then ': ' || btrim(p_note) else '' end,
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
    select * into ri from public.ro_items where id = it.ro_item_id for update;
    select * into ro from public.repair_orders where id = ri.ro_id;
    if p_decision = 'Accepted' then
      update public.ro_items set qty_received = qty_received + it.qty where id = ri.id;
      if ri.mt_item_id is not null then
        update public.mt_items set qty_received = least(qty_request, qty_received + it.qty) where id = ri.mt_item_id returning * into mi;
      end if;
      -- Barang milik AVTEK (RO tanpa US Component) kembali ke stok, maks. sebanyak yang keluar dari stok lewat DO untuk RO ini.
      if ro.us_component_id is null and it.part_number_id is not null then
        v_out := coalesce((select -sum(g.qty) from public.stock_ledger g join public.delivery_orders d on d.id = g.doc_id
                           where g.doc_type = 'do' and g.movement = 'DELIVERY' and d.ro_id = ro.id and g.part_number_id = it.part_number_id), 0)
               - coalesce((select sum(g.qty) from public.stock_ledger g join public.rn_items x on x.id = g.doc_line_id join public.ro_items y on y.id = x.ro_item_id
                           where g.doc_type = 'rn' and g.movement = 'RECEIPT' and y.ro_id = ro.id and g.part_number_id = it.part_number_id), 0);
        v_in := least(it.qty, greatest(v_out, 0));
        if v_in > 0 then
          lot := public._lot_new(it.part_number_id, 'Available', 'RN', rn.no, it.sn, it.batch_lot, coalesce(nullif(it.condition, ''), 'NEW'), it.expiry_date, p_store, p_rack, it.id);
          perform public._lot_move(lot, 'RECEIPT', v_in, 'Available', 'rn', rn.id, rn.no, it.id, null, mi.mt_id, 'Kembali dari vendor (' || ro.no || ')');
        end if;
      end if;
      update public.repair_orders set status = case
          when not exists (select 1 from public.ro_items where ro_id = ri.ro_id and qty_received < qty) then 'Received' else 'Partially Received' end
      where id = ri.ro_id;
      update public.us_components set status = 'WIP', stage_note = 'Kembali dari vendor (' || rn.no || ') — proses lanjutan', updated_at = now()
      where id = ro.us_component_id and status = 'At Vendor'
        and (select status from public.repair_orders where id = ri.ro_id) = 'Received';
    end if;
  end if;

  update public.rn_items set inspection_status = p_decision, inspection_note = coalesce(p_note, ''), inspected_by = me.id, inspected_at = now(),
    hold_decided = (prev = 'Hold') where id = it.id;
  perform public._rn_refresh(rn.id);
  perform public._audit('Inspection', 'rn', rn.id, rn.no, prev::text, p_decision::text, it.pn, jsonb_build_object('line', it.line_no, 'qty', it.qty, 'note', p_note));
end $$;

-- rn_create_inspected: dari 0063, hanya kewajiban catatan RN US yang berubah
create or replace function public.rn_create_inspected(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; x jsonb; i integer := 0; it public.rn_items; d text;
begin
  perform public._require('store');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1; d := coalesce(x ->> 'decision', '');
    if d not in ('Accepted', 'Hold', 'Rejected') then perform public._fail(format('Baris %s: pilih hasil inspeksi Accept, Hold, atau Reject.', i)); end if;
    if coalesce(p ->> 'source', '') <> 'US' and d <> 'Accepted' and btrim(coalesce(x ->> 'inspection_note', '')) = '' then perform public._fail(format('Baris %s: catatan wajib untuk Hold / Reject.', i)); end if;
  end loop;
  v_id := public.rn_create(p, p_items);
  i := 0;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1;
    select * into it from public.rn_items where rn_id = v_id and line_no = i;
    if it.ro_item_id is not null and btrim(coalesce(x ->> 'condition', '')) <> '' then
      update public.rn_items set condition = upper(btrim(x ->> 'condition')) where id = it.id;
    end if;
    perform public.rn_inspect(it.id, (x ->> 'decision')::public.inspection_status, btrim(coalesce(x ->> 'inspection_note', '')),
      btrim(coalesce(x ->> 'location', '')), btrim(coalesce(x ->> 'location_rack', '')));
  end loop;
  return v_id;
end $$;
