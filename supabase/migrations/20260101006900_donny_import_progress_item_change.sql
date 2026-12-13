-- Permintaan Pak Donny (Desember 2026), dikonfirmasi Firman 2026-12-14:
--   (1) Type code mengikuti rekap INVENTORY STOCK: EXP / ROT / CON / TOOLS.
--   (2) Inventory Stock: PN OEM dan PN Alternate satu baris beserta qty masing-masing.
--   (3) Progress produksi 0–100% per tahap (9 tahap PROD_STAGES) + rata-rata; remarks PPIC untuk rapat produksi.
--   (4) Register pekerjaan lama (import INCOMING US): monitoring saja, terpisah dari dokumen (RN/MT/JO hanya nomor teks).
--   (5) Purchasing tidak mengedit item MT langsung: pengajuan perubahan item. Ganti PN = approval Engineering + Maintenance
--       Manager; qty pembelian melebihi kebutuhan MT (MOQ) = approval Maintenance Manager.

-- ============================================ (1) type_code ===========================================
-- Kolom generated tidak dapat diubah ekspresinya: view yang memakainya dibuat ulang di (2).
drop view if exists public.v_stock_summary;
alter table public.part_numbers drop column if exists type_code;
alter table public.part_numbers add column type_code text generated always as (
  case category when 'ROTABLE' then 'ROT' when 'CONSUMABLE' then 'CON' when 'EXPENDABLE' then 'EXP' when 'TOOLS' then 'TOOLS' else null end
) stored;

-- ============================================ (2) OEM + Alternate satu baris ===========================================
-- Alt. PN pada Master boleh lebih dari satu (dipisah baris baru, koma, atau titik koma). Stok PN alternate dicatat pada
-- PN alternate itu sendiri (record Master tersendiri); baris PN OEM menampilkan jumlah stok tersedia seluruh alternatenya.
create or replace function public._pn_list(p text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select upper(btrim(s)) as x from regexp_split_to_table(coalesce(p, ''), '\s*[\n,;]\s*') as s
  ) t where x <> '' and x not in ('-', '0', 'N/A', 'NA', 'NIL')
$$;

create view public.v_stock_summary with (security_invoker = true) as
with lot as (
  select part_number_id,
    sum(qty) filter (where status = 'Available' and (expiry_date is null or expiry_date >= current_date)) as av,
    sum(qty) filter (where status = 'Available' and expiry_date < current_date) as ex,
    sum(qty) filter (where status = 'Hold') as hd,
    count(*) filter (where qty > 0) as lots,
    count(*) as n
  from public.stock_lots group by part_number_id
)
select p.id as part_number_id, p.pn, p.description, p.alt_pn, p.uom, p.category, p.type_code,
  coalesce(l.av, 0) as qty_available, coalesce(l.ex, 0) as qty_expired, coalesce(l.hd, 0) as qty_hold, coalesce(l.lots, 0) as lot_count,
  p.min_stock,
  case
    when coalesce(l.av, 0) <= 0 and (p.min_stock > 0 or coalesce(l.n, 0) > 0) then 'OUT'
    when p.min_stock > 0 and coalesce(l.av, 0) <= p.min_stock then 'LOW'
    else 'OK'
  end as stock_level,
  case when btrim(p.alt_pn) = '' then 0 else coalesce((
    select sum(la.av) from public.part_numbers a join lot la on la.part_number_id = a.id
    where a.id <> p.id and upper(btrim(a.pn)) = any (public._pn_list(p.alt_pn))
  ), 0) end as qty_alt_available
from public.part_numbers p
left join lot l on l.part_number_id = p.id;
revoke all on public.v_stock_summary from anon, public;
grant select on public.v_stock_summary to authenticated;

-- ============================================ (3) progress % per tahap ===========================================
-- production_stages: { "<tahap>": { plan, actual (man-hours), pct (0–100) } }. Progress komponen = rata-rata pct 9 tahap.
create or replace function public._prod_stages() returns text[]
language sql immutable as $$
  select array['Incoming Inspection', 'Disassembly', 'Cleaning', 'Inspection', 'Repair', 'Inspection (after Repair)', 'Assembly', 'Testing', 'Fault Isolation']
