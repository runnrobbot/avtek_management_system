-- 0138 (Firman, 30 Des): MT yang approval-nya dibatalkan (Unapproved) langsung dapat diedit, dan catatan MOQ otomatis di Remarks.
--   (1) mt_unapprove membuka akses edit untuk pembuat MT (tanpa Ajukan edit); MM approve lagi untuk mengunci. MT yang sudah Unapproved ikut dibuka.
--   (2) Remarks item: Qty request diubah lewat Edit MT      → "MOQ: qty 3 → 10 Each" (hilang bila kembali ke qty awal; tidak untuk MT jenis RO).
--                     pengajuan MOQ Purchasing disetujui MM → "MOQ: qty pembelian 10 Each (kebutuhan 3) - alasan".
--       Catatan lama diganti, tidak menumpuk. Remarks MT yang sudah ada tidak diubah.
-- mt_update, mt_unapprove, mt_item_change_decide: isi terakhir di database (0097, 0109, 0118) + bagian 0138.
-- Jalankan setelah 0137. Aman dijalankan ulang.

alter table public.mt_items add column if not exists qty_original numeric(14, 3);
comment on column public.mt_items.qty_original is 'Qty request awal bila sudah diubah lewat Edit MT; null = tidak berubah.';

create or replace function public._mt_qty_note(p_from numeric, p_to numeric, p_uom text) returns text
language sql stable set search_path = public as $$
  select case when p_from is null or p_from = p_to then '' else format('MOQ: qty %s → %s %s', public._q(p_from), public._q(p_to), p_uom) end
$$;
create or replace function public._mt_moq_note(c public.mt_item_changes, p_uom text) returns text
language sql stable set search_path = public as $$
  select case when c.po_qty is null then '' else format('MOQ: qty pembelian %s %s (kebutuhan %s) - %s', public._q(c.po_qty), p_uom, public._q(c.need_qty), btrim(regexp_replace(c.reason, '\s+', ' ', 'g'))) end
$$;
-- Ganti catatan otomatis lama dengan yang baru tanpa menyentuh teks lain di Remarks
create or replace function public._note_swap(p_text text, p_old text, p_new text) returns text
language plpgsql immutable set search_path = public as $$
declare v text := btrim(coalesce(p_text, ''));
begin
  if coalesce(p_old, '') <> '' and strpos(v, p_old) > 0 then
    v := regexp_replace(replace(replace(v, '; ' || p_old, ''), p_old, ''), '^[;\s]+|[;\s]+$', '', 'g');
  end if;
  return concat_ws('; ', nullif(v, ''), nullif(p_new, ''));
end $$;
revoke all on function public._mt_qty_note(numeric, numeric, text), public._mt_moq_note(public.mt_item_changes, text), public._note_swap(text, text, text) from public, anon, authenticated;

