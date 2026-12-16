-- 0082 (Firman, 16 Des): pilihan SQ di Buat MT.
-- Aturan tetap (0078): yang ditolak hanya SQ yang SAMA (nomor yang sama) bila sudah dipakai MT aktif lain.
-- SQ lain milik customer yang sama tetap dapat ditarik selama Approved.
-- Perbaikan: sebelumnya layar mengambil 30 SQ Approved terbaru lalu membuang yang sudah dipakai, sehingga SQ lain yang
-- masih bebas (mis. customer sama, nomor berbeda) bisa tidak muncul; pencarian juga belum mencakup nama customer.
-- Kini penyaringan dilakukan di database sebelum dibatasi 30 baris, dan pencarian mencakup nomor, subject, dan customer.

create or replace function public.mt_sq_options(p_search text default '')
returns setof public.quotations
language sql stable security invoker set search_path = public as $$
  select q.*
  from public.quotations q
  where q.type = 'SQ' and q.status = 'Approved'
    and (coalesce(btrim(p_search), '') = ''
         or q.no ilike '%' || btrim(p_search) || '%'
         or coalesce(q.subject, '') ilike '%' || btrim(p_search) || '%'
         or coalesce(q.customer_snapshot ->> 'name', '') ilike '%' || btrim(p_search) || '%')
    and not exists (select 1 from public.mt_sq_used(array[q.id]))
  order by q.created_at desc
  limit 30
$$;
revoke all on function public.mt_sq_options(text) from public, anon;
grant execute on function public.mt_sq_options(text) to authenticated;
