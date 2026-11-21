-- Quality System: register entry & monitoring (TIDAK terkait proses produksi/stok; hanya rekap dan pemantauan).
-- 1. Authorized personnel (Certifying Staff & Inspector): license control, company authorization, roster
-- 2. Non-certificated personnel / mechanic qualification
-- 3. Training record control
-- 4. Personnel experience record
-- 5. Internal & external audit
-- 6. Maintenance function / AVL / ASL
-- Hak akses diatur satu tempat (qs_can_read / qs_can_write). Saat ini: Maintenance Manager (pending confirmation —
-- belum ada role Quality pada daftar role AVTEK). Tidak ada DELETE: data dikoreksi lewat edit dan tercatat di audit trail.
-- Kolom next_due (generated) dipakai untuk monitoring masa berlaku / batas waktu.

create or replace function public.qs_can_read() returns boolean
language sql stable security definer set search_path = public as $$ select public.has_role('maintenance_manager') $$;
create or replace function public.qs_can_write() returns boolean
language sql stable security definer set search_path = public as $$ select public.has_role('maintenance_manager') $$;

-- 1 -------------------------------------------------------------------------------------------------------------
create table public.qs_authorizations (
  id uuid primary key default gen_random_uuid(),
  emp_no text not null default '',
  name text not null check (btrim(name) <> ''),
  position text not null default '',
  auth_type text not null check (auth_type in ('Certifying Staff', 'Inspector', 'Certifying Staff & Inspector')),
  license_no text not null default '',
  license_category text not null default '',
  license_expiry date,
  auth_no text not null default '',
  auth_scope text not null default '',
  auth_issued date,
  auth_expiry date,
  roster text not null default '',
  status text not null default 'Active' check (status in ('Active', 'Suspended', 'Revoked')),
  remarks text not null default '',
  next_due date generated always as (least(license_expiry, auth_expiry)) stored,
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);
-- 2 -------------------------------------------------------------------------------------------------------------
create table public.qs_mechanic_quals (
  id uuid primary key default gen_random_uuid(),
  emp_no text not null default '',
  name text not null check (btrim(name) <> ''),
  position text not null default '',
  shop text not null default '',
  qualification text not null check (btrim(qualification) <> ''),
  aircraft_component text not null default '',
  assessed_by text not null default '',
  qualified_date date,
  valid_until date,
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  remarks text not null default '',
  next_due date generated always as (valid_until) stored,
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);
-- 3 -------------------------------------------------------------------------------------------------------------
create table public.qs_trainings (
  id uuid primary key default gen_random_uuid(),
  emp_no text not null default '',
  name text not null check (btrim(name) <> ''),
  training_name text not null check (btrim(training_name) <> ''),
  training_type text not null default '',
  provider text not null default '',
  start_date date,
  end_date date,
  certificate_no text not null default '',
  result text not null default '' check (result in ('', 'Pass', 'Fail', 'Attended')),
  valid_until date,
  remarks text not null default '',
  next_due date generated always as (valid_until) stored,
  check (end_date is null or start_date is null or end_date >= start_date),
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);
-- 4 -------------------------------------------------------------------------------------------------------------
create table public.qs_experiences (
  id uuid primary key default gen_random_uuid(),
  emp_no text not null default '',
  name text not null check (btrim(name) <> ''),
  work_date date not null,
  aircraft_component text not null default '',
  ata text not null default '',
  task text not null check (btrim(task) <> ''),
  work_ref text not null default '',
  duration_hours numeric(8, 2) check (duration_hours is null or duration_hours >= 0),
  verified_by text not null default '',
  remarks text not null default '',
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);
-- 5 -------------------------------------------------------------------------------------------------------------
create table public.qs_audits (
  id uuid primary key default gen_random_uuid(),
  audit_type text not null check (audit_type in ('Internal', 'External')),
  audit_ref text not null default '',
  auditor text not null check (btrim(auditor) <> ''),
  area text not null default '',
  audit_date date not null,
  finding_no text not null default '',
  finding text not null default '',
  level text not null default '' check (level in ('', 'Level 1', 'Level 2', 'Observation')),
  corrective_action text not null default '',
  pic text not null default '',
  due_date date,
  closed_date date,
  status text not null default 'Open' check (status in ('Open', 'Closed')),
  remarks text not null default '',
  next_due date generated always as (case when status = 'Open' then due_date end) stored,
  check (status = 'Open' or closed_date is not null),
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);
-- 6 -------------------------------------------------------------------------------------------------------------
create table public.qs_vendors (
  id uuid primary key default gen_random_uuid(),
  list_type text not null check (list_type in ('AVL', 'ASL', 'Maintenance Function')),
  name text not null check (btrim(name) <> ''),
  scope text not null default '',
  approval_ref text not null default '',
  cert_no text not null default '',
  approval_date date,
  valid_until date,
  last_evaluation date,
  evaluation_result text not null default '' check (evaluation_result in ('', 'Satisfactory', 'Conditional', 'Unsatisfactory')),
  contact text not null default '',
  status text not null default 'Approved' check (status in ('Approved', 'Conditional', 'Suspended', 'Inactive')),
  remarks text not null default '',
  next_due date generated always as (valid_until) stored,
  created_by uuid references public.profiles (id), created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id), updated_at timestamptz not null default now()
);

