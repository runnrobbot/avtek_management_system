-- 0136 (Firman, 30 Des): PPIC Workshop hanya melihat (view-only) halaman RN dan MT.
--   RN : halaman dibuka untuk PPIC Workshop. Membuat, inspeksi, dan mengubah RN tetap hanya Store (tidak berubah).
--   MT : halaman tetap terbuka, tetapi PPIC Workshop tidak dapat lagi membuat, mengajukan edit, mengubah, atau membatalkan MT,
--        termasuk MT yang dulu diterbitkannya sendiri. Divisi lain tidak berubah.
-- Jalankan setelah 0135. Aman dijalankan ulang (saklar RN & MT untuk PPIC Workshop kembali ON).

-- Akses halaman bawaan: dari 0029 + RN untuk PPIC Workshop
create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case
    when r = 'maintenance_manager' then true
    when p in ('part_number', 'customer', 'vendor') then true   -- menu master (data tetap terbaca semua)
    else case r
      when 'sales' then p in ('quotation')
      when 'store' then p in ('rn', 'pdr', 'mt', 'pl', 'do', 'stock', 'ledger', 'so')
      when 'ppic_workshop' then p in ('jo', 'us', 'mt', 'rn')
      when 'ppic_hangar' then p in ('mt', 'jo', 'us')
      when 'engineering' then p in ('mt')
      when 'production' then p in ('mt', 'pl')
      when 'purchasing' then p in ('po', 'ro', 'stock', 'ledger')
      when 'quality' then p in ('qs', 'pdr', 'rn')
      else false
    end
  end
$$;

-- Saklar yang pernah diubah untuk kedua halaman ini dikembalikan ke bawaan (ON)
delete from public.role_access where role = 'ppic_workshop' and page in ('rn', 'mt');

-- Semua perubahan MT (mt_create, mt_edit_request, mt_update, mt_cancel, dst.) melewati tabel ini
create or replace function public._mt_view_only_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() = 'ppic_workshop' then
    raise exception 'Akses ditolak: PPIC Workshop hanya dapat melihat MT.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._mt_view_only_guard() from public, anon, authenticated;
drop trigger if exists trg_mt_view_only on public.material_tickets;
create trigger trg_mt_view_only before insert or update on public.material_tickets
  for each row execute function public._mt_view_only_guard();
