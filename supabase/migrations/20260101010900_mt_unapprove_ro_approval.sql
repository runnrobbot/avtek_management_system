-- 0109 (Firman, 22 Des):
--   1. Maintenance Manager dapat membatalkan approval MT (Approved → Pending Approval) selama belum ada Pick List, PO aktif, atau RO.
--      Stok yang dikunci sejak stock check tetap dikunci (MT masih berjalan); lepas bila MT kemudian ditolak / dibatalkan.
--   2. MT jenis RO wajib di-approve Maintenance Manager sebelum dapat ditarik ke Repair Order (menggantikan approval otomatis 0053). Tetap tanpa stock check Store.
--      MT RO yang sudah Approved otomatis sebelum migration ini tidak diubah.

-- ------------------------------------------------------------------ (1) batal approval
create or replace function public.mt_unapprove(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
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
    approval_note = btrim(p_note), updated_at = now() where id = m.id;
  perform public._audit('Unapprove', 'mt', m.id, m.no, 'Approved', 'Pending Approval', null, jsonb_build_object('note', btrim(p_note), 'approved_by', m.approved_by_name));
end $$;
revoke all on function public.mt_unapprove(uuid, text) from public, anon;
grant execute on function public.mt_unapprove(uuid, text) to authenticated;

-- ------------------------------------------------------------------ (2) MT RO: menunggu approval MM (dari 20260101006300; bagian Closed otomatis tidak berubah)
create or replace function public._mt_ro_auto(p_mt uuid) returns void language plpgsql security definer set search_path = public as $$
declare t public.material_tickets;
begin
  select * into t from public.material_tickets where id = p_mt;
  if t.id is null or t.mt_kind <> 'RO' then return; end if;
  -- terbit / PN baru sudah didaftarkan → langsung menunggu approval MM (tanpa stock check Store)
  if t.stage = 'Submitted' and not t.edit_open
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and i.pn_status <> 'OK') then
    update public.mt_items set qty_available = 0 where mt_id = t.id and qty_available is null;
    update public.material_tickets set stage = 'Pending Approval', updated_at = now() where id = t.id;
  -- seluruh item sudah dibuatkan RO DAN sudah kembali dari vendor (RN RO Accepted) → Closed otomatis
  elsif t.stage = 'Approved' and not t.edit_open and exists (select 1 from public.mt_items i where i.mt_id = t.id)
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and (i.qty_ordered < i.qty_request or i.qty_received < i.qty_request)) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = t.id;
    perform public._audit('Close', 'mt', t.id, t.no, 'Approved', 'Closed', 'Otomatis: seluruh item sudah kembali dari vendor (RN RO)');
  end if;
end $$;
revoke all on function public._mt_ro_auto(uuid) from public, anon, authenticated;
