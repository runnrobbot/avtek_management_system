-- Divisi baru: Quality. Dipisah dari migration berikutnya karena nilai enum baru tidak boleh dipakai
-- dalam transaksi yang sama dengan penambahannya (jalankan file ini dulu, terpisah).
alter type public.app_role add value if not exists 'quality';