$$;

create or replace function public._stage_pct(p jsonb) returns numeric
language sql immutable set search_path = public as $$
  select round(coalesce(sum(least(100, greatest(0, (p -> s ->> 'pct')::numeric))), 0) / cardinality(public._prod_stages()), 1)
  from unnest(public._prod_stages()) s where jsonb_typeof(p -> s -> 'pct') = 'number'
$$;

create or replace function public._check_stages(p jsonb) returns void
language plpgsql set search_path = public as $$
declare k text; v jsonb; f text;
begin
  if p is null then return; end if;
  if jsonb_typeof(p) <> 'object' then perform public._fail('Data tahap produksi tidak valid.'); end if;
  for k, v in select * from jsonb_each(p) loop
    if not (k = any (public._prod_stages())) then perform public._fail(format('Tahap produksi tidak dikenal: %s', k)); end if;
    if jsonb_typeof(v) <> 'object' then perform public._fail(format('Data tahap %s tidak valid.', k)); end if;
    foreach f in array array['plan', 'actual', 'pct'] loop
      if v ? f and jsonb_typeof(v -> f) <> 'null' then
        if jsonb_typeof(v -> f) <> 'number' or (v ->> f)::numeric < 0 then perform public._fail(format('Nilai %s tahap %s tidak valid.', f, k)); end if;
        if f = 'pct' and (v ->> f)::numeric > 100 then perform public._fail(format('Progress tahap %s maksimal 100%%.', k)); end if;
      end if;
    end loop;
  end loop;
end $$;

-- us_update_progress (dari 0003) + validasi man-hours & progress %; remarks PPIC = stage_note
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
    jsonb_build_object('mh_actual', p_mh_actual, 'note', p_note, 'progress', public._stage_pct(coalesce(p_stages, c.production_stages))));
end $$;

-- ============================================ (4) register pekerjaan lama ===========================================
-- Komponen yang sudah dikerjakan sebelum sistem dipakai (rekap INCOMING US). Hanya untuk monitoring progress: nomor RN/MT/Job
-- disimpan sebagai teks, tidak membuat RN/MT/JO/stok. Komponen baru tetap wajib lewat RN US lengkap.
-- Selesai (tidak dihitung progres berjalan): status SVC, C/O, U/S.
create table if not exists public.us_legacy (
  id uuid primary key default gen_random_uuid(),
  import_key text not null unique,                 -- RN|PN|SN (huruf besar), kunci import ulang
  date_input date, estimate_svc date,
  rn_no text not null default '', customer text not null default '', description text not null default '',
  pn text not null default '', sn text not null default '', manufacturer text not null default '', reason text not null default '',
  docs_attached text not null default '', mt_no text not null default '', manual_ref text not null default '', capability text not null default '',
  job_no text not null default '', shop text not null default '', scope text not null default '',
  status text not null default 'WIP',
  mh_plan numeric(10, 2), mh_actual numeric(10, 2), svc_date date,
  remarks text not null default '', customer_wo text not null default '',
  production_stages jsonb not null default '{}'::jsonb,
  stage_note text not null default '',             -- remarks PPIC untuk rapat produksi
  active boolean generated always as (upper(btrim(status)) not in ('SVC', 'C/O', 'U/S')) stored,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by_name text not null default '',
  check (btrim(pn) <> '' or btrim(description) <> '')
);
create index if not exists us_legacy_active_idx on public.us_legacy (active);
alter table public.us_legacy enable row level security;
drop policy if exists us_legacy_read on public.us_legacy;
create policy us_legacy_read on public.us_legacy for select to authenticated using (public.can_read_doc('us') or public.can_read_doc('jo'));
revoke all on public.us_legacy from anon, public;
grant select on public.us_legacy to authenticated;

