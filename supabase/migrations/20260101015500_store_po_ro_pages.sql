-- 0155 (Firman, 1 Jan 2027): halaman PO dan RO tampil untuk role Store (lihat saja).
--   Harga digelapkan oleh aplikasi di halaman detail dan cetakan. Membuat / mengubah PO & RO tetap hanya Purchasing (dan MM).
-- Jalankan setelah 0154. Aman dijalankan ulang (saklar PO & RO untuk Store kembali ke bawaan: ON).

-- Akses halaman bawaan: dari 0136 + PO, RO untuk Store
create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case
    when r = 'maintenance_manager' then true
    when p in ('part_number', 'customer', 'vendor') then true   -- menu master (data tetap terbaca semua)
    else case r
      when 'sales' then p in ('quotation')
      when 'store' then p in ('rn', 'pdr', 'mt', 'pl', 'do', 'stock', 'ledger', 'so', 'po', 'ro')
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

delete from public.role_access where role = 'store' and page in ('po', 'ro');
