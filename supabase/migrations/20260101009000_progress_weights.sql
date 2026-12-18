-- Progress produksi berbobot per jenis komponen (tabel Pak Donny via Firman, 18 Des 2026). Keputusan Firman:
--   * Jenis komponen dipilih PPIC/Production di "Update progress" (US Component dan pekerjaan lama).
--   * Tanpa jenis: progress tetap rata-rata 9 tahap.
--   * Bobot dapat diubah Maintenance Manager (termasuk menambah jenis); total per jenis wajib 100%.
-- progress = Σ (pct tahap × bobot tahap / 100), pct dibatasi 0–100.

create table public.progress_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> ''),
  weights jsonb not null,                 -- { "<tahap>": bobot % } untuk tahap _prod_stages()
  sort_no integer not null default 0,
  active boolean not null default true,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.progress_categories enable row level security;
create policy progress_categories_read on public.progress_categories for select to authenticated using (public.is_active_user());
revoke all on public.progress_categories from anon, public;
grant select on public.progress_categories to authenticated;

-- Data referensi awal (tabel Pak Donny). Ejaan "Accessories" (di tabel tertulis "Accessoriess").
insert into public.progress_categories (name, sort_no, weights) values
  ('Propeller', 1, '{"Preliminary Inspection":5,"Disassembly":5,"Cleaning":15,"Inspection":10,"NDT Inspection":5,"Repair":30,"Painting":15,"Assembly":10,"Testing":5}'),
  ('Accessories', 2, '{"Preliminary Inspection":5,"Disassembly":10,"Cleaning":30,"Inspection":10,"NDT Inspection":5,"Repair":15,"Painting":5,"Assembly":10,"Testing":10}'),
  ('Instrument', 3, '{"Preliminary Inspection":5,"Disassembly":5,"Cleaning":5,"Inspection":30,"NDT Inspection":0,"Repair":30,"Painting":5,"Assembly":5,"Testing":15}'),
  ('Avionic', 4, '{"Preliminary Inspection":5,"Disassembly":5,"Cleaning":5,"Inspection":30,"NDT Inspection":0,"Repair":30,"Painting":5,"Assembly":5,"Testing":15}'),
  ('Wheel', 5, '{"Preliminary Inspection":5,"Disassembly":15,"Cleaning":20,"Inspection":10,"NDT Inspection":5,"Repair":5,"Painting":15,"Assembly":20,"Testing":5}'),
  ('Brake', 6, '{"Preliminary Inspection":5,"Disassembly":10,"Cleaning":10,"Inspection":25,"NDT Inspection":5,"Repair":15,"Painting":5,"Assembly":15,"Testing":10}');

alter table public.us_components add column progress_category_id uuid references public.progress_categories (id);
alter table public.us_legacy add column progress_category_id uuid references public.progress_categories (id);