-- Import (PPIC / Maintenance Manager): baris dengan kunci yang sudah ada diperbarui isian rekapnya; progress % dan remarks PPIC tidak ditimpa.
create or replace function public.us_legacy_import(p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); x jsonb; n integer := 0; ins integer := 0; upd integer := 0;
  k text; is_new boolean;
  t text[] := array['rn_no', 'customer', 'description', 'pn', 'sn', 'manufacturer', 'reason', 'docs_attached', 'mt_no', 'manual_ref', 'capability', 'job_no', 'shop', 'scope', 'remarks', 'customer_wo'];
  f text;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then perform public._fail('Tidak ada baris untuk diimpor.'); end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    foreach f in array t loop
      if x ? f and jsonb_typeof(x -> f) not in ('string', 'null') then perform public._fail(format('Baris %s: %s tidak valid.', n, f)); end if;
    end loop;
    if btrim(coalesce(x ->> 'pn', '')) = '' and btrim(coalesce(x ->> 'description', '')) = '' then perform public._fail(format('Baris %s: Part Number atau Description wajib diisi.', n)); end if;
    k := upper(btrim(coalesce(x ->> 'rn_no', ''))) || '|' || upper(btrim(coalesce(x ->> 'pn', ''))) || '|' || upper(btrim(coalesce(x ->> 'sn', '')));
    is_new := not exists (select 1 from public.us_legacy where import_key = k);
    insert into public.us_legacy as u (import_key, date_input, estimate_svc, rn_no, customer, description, pn, sn, manufacturer, reason, docs_attached, mt_no,
      manual_ref, capability, job_no, shop, scope, status, mh_plan, mh_actual, svc_date, remarks, customer_wo, created_by, updated_by_name)
    values (k, nullif(x ->> 'date_input', '')::date, nullif(x ->> 'estimate_svc', '')::date, btrim(coalesce(x ->> 'rn_no', '')), btrim(coalesce(x ->> 'customer', '')),
      btrim(coalesce(x ->> 'description', '')), btrim(coalesce(x ->> 'pn', '')), btrim(coalesce(x ->> 'sn', '')), btrim(coalesce(x ->> 'manufacturer', '')),
      btrim(coalesce(x ->> 'reason', '')), btrim(coalesce(x ->> 'docs_attached', '')), btrim(coalesce(x ->> 'mt_no', '')), btrim(coalesce(x ->> 'manual_ref', '')),
      btrim(coalesce(x ->> 'capability', '')), btrim(coalesce(x ->> 'job_no', '')), btrim(coalesce(x ->> 'shop', '')), btrim(coalesce(x ->> 'scope', '')),
      coalesce(nullif(upper(btrim(coalesce(x ->> 'status', ''))), ''), 'WIP'), nullif(x ->> 'mh_plan', '')::numeric, nullif(x ->> 'mh_actual', '')::numeric,
      nullif(x ->> 'svc_date', '')::date, btrim(coalesce(x ->> 'remarks', '')), btrim(coalesce(x ->> 'customer_wo', '')), me.id, public._uname(me))
    on conflict (import_key) do update set date_input = excluded.date_input, estimate_svc = excluded.estimate_svc, customer = excluded.customer,
      description = excluded.description, manufacturer = excluded.manufacturer, reason = excluded.reason, docs_attached = excluded.docs_attached,
      mt_no = excluded.mt_no, manual_ref = excluded.manual_ref, capability = excluded.capability, job_no = excluded.job_no, shop = excluded.shop,
      scope = excluded.scope, status = excluded.status, mh_plan = excluded.mh_plan, mh_actual = excluded.mh_actual, svc_date = excluded.svc_date,
      remarks = excluded.remarks, customer_wo = excluded.customer_wo, updated_at = now(), updated_by_name = excluded.updated_by_name;
    if is_new then ins := ins + 1; else upd := upd + 1; end if;
  end loop;
  perform public._audit('Import', 'us', null, 'Pekerjaan lama', null, null, null, jsonb_build_object('baru', ins, 'diperbarui', upd));
  return jsonb_build_object('inserted', ins, 'updated', upd);
end $$;

