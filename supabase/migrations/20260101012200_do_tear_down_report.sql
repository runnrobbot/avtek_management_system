-- 0122 (Firman, 24 Des): dokumen "Tear Down Report" pada 13. Document Shipped (DO AT-031), sesuai contoh "8 FORM SYSTEM (1).xlsx".
-- Hanya daftar dokumen yang diizinkan di do_create dan doc_correct yang ditambah; isi fungsi lainnya tidak berubah. Aman dijalankan ulang.
do $mig$
declare f record; d text; n integer := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname in ('do_create', 'doc_correct') loop
    d := pg_get_functiondef(f.oid);
    if position('''Strip report''' in d) = 0 then continue; end if;
    n := n + 1;
    if position('''Tear Down Report''' in d) = 0 then
      execute replace(d, '''Strip report''', '''Tear Down Report'', ''Strip report''');
    end if;
  end loop;
  if n < 2 then raise exception 'Fungsi DO belum lengkap. Jalankan migration sebelumnya terlebih dahulu.'; end if;
end $mig$;
