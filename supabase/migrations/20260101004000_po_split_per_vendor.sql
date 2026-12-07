-- 0040: PO multi vendor diterbitkan sebagai PO terpisah per vendor.
--  Satu MT ref dengan 3 item dari 3 vendor menghasilkan 3 PO, masing-masing dengan nomor sendiri, satu vendor, dan item vendor itu.
--  Semua PO dibuat dalam satu transaksi: bila satu gagal, tidak ada PO yang terbit.
create or replace function public.po_create_many(p_groups jsonb)
returns uuid[] language plpgsql security invoker set search_path = public as $$
declare
  g jsonb; ids uuid[] := '{}'; n integer := 0;
begin
  if jsonb_typeof(p_groups) <> 'array' or jsonb_array_length(p_groups) = 0 then perform public._fail('PO minimal berisi satu vendor.'); end if;
  for g in select * from jsonb_array_elements(p_groups) loop
    n := n + 1;
    if btrim(coalesce(g -> 'p' ->> 'vendor_name', '')) = '' and coalesce(g -> 'p' ->> 'vendor_id', '') = '' then
      perform public._fail(format('PO ke-%s: vendor wajib diisi.', n));
    end if;
    ids := ids || public.po_create(coalesce(g -> 'p', '{}'::jsonb), g -> 'items');
  end loop;
  return ids;
end $$;
revoke all on function public.po_create_many(jsonb) from public, anon;
grant execute on function public.po_create_many(jsonb) to authenticated;
