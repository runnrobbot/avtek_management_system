import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/* Menjalankan migration SQL asli di PGlite (PostgreSQL WASM).
   Skema `auth` dan `storage` Supabase diganti stub minimal: auth.users, auth.uid() dari setting request.jwt.claim.sub,
   storage.buckets/objects + storage.foldername(). Ini menguji SQL, RPC, constraint, dan RLS â€” BUKAN koneksi Supabase sungguhan. */
const STUB = `
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}'::jsonb, encrypted_password text, updated_at timestamptz);
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema public, auth, storage to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant select, insert on storage.objects to authenticated;
`

export type Role = 'sales' | 'store' | 'ppic_workshop' | 'ppic_hangar' | 'engineering' | 'production' | 'purchasing' | 'maintenance_manager' | 'quality'

export class TestDb {
  constructor(public db: PGlite) {}
  /** `until`: berhenti sebelum migration ini (untuk menguji migration pemindahan / penghapusan data). */
  static async create(until?: string) {
    const db = new PGlite({ extensions: { pgcrypto } })
    await db.exec(STUB)
    const dir = path.resolve(import.meta.dirname, '../../supabase/migrations')
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql') && (!until || x < until)).sort()) {
      try { await db.exec(readFileSync(path.join(dir, f), 'utf8')) } catch (e) { throw new Error(`Migration ${f} gagal: ${(e as Error).message}`) }
    }
    // Seperti Supabase: objek dimiliki role `postgres` yang BUKAN superuser (BYPASSRLS). Fungsi security definer berjalan sebagai role ini.
    if (process.env.DB_NONSUPER) await db.exec(`
      create role supa_owner nosuperuser bypassrls; grant usage, create on schema public, auth, storage to supa_owner; do $x$ begin if to_regnamespace('extensions') is not null then grant usage on schema extensions to supa_owner; end if; end $x$;
      grant all on all tables in schema auth, storage to supa_owner; grant execute on all functions in schema auth, storage to supa_owner;
      do $$ declare r record; begin
        for r in select format('%s %s', case c.relkind when 'r' then 'table' when 'v' then 'view' when 'S' then 'sequence' when 'm' then 'materialized view' end, c.oid::regclass) obj
                 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') loop
          execute 'alter ' || r.obj || ' owner to supa_owner'; end loop;
        for r in select p.oid::regprocedure f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' loop
          execute 'alter function ' || r.f || ' owner to supa_owner'; end loop;
        for r in select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = 'public' and t.typtype in ('e', 'd') loop
          execute format('alter type public.%I owner to supa_owner', r.typname); end loop;
      end $$;`)
    return new TestDb(db)
  }
  /** Membuat user lewat auth.users (memicu trigger profil), lalu mengaktifkan role-nya sebagai superuser (setara bootstrap SQL). */
  async user(role: Role | null, name = role ?? 'pending', active = true) {
    const id = crypto.randomUUID()
    await this.db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${name}@avtek.test`, JSON.stringify({ full_name: name })])
    if (role) await this.db.query(`update public.profiles set role = $2, active = $3 where id = $1`, [id, role, active])
    return id
  }
  /** Menjalankan query sebagai role `authenticated` dengan auth.uid() = uid (RLS & grant berlaku). */
  async as<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
    await this.db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${uid ? 'authenticated' : 'anon'};`)
    try { return (await this.db.query<T>(sql, params)).rows } finally { await this.db.exec('reset role') }
  }
  async one<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []): Promise<T> {
    const r = await this.as<T>(uid, sql, params); return r[0]
  }
  async rpc<T = unknown>(uid: string, fn: string, args: unknown[]): Promise<T> {
    const ph = args.map((_, i) => `$${i + 1}`).join(', ')
    const r = await this.as<{ r: T }>(uid, `select public.${fn}(${ph}) as r`, args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)))
    return r[0]?.r
  }
  async sql<T = Record<string, unknown>>(sql: string, params: unknown[] = []) { await this.db.exec('reset role'); return (await this.db.query<T>(sql, params)).rows }
}
