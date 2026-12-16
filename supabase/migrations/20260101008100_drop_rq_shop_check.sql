-- 0081: aturan lama "RQ wajib Jalur pekerjaan (Workshop/Hangar)" (quotations_check: type = 'SQ' or shop is not null)
-- masih ada di database produksi walau seharusnya dihapus 0056 (rq_drop_work_line). Sejak 0056 form RQ tidak mengirim
-- Jalur, sehingga simpan RQ ditolak "Isian belum sesuai aturan (quotations_check)". Dihapus lagi; aman diulang.
do $$ declare r record; begin
  for r in select conname from pg_constraint
           where conrelid = 'public.quotations'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%shop%' loop
    execute format('alter table public.quotations drop constraint %I', r.conname);
  end loop;
end $$;
