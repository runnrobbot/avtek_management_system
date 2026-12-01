-- 0026: Store dapat menambah customer baru langsung dari form Receiving Notice (US Component),
-- sama seperti Sales di form quotation. Nama yang sudah ada (tanpa beda huruf besar/kecil) memakai data lama.
create or replace function public.customer_quick_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'store', 'maintenance_manager'); c public.customers; v_id uuid; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  if v_name = '' then perform public._fail('Nama perusahaan wajib diisi.'); end if;
  select * into c from public.customers where lower(btrim(name)) = lower(v_name) limit 1;
  if c.id is not null then
    if not c.active then perform public._fail(format('Customer %s sudah terdaftar dengan status Deactive. Hubungi Maintenance Manager untuk mengaktifkan.', c.name)); end if;
    return c.id;
  end if;
  insert into public.customers (code, name, address, contact, country, phone, email, created_by)
  values (upper(btrim(coalesce(p ->> 'code', ''))), v_name, btrim(coalesce(p ->> 'address', '')), btrim(coalesce(p ->> 'contact', '')),
    btrim(coalesce(p ->> 'country', '')), btrim(coalesce(p ->> 'phone', '')), btrim(coalesce(p ->> 'email', '')), me.id)
  returning id into v_id;
  return v_id;
end $$;
