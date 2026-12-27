-- 0132 (Firman, 27 Des): halaman Penomoran Dokumen diselaraskan dengan dokumen yang berjalan.
--   1. Nomor terakhir Koreksi Stok (ADJ) dapat ditetapkan Maintenance Manager seperti dokumen lain.
--   2. Seri MT SUP tidak dapat ditambahkan atau diaktifkan lagi (nomor MT.SUP.… berasal dari Jenis MT Support).
-- Nomor yang sudah terbit dan urutan yang berjalan tidak berubah. Jalankan setelah 0131. Aman dijalankan ulang.

-- admin_set_counter: dari 0087, ditambah ADJ
create or replace function public.admin_set_counter(p_key text, p_last_no integer)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|RN-RO|PL|DO|RQ|SQ|SO|ADJ|PDR|JO|JO-HR|JOW-CS|JOW-MC|JOW-CN|JOW-INT):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $$;

update public.number_series set active = false where doc_type = 'mt' and code = 'SUP' and active;

-- _normalize_series: dari 0019, ditambah penolakan seri SUP aktif
create or replace function public._normalize_series() returns trigger language plpgsql set search_path = public as $$
begin
  new.code := upper(btrim(new.code)); new.label := btrim(new.label);
  if new.doc_type = 'mt' and new.code = 'SUP' and new.active then
    raise exception 'Seri SUP tidak dipakai lagi. Pilih Jenis MT Support saat membuat MT (nomor MT.SUP.…).' using errcode = 'P0001';
  end if;
  return new;
end $$;
