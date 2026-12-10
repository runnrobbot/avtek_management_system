-- (1) Edit MT: setiap role dapat mengedit MT miliknya sendiri (pemohon) setelah terbit, dengan mengajukan edit dan disetujui MM.
--     Purchasing tetap dapat mengajukan edit untuk interchange PN. Maintenance Manager dapat mengedit semua MT kapan saja tanpa pengajuan.
--     Alur non-MM: Ajukan edit → MM buka akses (MT Approved kembali Pending Approval) → pengaju mengedit → MM approve (terkunci lagi).
-- (2) MT jenis RO tidak melalui stock check Store (barang transit untuk diservis vendor): langsung menunggu approval MM.

alter table public.material_tickets add column if not exists edit_for uuid references public.profiles (id);

-- ------------------------------------------------------------------ pengajuan & pembukaan edit
create or replace function public.mt_edit_request(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require(variadic enum_range(null::public.app_role)); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if not (m.requested_by = me.id or me.role = 'purchasing') then perform public._fail('Edit hanya dapat diajukan untuk MT milik sendiri.'); end if;
  if m.stage not in ('Submitted', 'Pending Approval', 'Approved') or m.edit_open then
    perform public._fail(format('Edit tidak dapat diajukan untuk MT berstatus %s.', m.stage));
  end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan edit wajib diisi.'); end if;
  update public.material_tickets set edit_note = btrim(p_note), edit_requested_at = now(), edit_requested_by_name = public._uname(me), edit_for = me.id, updated_at = now() where id = m.id;
  perform public._audit('Ajukan Edit', 'mt', m.id, m.no, null, null, null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.mt_edit_open(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage not in ('Submitted', 'Pending Approval', 'Approved') or m.edit_open then
    perform public._fail(format('Akses edit tidak dapat dibuka untuk MT berstatus %s.', m.stage));
  end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  -- MT Approved kembali Pending Approval agar tidak dibuatkan PO/RO selama diedit
  update public.material_tickets set stage = case when stage = 'Approved' then 'Pending Approval'::public.mt_stage else stage end, edit_open = true,
    edit_for = coalesce(edit_for, requested_by), edit_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), edit_note), updated_at = now() where id = m.id;
  perform public._audit('Buka Edit', 'mt', m.id, m.no, m.stage::text, case when m.stage = 'Approved' then 'Pending Approval' else m.stage::text end, null, jsonb_build_object('note', p_note, 'by', me.id));
end $$;

-- ------------------------------------------------------------------ edit MT (header & item)
create or replace function public.mt_update(p_id uuid, p jsonb, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  m public.material_tickets; mi public.mt_items; mp public.part_numbers; x jsonb; n integer := 0; keep uuid[] := '{}';
  v_req text; v_qty numeric; v_used boolean; v_changed text[] := '{}';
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
          alt_pn = mp.alt_pn, uom = mp.uom, pn_status = 'OK', pn_request_id = null,
          -- PN baru belum dicek Store: Submitted → dicek saat stock check; sesudahnya seluruh qty menjadi kebutuhan pembelian
          qty_available = case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end
        where id = mi.id;
      end if;
      update public.mt_items set qty_request = v_qty, qty_available = case when qty_available is null then null else least(qty_available, v_qty) end,
        sn = btrim(coalesce(x ->> 'sn', sn)), remarks = coalesce(x ->> 'remarks', remarks), line_no = 100000 + n
      where id = mi.id;
    else
      if mp.id is null then perform public._fail(format('Baris %s: item baru wajib memilih PN dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, remarks, qty_available)
      values (m.id, 100000 + n, mp.id, mp.pn, mp.description, mp.alt_pn, btrim(coalesce(x ->> 'sn', '')), mp.uom, v_qty, coalesce(x ->> 'remarks', ''),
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
end $$;
revoke all on function public.mt_update(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.mt_update(uuid, jsonb, jsonb) to authenticated;

-- ------------------------------------------------------------------ MT jenis RO tanpa stock check
-- item MT RO tidak dihitung dari stok (barang transit); MT RO tanpa PN pending langsung Pending Approval
create or replace function public._mt_ro_item_bi() returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.material_tickets where id = new.mt_id and mt_kind = 'RO') then new.qty_available := 0; end if;
  return new;
end $$;
drop trigger if exists mt_ro_item_bi on public.mt_items;
create trigger mt_ro_item_bi before insert on public.mt_items for each row execute function public._mt_ro_item_bi();

create or replace function public._mt_ro_skip_check() returns trigger language plpgsql as $$
begin
  update public.material_tickets t set stage = case when exists (select 1 from public.mt_items i where i.mt_id = t.id and i.pn_status <> 'OK')
      then 'Submitted'::public.mt_stage else 'Pending Approval'::public.mt_stage end
  where t.id = new.mt_id and t.mt_kind = 'RO' and t.stage in ('Submitted', 'Pending Approval') and t.checked_at is null and t.approved_at is null;
  return null;
end $$;
drop trigger if exists mt_ro_skip_check on public.mt_items;
create trigger mt_ro_skip_check after insert on public.mt_items for each row execute function public._mt_ro_skip_check();

-- MT RO lama yang masih menunggu stock check diteruskan ke approval MM
update public.mt_items i set qty_available = 0 from public.material_tickets t
where t.id = i.mt_id and t.mt_kind = 'RO' and t.stage = 'Submitted' and i.qty_available is null;
update public.material_tickets t set stage = 'Pending Approval'
where t.mt_kind = 'RO' and t.stage = 'Submitted' and not exists (select 1 from public.mt_items i where i.mt_id = t.id and i.pn_status <> 'OK');

-- MM dapat approve MT RO yang masih Submitted (mis. menunggu PN baru yang kemudian didaftarkan Engineering)
create or replace function public.mt_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if not (m.stage = 'Pending Approval' or (m.stage = 'Submitted' and m.mt_kind = 'RO')) then
    perform public._fail(format('MT tidak sedang menunggu approval (saat ini %s).', m.stage));
  end if;
  if p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  if p_decision = 'Rejected' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
  if p_decision = 'Approved' and exists (select 1 from public.mt_items where mt_id = m.id and pn_status <> 'OK') then
    perform public._fail('Masih ada PN baru yang belum didaftarkan Engineering.');
  end if;
  if m.mt_kind = 'RO' then update public.mt_items set qty_available = 0 where mt_id = m.id and qty_available is null; end if;
  update public.material_tickets set stage = p_decision::public.mt_stage, approved_by = me.id, approved_by_name = public._uname(me),
    approved_at = now(), approval_note = coalesce(p_note, ''), edit_open = false, edit_requested_at = null, edit_for = null, updated_at = now()
  where id = m.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'mt', m.id, m.no, m.stage::text, p_decision,
    case when m.edit_open then 'Kunci kembali setelah edit' end, jsonb_build_object('note', p_note));
end $$;
