-- 0057: Master Customer dan Master Vendor/Supplier mendapat kolom Kota (City) dan Provinsi/State,
-- mengikuti template Excel master (CODE, COMPANY NAME, ADDRESS, COUNTRY, CITY, PROVINCE / STATE, PHONE, EMAIL, PIC).
-- Snapshot customer pada RQ/SQ ikut menyimpan kota dan provinsi supaya tercetak pada blok alamat customer.

alter table public.customers add column if not exists city text not null default '';
alter table public.customers add column if not exists province text not null default '';
alter table public.vendors add column if not exists city text not null default '';
alter table public.vendors add column if not exists province text not null default '';

-- dipakai bersama oleh customers dan vendors (trigger *_norm)
create or replace function public._normalize_customer() returns trigger language plpgsql as $$
begin
  new.name := btrim(new.name); new.code := upper(btrim(new.code)); new.email := btrim(new.email);
  new.contact := btrim(new.contact); new.country := btrim(new.country); new.address := btrim(new.address);
  new.city := btrim(new.city); new.province := btrim(new.province);
  return new;
end $$;

-- quotation_save menyusun customer_snapshot dari Master Customer; tambahkan kota & provinsi setiap kali snapshot disusun ulang.
create or replace function public._quotation_snapshot_place() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.customers;
begin
  if tg_op = 'INSERT' or new.customer_snapshot is distinct from old.customer_snapshot or new.customer_id is distinct from old.customer_id then
    select * into c from public.customers where id = new.customer_id;
    if found then
      new.customer_snapshot := coalesce(new.customer_snapshot, '{}'::jsonb) || jsonb_build_object('city', c.city, 'province', c.province);
    end if;
  end if;
  return new;
end $$;
revoke all on function public._quotation_snapshot_place() from public, anon, authenticated;

drop trigger if exists quotations_snapshot_place on public.quotations;
create trigger quotations_snapshot_place before insert or update on public.quotations
  for each row execute function public._quotation_snapshot_place();
