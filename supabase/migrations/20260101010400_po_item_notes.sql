-- 0104 (Firman, 22 Des): Notes item PO, skema sama dengan Notes item RO (0103). Daftar notes; di cetakan AT-069 setelah item
-- terakhir ada satu baris kosong, lalu tiap notes satu baris tebal digabung dari Full Description sampai Lead Time
-- (kolom Unit Price / Total Price tetap terpisah). Hanya menambah kolom purchase_orders.item_notes; tabel lain tidak berubah.
-- Memakai public._ro_notes (0103) untuk merapikan daftar (dipangkas, baris kosong dibuang, maks. 20 notes x 2000 karakter).

alter table public.purchase_orders add column if not exists item_notes text[] not null default '{}';

-- Purchasing (dan Maintenance Manager): isi / ubah Notes item PO. Dipanggil setelah po_create_many dan po_update.
create or replace function public.po_set_item_notes(p_id uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.purchase_orders; v text[] := public._ro_notes(p_notes);
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.item_notes = v then return; end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('PO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  update public.purchase_orders set item_notes = v where id = o.id;
  perform public._audit('Update', 'po', o.id, o.no, null, null, 'Notes item',
    jsonb_build_object('field', 'item_notes', 'from', to_jsonb(o.item_notes), 'to', to_jsonb(v)));
end $$;

revoke all on function public.po_set_item_notes(uuid, jsonb) from public, anon;
grant execute on function public.po_set_item_notes(uuid, jsonb) to authenticated;