-- Bobot: objek, kunci = tahap produksi, angka 0–100, total 100. Tahap tanpa bobot = 0.
create or replace function public._check_weights(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare k text; v jsonb; tot numeric := 0; r jsonb := '{}'::jsonb; s text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then perform public._fail('Bobot tahap tidak valid.'); end if;
  for k, v in select * from jsonb_each(p) loop
    if not (k = any (public._prod_stages())) then perform public._fail(format('Tahap produksi tidak dikenal: %s', k)); end if;
    if jsonb_typeof(v) = 'null' then continue; end if;
    if jsonb_typeof(v) <> 'number' or v::text::numeric < 0 or v::text::numeric > 100 then perform public._fail(format('Bobot tahap %s harus 0–100.', k)); end if;
    tot := tot + v::text::numeric;
  end loop;
  if tot <> 100 then perform public._fail(format('Total bobot harus 100%% (saat ini %s%%).', trim(to_char(tot, 'FM999990.##')))); end if;
  foreach s in array public._prod_stages() loop
    r := r || jsonb_build_object(s, coalesce(nullif(p ->> s, '')::numeric, 0));
  end loop;
  return r;
end $$;

-- Progress berbobot; tanpa bobot = rata-rata 9 tahap (_stage_pct lama).
create or replace function public._stage_pct(p jsonb, w jsonb) returns numeric
language sql immutable set search_path = public as $$
  select case when w is null then public._stage_pct(p) else
    round(coalesce((select sum(least(100, greatest(0, (p -> s ->> 'pct')::numeric)) * coalesce((w ->> s)::numeric, 0) / 100)
      from unnest(public._prod_stages()) s where jsonb_typeof(p -> s -> 'pct') = 'number'), 0), 1) end
$$;
grant execute on function public._stage_pct(jsonb, jsonb) to authenticated;
revoke all on function public._check_weights(jsonb) from public, anon;

-- Maintenance Manager: tambah / ubah jenis komponen dan bobotnya (tidak dihapus; nonaktifkan bila tidak dipakai lagi).
create or replace function public.progress_category_save(p_id uuid, p_name text, p_weights jsonb, p_active boolean default true, p_sort integer default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); old public.progress_categories; v_w jsonb; v_id uuid;
begin
  if btrim(coalesce(p_name, '')) = '' then perform public._fail('Nama jenis komponen wajib diisi.'); end if;
  v_w := public._check_weights(p_weights);
  if exists (select 1 from public.progress_categories where lower(name) = lower(btrim(p_name)) and id is distinct from p_id) then
    perform public._fail(format('Jenis komponen %s sudah ada.', btrim(p_name)));
  end if;
  if p_id is null then
    insert into public.progress_categories (name, weights, active, sort_no, updated_by)
    values (btrim(p_name), v_w, coalesce(p_active, true), coalesce(p_sort, (select coalesce(max(sort_no), 0) + 1 from public.progress_categories)), me.id)
    returning id into v_id;
    perform public._audit('Create', 'us', null, 'Bobot progress ' || btrim(p_name), null, null, null, jsonb_build_object('weights', v_w));
  else
    select * into old from public.progress_categories where id = p_id for update;
    if old.id is null then perform public._fail('Jenis komponen tidak ditemukan.'); end if;
    update public.progress_categories set name = btrim(p_name), weights = v_w, active = coalesce(p_active, active), sort_no = coalesce(p_sort, sort_no),
      updated_by = me.id, updated_at = now()
    where id = p_id returning id into v_id;
    perform public._audit('Update', 'us', null, 'Bobot progress ' || btrim(p_name), old.name, btrim(p_name), null,
      jsonb_build_object('weights_lama', old.weights, 'weights', v_w, 'active', coalesce(p_active, old.active)));
  end if;
  return v_id;
end $$;

-- PPIC / Production: jenis komponen untuk progress (p_kind 'us' = US Component, 'legacy' = pekerjaan lama). p_category null = tanpa bobot.
create or replace function public.progress_set_category(p_kind text, p_id uuid, p_category uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components; u public.us_legacy;
  cat public.progress_categories; v_old text;
begin
  if p_category is not null then
    select * into cat from public.progress_categories where id = p_category;
    if cat.id is null then perform public._fail('Jenis komponen tidak ditemukan.'); end if;
  end if;
  if p_kind = 'us' then
    select * into c from public.us_components where id = p_id for update;
    if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    if c.progress_category_id is not distinct from p_category then return; end if;
    if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
    if cat.id is not null and not cat.active then perform public._fail(format('Jenis komponen %s sudah dinonaktifkan.', cat.name)); end if;
    select name into v_old from public.progress_categories where id = c.progress_category_id;
    update public.us_components set progress_category_id = p_category, updated_at = now() where id = c.id;
    perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, coalesce(v_old, 'Tanpa jenis'), coalesce(cat.name, 'Tanpa jenis'), null,
      jsonb_build_object('jenis_komponen', cat.name, 'progress', public._stage_pct(c.production_stages, cat.weights)));
  elsif p_kind = 'legacy' then
    select * into u from public.us_legacy where id = p_id for update;
    if u.id is null then perform public._fail('Pekerjaan tidak ditemukan.'); end if;
    if u.progress_category_id is not distinct from p_category then return; end if;
    if cat.id is not null and not cat.active then perform public._fail(format('Jenis komponen %s sudah dinonaktifkan.', cat.name)); end if;
    select name into v_old from public.progress_categories where id = u.progress_category_id;
    update public.us_legacy set progress_category_id = p_category, updated_at = now(), updated_by_name = public._uname(me) where id = u.id;
    perform public._audit('Update Progress', 'us', u.id, coalesce(nullif(u.job_no, ''), u.pn) || ' / ' || u.sn, coalesce(v_old, 'Tanpa jenis'), coalesce(cat.name, 'Tanpa jenis'), null,
      jsonb_build_object('jenis_komponen', cat.name, 'progress', public._stage_pct(u.production_stages, cat.weights), 'legacy', true));
  else
    perform public._fail('Jenis data progress tidak valid.');
  end if;
end $$;

-- us_update_progress & us_legacy_progress (dari 0069): progress di audit trail kini berbobot.
create or replace function public.us_update_progress(p_id uuid, p_status public.us_status, p_mh_actual numeric default null,
  p_stages jsonb default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
  if p_status not in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage') then perform public._fail('Status progress tidak valid.'); end if;
  if p_status <> 'At Workshop' and c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if p_mh_actual is not null and p_mh_actual < 0 then perform public._fail('Man-hour aktual tidak valid.'); end if;
  perform public._check_stages(p_stages);
  update public.us_components set status = p_status, mh_actual = coalesce(p_mh_actual, mh_actual),
    production_stages = coalesce(p_stages, production_stages), stage_note = coalesce(nullif(p_note, ''), stage_note), updated_at = now()
  where id = c.id;
  perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, c.status::text, p_status::text, null,
    jsonb_build_object('mh_actual', p_mh_actual, 'note', p_note, 'progress', public._stage_pct(coalesce(p_stages, c.production_stages),
      (select weights from public.progress_categories where id = c.progress_category_id))));
end $$;

create or replace function public.us_legacy_progress(p_id uuid, p_status text, p_stages jsonb default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); u public.us_legacy;
begin
  select * into u from public.us_legacy where id = p_id for update;
  if u.id is null then perform public._fail('Pekerjaan tidak ditemukan.'); end if;
  if btrim(coalesce(p_status, '')) = '' then perform public._fail('Status wajib diisi.'); end if;
  perform public._check_stages(p_stages);
  update public.us_legacy set status = upper(btrim(p_status)), production_stages = coalesce(p_stages, production_stages),
    stage_note = coalesce(p_note, stage_note), updated_at = now(), updated_by_name = public._uname(me)
  where id = u.id;
  perform public._audit('Update Progress', 'us', u.id, coalesce(nullif(u.job_no, ''), u.pn) || ' / ' || u.sn, u.status, upper(btrim(p_status)), null,
    jsonb_build_object('note', p_note, 'progress', public._stage_pct(coalesce(p_stages, u.production_stages),
      (select weights from public.progress_categories where id = u.progress_category_id)), 'legacy', true));
end $$;

-- Monitoring Produksi: pct berbobot + jenis komponen (kolom baru di akhir).
create or replace view public.v_production_progress with (security_invoker = true) as
select 'us'::text as kind, c.id, c.customer_name as customer, c.description, c.pn, c.sn, coalesce(j.jo_no, '') as job_no, c.shop,
  c.status::text as status, c.production_stages, c.stage_note, public._stage_pct(c.production_stages, pc.weights) as pct, c.target_svc, c.updated_at,
  c.progress_category_id, pc.name as category_name
from public.us_components c left join public.job_orders j on j.id = c.jo_id left join public.progress_categories pc on pc.id = c.progress_category_id
where c.status not in ('Completed', 'Delivered')
union all
select 'legacy', u.id, u.customer, u.description, u.pn, u.sn, u.job_no, u.shop, u.status, u.production_stages, u.stage_note,
  public._stage_pct(u.production_stages, pc.weights), u.estimate_svc, u.updated_at, u.progress_category_id, pc.name
from public.us_legacy u left join public.progress_categories pc on pc.id = u.progress_category_id where u.active;

revoke all on function public.progress_category_save(uuid, text, jsonb, boolean, integer), public.progress_set_category(text, uuid, uuid) from public, anon;
grant execute on function public.progress_category_save(uuid, text, jsonb, boolean, integer), public.progress_set_category(text, uuid, uuid) to authenticated;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'progress_categories') then
    alter publication supabase_realtime add table public.progress_categories;
  end if;
end $$;
