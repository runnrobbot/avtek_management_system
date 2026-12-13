-- Pergerakan stok baru: ADJUST = koreksi stok berkurang (selisih opname, rusak, hilang) yang disetujui Maintenance Manager.
-- Dipisah dari migration fitur karena nilai enum baru tidak boleh dipakai dalam transaksi yang sama dengan penambahannya.
alter type public.movement_type add value if not exists 'ADJUST';
