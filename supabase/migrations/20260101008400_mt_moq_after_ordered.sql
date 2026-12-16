-- 0084 (Firman, 16 Des): pengajuan MOQ ditolak "Kebutuhan pembelian … sudah dipesan seluruhnya" bila PO sudah memesan seluruh
-- kebutuhan MT (contoh: request 23, tersedia 5, kebutuhan beli 18, sudah dipesan 18; Edit PO menaikkan qty → wajib MOQ, tetapi
-- pengajuan MOQ menghitung sisa kebutuhan = 0 sehingga tidak dapat diajukan sama sekali).
-- Kini "Qty pembelian" pada pengajuan = TOTAL qty yang dibeli untuk item MT ini (semua PO). Kelebihan yang disetujui MM =
-- total − kebutuhan pembelian (request − tersedia) − kelebihan yang sudah terpakai di PO aktif. Untuk item yang belum dipesan
-- hasilnya sama dengan aturan lama. Aturan lain tetap: hanya MM, sekali pakai, tidak kembali bila PO dibatalkan (A-23).

-- Kelebihan (MOQ) yang sudah terpakai pada PO aktif untuk item MT ini
create or replace function public._mt_item_moq_used(p_item uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(greatest(0, i.qty - coalesce(i.mt_qty, i.qty))), 0)
  from public.po_items i join public.purchase_orders o on o.id = i.po_id
  where i.mt_item_id = p_item and o.status::text <> 'Cancelled'
$$;
revoke all on function public._mt_item_moq_used(uuid) from public, anon, authenticated;

create or replace function public.mt_item_change_request(p_item uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_qty numeric := nullif(p ->> 'po_qty', '')::numeric; v_need numeric; v_used numeric; v_id uuid;
begin
  select * into mi from public.mt_items where id = p_item for update;
  if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
  select * into m from public.material_tickets where id = mi.mt_id;
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('Perubahan item hanya untuk MT Approved (saat ini %s).', m.stage)); end if;
  if m.mt_kind = 'RO' then perform public._fail('MT jenis RO tidak melalui pembelian.'); end if;
  if btrim(coalesce(p ->> 'reason', '')) = '' then perform public._fail('Alasan perubahan wajib diisi.'); end if;
  if exists (select 1 from public.mt_item_changes where mt_item_id = mi.id and status = 'Pending') then
    perform public._fail(format('Item %s sudah memiliki pengajuan perubahan yang menunggu approval.', mi.pn));
  end if;
  if coalesce(p ->> 'new_part_number_id', '') <> '' then
    select * into np from public.part_numbers where id = (p ->> 'new_part_number_id')::uuid;
    if np.id is null then perform public._fail('PN pengganti wajib dipilih dari Master Part Number.'); end if;
    if not np.active then perform public._fail(format('PN %s tidak aktif.', np.pn)); end if;
    if np.id = mi.part_number_id then perform public._fail('PN pengganti sama dengan PN saat ini.'); end if;
    if mi.qty_issued > 0 or mi.qty_ordered > 0 then perform public._fail(format('Item %s sudah dikeluarkan / dipesan; PN tidak dapat diganti. Batalkan PO terlebih dahulu.', mi.pn)); end if;
    v_need := mi.qty_request;                                   -- stok PN pengganti belum dicek: seluruh qty menjadi kebutuhan pembelian
  else
    v_need := greatest(0, mi.qty_request - coalesce(mi.qty_available, 0));   -- 0084: total kebutuhan pembelian (termasuk yang sudah dipesan)
  end if;
  if v_qty is not null then
    if v_need <= 0 then perform public._fail(format('Item %s tidak memerlukan pembelian (stok mencukupi kebutuhan MT).', mi.pn)); end if;
    v_used := public._mt_item_moq_used(mi.id);
    if v_qty <= v_need + v_used + mi.moq_extra then
      perform public._fail(format('Qty pembelian %s tidak melebihi kebutuhan MT (%s) ditambah MOQ yang sudah disetujui (%s); tidak perlu pengajuan.',
        public._q(v_qty), public._q(v_need), public._q(v_used + mi.moq_extra)));
    end if;
  end if;
  insert into public.mt_item_changes (mt_id, mt_item_id, line_no, pn, new_part_number_id, new_pn, po_qty, need_qty, reason, requested_by, requested_by_name)
  values (m.id, mi.id, mi.line_no, mi.pn, np.id, coalesce(np.pn, ''), v_qty, v_need, btrim(p ->> 'reason'), me.id, public._uname(me))
  returning id into v_id;
  perform public._audit('Ajukan Perubahan Item', 'mt', m.id, m.no, null, null,
    concat_ws('; ', case when np.id is not null then format('Item %s: PN %s → %s', mi.line_no, mi.pn, np.pn) end,
      case when v_qty is not null then format('Item %s: qty pembelian %s (kebutuhan %s)', mi.line_no, public._q(v_qty), public._q(v_need)) end),
    jsonb_build_object('change', v_id, 'reason', p ->> 'reason'));
  return v_id;
