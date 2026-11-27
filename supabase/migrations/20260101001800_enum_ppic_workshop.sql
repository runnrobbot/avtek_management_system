-- MT juga diterbitkan PPIC Bizhub (Workshop). Nilai enum baru dipisah dari migration berikutnya
-- karena tidak boleh dipakai dalam transaksi yang sama dengan penambahannya.
alter type public.mt_source add value if not exists 'PPIC_WORKSHOP';