-- ------------------------------------------------------------------ (1) batal approval = akses edit terbuka untuk pembuat MT
CREATE OR REPLACE FUNCTION public.mt_unapprove(p_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail(format('Hanya MT Approved yang dapat dibatalkan approval-nya (saat ini %s).', m.stage)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan pembatalan approval wajib diisi.'); end if;
  perform 1 from public.mt_items where mt_id = m.id order by id for update;   -- antre dengan pembuatan PO / RO dari item MT ini
  if exists (select 1 from public.pick_lists where mt_id = m.id) then
    perform public._fail('Approval tidak dapat dibatalkan karena material MT sudah dikeluarkan lewat Pick List.');
  end if;
  if public._mt_has_po(m.id) then perform public._fail('Approval tidak dapat dibatalkan karena MT sudah dibuatkan PO. Batalkan PO-nya dulu.'); end if;
  if exists (select 1 from public.ro_items r join public.mt_items i on i.id = r.mt_item_id where i.mt_id = m.id) then
    perform public._fail('Approval tidak dapat dibatalkan karena MT sudah dibuatkan RO.');
  end if;
  update public.material_tickets set stage = 'Pending Approval', approved_by = null, approved_by_name = null, approved_at = null,
    approval_note = btrim(p_note),
    edit_open = true, edit_for = m.requested_by, edit_requested_by_name = m.requested_by_name, edit_requested_at = null, edit_note = btrim(p_note), updated_at = now() where id = m.id;
  perform public._audit('Unapprove', 'mt', m.id, m.no, 'Approved', 'Pending Approval', null, jsonb_build_object('note', btrim(p_note), 'approved_by', m.approved_by_name));
end $function$;

update public.material_tickets m set edit_open = true, edit_for = m.requested_by, edit_requested_by_name = m.requested_by_name, edit_requested_at = null, edit_note = m.approval_note
where m.stage = 'Pending Approval' and not m.edit_open and m.approved_at is null and btrim(m.approval_note) <> '' and not public._mt_has_po(m.id);

-- ------------------------------------------------------------------ (2) catatan MOQ di Remarks
CREATE OR REPLACE FUNCTION public.mt_update(p_id uuid, p jsonb, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  m public.material_tickets; mi public.mt_items; mp public.part_numbers; x jsonb; n integer := 0; keep uuid[] := '{}';
  v_req text; v_qty numeric; v_used boolean; v_changed text[] := '{}';
  v_uom text; v_rem text; v_orig numeric;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage in ('Closed', 'Cancelled', 'Rejected') then perform public._fail(format('MT berstatus %s tidak dapat diedit.', m.stage)); end if;
  if me.role <> 'maintenance_manager' then
    if not m.edit_open then perform public._fail('MT belum dibuka untuk edit oleh Maintenance Manager. Ajukan edit terlebih dahulu.'); end if;
    if m.edit_for is distinct from me.id then perform public._fail('Akses edit MT ini dibuka untuk pengaju edit, bukan untuk Anda.'); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  -- header: kunci yang tidak dikirim = tidak berubah. Sumber, jenis, seri, dan nomor MT tetap.
  v_req := coalesce(nullif(btrim(coalesce(p ->> 'requirement', '')), ''), m.requirement);
  if v_req not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others', 'Procure') then perform public._fail('Requirement tidak valid.'); end if;
  if v_req = 'Others' and btrim(public._jtxt(p, 'requirement_other', m.requirement_other)) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  update public.material_tickets set requirement = v_req,
    requirement_other = case when v_req = 'Others' then left(public._jtxt(p, 'requirement_other', requirement_other), 100) else '' end,
    header_customer = public._jtxt(p, 'customer', header_customer), header_description = public._jtxt(p, 'description', header_description),
    header_pn = public._jtxt(p, 'header_pn', header_pn), header_sn = public._jtxt(p, 'header_sn', header_sn),
    header_wo = left(btrim(public._jtxt(p, 'header_wo', header_wo)), 200),
    ecd = case when p ? 'ecd' then nullif(btrim(coalesce(p ->> 'ecd', '')), '')::date else ecd end, updated_at = now()
  where id = m.id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; mp := null;
    v_qty := coalesce((x ->> 'qty')::numeric, 0);
    if v_qty <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    end if;
    if coalesce(x ->> 'id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'id')::uuid and mt_id = m.id for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      keep := keep || mi.id;
      v_used := mi.qty_issued > 0 or exists (select 1 from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.mt_item_id = mi.id and o.status::text <> 'Cancelled')
        or exists (select 1 from public.ro_items r where r.mt_item_id = mi.id);
      if v_qty < mi.qty_issued or v_qty < mi.qty_ordered then
        perform public._fail(format('Baris %s: qty %s tidak boleh kurang dari qty yang sudah dikeluarkan / dipesan (%s).', n, mi.pn, public._q(greatest(mi.qty_issued, mi.qty_ordered))));
      end if;
      if mp.id is not null and mp.id is distinct from mi.part_number_id then
        if v_used then perform public._fail(format('Baris %s: PN %s sudah dikeluarkan atau dipesan dan tidak dapat diganti.', n, mi.pn)); end if;
        if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
        v_changed := v_changed || format('%s → %s', mi.pn, mp.pn);
        update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = mp.id, pn = mp.pn, description = mp.description,
          alt_pn = mp.alt_pn, uom = public._uom_pick(x ->> 'uom', mp.uom), pn_status = 'OK', pn_request_id = null,
          -- PN baru belum dicek Store: Submitted → dicek saat stock check; sesudahnya seluruh qty menjadi kebutuhan pembelian
          qty_available = case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end
        where id = mi.id;
      end if;
      if v_used and coalesce(x ->> 'uom', '') <> '' and public._uom_norm(x ->> 'uom') <> (select uom from public.mt_items where id = mi.id) then
        perform public._fail(format('Baris %s: UOM %s tidak dapat diubah karena item sudah dikeluarkan atau dipesan.', n, mi.pn));
      end if;
      update public.mt_items set uom = case when v_used then uom else public._uom_pick(x ->> 'uom', uom) end, qty_request = v_qty, qty_available = case when qty_available is null then null else least(qty_available, v_qty) end,
        sn = btrim(coalesce(x ->> 'sn', sn)), remarks = coalesce(x ->> 'remarks', remarks), line_no = 100000 + n
      where id = mi.id returning uom, remarks into v_uom, v_rem;
      -- 0138: qty berubah → catatan MOQ di Remarks (qty awal → qty sekarang); hilang bila kembali ke qty awal. MT RO tidak lewat pembelian.
      if m.mt_kind <> 'RO' and (v_qty <> mi.qty_request or (mi.qty_original is not null and v_uom <> mi.uom)) then
        v_orig := coalesce(mi.qty_original, mi.qty_request);
        update public.mt_items set qty_original = nullif(v_orig, v_qty),
          remarks = public._note_swap(v_rem, public._mt_qty_note(mi.qty_original, mi.qty_request, mi.uom), public._mt_qty_note(v_orig, v_qty, v_uom))
        where id = mi.id;
      end if;
    else
      if mp.id is null then perform public._fail(format('Baris %s: item baru wajib memilih PN dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, remarks, qty_available)
      values (m.id, 100000 + n, mp.id, mp.pn, mp.description, mp.alt_pn, btrim(coalesce(x ->> 'sn', '')), public._uom_pick(x ->> 'uom', mp.uom), v_qty, coalesce(x ->> 'remarks', ''),
        case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end)
      returning id into mi.id;
      keep := keep || mi.id;
      v_changed := v_changed || format('+ %s', mp.pn);
    end if;
  end loop;
  -- item yang dihapus: hanya bila belum dikeluarkan / dipesan
  for mi in select * from public.mt_items where mt_id = m.id and not (id = any (keep)) loop
    if mi.qty_issued > 0 or mi.qty_ordered > 0 or exists (select 1 from public.po_items where mt_item_id = mi.id) or exists (select 1 from public.ro_items where mt_item_id = mi.id)
      or exists (select 1 from public.pick_list_items where mt_item_id = mi.id) then
      perform public._fail(format('Item %s sudah dikeluarkan atau dipesan dan tidak dapat dihapus.', mi.pn));
    end if;
    delete from public.mt_items where id = mi.id;
    v_changed := v_changed || format('- %s', mi.pn);
  end loop;
  update public.mt_items set line_no = line_no - 100000 where mt_id = m.id and line_no > 100000;
  perform public._audit('Edit', 'mt', m.id, m.no, null, null, nullif(array_to_string(v_changed, ', '), ''), jsonb_build_object('items', n, 'by', me.id, 'role', me.role));
end $function$;

CREATE OR REPLACE FUNCTION public.mt_item_change_decide(p_id uuid, p_decision text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('engineering'); c public.mt_item_changes; mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_need numeric; v_prev public.mt_item_changes;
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
    -- 0138: MOQ yang disetujui tercatat di Remarks MT; catatan MOQ sebelumnya untuk item ini diganti
    select * into v_prev from public.mt_item_changes where mt_item_id = mi.id and status = 'Approved' and po_qty is not null order by decided_at desc limit 1;
    update public.mt_items set remarks = public._note_swap(remarks, public._mt_moq_note(v_prev, uom), public._mt_moq_note(c, uom)) where id = mi.id;
  end if;
  update public.mt_item_changes set status = 'Approved', decided_at = now(), decision_note = coalesce(btrim(p_note), '') where id = c.id;
  update public.material_tickets set updated_at = now() where id = m.id;
  perform public._audit('Perubahan Item Diterapkan', 'mt', m.id, m.no, null, null,
    concat_ws('; ', case when c.new_part_number_id is not null then format('Item %s: PN %s → %s', c.line_no, c.pn, c.new_pn) end,
      case when c.po_qty is not null then format('Item %s: qty pembelian %s disetujui', c.line_no, public._q(c.po_qty)) end), jsonb_build_object('change', c.id));
end $function$;
