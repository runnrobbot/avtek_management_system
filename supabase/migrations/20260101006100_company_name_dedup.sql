-- Master Customer & Vendor/Supplier: nama perusahaan dianggap sama bila hanya berbeda huruf besar/kecil, tanda baca, atau spasi
-- ("PT. ABC", "PT ABC", "pt.  abc", "PT.ABC" = satu perusahaan). Berlaku untuk form, tambah cepat, dan Import Excel.
-- Data lama yang sudah dobel tidak diubah/dihapus; hanya data baru atau nama yang diubah yang diperiksa.
-- Part Number tetap dicocokkan persis (tanpa spasi awal/akhir, huruf besar/kecil diabaikan): PN dengan/tanpa strip bisa barang berbeda.

create or replace function public._company_key(p text) returns text language sql immutable as $$
  select btrim(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]+', ' ', 'g'))
$$;

-- spasi ganda di tengah nama dirapikan saat disimpan
create or replace function public._normalize_customer() returns trigger language plpgsql as $$
begin
  new.name := regexp_replace(btrim(new.name), '\s+', ' ', 'g'); new.code := upper(btrim(new.code)); new.email := btrim(new.email);
  new.contact := btrim(new.contact); new.country := btrim(new.country); new.address := btrim(new.address);
  new.city := btrim(new.city); new.province := btrim(new.province);
  return new;
end $$;

create or replace function public._company_name_unique() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if tg_op = 'UPDATE' and public._company_key(new.name) = public._company_key(old.name) then return new; end if;
  execute format('select name from public.%I where public._company_key(name) = $1 and id <> $2 limit 1', tg_table_name)
    into v using public._company_key(new.name), new.id;
  if v is not null then
    raise exception using errcode = 'unique_violation', message = format('Nama %s sudah terdaftar sebagai %s.', new.name, v);
  end if;
  return new;
end $$;
revoke all on function public._company_name_unique() from public, anon, authenticated;

create index if not exists customers_company_key_idx on public.customers (public._company_key(name));
create index if not exists vendors_company_key_idx on public.vendors (public._company_key(name));

-- nama trigger diawali *_norm_ supaya berjalan setelah *_norm (perapian)
drop trigger if exists customers_norm_name_unique on public.customers;
create trigger customers_norm_name_unique before insert or update of name on public.customers
  for each row execute function public._company_name_unique();
drop trigger if exists vendors_norm_name_unique on public.vendors;
create trigger vendors_norm_name_unique before insert or update of name on public.vendors
  for each row execute function public._company_name_unique();

-- Daftar nama yang sudah dobel menurut aturan baru (untuk dirapikan manual oleh admin):
--   select _company_key(name) k, array_agg(name) from public.customers group by 1 having count(*) > 1;
--   select _company_key(name) k, array_agg(name) from public.vendors group by 1 having count(*) > 1;
