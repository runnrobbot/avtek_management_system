-- Material Category baru: EXPENDABLE (kode TYPE "EXP" pada rekap INVENTORY STOCK Pak Donny; 4.000+ baris).
-- Kolom TYPE pada file = kategori (dikonfirmasi Firman): EXP → EXPENDABLE, ROT → ROTABLE, CON → CONSUMABLE, TOOLS → TOOLS.
-- Dipisah dari migration fitur karena nilai enum baru tidak boleh dipakai dalam transaksi yang sama dengan penambahannya.
alter type public.mat_category add value if not exists 'EXPENDABLE' after 'CONSUMABLE';
