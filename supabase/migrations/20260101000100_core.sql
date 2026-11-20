-- AVTEK Internal Management System — inti: role, profil pengguna, audit trail, penomoran dokumen, master data.
-- Konvensi: tabel transaksi hanya boleh diubah lewat fungsi RPC (SECURITY DEFINER) yang memvalidasi role & prosedur.
--           Master data (Part Number, Customer) diubah langsung lewat tabel dengan RLS + trigger audit.

-- ---------------------------------------------------------------------------------------------------------------
-- Role sesuai pembagian tugas AVTEK (tidak ada role tambahan).
create type public.app_role as enum (
  'sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'maintenance_manager'
);
create type public.civ_mil as enum ('Civil', 'Military');
create type public.shop_line as enum ('Workshop', 'Hangar');
create type public.mat_category as enum ('ROTABLE', 'CONSUMABLE', 'RAW MATERIAL', 'CHEMICAL', 'TOOLS');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null default '',
  title text not null default '',
  role public.app_role,
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.profiles is 'Profil pengguna. Akun baru belum aktif & tanpa role sampai diaktifkan Maintenance Manager.';

-- Profil dibuat otomatis saat user mendaftar lewat Supabase Auth.
create or replace function public._on_auth_user_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public._on_auth_user_created();

-- Role pengguna yang sedang login (null bila belum aktif).
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;
create or replace function public.has_role(variadic r public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = any (r), false)
$$;
create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() is not null
$$;

-- Dipanggil di awal setiap RPC: memastikan akun aktif dan role berwenang.
create or replace function public._require(variadic r public.app_role[]) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or not p.active or p.role is null then
    raise exception 'Akun belum aktif atau belum memiliki role.' using errcode = '42501';
  end if;
  if not (p.role = any (r)) then
    raise exception 'Akses ditolak: role % tidak berwenang untuk aksi ini.', p.role using errcode = '42501';
  end if;
  return p;
end $$;