-- Progress pekerjaan lama (PPIC / Production): status rekap, % per tahap, remarks PPIC.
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
    jsonb_build_object('note', p_note, 'progress', public._stage_pct(coalesce(p_stages, u.production_stages)), 'legacy', true));
end $$;

-- Hapus baris import yang salah (Maintenance Manager).
create or replace function public.us_legacy_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); u public.us_legacy;
begin
  delete from public.us_legacy where id = p_id returning * into u;
  if u.id is null then perform public._fail('Pekerjaan tidak ditemukan.'); end if;
  perform public._audit('Delete', 'us', u.id, coalesce(nullif(u.job_no, ''), u.pn) || ' / ' || u.sn, u.status, null, null, jsonb_build_object('legacy', true, 'by', me.id));
end $$;

-- Progress seluruh komponen yang masih dikerjakan: US Component (belum Completed/Delivered) + pekerjaan lama aktif.
create or replace view public.v_production_progress with (security_invoker = true) as
select 'us'::text as kind, c.id, c.customer_name as customer, c.description, c.pn, c.sn, coalesce(j.jo_no, '') as job_no, c.shop,
  c.status::text as status, c.production_stages, c.stage_note, public._stage_pct(c.production_stages) as pct, c.target_svc, c.updated_at
from public.us_components c left join public.job_orders j on j.id = c.jo_id
where c.status not in ('Completed', 'Delivered')
union all
select 'legacy', u.id, u.customer, u.description, u.pn, u.sn, u.job_no, u.shop, u.status, u.production_stages, u.stage_note,
  public._stage_pct(u.production_stages), u.estimate_svc, u.updated_at
from public.us_legacy u where u.active;
revoke all on public.v_production_progress from anon, public;
grant select on public.v_production_progress to authenticated;

-- ============================================ (5) pengajuan perubahan item MT oleh Purchasing ===========================================
-- Menggantikan jalur lama "Purchasing ajukan edit → MM buka edit → Purchasing ganti PN" (tanpa Engineering).
-- Ganti PN: Engineering dan Maintenance Manager (keduanya; urutan bebas). Qty pembelian > kebutuhan MT (MOQ): Maintenance Manager.
-- Setelah semua approval lengkap perubahan langsung diterapkan; MT tetap Approved dan nomornya tetap.
alter table public.mt_items add column if not exists moq_extra numeric(14, 3) not null default 0 check (moq_extra >= 0);

create table if not exists public.mt_item_changes (
  id uuid primary key default gen_random_uuid(),
  mt_id uuid not null references public.material_tickets (id) on delete cascade,
  mt_item_id uuid not null references public.mt_items (id) on delete cascade,
  line_no integer not null,
  pn text not null,
  new_part_number_id uuid references public.part_numbers (id),
  new_pn text not null default '',
  po_qty numeric(14, 3) check (po_qty > 0),          -- qty pembelian yang diajukan (melebihi kebutuhan MT)
  need_qty numeric(14, 3),                           -- kebutuhan MT saat diajukan
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  requested_by uuid not null references public.profiles (id),
  requested_by_name text not null default '',
  created_at timestamptz not null default now(),
  eng_by uuid references public.profiles (id), eng_by_name text not null default '', eng_at timestamptz,
  mm_by uuid references public.profiles (id), mm_by_name text not null default '', mm_at timestamptz,
  decided_at timestamptz, decision_note text not null default '',
  check (new_part_number_id is not null or po_qty is not null)
);
create unique index if not exists mt_item_changes_one_pending on public.mt_item_changes (mt_item_id) where status = 'Pending';
create index if not exists mt_item_changes_mt_idx on public.mt_item_changes (mt_id);
alter table public.mt_item_changes enable row level security;
drop policy if exists mt_item_changes_read on public.mt_item_changes;
create policy mt_item_changes_read on public.mt_item_changes for select to authenticated using (public.can_read_doc('mt') or public.can_read_doc('po'));
revoke all on public.mt_item_changes from anon, public;
grant select on public.mt_item_changes to authenticated;