end $$;

create or replace function public.mt_item_change_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering'); c public.mt_item_changes; mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_need numeric;
begin
  select * into c from public.mt_item_changes where id = p_id for update;
  if c.id is null then perform public._fail('Pengajuan tidak ditemukan.'); end if;
  if c.status <> 'Pending' then perform public._fail(format('Pengajuan sudah %s.', c.status)); end if;
  if p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  select * into m from public.material_tickets where id = c.mt_id;
  -- Engineering hanya menilai penggantian PN; Maintenance Manager menilai seluruh pengajuan
  if me.role = 'engineering' then
    if c.new_part_number_id is null then perform public._fail('Pengajuan qty pembelian (MOQ) hanya disetujui Maintenance Manager.'); end if;
    if c.eng_at is not null then perform public._fail('Engineering sudah menyetujui pengajuan ini.'); end if;
  elsif c.mm_at is not null then perform public._fail('Maintenance Manager sudah menyetujui pengajuan ini.');
  end if;
  if p_decision = 'Rejected' then
    if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
    update public.mt_item_changes set status = 'Rejected', decided_at = now(), decision_note = btrim(p_note),
      eng_by = case when me.role = 'engineering' then me.id else eng_by end, eng_by_name = case when me.role = 'engineering' then public._uname(me) else eng_by_name end,
      mm_by = case when me.role <> 'engineering' then me.id else mm_by end, mm_by_name = case when me.role <> 'engineering' then public._uname(me) else mm_by_name end
    where id = c.id;
    perform public._audit('Tolak Perubahan Item', 'mt', m.id, m.no, null, null, format('Item %s: %s', c.line_no, p_note), jsonb_build_object('change', c.id));
    return;
  end if;
  if me.role = 'engineering' then
    update public.mt_item_changes set eng_by = me.id, eng_by_name = public._uname(me), eng_at = now() where id = c.id returning * into c;
  else
    update public.mt_item_changes set mm_by = me.id, mm_by_name = public._uname(me), mm_at = now() where id = c.id returning * into c;
  end if;
  perform public._audit('Setujui Perubahan Item', 'mt', m.id, m.no, null, null,
    format('Item %s (%s)', c.line_no, case when me.role = 'engineering' then 'Engineering' else 'Maintenance Manager' end), jsonb_build_object('change', c.id, 'note', p_note));
  if c.mm_at is null or (c.new_part_number_id is not null and c.eng_at is null) then return; end if;   -- menunggu approval lain

  -- approval lengkap: terapkan
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('MT %s tidak lagi Approved (saat ini %s); pengajuan tidak dapat diterapkan.', m.no, m.stage)); end if;
  select * into mi from public.mt_items where id = c.mt_item_id for update;
  if c.new_part_number_id is not null then
    if mi.qty_issued > 0 or mi.qty_ordered > 0 then perform public._fail(format('Item %s sudah dikeluarkan / dipesan; PN tidak dapat diganti.', mi.pn)); end if;
    select * into np from public.part_numbers where id = c.new_part_number_id;
    update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = np.id, pn = np.pn, description = np.description,
      uom = np.uom, qty_available = 0,
      remarks = btrim(concat_ws(' ', nullif(remarks, ''), format('Interchange %s → %s (approval Engineering & MM).', mi.pn, np.pn)))
    where id = mi.id returning * into mi;
  end if;
  if c.po_qty is not null then
    -- 0084: qty pembelian = total untuk item ini; kelebihan = total − kebutuhan pembelian − kelebihan yang sudah terpakai di PO aktif
    v_need := greatest(0, mi.qty_request - coalesce(mi.qty_available, 0));
    update public.mt_items set moq_extra = greatest(0, c.po_qty - v_need - public._mt_item_moq_used(mi.id)) where id = mi.id;
  end if;
  update public.mt_item_changes set status = 'Approved', decided_at = now(), decision_note = coalesce(btrim(p_note), '') where id = c.id;
  update public.material_tickets set updated_at = now() where id = m.id;
  perform public._audit('Perubahan Item Diterapkan', 'mt', m.id, m.no, null, null,
    concat_ws('; ', case when c.new_part_number_id is not null then format('Item %s: PN %s → %s', c.line_no, c.pn, c.new_pn) end,
      case when c.po_qty is not null then format('Item %s: qty pembelian %s disetujui', c.line_no, public._q(c.po_qty)) end), jsonb_build_object('change', c.id));
end $$;
