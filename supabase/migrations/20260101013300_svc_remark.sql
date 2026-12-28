-- 0133 (Firman, 27 Des): catatan otomatis setelah hasil SVC tidak lagi menyebut verifikasi dokumen release (tombolnya sudah tidak ada).
--   'SVC — menunggu verifikasi dokumen release' menjadi 'SVC — pekerjaan selesai', termasuk pada komponen yang sudah tercatat.
-- Catatan yang ditulis sendiri oleh PPIC, status, dan hasil SVC tidak berubah. Jalankan setelah 0132. Aman dijalankan ulang.

-- us_set_svc: dari 0003, hanya teks catatan SVC yang berubah
create or replace function public.us_set_svc(p_id uuid, p_result public.svc_result, p_note text default '', p_svc_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering', 'ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if c.status in ('Delivered', 'At Vendor', 'At Store') then perform public._fail(format('Serviceability tidak dapat dinilai pada status %s.', c.status)); end if;
  if p_result = 'Not Assessed' then perform public._fail('Pilih hasil SVC, U/S, atau RAI.'); end if;
  if p_result <> 'SVC' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk hasil U/S atau RAI.'); end if;
  update public.us_components set svc = p_result, svc_date = coalesce(p_svc_date, current_date), svc_note = coalesce(p_note, ''),
    status = 'Completed', release_docs_by = null, release_docs_at = null, release_auth_by = null, release_auth_at = null,
    stage_note = case p_result when 'SVC' then 'SVC — pekerjaan selesai' else p_result::text || ' — menunggu keputusan tindak lanjut' end,
    updated_at = now()
  where id = c.id;
  perform public._audit('Set Serviceability', 'us', c.id, c.pn || ' / ' || c.sn, c.svc::text, p_result::text, null, jsonb_build_object('note', p_note));
end $$;

update public.us_components set stage_note = 'SVC — pekerjaan selesai' where stage_note = 'SVC — menunggu verifikasi dokumen release';