create or replace function public.mt_item_change_request(p_item uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_qty numeric := nullif(p ->> 'po_qty', '')::numeric; v_need numeric; v_id uuid;
begin
  select * into mi from public.mt_items where id = p_item for update;
  if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
  select * into m from public.material_tickets where id = mi.mt_id;
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('Perubahan item hanya untuk MT Approved (saat ini %s).', m.stage)); end if;
  if m.mt_kind = 'RO' then perform public._fail('MT jenis RO tidak melalui pembelian.'); end if;
  if btrim(coalesce(p ->> 'reason', '')) = '' then perform public._fail('Alasan perubahan wajib diisi.'); end if;
  if exists (select 1 from public.mt_item_changes where mt_item_id = mi.id and status = 'Pending') then
    perform public._fail(format('Item %s sudah memiliki pengajuan perubahan yang menunggu approval.', mi.pn));
  end if;
  if coalesce(p ->> 'new_part_number_id', '') <> '' then
    select * into np from public.part_numbers where id = (p ->> 'new_part_number_id')::uuid;
    if np.id is null then perform public._fail('PN pengganti wajib dipilih dari Master Part Number.'); end if;
    if not np.active then perform public._fail(format('PN %s tidak aktif.', np.pn)); end if;
    if np.id = mi.part_number_id then perform public._fail('PN pengganti sama dengan PN saat ini.'); end if;
    if mi.qty_issued > 0 or mi.qty_ordered > 0 then perform public._fail(format('Item %s sudah dikeluarkan / dipesan; PN tidak dapat diganti. Batalkan PO terlebih dahulu.', mi.pn)); end if;
    v_need := mi.qty_request;                                   -- stok PN pengganti belum dicek: seluruh qty menjadi kebutuhan pembelian
  else
    v_need := greatest(0, mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered);
  end if;
  if v_qty is not null then
    if v_need <= 0 then perform public._fail(format('Kebutuhan pembelian %s sudah dipesan seluruhnya.', mi.pn)); end if;
    if v_qty <= v_need then perform public._fail(format('Qty pembelian %s tidak melebihi kebutuhan MT (%s); tidak perlu pengajuan.', public._q(v_qty), public._q(v_need))); end if;
  end if;
  insert into public.mt_item_changes (mt_id, mt_item_id, line_no, pn, new_part_number_id, new_pn, po_qty, need_qty, reason, requested_by, requested_by_name)
  values (m.id, mi.id, mi.line_no, mi.pn, np.id, coalesce(np.pn, ''), v_qty, v_need, btrim(p ->> 'reason'), me.id, public._uname(me))
  returning id into v_id;
  perform public._audit('Ajukan Perubahan Item', 'mt', m.id, m.no, null, null,
    concat_ws('; ', case when np.id is not null then format('Item %s: PN %s → %s', mi.line_no, mi.pn, np.pn) end,
      case when v_qty is not null then format('Item %s: qty pembelian %s (kebutuhan %s)', mi.line_no, public._q(v_qty), public._q(v_need)) end),
    jsonb_build_object('change', v_id, 'reason', p ->> 'reason'));
  return v_id;
end $$;

create or replace function public.mt_item_change_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering'); c public.mt_item_changes; mi public.mt_items; m public.material_tickets; np public.part_numbers;
  v_need numeric;
