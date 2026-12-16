-- 0083 (Firman, 16 Des): Store (dan role pembuat MT lain) tidak dapat mengambil SQ / RQ di Buat MT.
-- Penyebab: daftar dan item RQ/SQ dibaca langsung dari tabel quotations / quotation_items, sedangkan akses baca Quotation
-- hanya untuk Sales / PPIC / MM; Sales sendiri tidak membuka halaman MT. Pemilih kosong untuk Store.
-- Kini lewat RPC security definer, hanya untuk pembuat MT (akses halaman MT, bukan Engineering), dan hanya data yang dibutuhkan
-- form MT (tanpa harga): nomor, customer, subject, status + baris PN / deskripsi / qty / UOM.
-- Aturan tetap: hanya RQ/SQ Approved; SQ yang SAMA yang sudah dipakai MT aktif disembunyikan (0078), SQ lain customer yang sama tetap muncul.

drop function if exists public.mt_sq_options(text);   -- 0082 (security invoker) digantikan

create or replace function public._mt_quote_reader() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_active_user() and public.can_read_doc('mt') and public.my_role()::text <> 'engineering'
$$;
revoke all on function public._mt_quote_reader() from public, anon, authenticated;

create or replace function public.mt_quote_options(p_type text, p_search text default '', p_id uuid default null)
returns table (id uuid, no text, type text, status text, subject text, customer_snapshot jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare s text := btrim(coalesce(p_search, ''));
begin
  if not public._mt_quote_reader() then perform public._fail('Role Anda tidak dapat menerbitkan MT.'); end if;
  if p_type not in ('RQ', 'SQ') then perform public._fail('Jenis quotation wajib RQ atau SQ.'); end if;
  return query
  select q.id, q.no, q.type::text, q.status::text, q.subject, jsonb_build_object('name', q.customer_snapshot ->> 'name'), q.created_at
  from public.quotations q
  where q.type::text = p_type and q.status = 'Approved'
    and (p_id is null or q.id = p_id)
    and (s = '' or q.no ilike '%' || s || '%' or coalesce(q.subject, '') ilike '%' || s || '%'
         or coalesce(q.customer_snapshot ->> 'name', '') ilike '%' || s || '%')
    and (p_type <> 'SQ' or p_id is not null or not exists (select 1 from public.mt_sq_used(array[q.id])))
  order by q.created_at desc
  limit 30;
end $$;
revoke all on function public.mt_quote_options(text, text, uuid) from public, anon;
grant execute on function public.mt_quote_options(text, text, uuid) to authenticated;

create or replace function public.mt_quote_lines(p_id uuid)
returns table (line_no integer, part_number_id uuid, pn text, description text, qty numeric, uom text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public._mt_quote_reader() then perform public._fail('Role Anda tidak dapat menerbitkan MT.'); end if;
  if not exists (select 1 from public.quotations q where q.id = p_id and q.status = 'Approved') then
    perform public._fail('Quotation tidak ditemukan atau belum disetujui customer.');
  end if;
  return query select i.line_no, i.part_number_id, i.pn, i.description, i.qty, i.uom
    from public.quotation_items i where i.quotation_id = p_id order by i.line_no;
end $$;
revoke all on function public.mt_quote_lines(uuid) from public, anon;
grant execute on function public.mt_quote_lines(uuid) to authenticated;

-- Form DO (Store): kepala RQ/SQ untuk isian tujuan & referensi (Deliver to, Ref Customer, Reff Internal), tanpa harga.
-- Sebelumnya dibaca langsung dari tabel quotations sehingga gagal untuk Store.
create or replace function public.do_quotation_head(p_quotation uuid)
returns table (id uuid, no text, type text, customer_snapshot jsonb, customer_approval_ref text, customer_approval_date date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  return query select q.id, q.no, q.type::text, q.customer_snapshot, q.customer_approval_ref, q.customer_approval_date
    from public.quotations q where q.id = p_quotation and q.status = 'Approved';
  if not found then perform public._fail('RQ/SQ tidak ditemukan atau belum disetujui customer.'); end if;
end $$;
revoke all on function public.do_quotation_head(uuid) from public, anon;
grant execute on function public.do_quotation_head(uuid) to authenticated;
