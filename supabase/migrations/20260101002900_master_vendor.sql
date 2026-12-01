-- 0029: Master Vendor / Supplier, disusun sama seperti Master Customer.
--  * Field: Kode, Nama perusahaan, Nama PIC, Alamat, Negara, Telepon, Email, Status Active/Deactive.
--  * Dibaca semua pengguna aktif (dipakai form PO/RO); dikelola Maintenance Manager; tidak ada DELETE (Deactive saja).
--  * Vendor baru dapat ditambahkan langsung dari form PO/RO oleh Purchasing (vendor_quick_create).
--  * Setiap perubahan tercatat di audit trail; lampiran dapat diunggah MM; halaman dapat diatur on/off per divisi.

create table if not exists public.vendors (
  id uuid primary key default gen_random_uuid(),
  code text not null default '',
  name text not null check (btrim(name) <> ''),
  address text not null default '',
  contact text not null default '',
  country text not null default '',
  phone text not null default '',
  email text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create unique index if not exists vendors_name_uq on public.vendors (upper(btrim(name)));
create unique index if not exists vendors_code_uq on public.vendors (upper(btrim(code))) where btrim(code) <> '';
create trigger vendors_stamp before insert or update on public.vendors for each row execute function public._stamp();
create trigger vendors_norm before insert or update on public.vendors for each row execute function public._normalize_customer();

-- audit master: tabel vendors dicatat sebagai doc_type 'vendor'
create or replace function public._audit_master() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  diff jsonb := '{}'::jsonb; k text; o jsonb; n jsonb := to_jsonb(new);
  label text := coalesce(n ->> 'pn', n ->> 'name');
  dt text := case tg_table_name when 'part_numbers' then 'part_number' when 'vendors' then 'vendor' else 'customer' end;
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    for k in select jsonb_object_keys(n) loop
      if k not in ('updated_at', 'updated_by', 'created_at', 'created_by') and (o -> k) is distinct from (n -> k) then
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      end if;
    end loop;
    if diff = '{}'::jsonb then return new; end if;
    perform public._audit('Update', dt, new.id, label, null, null, null, diff);
  else
    perform public._audit('Create', dt, new.id, label, null, case when (n ->> 'active')::boolean then 'Active' else 'Inactive' end);
  end if;
  return new;
end $$;
create trigger vendors_audit after insert or update on public.vendors for each row execute function public._audit_master();

-- akses: data vendor terbaca semua pengguna aktif (seperti customer); menu dapat diatur per divisi
create or replace function public.can_read_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.my_role() is null then false
    when doc_type = 'profile' then public.my_role() = 'maintenance_manager'
    when doc_type in ('part_number', 'customer', 'vendor', 'pn_request') then true
    else public._page_on(public.my_role(), doc_type) or public._data_needed(public.my_role(), doc_type)
  end
$$;
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr']
$$;
create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case
    when r = 'maintenance_manager' then true
    when p in ('part_number', 'customer', 'vendor') then true   -- menu master (data tetap terbaca semua)
    else case r
      when 'sales' then p in ('quotation')
      when 'store' then p in ('rn', 'pdr', 'mt', 'pl', 'do', 'stock', 'ledger', 'so')
      when 'ppic_workshop' then p in ('jo', 'us', 'mt')
      when 'ppic_hangar' then p in ('mt', 'jo', 'us')
      when 'engineering' then p in ('mt')
      when 'production' then p in ('mt', 'pl')
      when 'purchasing' then p in ('po', 'ro', 'stock', 'ledger')
      when 'quality' then p in ('qs', 'pdr', 'rn')
      else false
    end
  end
$$;

alter table public.vendors enable row level security;
revoke all on public.vendors from anon, public;
revoke insert, update, delete, truncate on public.vendors from authenticated;
grant select, insert, update on public.vendors to authenticated;
create policy vendors_read on public.vendors for select to authenticated using (public.can_read_doc('vendor'));
create policy vendors_insert on public.vendors for insert to authenticated with check (public.has_role('maintenance_manager'));
create policy vendors_update on public.vendors for update to authenticated using (public.has_role('maintenance_manager')) with check (public.has_role('maintenance_manager'));

-- lampiran master vendor (mis. sertifikat, NPWP) oleh Maintenance Manager
alter table public.attachments drop constraint if exists attachments_doc_type_check;
alter table public.attachments add constraint attachments_doc_type_check
  check (doc_type in ('part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'jo', 'us', 'so', 'pdr'));
create or replace function public.can_attach_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_read_doc(doc_type) and case doc_type
    when 'part_number' then public.has_role('engineering')
    when 'customer' then public.has_role('maintenance_manager')
    when 'vendor' then public.has_role('maintenance_manager')
    when 'quotation' then public.has_role('sales')
    when 'mt' then public.has_role('store', 'sales', 'ppic_hangar', 'production', 'maintenance_manager')
    when 'po' then public.has_role('purchasing')
    when 'ro' then public.has_role('purchasing')
    when 'rn' then public.has_role('store')
    when 'pl' then public.has_role('store', 'production')
    when 'do' then public.has_role('store')
    when 'jo' then public.has_role('ppic_workshop', 'ppic_hangar')
    when 'us' then public.has_role('store', 'engineering', 'ppic_workshop', 'ppic_hangar', 'production')
    when 'so' then public.has_role('store')
    when 'pdr' then public.has_role('store', 'quality')
    else false
  end
$$;

-- vendor baru langsung dari form PO/RO; nama yang sama (tanpa beda huruf besar/kecil) memakai data yang sudah ada
create or replace function public.vendor_quick_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing', 'maintenance_manager'); v public.vendors; v_id uuid; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  if v_name = '' then perform public._fail('Nama perusahaan wajib diisi.'); end if;
  select * into v from public.vendors where lower(btrim(name)) = lower(v_name) limit 1;
  if v.id is not null then
    if not v.active then perform public._fail(format('Vendor %s sudah terdaftar dengan status Deactive. Hubungi Maintenance Manager untuk mengaktifkan.', v.name)); end if;
    return v.id;
  end if;
  insert into public.vendors (code, name, address, contact, country, phone, email, created_by)
  values (upper(btrim(coalesce(p ->> 'code', ''))), v_name, btrim(coalesce(p ->> 'address', '')), btrim(coalesce(p ->> 'contact', '')),
    btrim(coalesce(p ->> 'country', '')), btrim(coalesce(p ->> 'phone', '')), btrim(coalesce(p ->> 'email', '')), me.id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.vendor_quick_create(jsonb) from public, anon;
grant execute on function public.vendor_quick_create(jsonb) to authenticated;