begin
  select * into c from public.mt_item_changes where id = p_id for update;
  if c.id is null then perform public._fail('Pengajuan tidak ditemukan.'); end if;
  if c.status <> 'Pending' then perform public._fail(format('Pengajuan sudah %s.', c.status)); end if;
  if p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  select * into m from public.material_tickets where id = c.mt_id;
  -- Engineering hanya menilai penggantian PN; Maintenance Manager menilai seluruh pengajuan
  if me.role = 'engineering' then
    if c.new_part_number_id is null then perform public._fail('Pengajuan qty pembelian (MOQ) hanya disetujui Maintenance Manager.'); end if;
    if c.eng_at is not null then perform public._fail('Engineering sudah menyetujui pengajuan ini.'); end if;
  elsif c.mm_at is not null then perform public._fail('Maintenance Manager sudah menyetujui pengajuan ini.');
  end if;
  if p_decision = 'Rejected' then
    if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
    update public.mt_item_changes set status = 'Rejected', decided_at = now(), decision_note = btrim(p_note),
      eng_by = case when me.role = 'engineering' then me.id else eng_by end, eng_by_name = case when me.role = 'engineering' then public._uname(me) else eng_by_name end,
      mm_by = case when me.role <> 'engineering' then me.id else mm_by end, mm_by_name = case when me.role <> 'engineering' then public._uname(me) else mm_by_name end
    where id = c.id;
    perform public._audit('Tolak Perubahan Item', 'mt', m.id, m.no, null, null, format('Item %s: %s', c.line_no, p_note), jsonb_build_object('change', c.id));
    return;
  end if;
  if me.role = 'engineering' then
    update public.mt_item_changes set eng_by = me.id, eng_by_name = public._uname(me), eng_at = now() where id = c.id returning * into c;
  else
    update public.mt_item_changes set mm_by = me.id, mm_by_name = public._uname(me), mm_at = now() where id = c.id returning * into c;
  end if;
  perform public._audit('Setujui Perubahan Item', 'mt', m.id, m.no, null, null,
    format('Item %s (%s)', c.line_no, case when me.role = 'engineering' then 'Engineering' else 'Maintenance Manager' end), jsonb_build_object('change', c.id, 'note', p_note));
  if c.mm_at is null or (c.new_part_number_id is not null and c.eng_at is null) then return; end if;   -- menunggu approval lain

  -- approval lengkap: terapkan
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('MT %s tidak lagi Approved (saat ini %s); pengajuan tidak dapat diterapkan.', m.no, m.stage)); end if;
  select * into mi from public.mt_items where id = c.mt_item_id for update;
  if c.new_part_number_id is not null then
    if mi.qty_issued > 0 or mi.qty_ordered > 0 then perform public._fail(format('Item %s sudah dikeluarkan / dipesan; PN tidak dapat diganti.', mi.pn)); end if;
    select * into np from public.part_numbers where id = c.new_part_number_id;
    update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = np.id, pn = np.pn, description = np.description,
      uom = np.uom, qty_available = 0,
      remarks = btrim(concat_ws(' ', nullif(remarks, ''), format('Interchange %s → %s (approval Engineering & MM).', mi.pn, np.pn)))
    where id = mi.id returning * into mi;
  end if;
  if c.po_qty is not null then
    v_need := greatest(0, mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered);
    update public.mt_items set moq_extra = greatest(0, c.po_qty - v_need) where id = mi.id;
  end if;
  update public.mt_item_changes set status = 'Approved', decided_at = now(), decision_note = coalesce(btrim(p_note), '') where id = c.id;
  update public.material_tickets set updated_at = now() where id = m.id;
  perform public._audit('Perubahan Item Diterapkan', 'mt', m.id, m.no, null, null,
    concat_ws('; ', case when c.new_part_number_id is not null then format('Item %s: PN %s → %s', c.line_no, c.pn, c.new_pn) end,
      case when c.po_qty is not null then format('Item %s: qty pembelian %s disetujui', c.line_no, public._q(c.po_qty)) end), jsonb_build_object('change', c.id));
end $$;

create or replace function public.mt_item_change_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); c public.mt_item_changes; m public.material_tickets;
begin
  select * into c from public.mt_item_changes where id = p_id for update;
  if c.id is null then perform public._fail('Pengajuan tidak ditemukan.'); end if;
  if c.status <> 'Pending' then perform public._fail(format('Pengajuan sudah %s.', c.status)); end if;
  if c.requested_by <> me.id and me.role <> 'maintenance_manager' then perform public._fail('Hanya pengaju yang dapat membatalkan pengajuan.'); end if;
  update public.mt_item_changes set status = 'Cancelled', decided_at = now() where id = c.id;
  select * into m from public.material_tickets where id = c.mt_id;
  perform public._audit('Batal Perubahan Item', 'mt', m.id, m.no, null, null, format('Item %s', c.line_no), jsonb_build_object('change', c.id));
