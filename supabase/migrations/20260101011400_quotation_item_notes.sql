-- 0114 (Firman, 23 Des): Notes item RQ/SQ, skema sama dengan Notes item RO (0103) dan PO (0104). Di cetakan, setelah item terakhir
-- ada satu baris kosong, lalu tiap notes satu baris tebal digabung dari Description sampai kolom sebelum Unit Price.
-- Judul kelompok (section) tidak berubah. Memakai public._ro_notes (0103) untuk merapikan daftar.
-- Arsip revisi (quotation_revisions.header = to_jsonb quotation) otomatis ikut menyimpan item_notes.

alter table public.quotations add column if not exists item_notes text[] not null default '{}';

-- Sales (dan Maintenance Manager): isi / ubah Notes item selama Draft. Dipanggil setelah quotation_save.
create or replace function public.quotation_set_item_notes(p_id uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations; v text[] := public._ro_notes(p_notes);
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.item_notes = v then return; end if;
  if q.status <> 'Draft' then perform public._fail(format('Notes item hanya dapat diubah saat quotation berstatus Draft (saat ini %s).', q.status)); end if;
  update public.quotations set item_notes = v, updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Update', 'quotation', q.id, q.no, null, null, 'Notes item',
    jsonb_build_object('field', 'item_notes', 'from', to_jsonb(q.item_notes), 'to', to_jsonb(v)));
end $$;
revoke all on function public.quotation_set_item_notes(uuid, jsonb) from public, anon;
grant execute on function public.quotation_set_item_notes(uuid, jsonb) to authenticated;
