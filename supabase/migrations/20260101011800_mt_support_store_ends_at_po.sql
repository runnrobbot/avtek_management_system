-- 0118 (Firman, 23 Des): MT Request Source Store (floating stock) dengan jenis Support berakhir di PO, tanpa Pick List.
--   1. Alur: diajukan → stock check Store → approval MM → PO → Closed. Yang dibeli = kekurangan sesudah stock check.
--   2. Closed otomatis begitu seluruh kekurangan sudah dibuatkan PO; bila stok sudah cukup, Closed saat MM approve.
--      Kunci stok MT lepas saat Closed; barang PO yang diterima (RN) masuk stok biasa.
--   3. PO dibatalkan / qty PO dikurangi sehingga masih kurang → MT kembali Approved.
--   4. MT Support dari Production dan jenis MT lain tidak berubah.

create or replace function public._mt_ends_at_po(m public.material_tickets) returns boolean
language sql immutable set search_path = public as $$ select m.source::text = 'FLOATING' and m.mt_kind = 'Support' $$;
revoke all on function public._mt_ends_at_po(public.material_tickets) from public, anon, authenticated;

-- p_reopen = qty yang dipesan berkurang (PO batal / diedit)
create or replace function public._mt_po_auto(p_mt uuid, p_reopen boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t public.material_tickets; v_short boolean; v_pos text;
begin
  select * into t from public.material_tickets where id = p_mt for update;
  if t.id is null or not public._mt_ends_at_po(t) or not exists (select 1 from public.mt_items where mt_id = t.id) then return; end if;
  v_short := exists (select 1 from public.mt_items i where i.mt_id = t.id and i.qty_issued < i.qty_request
    and i.qty_request - coalesce(i.qty_available, 0) - i.qty_ordered > 0);
  if t.stage = 'Approved' and not t.edit_open and not v_short then
    select string_agg(distinct o.no, ', ') into v_pos from public.po_items p join public.purchase_orders o on o.id = p.po_id where p.mt_id = t.id and o.status <> 'Cancelled';
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = t.id;
    perform public._audit('Auto Close', 'mt', t.id, t.no, 'Approved', 'Closed',
      case when v_pos is null then 'Otomatis: stok sudah mencukupi, tidak perlu PO' else 'Otomatis: seluruh kebutuhan sudah dibuatkan PO (' || v_pos || ')' end);
  elsif t.stage = 'Closed' and p_reopen and v_short then
    update public.material_tickets set stage = 'Approved', updated_at = now() where id = t.id;
    perform public._audit('Buka Kembali', 'mt', t.id, t.no, 'Closed', 'Approved', 'Otomatis: PO dibatalkan atau qty PO dikurangi');
  end if;
end $$;
revoke all on function public._mt_po_auto(uuid, boolean) from public, anon, authenticated;

create or replace function public._mt_po_auto_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'material_tickets' then perform public._mt_po_auto(new.id, false);
  elsif tg_op = 'DELETE' then perform public._mt_po_auto(old.mt_id, false);
  else perform public._mt_po_auto(new.mt_id, new.qty_ordered < old.qty_ordered); end if;
  return null;
end $$;
revoke all on function public._mt_po_auto_trg() from public, anon, authenticated;

-- Diperiksa di akhir transaksi: PO / edit MT dengan banyak baris dinilai setelah semua barisnya selesai
drop trigger if exists material_tickets_po_auto on public.material_tickets;
create constraint trigger material_tickets_po_auto after update on public.material_tickets deferrable initially deferred
  for each row when (new.stage = 'Approved' and (old.stage is distinct from new.stage or old.edit_open is distinct from new.edit_open)) execute function public._mt_po_auto_trg();
drop trigger if exists mt_items_po_auto on public.mt_items;
create constraint trigger mt_items_po_auto after update on public.mt_items deferrable initially deferred
  for each row when (old.qty_ordered is distinct from new.qty_ordered or old.qty_request is distinct from new.qty_request or old.qty_available is distinct from new.qty_available)
  execute function public._mt_po_auto_trg();
drop trigger if exists mt_items_po_auto_del on public.mt_items;
create constraint trigger mt_items_po_auto_del after delete on public.mt_items deferrable initially deferred
  for each row execute function public._mt_po_auto_trg();

-- Pick List baru ditolak; Pick List lama dan returnnya tetap berlaku
create or replace function public._pl_not_po_mt() returns trigger
language plpgsql security definer set search_path = public as $$
declare m public.material_tickets;
begin
  select * into m from public.material_tickets where id = new.mt_id;
  if public._mt_ends_at_po(m) then
    perform public._fail(format('MT %s (Store floating stock, jenis Support) selesai di PO dan tidak memakai Pick List.', m.no));
  end if;
  return new;
end $$;
revoke all on function public._pl_not_po_mt() from public, anon, authenticated;
drop trigger if exists pick_lists_not_po_mt on public.pick_lists;
create trigger pick_lists_not_po_mt before insert on public.pick_lists for each row when (new.kind = 'ISSUE' and new.mt_id is not null) execute function public._pl_not_po_mt();

-- Pengajuan qty MOQ sesudah PO (0084) tetap dapat dilakukan walau MT ini sudah Closed; ganti PN tetap hanya MT Approved
create or replace function public.mt_item_change_request(p_item uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_qty numeric := nullif(p ->> 'po_qty', '')::numeric; v_need numeric; v_used numeric; v_id uuid;
begin
  select * into mi from public.mt_items where id = p_item for update;
  if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
  select * into m from public.material_tickets where id = mi.mt_id;
  if (m.stage <> 'Approved' and not (m.stage = 'Closed' and public._mt_ends_at_po(m) and coalesce(p ->> 'new_part_number_id', '') = '')) or m.edit_open then perform public._fail(format('Perubahan item hanya untuk MT Approved (saat ini %s).', m.stage)); end if;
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
  if (m.stage <> 'Approved' and not (m.stage = 'Closed' and public._mt_ends_at_po(m) and c.new_part_number_id is null)) or m.edit_open then perform public._fail(format('MT %s tidak lagi Approved (saat ini %s); pengajuan tidak dapat diterapkan.', m.no, m.stage)); end if;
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

-- MT yang sudah berjalan: yang seluruh kebutuhannya sudah dibuatkan PO / tercukupi stok langsung Closed
do $$ declare r record; begin
  for r in select id from public.material_tickets where source::text = 'FLOATING' and mt_kind = 'Support' and stage = 'Approved' loop
    perform public._mt_po_auto(r.id, false);
  end loop;
end $$;