end $$;

-- PO dari item MT: kelebihan di atas kebutuhan MT (MOQ) hanya sebesar yang disetujui Maintenance Manager (sekali pakai);
-- item yang sedang diajukan ganti PN tidak dapat dibuatkan PO.
create or replace function public._po_item_mt_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare mi public.mt_items; v_ex numeric;
begin
  if new.mt_item_id is null then return new; end if;
  if exists (select 1 from public.mt_item_changes c where c.mt_item_id = new.mt_item_id and c.status = 'Pending' and c.new_part_number_id is not null) then
    perform public._fail(format('Item %s sedang diajukan ganti PN; PO menunggu approval Engineering & Maintenance Manager.', new.pn));
  end if;
  v_ex := new.qty - coalesce(new.mt_qty, new.qty);
  if v_ex > 0 then
    select * into mi from public.mt_items where id = new.mt_item_id for update;
    if v_ex > mi.moq_extra then
      perform public._fail(format('Qty PO %s melebihi kebutuhan MT sebanyak %s: kelebihan (MOQ) wajib diajukan dan disetujui Maintenance Manager (disetujui: %s).',
        new.pn, public._q(v_ex), public._q(mi.moq_extra)));
    end if;
    update public.mt_items set moq_extra = moq_extra - v_ex where id = mi.id;
  end if;
  return new;
end $$;
drop trigger if exists po_item_mt_guard on public.po_items;
create trigger po_item_mt_guard before insert on public.po_items for each row execute function public._po_item_mt_guard();

-- Jalur lama ditutup untuk Purchasing: edit MT hanya oleh pemilik MT (via MM), interchange PN langsung hanya Maintenance Manager.
create or replace function public.mt_edit_request(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require(variadic enum_range(null::public.app_role)); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.requested_by <> me.id then
    perform public._fail(case when me.role = 'purchasing' then 'Purchasing mengubah PN / qty pembelian lewat "Ajukan perubahan item".' else 'Edit hanya dapat diajukan untuk MT milik sendiri.' end);
  end if;
  if m.stage not in ('Submitted', 'Pending Approval', 'Approved') or m.edit_open then
    perform public._fail(format('Edit tidak dapat diajukan untuk MT berstatus %s.', m.stage));
  end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan edit wajib diisi.'); end if;
  update public.material_tickets set edit_note = btrim(p_note), edit_requested_at = now(), edit_requested_by_name = public._uname(me), edit_for = me.id, updated_at = now() where id = m.id;
  perform public._audit('Ajukan Edit', 'mt', m.id, m.no, null, null, null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.mt_item_interchange(p_item uuid, p_part_number uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing');
begin
  if me.role <> 'maintenance_manager' then
    perform public._fail('Ganti PN oleh Purchasing melalui "Ajukan perubahan item" (approval Engineering & Maintenance Manager).');
  end if;
  perform public._fail('Maintenance Manager mengganti PN melalui Edit MT.');
end $$;

revoke all on function public._pn_list(text), public._prod_stages(), public._stage_pct(jsonb), public._check_stages(jsonb), public._po_item_mt_guard() from public, anon;
grant execute on function public._pn_list(text), public._stage_pct(jsonb), public._prod_stages() to authenticated;
revoke all on function public.us_legacy_import(jsonb), public.us_legacy_progress(uuid, text, jsonb, text), public.us_legacy_delete(uuid),
  public.mt_item_change_request(uuid, jsonb), public.mt_item_change_decide(uuid, text, text), public.mt_item_change_cancel(uuid) from public, anon;
grant execute on function public.us_legacy_import(jsonb), public.us_legacy_progress(uuid, text, jsonb, text), public.us_legacy_delete(uuid),
  public.mt_item_change_request(uuid, jsonb), public.mt_item_change_decide(uuid, text, text), public.mt_item_change_cancel(uuid) to authenticated;
