-- 0115 (Firman, 23 Des): password pengguna dikelola lewat Maintenance Manager (MM), tanpa email.
--   1. MM dapat menetapkan password baru untuk pengguna lain (admin_set_password).
--   2. Lupa password: pengguna mengisi email di halaman login → kode 8 angka muncul di halaman Pengguna & Role milik MM →
--      MM memberikan kode itu ke pengguna → pengguna mengisi kode dan password baru di halaman login.
-- Pengaman: kode acak kriptografis, berlaku 60 menit, sekali pakai, maks. 5 kali salah. Selama kode masih berlaku tidak dibuat kode
-- baru (juga setelah 5 kali salah), jadi kode tidak dapat ditebak berulang-ulang. Halaman login tidak memberi tahu apakah suatu
-- email terdaftar. Password dan kode tidak pernah dicatat di audit trail. Setelah password diganti, sesi login lama diputus.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

do $$ begin
  if not has_table_privilege(current_user, 'auth.users', 'UPDATE') or not has_table_privilege(current_user, 'auth.sessions', 'DELETE') then
    raise exception '0115 dibatalkan: role % tidak boleh mengubah auth.users / auth.sessions. Jalankan lewat SQL Editor Supabase (role postgres).', current_user;
  end if;
end $$;

create table if not exists public.password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  code text not null,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '60 minutes',
  attempts integer not null default 0,
  closed_at timestamptz,
  closed_reason text not null default '' check (closed_reason in ('', 'used', 'dismissed', 'replaced', 'set_by_mm'))
);
create unique index if not exists password_resets_open_idx on public.password_resets (user_id) where closed_at is null;
alter table public.password_resets enable row level security;
revoke all on public.password_resets from public, anon, authenticated;
grant select on public.password_resets to authenticated;
drop policy if exists password_resets_mm on public.password_resets;
create policy password_resets_mm on public.password_resets for select to authenticated using (public.my_role() = 'maintenance_manager');

-- internal: ganti password (hash bcrypt, sama dengan Supabase Auth) dan putuskan sesi login lama
create or replace function public._set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if char_length(coalesce(p_password, '')) < 8 then perform public._fail('Password minimal 8 karakter.'); end if;
  if octet_length(p_password) > 72 then perform public._fail('Password maksimal 72 karakter.'); end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf', 10)), updated_at = now() where id = p_user;
  if not found then perform public._fail('Pengguna tidak ditemukan.'); end if;
  delete from auth.sessions where user_id = p_user;
end $$;
revoke all on function public._set_password(uuid, text) from public, anon, authenticated;

create or replace function public.admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); t public.profiles;
begin
  select * into t from public.profiles where id = p_user;
  if t.id is null then perform public._fail('Pengguna tidak ditemukan.'); end if;
  if t.id = me.id then perform public._fail('Password akun sendiri diganti lewat Profil saya.'); end if;
  perform public._set_password(t.id, p_password);
  update public.password_resets set closed_at = now(), closed_reason = 'set_by_mm' where user_id = t.id and closed_at is null;
  perform public._audit('Set Password', 'profile', t.id, t.email);
end $$;
revoke all on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- Halaman login (belum masuk). Selalu berhasil tanpa keterangan, agar email terdaftar tidak dapat ditebak.
create or replace function public.password_reset_request(p_email text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t public.profiles;
begin
  select * into t from public.profiles where lower(email) = lower(btrim(coalesce(p_email, ''))) limit 1 for update;
  if t.id is null then return; end if;
  if exists (select 1 from public.password_resets where user_id = t.id and closed_reason in ('', 'dismissed') and expires_at > now()) then return; end if;
  update public.password_resets set closed_at = now(), closed_reason = 'replaced' where user_id = t.id and closed_at is null;
  insert into public.password_resets (user_id, code)
  values (t.id, lpad(((('x' || encode(gen_random_bytes(6), 'hex'))::bit(48)::bigint) % 100000000)::text, 8, '0'));
  insert into public.audit_log (user_id, user_name, user_role, action, doc_type, doc_id, doc_no)
  values (t.id, coalesce(nullif(t.full_name, ''), t.email), t.role, 'Request Password Reset', 'profile', t.id, t.email);
end $$;
revoke all on function public.password_reset_request(text) from public;
grant execute on function public.password_reset_request(text) to anon, authenticated;

-- 'ok' | 'invalid' (kode salah / kedaluwarsa / email tidak ada) | 'weak'. Memakai nilai balik, bukan error, agar hitungan salah tersimpan.
create or replace function public.password_reset_confirm(p_email text, p_code text, p_password text) returns text
language plpgsql security definer set search_path = public as $$
declare t public.profiles; r public.password_resets;
begin
  if char_length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then return 'weak'; end if;
  select * into t from public.profiles where lower(email) = lower(btrim(coalesce(p_email, ''))) limit 1;
  select * into r from public.password_resets where user_id = t.id and closed_at is null for update;
  if r.id is null or r.expires_at <= now() or r.attempts >= 5 then return 'invalid'; end if;
  if regexp_replace(coalesce(p_code, ''), '\D', '', 'g') <> r.code then
    update public.password_resets set attempts = attempts + 1 where id = r.id;
    return 'invalid';
  end if;
  perform public._set_password(t.id, p_password);
  update public.password_resets set closed_at = now(), closed_reason = 'used' where id = r.id;
  insert into public.audit_log (user_id, user_name, user_role, action, doc_type, doc_id, doc_no)
  values (t.id, coalesce(nullif(t.full_name, ''), t.email), t.role, 'Reset Password', 'profile', t.id, t.email);
  return 'ok';
end $$;
revoke all on function public.password_reset_confirm(text, text, text) from public;
grant execute on function public.password_reset_confirm(text, text, text) to anon, authenticated;

-- MM menolak permintaan (mis. bukan pengguna itu yang meminta). Kode langsung tidak berlaku; permintaan baru bisa dibuat setelah masa kode lama habis.
create or replace function public.password_reset_dismiss(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); r public.password_resets; t public.profiles;
begin
  update public.password_resets set closed_at = now(), closed_reason = 'dismissed' where id = p_id and closed_at is null returning * into r;
  if r.id is null then perform public._fail('Permintaan ini sudah selesai.'); end if;
  select * into t from public.profiles where id = r.user_id;
  perform public._audit('Dismiss Password Reset', 'profile', t.id, t.email);
end $$;
revoke all on function public.password_reset_dismiss(uuid) from public, anon;
grant execute on function public.password_reset_dismiss(uuid) to authenticated;

-- realtime: permintaan baru langsung tampil di layar MM
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'password_resets') then
    alter publication supabase_realtime add table public.password_resets;
  end if;
end $$;
