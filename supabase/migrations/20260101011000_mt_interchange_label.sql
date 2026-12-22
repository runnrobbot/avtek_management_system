-- 0110 (Firman, 22 Des): keterangan "Interchange dari …" di item MT macet di PN paling awal bila PN diganti lebih dari sekali.
--   A → B      : Interchange dari A
--   A → B → C  : Interchange dari B (PN sebelum perubahan terakhir)
--   A → B → A  : kembali ke PN awal = bukan interchange, keterangan hilang
-- original_pn tetap menyimpan PN awal (untuk mengenali kembali ke PN awal); previous_pn = PN sebelum perubahan terakhir (yang ditampilkan).

alter table public.mt_items add column if not exists previous_pn text not null default '';

-- Berlaku untuk semua jalur ganti PN (Edit MT dan persetujuan perubahan item); keduanya selalu mengisi original_pn.
create or replace function public._mt_item_interchange() returns trigger language plpgsql set search_path = public as $$
declare v_first text := coalesce(nullif(old.original_pn, ''), old.pn);
begin
  if new.pn = v_first then new.original_pn := ''; new.previous_pn := '';
  else new.original_pn := v_first; new.previous_pn := old.pn; end if;
  return new;
end $$;
revoke all on function public._mt_item_interchange() from public, anon, authenticated;
drop trigger if exists mt_items_interchange on public.mt_items;
create trigger mt_items_interchange before update on public.mt_items for each row
  when (new.original_pn <> '' and new.part_number_id is distinct from old.part_number_id) execute function public._mt_item_interchange();

-- data lama: yang sudah kembali ke PN awal dibersihkan; lainnya memakai PN awal (urutan perubahan lama tidak tersimpan di item)
update public.mt_items set original_pn = '' where original_pn <> '' and original_pn = pn;
update public.mt_items set previous_pn = original_pn where original_pn <> '' and previous_pn = '';
