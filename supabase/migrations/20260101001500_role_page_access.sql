-- Akses halaman per divisi (role), diatur Maintenance Manager dengan saklar on/off.
-- - Default = matriks akses bawaan (_default_access). Tabel role_access hanya menyimpan PERUBAHAN dari default.
-- - Mematikan halaman menutup menu DAN data halaman itu (RLS memakai can_read_doc).
-- - Master data (Part Number, Customer, Pengajuan PN) tetap dapat dibaca karena dipakai form lain; saklarnya hanya menu.
-- - Hak aksi (buat/approve/dst.) tetap mengikuti role pada RPC; saklar tidak memberi hak tulis.
-- - Akses Maintenance Manager tidak dapat diubah (mencegah terkunci dari pengaturan).

create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs']
$$;

create or replace function public._default_access(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case p
    when 'part_number' then true
    when 'customer' then true
    when 'pn_request' then true
    when 'mt' then true
    when 'jo' then true
    when 'us' then true
    when 'stock' then true
    when 'quotation' then r in ('sales', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'store', 'engineering')
    when 'po' then r in ('purchasing', 'store', 'maintenance_manager')
    when 'ro' then r in ('purchasing', 'store', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'rn' then r in ('store', 'purchasing', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'pl' then r in ('store', 'production', 'maintenance_manager')
    when 'do' then r in ('store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager')
    when 'ledger' then r in ('store', 'purchasing', 'maintenance_manager', 'engineering')
    when 'so' then r in ('store', 'maintenance_manager')
    when 'qs' then r in ('quality', 'maintenance_manager')
    else false
  end
$$;

create table public.role_access (
  role public.app_role not null check (role <> 'maintenance_manager'),
  page text not null check (page = any (public._access_pages())),
  enabled boolean not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  primary key (role, page)
);
alter table public.role_access enable row level security;
revoke all on public.role_access from anon, public;
revoke insert, update, delete, truncate on public.role_access from authenticated;
grant select on public.role_access to authenticated;
create policy role_access_read on public.role_access for select to authenticated using (public.has_role('maintenance_manager'));

-- Status halaman efektif untuk satu role.
create or replace function public._page_on(r public.app_role, p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when r is null then false
    when r = 'maintenance_manager' then public._default_access(r, p)
    else coalesce((select a.enabled from public.role_access a where a.role = r and a.page = p), public._default_access(r, p))
  end
$$;

create or replace function public.can_read_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.my_role() is null then false
    when doc_type = 'profile' then public.my_role() = 'maintenance_manager'
    when doc_type in ('part_number', 'customer', 'pn_request') then true
    else public._page_on(public.my_role(), doc_type)
  end
$$;

-- Register Quality System: dibaca bila halaman 'qs' aktif; diisi divisi Quality & Maintenance Manager.
create or replace function public.qs_can_read() returns boolean
language sql stable security definer set search_path = public as $$ select public.can_read_doc('qs') $$;
create or replace function public.qs_can_write() returns boolean
language sql stable security definer set search_path = public as $$ select public.can_read_doc('qs') and public.has_role('quality', 'maintenance_manager') $$;

-- Peta halaman untuk pengguna yang login (dipakai menu aplikasi).
create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(p, public._page_on(public.my_role(), p)), '{}'::jsonb) from unnest(public._access_pages()) p
$$;

-- Matriks lengkap untuk halaman pengaturan (hanya Maintenance Manager).
create or replace function public.role_access_matrix()
returns table (role public.app_role, page text, enabled boolean, is_default boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require('maintenance_manager');
  return query
    select r.r, p.p, public._page_on(r.r, p.p), not exists (select 1 from public.role_access a where a.role = r.r and a.page = p.p)
    from unnest(enum_range(null::public.app_role)) r (r), unnest(public._access_pages()) p (p)
    where r.r <> 'maintenance_manager';
end $$;

create or replace function public.role_access_set(p_role public.app_role, p_page text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); v_before boolean;
begin
  if p_role is null or p_role = 'maintenance_manager' then perform public._fail('Akses Maintenance Manager tidak dapat diubah.'); end if;
  if not (p_page = any (public._access_pages())) then perform public._fail(format('Halaman %s tidak dikenal.', p_page)); end if;
  if p_enabled is null then perform public._fail('Status akses wajib diisi.'); end if;
  v_before := public._page_on(p_role, p_page);
  if p_enabled = public._default_access(p_role, p_page) then
    delete from public.role_access where role = p_role and page = p_page;            -- kembali ke default: tidak disimpan
  else
    insert into public.role_access (role, page, enabled, updated_by) values (p_role, p_page, p_enabled, me.id)
    on conflict (role, page) do update set enabled = excluded.enabled, updated_by = me.id, updated_at = now();
  end if;
  if v_before is distinct from p_enabled then
    perform public._audit('Update Page Access', 'profile', null, p_role::text, case when v_before then 'On' else 'Off' end,
      case when p_enabled then 'On' else 'Off' end, p_page, jsonb_build_object('role', p_role, 'page', p_page));
  end if;
end $$;

create or replace function public.role_access_reset(p_role public.app_role)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); n integer;
begin
  delete from public.role_access where role = p_role;
  get diagnostics n = row_count;
  if n > 0 then perform public._audit('Reset Page Access', 'profile', null, p_role::text, null, 'Default', null, jsonb_build_object('role', p_role, 'changes_removed', n, 'by', me.id)); end if;
end $$;

revoke all on function public.my_access(), public.role_access_matrix(), public.role_access_set(public.app_role, text, boolean), public.role_access_reset(public.app_role) from public, anon;
grant execute on function public.my_access(), public.role_access_matrix(), public.role_access_set(public.app_role, text, boolean), public.role_access_reset(public.app_role) to authenticated;