-- Audit generik register QS (doc_type 'qs'; details.register = nama tabel, diff kolom saat update).
create or replace function public._audit_qs() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  diff jsonb := '{}'::jsonb; k text; o jsonb; n jsonb := to_jsonb(new);
  label text := coalesce(nullif(n ->> 'name', ''), nullif(n ->> 'audit_ref', ''), n ->> 'auditor');
begin
  if tg_op = 'UPDATE' then
    o := to_jsonb(old);
    for k in select jsonb_object_keys(n) loop
      if k not in ('updated_at', 'updated_by', 'created_at', 'created_by', 'next_due') and (o -> k) is distinct from (n -> k) then
        diff := diff || jsonb_build_object(k, jsonb_build_object('from', o -> k, 'to', n -> k));
      end if;
    end loop;
    if diff = '{}'::jsonb then return new; end if;
    perform public._audit('Update', 'qs', new.id, label, o ->> 'status', n ->> 'status', tg_argv[0], diff || jsonb_build_object('register', tg_table_name));
  else
    perform public._audit('Create', 'qs', new.id, label, null, n ->> 'status', tg_argv[0], jsonb_build_object('register', tg_table_name));
  end if;
  return new;
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('qs_authorizations', 'Authorized Personnel'), ('qs_mechanic_quals', 'Mechanic Qualification'), ('qs_trainings', 'Training Record'),
    ('qs_experiences', 'Experience Record'), ('qs_audits', 'Internal & External Audit'), ('qs_vendors', 'AVL / ASL')
  ) as v (tbl, label) loop
    execute format('create trigger %I before insert or update on public.%I for each row execute function public._stamp()', r.tbl || '_stamp', r.tbl);
    execute format('create trigger %I after insert or update on public.%I for each row execute function public._audit_qs(%L)', r.tbl || '_audit', r.tbl, r.label);
    execute format('alter table public.%I enable row level security', r.tbl);
    execute format('revoke all on public.%I from anon, public', r.tbl);
    execute format('revoke delete, truncate on public.%I from authenticated', r.tbl);
    execute format('grant select, insert, update on public.%I to authenticated', r.tbl);
    execute format('create policy %I on public.%I for select to authenticated using (public.qs_can_read())', r.tbl || '_read', r.tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.qs_can_write())', r.tbl || '_insert', r.tbl);
    execute format('create policy %I on public.%I for update to authenticated using (public.qs_can_write()) with check (public.qs_can_write())', r.tbl || '_update', r.tbl);
  end loop;
end $$;
create index qs_authorizations_due_idx on public.qs_authorizations (next_due);
create index qs_mechanic_quals_due_idx on public.qs_mechanic_quals (next_due);
create index qs_trainings_due_idx on public.qs_trainings (next_due);
create index qs_audits_due_idx on public.qs_audits (next_due);
create index qs_vendors_due_idx on public.qs_vendors (next_due);

-- Audit trail register QS dapat dibaca pemegang hak baca QS.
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
    when 'pl' then public.has_role('store', 'production', 'maintenance_manager')
    when 'do' then public.has_role('store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager')
    when 'jo' then public.is_active_user()
    when 'us' then public.is_active_user()
    when 'stock' then public.is_active_user()
    when 'ledger' then public.has_role('store', 'purchasing', 'maintenance_manager', 'engineering')
    when 'so' then public.has_role('store', 'maintenance_manager')
    when 'profile' then public.has_role('maintenance_manager')
    when 'qs' then public.qs_can_read()
    else false
  end
$$;
