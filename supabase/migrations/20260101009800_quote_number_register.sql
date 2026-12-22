-- 0098 · Register Nomor SQ / RQ (Pak Donny / Firman 22 Des)
-- Halaman tersendiri, terpisah dari modul Sales (RQ/SQ lama tidak berubah), untuk mencatat nomor SQ dan RQ secara manual atau impor Excel
-- (termasuk nomor format eksternal / proyek militer). Akses halaman 'qnum': bawaan hanya Maintenance Manager; divisi lain dibuka MM
-- lewat Pengguna & Role. Setiap nomor punya detail penggunaan (dokumen / halaman yang memakainya) di quote_number_uses.
-- Penarikan nomor ke halaman lain (PO, RN, JO, MT, DO, ...) belum dibuat — menunggu keputusan Firman; halaman tersebut nanti cukup
-- memanggil public._qnum_use / public._qnum_unuse sehingga detail penggunaan terisi otomatis.

create table if not exists public.quote_numbers (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('SQ', 'RQ')),
  no text not null check (btrim(no) <> '' and length(no) <= 100),
  doc_date date,
  customer text not null default '' check (length(customer) <= 300),
  description text not null default '' check (length(description) <= 1000),
  customer_wo text not null default '' check (length(customer_wo) <= 200),
  note text not null default '' check (length(note) <= 1000),
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
-- nomor unik per jenis (huruf besar/kecil dan spasi tepi diabaikan)
create unique index if not exists quote_numbers_type_no_key on public.quote_numbers (type, upper(btrim(no)));
create index if not exists quote_numbers_date_idx on public.quote_numbers (doc_date desc);

create table if not exists public.quote_number_uses (
  id uuid primary key default gen_random_uuid(),
  number_id uuid not null references public.quote_numbers (id) on delete restrict,
  doc_type text not null check (doc_type in ('po', 'ro', 'rn', 'jo', 'mt', 'do', 'pl', 'pdr', 'us')),
  doc_id uuid not null,
  doc_no text not null default '',
  used_by uuid references public.profiles (id),
  used_at timestamptz not null default now(),
  unique (number_id, doc_type, doc_id)
);
create index if not exists quote_number_uses_doc_idx on public.quote_number_uses (doc_type, doc_id);

-- halaman 'qnum' dapat diatur on/off per divisi; bawaan (_default_access) hanya Maintenance Manager
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr', 'project_cost', 'qnum']
$$;

-- isian dirapikan; nomor tidak boleh diganti setelah dipakai dokumen lain
create or replace function public._qnum_before() returns trigger language plpgsql set search_path = public as $$
begin
  new.type := upper(btrim(new.type)); new.no := btrim(new.no);
  new.customer := btrim(coalesce(new.customer, '')); new.description := btrim(coalesce(new.description, ''));
  new.customer_wo := btrim(coalesce(new.customer_wo, '')); new.note := btrim(coalesce(new.note, ''));
  if tg_op = 'UPDATE' then
    if (new.type, upper(new.no)) is distinct from (old.type, upper(old.no)) and exists (select 1 from public.quote_number_uses where number_id = old.id) then
      raise exception 'Nomor % sudah dipakai dokumen lain dan tidak dapat diganti.', old.no using errcode = 'P0001';
    end if;
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_by := auth.uid(); new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists quote_numbers_before on public.quote_numbers;
create trigger quote_numbers_before before insert or update on public.quote_numbers for each row execute function public._qnum_before();

create or replace function public._qnum_after() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public._audit('Create', 'qnum', new.id, new.type || ' ' || new.no, null, null, nullif(new.customer, ''));
  elsif tg_op = 'UPDATE' then
    perform public._audit('Update', 'qnum', new.id, new.type || ' ' || new.no, null, null, nullif(new.customer, ''),
      jsonb_build_object('before', to_jsonb(old) - 'updated_at' - 'updated_by', 'after', to_jsonb(new) - 'updated_at' - 'updated_by'));
  else
    perform public._audit('Delete', 'qnum', old.id, old.type || ' ' || old.no, null, null, nullif(old.customer, ''));
  end if;
  return null;
end $$;
drop trigger if exists quote_numbers_after on public.quote_numbers;
create trigger quote_numbers_after after insert or update or delete on public.quote_numbers for each row execute function public._qnum_after();

alter table public.quote_numbers enable row level security;
alter table public.quote_number_uses enable row level security;
revoke all on public.quote_numbers, public.quote_number_uses from anon, public;
revoke insert, update, delete, truncate on public.quote_numbers, public.quote_number_uses from authenticated;
grant select, insert, update, delete on public.quote_numbers to authenticated;
grant select on public.quote_number_uses to authenticated;
drop policy if exists quote_numbers_read on public.quote_numbers;
drop policy if exists quote_numbers_insert on public.quote_numbers;
drop policy if exists quote_numbers_update on public.quote_numbers;
drop policy if exists quote_numbers_delete on public.quote_numbers;
drop policy if exists quote_number_uses_read on public.quote_number_uses;
create policy quote_numbers_read on public.quote_numbers for select to authenticated using (public._page_on(public.my_role(), 'qnum'));
create policy quote_numbers_insert on public.quote_numbers for insert to authenticated with check (public._page_on(public.my_role(), 'qnum'));
create policy quote_numbers_update on public.quote_numbers for update to authenticated using (public._page_on(public.my_role(), 'qnum')) with check (public._page_on(public.my_role(), 'qnum'));
-- hapus: hanya Maintenance Manager dan hanya nomor yang belum dipakai dokumen mana pun
create policy quote_numbers_delete on public.quote_numbers for delete to authenticated
  using (public.has_role('maintenance_manager') and not exists (select 1 from public.quote_number_uses u where u.number_id = quote_numbers.id));
create policy quote_number_uses_read on public.quote_number_uses for select to authenticated using (public._page_on(public.my_role(), 'qnum'));

-- Dipanggil halaman lain (nanti) saat nomor SQ/RQ ditarik ke dokumen: mencatat penggunaan (idempoten) dan mengembalikan id nomor.
create or replace function public._qnum_use(p_number uuid, p_doc_type text, p_doc_id uuid, p_doc_no text)
returns uuid language plpgsql security definer set search_path = public as $$
declare n public.quote_numbers;
begin
  select * into n from public.quote_numbers where id = p_number;
  if n.id is null then perform public._fail('Nomor SQ/RQ tidak ditemukan di Register Nomor SQ/RQ.'); end if;
  insert into public.quote_number_uses (number_id, doc_type, doc_id, doc_no, used_by)
  values (n.id, p_doc_type, p_doc_id, coalesce(p_doc_no, ''), auth.uid())
  on conflict (number_id, doc_type, doc_id) do update set doc_no = excluded.doc_no;
  return n.id;
end $$;
-- Melepas penggunaan (dokumen dibatalkan / nomor diganti). p_number null = semua nomor pada dokumen tersebut.
create or replace function public._qnum_unuse(p_number uuid, p_doc_type text, p_doc_id uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.quote_number_uses where doc_type = p_doc_type and doc_id = p_doc_id and (p_number is null or number_id = p_number)
$$;
revoke all on function public._qnum_use(uuid, text, uuid, text), public._qnum_unuse(uuid, text, uuid) from public, anon, authenticated;