-- Kesalahan aturan bisnis (pesan ditampilkan apa adanya ke pengguna).
create or replace function public._fail(msg text) returns void
language plpgsql as $$ begin raise exception '%', msg using errcode = 'P0001'; end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Matriks hak baca per jenis dokumen. Dipakai oleh RLS tabel, lampiran, dan Storage.
create or replace function public.can_read_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case doc_type
    when 'part_number' then public.is_active_user()
    when 'customer' then public.is_active_user()
    when 'pn_request' then public.is_active_user()
    when 'quotation' then public.has_role('sales', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'store', 'engineering')
    when 'mt' then public.is_active_user()
    when 'po' then public.has_role('purchasing', 'store', 'maintenance_manager')
    when 'ro' then public.has_role('purchasing', 'store', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'rn' then public.has_role('store', 'purchasing', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'pl' then public.has_role('store', 'production', 'ppic_hangar', 'ppic_workshop', 'maintenance_manager')
    when 'do' then public.has_role('store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager')
    when 'jo' then public.is_active_user()
    when 'us' then public.is_active_user()
    when 'stock' then public.is_active_user()
    when 'ledger' then public.has_role('store', 'purchasing', 'maintenance_manager', 'engineering')
    when 'so' then public.has_role('store', 'maintenance_manager')
    when 'profile' then public.has_role('maintenance_manager')
    else false
  end
$$;

-- Hak unggah lampiran per jenis dokumen.
create or replace function public.can_attach_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case doc_type
    when 'part_number' then public.has_role('engineering')
    when 'customer' then public.has_role('maintenance_manager')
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
    else false
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- Audit trail. Hanya ditulis oleh fungsi/trigger; tidak ada policy insert/update/delete untuk klien.
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references public.profiles (id),
  user_name text not null default '',
  user_role public.app_role,
  action text not null,
  doc_type text not null,
  doc_id uuid,
  doc_no text,
  from_status text,
  to_status text,
  related text,
  details jsonb not null default '{}'::jsonb
);
create index audit_log_doc_idx on public.audit_log (doc_type, doc_id);
create index audit_log_at_idx on public.audit_log (at desc);

create or replace function public._audit(
  p_action text, p_doc_type text, p_doc_id uuid, p_doc_no text,
  p_from text default null, p_to text default null, p_related text default null, p_details jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  insert into public.audit_log (user_id, user_name, user_role, action, doc_type, doc_id, doc_no, from_status, to_status, related, details)
  values (p.id, coalesce(nullif(p.full_name, ''), p.email, ''), p.role, p_action, p_doc_type, p_doc_id, p_doc_no, p_from, p_to, p_related, coalesce(p_details, '{}'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Penomoran dokumen. Satu baris per (jenis, tahun); increment atomik lewat upsert.
-- Aturan reset per tahun = asumsi (pending confirmation); Maintenance Manager dapat menetapkan nomor awal saat go-live.
create table public.doc_counters (
  key text primary key,
  last_no integer not null default 0 check (last_no >= 0),
  updated_at timestamptz not null default now()
);
create or replace function public._next_no(p_key text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.doc_counters as c (key, last_no) values (p_key, 1)
  on conflict (key) do update set last_no = c.last_no + 1, updated_at = now()
  returning last_no into n;
  return n;
end $$;
-- lpad yang tidak memotong angka > lebar.
create or replace function public._pad(n integer, w integer) returns text
language sql immutable as $$ select case when length(n::text) >= w then n::text else lpad(n::text, w, '0') end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Stempel created_by/updated_by (tidak dapat dipalsukan klien) untuk tabel master.
create or replace function public._stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_at := now();
  else
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;

-- Audit generik untuk perubahan master data (diff kolom pada details).
create or replace function public._audit_master() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  diff jsonb := '{}'::jsonb; k text; o jsonb; n jsonb := to_jsonb(new);
  label text := coalesce(n ->> 'pn', n ->> 'name');
  dt text := case tg_table_name when 'part_numbers' then 'part_number' else 'customer' end;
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

-- ---------------------------------------------------------------------------------------------------------------
-- Master Part Number. Dikelola Engineering. Type hanya ROT/CON yang terkonfirmasi; kategori lain = null (belum ditetapkan).
create table public.part_numbers (
  id uuid primary key default gen_random_uuid(),
  pn text not null check (btrim(pn) <> ''),
  description text not null check (btrim(description) <> ''),
  alt_pn text not null default '',
  manufacturer text not null default '',
  uom text not null default 'EA' check (btrim(uom) <> ''),
  category public.mat_category not null,
  type_code text generated always as (
    case category when 'ROTABLE' then 'ROT' when 'CONSUMABLE' then 'CON' else null end
  ) stored,
  effectivity text not null default '',
  specification text not null default '',
  remarks text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create unique index part_numbers_pn_uq on public.part_numbers (upper(btrim(pn)));
create index part_numbers_desc_idx on public.part_numbers (upper(description));
create trigger part_numbers_stamp before insert or update on public.part_numbers for each row execute function public._stamp();
create trigger part_numbers_audit after insert or update on public.part_numbers for each row execute function public._audit_master();

-- Master Customer. Dikelola Maintenance Manager.
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  code text not null default '',
  name text not null check (btrim(name) <> ''),
  category public.civ_mil not null,
  address text not null default '',
  contact text not null default '',
  phone text not null default '',
  email text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create unique index customers_name_uq on public.customers (upper(btrim(name)));
create unique index customers_code_uq on public.customers (upper(btrim(code))) where btrim(code) <> '';
create trigger customers_stamp before insert or update on public.customers for each row execute function public._stamp();
create trigger customers_audit after insert or update on public.customers for each row execute function public._audit_master();

-- Normalisasi input master (trim, PN uppercase tidak dipaksakan karena PN pabrikan bisa case-sensitive secara visual).
create or replace function public._normalize_pn() returns trigger language plpgsql as $$
begin
  new.pn := btrim(new.pn); new.description := btrim(new.description); new.uom := upper(btrim(new.uom)); new.alt_pn := btrim(new.alt_pn);
  return new;
end $$;
create or replace function public._normalize_customer() returns trigger language plpgsql as $$
begin
  new.name := btrim(new.name); new.code := upper(btrim(new.code)); new.email := btrim(new.email);
  return new;
end $$;
create trigger part_numbers_norm before insert or update on public.part_numbers for each row execute function public._normalize_pn();
create trigger customers_norm before insert or update on public.customers for each row execute function public._normalize_customer();
