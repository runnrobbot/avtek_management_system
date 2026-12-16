-- 0074 · Master UOM & stok per PN + UOM (permintaan Firman, 16 Des 2026)
-- Keputusan:
--  (1) Daftar UOM baku (Each, Kit, Tube, Set, Can, Liter, Pail, Galon, QT, Meter, Feet, Rol, Gram, Kg, Lb, Sheet, OZ, Assy, Unit),
--      disimpan & dicetak persis seperti daftar. Maintenance Manager dapat menambah / menonaktifkan UOM (tabel uoms).
--  (2) Master PN: UOM wajib dari daftar (bawaan isi otomatis). Data lama dinormalkan (EA → Each, LTR → Liter, KG → Kg, ...).
--      Mengganti keputusan lama "Master PN tidak memuat UOM (bawaan EA)".
--  (3) Dokumen (RQ/SQ, MT, PO, RO, RN, DO, saldo awal, pengajuan PN): UOM terisi otomatis dari PN / dokumen sumber dan tetap dapat
--      diketik; isian dokumen yang disimpan (Master PN tidak berubah).
--  (4) 1 PN dapat memiliki stok di beberapa UOM, terpisah tanpa konversi (mis. 23081-018 · Each dan 23081-018 · Galon).
--      Lot, saldo, cadangan RQ/SQ, pinjaman, stock check MT, Pick List, dan DO dihitung per PN + UOM.

-- ================================================================== (1) master UOM
create table if not exists public.uoms (
  name text primary key check (btrim(name) <> '' and name = btrim(name)),
  sort integer not null default 1000,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists uoms_name_ci on public.uoms (upper(name));
insert into public.uoms (name, sort) values
  ('Each', 10), ('Kit', 20), ('Tube', 30), ('Set', 40), ('Can', 50), ('Liter', 60), ('Pail', 70), ('Galon', 80), ('QT', 90), ('Meter', 100),
  ('Feet', 110), ('Rol', 120), ('Gram', 130), ('Kg', 140), ('Lb', 150), ('Sheet', 160), ('OZ', 170), ('Assy', 180), ('Unit', 190)
on conflict do nothing;
alter table public.uoms enable row level security;
drop policy if exists uoms_read on public.uoms;
create policy uoms_read on public.uoms for select to authenticated using (true);
revoke all on public.uoms from anon, public;
grant select on public.uoms to authenticated;

-- Normalisasi: cocokkan nama daftar (tanpa beda huruf besar/kecil) atau singkatan umum; selain itu teks apa adanya (isian bebas dokumen).
create or replace function public._uom_norm(p text) returns text
language plpgsql stable security definer set search_path = public as $$
declare v text := upper(btrim(coalesce(p, ''))); r text;
begin
  if v = '' then return ''; end if;
  select name into r from public.uoms where upper(name) = v;
  if r is not null then return r; end if;
  r := case
    when v in ('EA', 'EACH') then 'Each'
    when v in ('KT', 'KITS') then 'Kit'
    when v in ('TB', 'TUBES') then 'Tube'
    when v in ('SETS') then 'Set'
    when v in ('CN', 'CANS', 'KLG', 'KALENG') then 'Can'
    when v in ('L', 'LT', 'LTR', 'LITRE', 'LITER') then 'Liter'
    when v in ('PAILS') then 'Pail'
    when v in ('GAL', 'GALL', 'GLN', 'GALLON', 'GALLONS', 'GALON', 'GL') then 'Galon'
    when v in ('QUART', 'QUARTS', 'QTS', 'QRT') then 'QT'
    when v in ('M', 'MTR', 'METRE', 'METER', 'METERS') then 'Meter'
    when v in ('FT', 'FOOT', 'FEET') then 'Feet'
    when v in ('ROLL', 'ROLLS', 'RL') then 'Rol'
    when v in ('G', 'GR', 'GRM', 'GRAMS') then 'Gram'
    when v in ('KGS', 'KILOGRAM') then 'Kg'
    when v in ('LBS', 'POUND', 'POUNDS') then 'Lb'
    when v in ('SHT', 'SHEETS') then 'Sheet'
    when v in ('OUNCE', 'OUNCES') then 'OZ'
    when v in ('ASSEMBLY') then 'Assy'
    when v in ('UNITS', 'UNT') then 'Unit'
  end;
  if r is not null and exists (select 1 from public.uoms where name = r) then return r; end if;
  return btrim(p);
end $$;
revoke all on function public._uom_norm(text) from public, anon;
grant execute on function public._uom_norm(text) to authenticated;

-- UOM dokumen: isian form bila ada, selain itu bawaan (PN / dokumen sumber), terakhir Each.
create or replace function public._uom_pick(p_input text, p_default text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(public._uom_norm(p_input), ''), nullif(public._uom_norm(p_default), ''), 'Each')
$$;
revoke all on function public._uom_pick(text, text) from public, anon, authenticated;

-- Kelola daftar UOM (Maintenance Manager): tambah, ubah urutan, aktif/nonaktif. Nama yang sudah dipakai tidak diganti.
create or replace function public.uom_save(p_name text, p_active boolean default true, p_sort integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); v text := btrim(coalesce(p_name, '')); r public.uoms;
begin
  if v = '' then perform public._fail('Nama UOM wajib diisi.'); end if;
  if length(v) > 20 then perform public._fail('Nama UOM maksimal 20 karakter.'); end if;
  select * into r from public.uoms where upper(name) = upper(v);
  if r.name is null then
    insert into public.uoms (name, sort, active) values (v, coalesce(p_sort, (select coalesce(max(sort), 0) + 10 from public.uoms)), coalesce(p_active, true));
    perform public._audit('Create', 'uom', null, v, null, 'Active', null);
  else
    update public.uoms set active = coalesce(p_active, active), sort = coalesce(p_sort, sort) where name = r.name;
    perform public._audit('Update', 'uom', null, r.name, case when r.active then 'Active' else 'Inactive' end, case when coalesce(p_active, r.active) then 'Active' else 'Inactive' end, null);
  end if;
end $$;
revoke all on function public.uom_save(text, boolean, integer) from public, anon;
grant execute on function public.uom_save(text, boolean, integer) to authenticated;

-- ================================================================== (2) Master PN: UOM dari daftar
create or replace function public._normalize_pn() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.pn := btrim(new.pn); new.description := btrim(new.description); new.alt_pn := btrim(new.alt_pn);
  new.uom := public._uom_pick(new.uom, null);
  if (tg_op = 'INSERT' or new.uom is distinct from old.uom) and not exists (select 1 from public.uoms where name = new.uom and active) then
    perform public._fail(format('UOM "%s" tidak ada di daftar UOM. Pilih dari daftar (mis. Each, Kit, Liter) atau minta Maintenance Manager menambahkannya.', new.uom));
  end if;
  return new;
end $$;

-- normalisasi data lama (UOM di luar daftar dibiarkan; diperbaiki saat PN diedit)
alter table public.part_numbers disable trigger part_numbers_audit;
alter table public.part_numbers disable trigger part_numbers_norm;
update public.part_numbers set uom = public._uom_norm(uom) where public._uom_norm(uom) <> uom and exists (select 1 from public.uoms where name = public._uom_norm(uom));
update public.part_numbers set uom = 'Each' where btrim(uom) = '';
alter table public.part_numbers enable trigger part_numbers_norm;
alter table public.part_numbers enable trigger part_numbers_audit;

-- ================================================================== (3) UOM dokumen: data lama dinormalkan, bawaan Each
do $$
declare t text;
begin
  foreach t in array array['quotation_items', 'mt_items', 'po_items', 'ro_items', 'rn_items', 'do_items', 'pick_list_items', 'pn_requests'] loop
    execute format('update public.%I set uom = public._uom_norm(uom) where public._uom_norm(uom) <> uom and public._uom_norm(uom) <> %L', t, '');
    execute format('alter table public.%I alter column uom set default %L', t, 'Each');
  end loop;
  alter table public.part_numbers alter column uom set default 'Each';
end $$;

-- ================================================================== (4) stok per PN + UOM
alter table public.stock_lots add column if not exists uom text;
update public.stock_lots l set uom = public._uom_pick(
    coalesce((select it.uom from public.rn_items it where it.id = l.rn_item_id),
             case when l.source_doc_type = 'PL' then (select pli.uom from public.pick_list_items pli join public.pick_lists pl on pl.id = pli.pick_list_id
                                                      where pl.no = l.source_doc_no and pli.part_number_id = l.part_number_id limit 1) end),
    (select p.uom from public.part_numbers p where p.id = l.part_number_id))
where l.uom is null;
alter table public.stock_lots alter column uom set not null;
create index if not exists stock_lots_pn_uom_idx on public.stock_lots (part_number_id, uom, status);

-- UOM lot baru: item RN → isian saldo awal (avims.lot_uom) → item Pick List (retur) → Master PN.
create or replace function public._lot_uom_default() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if coalesce(btrim(new.uom), '') <> '' then new.uom := public._uom_pick(new.uom, null); return new; end if;
  if new.rn_item_id is not null then select uom into v from public.rn_items where id = new.rn_item_id; end if;
  if coalesce(v, '') = '' then v := nullif(current_setting('avims.lot_uom', true), ''); end if;
  if coalesce(v, '') = '' and new.source_doc_type = 'PL' then
    select pli.uom into v from public.pick_list_items pli join public.pick_lists pl on pl.id = pli.pick_list_id
    where pl.no = new.source_doc_no and pli.part_number_id = new.part_number_id limit 1;
  end if;
  new.uom := public._uom_pick(v, (select uom from public.part_numbers where id = new.part_number_id));
  return new;
end $$;
drop trigger if exists stock_lots_uom on public.stock_lots;
create trigger stock_lots_uom before insert on public.stock_lots for each row execute function public._lot_uom_default();

-- stok eligible per PN (+ UOM; null = semua UOM)
drop function if exists public.stock_available(uuid);
create or replace function public.stock_available(p_pn uuid, p_uom text default null) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0) from public.stock_lots
  where part_number_id = p_pn and (p_uom is null or uom = public._uom_norm(p_uom))
    and status = 'Available' and (expiry_date is null or expiry_date >= current_date)
$$;
revoke all on function public.stock_available(uuid, text) from public, anon;
grant execute on function public.stock_available(uuid, text) to authenticated;

-- cadangan & pinjaman per PN + UOM
alter table public.stock_reservations add column if not exists uom text;
update public.stock_reservations r set uom = (select p.uom from public.part_numbers p where p.id = r.part_number_id) where r.uom is null;
alter table public.stock_reservations alter column uom set not null;
alter table public.stock_reservations drop constraint if exists stock_reservations_pkey;
alter table public.stock_reservations add primary key (part_number_id, quotation_id, uom);
alter table public.stock_borrows add column if not exists uom text;
update public.stock_borrows b set uom = (select p.uom from public.part_numbers p where p.id = b.part_number_id) where b.uom is null;
alter table public.stock_borrows alter column uom set not null;

-- Ringkasan stok: satu baris per PN + UOM (baris UOM Master PN selalu ada; UOM lain muncul bila ada lot). Stok minimum berlaku untuk UOM Master.
drop view if exists public.v_stock_summary;
create view public.v_stock_summary with (security_invoker = true) as
with lot as (
  select part_number_id, uom,
    sum(qty) filter (where status = 'Available' and (expiry_date is null or expiry_date >= current_date)) as av,
    sum(qty) filter (where status = 'Available' and expiry_date < current_date) as ex,
    sum(qty) filter (where status = 'Hold') as hd,
    count(*) filter (where qty > 0) as lots,
    count(*) as n
  from public.stock_lots group by part_number_id, uom
), k as (
  select id as part_number_id, uom from public.part_numbers
  union
  select part_number_id, uom from public.stock_lots
)
select p.id::text || '|' || k.uom as row_key, p.id as part_number_id, p.pn, p.description, p.alt_pn, k.uom, (k.uom = p.uom) as is_default_uom,
  p.category, p.type_code,
  coalesce(l.av, 0) as qty_available, coalesce(l.ex, 0) as qty_expired, coalesce(l.hd, 0) as qty_hold, coalesce(l.lots, 0) as lot_count,
  case when k.uom = p.uom then p.min_stock else 0 end as min_stock,
  case
    when coalesce(l.av, 0) <= 0 and ((k.uom = p.uom and p.min_stock > 0) or coalesce(l.n, 0) > 0) then 'OUT'
    when k.uom = p.uom and p.min_stock > 0 and coalesce(l.av, 0) <= p.min_stock then 'LOW'
    else 'OK'
  end as stock_level,
  case when btrim(p.alt_pn) = '' then 0 else coalesce((
    select sum(la.av) from public.part_numbers a join lot la on la.part_number_id = a.id and la.uom = k.uom
    where a.id <> p.id and upper(btrim(a.pn)) = any (public._pn_list(p.alt_pn))
  ), 0) end as qty_alt_available
from k join public.part_numbers p on p.id = k.part_number_id
left join lot l on l.part_number_id = k.part_number_id and l.uom = k.uom;
revoke all on public.v_stock_summary from anon, public;
grant select on public.v_stock_summary to authenticated;


-- outstanding PO membawa UOM item (isi otomatis form RN; dapat diganti)
create or replace view public.v_po_outstanding with (security_invoker = true) as
select i.id as po_item_id, i.po_id, o.no as po_no, i.pn, i.description, i.qty, i.qty_received,
  coalesce((select sum(r.qty) from public.rn_items r where r.po_item_id = i.id and r.inspection_status in ('Pending', 'Hold')), 0) as qty_in_inspection,
  i.qty - coalesce((select sum(r.qty) from public.rn_items r where r.po_item_id = i.id and r.inspection_status <> 'Rejected'), 0) as qty_outstanding,
  i.uom
from public.po_items i join public.purchase_orders o on o.id = i.po_id;

-- ------------------------------------------------------------------ stok bebas per PN + UOM (dari 20260101007300)
drop function if exists public._stock_free(uuid, uuid, uuid);
create or replace function public._stock_free(p_pn uuid, p_uom text, p_q uuid default null, p_mt uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  with prom as (
    select public._quotation_of_mt(m.id) as q, sum(public._mt_item_promise(i)) as p
    from public.mt_items i join public.material_tickets m on m.id = i.mt_id
    where i.part_number_id = p_pn and i.uom = public._uom_norm(p_uom) and m.stage in ('Pending Approval', 'Approved') and m.id is distinct from p_mt
    group by 1),
  res as (
    select r.quotation_id as q, r.qty as r from public.stock_reservations r
    where r.part_number_id = p_pn and r.uom = public._uom_norm(p_uom) and r.qty > 0 and public._reservation_active(r.quotation_id)),
  per as (
    select coalesce(prom.q, res.q) as q, coalesce(res.r, 0) as r, coalesce(prom.p, 0) as p
    from prom full join res on res.q = prom.q)
  select public.stock_available(p_pn, p_uom)
    - coalesce((select sum(case when per.q is null then per.p when per.q = p_q then per.p else greatest(per.r, per.p) end) from per), 0)
$$;
revoke all on function public._stock_free(uuid, text, uuid, uuid) from public, anon, authenticated;

create or replace function public._sq_reserve(p_q uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q public.quotations; x record; cur numeric; free numeric; tgt numeric; v_res jsonb := '[]'::jsonb;
begin
  select * into q from public.quotations where id = p_q;
  if q.id is null or q.type <> 'SQ' then return; end if;
  perform public._lock_pns(array(select distinct part_number_id from public.quotation_items where quotation_id = q.id and part_number_id is not null));
  for x in select i.part_number_id, p.pn, public._uom_pick(i.uom, p.uom) as uom, sum(i.qty) as want
           from public.quotation_items i join public.part_numbers p on p.id = i.part_number_id
           where i.quotation_id = q.id group by i.part_number_id, p.pn, 3 order by i.part_number_id, 3 loop
    select coalesce(max(qty), 0) into cur from public.stock_reservations where part_number_id = x.part_number_id and quotation_id = q.id and uom = x.uom;
    free := greatest(0, public._stock_free(x.part_number_id, x.uom, q.id, null));
    tgt := greatest(cur, least(x.want, free));
    if tgt > cur then
      insert into public.stock_reservations (part_number_id, quotation_id, uom, qty, note) values (x.part_number_id, q.id, x.uom, tgt, 'Otomatis: SQ Approved')
      on conflict (part_number_id, quotation_id, uom) do update set qty = excluded.qty, note = excluded.note, updated_at = now();
    end if;
    v_res := v_res || jsonb_build_object('pn', x.pn, 'uom', x.uom, 'qty', x.want, 'reserved', tgt, 'shortage', greatest(0, x.want - tgt));
  end loop;
  if jsonb_array_length(v_res) > 0 then
    perform public._audit('Cadangan Stok', 'quotation', q.id, q.no, null, 'Approved',
      coalesce((select string_agg((e ->> 'pn') || ' kurang ' || (e ->> 'shortage') || ' ' || (e ->> 'uom'), ', ') from jsonb_array_elements(v_res) e where (e ->> 'shortage')::numeric > 0), 'Stok cukup'),
      jsonb_build_object('items', v_res));
  end if;
end $$;

drop function if exists public.quotation_stock(uuid);
create or replace function public.quotation_stock(p_id uuid)
returns table (part_number_id uuid, pn text, uom text, qty numeric, available numeric, free numeric, reserved numeric, shortage numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('quotation') then perform public._fail('Akses ditolak: Quotation.'); end if;
  return query
  select x.part_number_id, x.pn, x.uom, x.want, public.stock_available(x.part_number_id, x.uom),
    greatest(0, public._stock_free(x.part_number_id, x.uom, p_id, null)),
    coalesce(r.qty, 0)::numeric,
    greatest(0, x.want - case when q.status = 'Approved' then coalesce(r.qty, 0) else greatest(0, public._stock_free(x.part_number_id, x.uom, p_id, null)) end)
  from (select i.part_number_id, p.pn, public._uom_pick(i.uom, p.uom) as uom, sum(i.qty) as want
        from public.quotation_items i join public.part_numbers p on p.id = i.part_number_id
        where i.quotation_id = p_id group by i.part_number_id, p.pn, 3) x
  join public.quotations q on q.id = p_id
  left join public.stock_reservations r on r.part_number_id = x.part_number_id and r.uom = x.uom and r.quotation_id = p_id and public._reservation_active(p_id)
  order by x.pn, x.uom;
end $$;
revoke all on function public.quotation_stock(uuid) from public, anon;
grant execute on function public.quotation_stock(uuid) to authenticated;

drop function if exists public.mt_stock_free(uuid);
create or replace function public.mt_stock_free(p_mt uuid)
returns table (part_number_id uuid, uom text, available numeric, free numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.can_read_doc('mt') or public.can_read_doc('stock')) then perform public._fail('Akses ditolak: Material Ticket.'); end if;
  return query
  select d.part_number_id, d.uom, public.stock_available(d.part_number_id, d.uom), greatest(0, public._stock_free(d.part_number_id, d.uom, public._quotation_of_mt(p_mt), p_mt))
  from (select distinct i.part_number_id, public._uom_norm(i.uom) as uom from public.mt_items i where i.mt_id = p_mt and i.part_number_id is not null) d;
end $$;
revoke all on function public.mt_stock_free(uuid) from public, anon;
grant execute on function public.mt_stock_free(uuid) to authenticated;

create or replace function public.mt_stock_check(p_id uuid, p_lines jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric; v_q uuid; k text;
  used jsonb := '{}'::jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Submitted' then perform public._fail(format('Stock check hanya untuk MT berstatus Submitted (saat ini %s).', m.stage)); end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Pending') then
    perform public._fail(format('MT %s masih berisi PN baru yang menunggu verifikasi Engineering (PENDING).', m.no));
  end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Rejected') then
    perform public._fail(format('MT %s berisi PN baru yang ditolak Engineering. Pemohon perlu membatalkan dan membuat MT baru.', m.no));
  end if;
  v_q := public._quotation_of_mt(m.id);
  perform public._lock_pns(array(select distinct part_number_id from public.mt_items where mt_id = m.id and part_number_id is not null));
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    k := i.part_number_id::text || '|' || public._uom_norm(i.uom);
    sys := public._stock_free(i.part_number_id, i.uom, v_q, m.id) - coalesce((used ->> k)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then
      perform public._fail(format('%s: qty tersedia (%s) melebihi stok bebas sistem (%s). Stok lainnya sudah dicadangkan untuk RQ/SQ lain atau dijanjikan ke MT lain; muat ulang stock check.', i.pn || ' (' || i.uom || ')', public._q(v), public._q(greatest(sys, 0))));
    end if;
    used := used || jsonb_build_object(k, coalesce((used ->> k)::numeric, 0) + v);
    update public.mt_items set qty_available = v where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $$;

drop function if exists public.stock_reserve_set(uuid, uuid, numeric, text);
create or replace function public.stock_reserve_set(p_pn uuid, p_quotation uuid, p_qty numeric, p_note text default '', p_uom text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store', 'purchasing'); mp public.part_numbers; v_qno text; v_before numeric; v_uom text;
begin
  select * into mp from public.part_numbers where id = p_pn;
  if mp.id is null then perform public._fail('PN tidak ditemukan.'); end if;
  v_uom := public._uom_pick(p_uom, mp.uom);
  select no into v_qno from public.quotations where id = p_quotation;
  if v_qno is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
  if coalesce(p_qty, -1) < 0 then perform public._fail('Qty cadangan tidak boleh negatif.'); end if;
  if p_qty > 0 and not public._reservation_active(p_quotation) then perform public._fail(format('%s sudah ditolak, dibatalkan, Selesai, atau lewat masa berlaku; tidak dapat dicadangkan.', v_qno)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Keterangan wajib diisi.'); end if;
  select qty into v_before from public.stock_reservations where part_number_id = p_pn and quotation_id = p_quotation and uom = v_uom;
  insert into public.stock_reservations (part_number_id, quotation_id, uom, qty, note) values (p_pn, p_quotation, v_uom, p_qty, btrim(p_note))
  on conflict (part_number_id, quotation_id, uom) do update set qty = excluded.qty, note = excluded.note, updated_at = now();
  perform public._audit('Cadangan Stok', 'stock', p_pn, mp.pn || ' (' || v_uom || ')', public._q(coalesce(v_before, 0)), public._q(p_qty), v_qno, jsonb_build_object('note', btrim(p_note), 'uom', v_uom));
end $$;
revoke all on function public.stock_reserve_set(uuid, uuid, numeric, text, text) from public, anon;
grant execute on function public.stock_reserve_set(uuid, uuid, numeric, text, text) to authenticated;

drop function if exists public.stock_reservation_list(uuid);
create or replace function public.stock_reservation_list(p_pn uuid default null)
returns table (part_number_id uuid, pn text, uom text, quotation_id uuid, quotation_no text, customer text, active boolean, qty numeric, note text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.part_number_id, p.pn, r.uom, r.quotation_id, q.no, q.customer_snapshot ->> 'name', public._reservation_active(q.id), r.qty, r.note, r.updated_at
  from public.stock_reservations r join public.part_numbers p on p.id = r.part_number_id join public.quotations q on q.id = r.quotation_id
  where (public.can_read_doc('stock') or public.can_read_doc('pl') or public.can_read_doc('mt')) and r.qty > 0 and (p_pn is null or r.part_number_id = p_pn)
  order by p.pn, r.uom, q.no
$$;
revoke all on function public.stock_reservation_list(uuid) from public, anon;
grant execute on function public.stock_reservation_list(uuid) to authenticated;

-- trigger cadangan ledger (dari 20260101007300): cadangan, pinjaman, dan stok dihitung pada UOM lot yang bergerak.
create or replace function public._stock_reserve_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_q uuid; v_qty numeric; v_left numeric; b record; take numeric; v_others numeric; v_lenders text; v_free numeric; v_borrow numeric; v_reason text; v_pn text; v_uom text;
begin
  select uom into v_uom from public.stock_lots where id = new.lot_id;
  if new.doc_type = 'rn' and new.movement in ('RECEIPT', 'HOLD_RELEASE') and new.lot_status_after = 'Available' then
    select coalesce(public._quotation_of_mt(pi.mt_id), o.sq_id) into v_q
    from public.rn_items it join public.po_items pi on pi.id = it.po_item_id join public.purchase_orders o on o.id = pi.po_id where it.id = new.doc_line_id;
    v_qty := case when new.movement = 'RECEIPT' then new.qty else new.lot_qty_after end;
    if v_q is null or coalesce(v_qty, 0) <= 0 then return null; end if;
    v_left := v_qty;
    for b in select id, qty_open from public.stock_borrows where part_number_id = new.part_number_id and uom = v_uom and borrower_quotation_id = v_q and qty_open > 0 order by at for update loop
      exit when v_left <= 0;
      take := least(b.qty_open, v_left);
      update public.stock_borrows set qty_open = qty_open - take, repaid_at = case when qty_open - take = 0 then now() end where id = b.id;
      v_left := v_left - take;
    end loop;
    if v_left > 0 and public._reservation_active(v_q) then
      insert into public.stock_reservations (part_number_id, quotation_id, uom, qty) values (new.part_number_id, v_q, v_uom, v_left)
      on conflict (part_number_id, quotation_id, uom) do update set qty = public.stock_reservations.qty + excluded.qty, updated_at = now();
    end if;
    return null;
  end if;

  if new.movement in ('ISSUE', 'DELIVERY') and new.qty < 0 then
    v_q := case when new.doc_type = 'pl' then public._quotation_of_mt(new.mt_id)
                when new.doc_type = 'do' then (select d.quotation_id from public.delivery_orders d where d.id = new.doc_id) end;
    v_qty := -new.qty;
    if v_q is not null then
      update public.stock_reservations set qty = greatest(0, qty - v_qty), updated_at = now() where part_number_id = new.part_number_id and uom = v_uom and quotation_id = v_q;
    end if;
    select coalesce(sum(r.qty), 0), string_agg(q.no, ', ' order by q.no) into v_others, v_lenders
    from public.stock_reservations r join public.quotations q on q.id = r.quotation_id
    where r.part_number_id = new.part_number_id and r.uom = v_uom and r.qty > 0 and r.quotation_id is distinct from v_q and public._reservation_active(q.id);
    if v_others > 0 then
      v_free := public.stock_available(new.part_number_id, v_uom);
      v_borrow := greatest(0, v_others - v_free) - greatest(0, v_others - (v_free + v_qty));
      if v_borrow > 0 then
        v_reason := btrim(coalesce(current_setting('avims.borrow_reason', true), ''));
        select pn into v_pn from public.part_numbers where id = new.part_number_id;
        v_pn := v_pn || ' (' || v_uom || ')';
        if v_reason = '' then
          perform public._fail(format('Stok %s sebanyak %s dicadangkan untuk project lain (%s). Dalam keadaan darurat centang "Pinjam stok cadangan" dan isi alasannya; stok diganti otomatis saat pembelian project ini datang.', v_pn, public._q(v_borrow), v_lenders));
        end if;
        insert into public.stock_borrows (part_number_id, uom, qty, qty_open, borrower_quotation_id, lenders, doc_type, doc_id, doc_no, reason, created_by, created_by_name)
        values (new.part_number_id, v_uom, v_borrow, v_borrow, v_q, v_lenders, new.doc_type, new.doc_id, new.doc_no, v_reason, auth.uid(),
          coalesce((select public._uname(p) from public.profiles p where p.id = auth.uid()), ''));
        perform public._audit('Pinjam Cadangan', new.doc_type, new.doc_id, new.doc_no, null, null, v_lenders, jsonb_build_object('pn', v_pn, 'qty', v_borrow, 'reason', v_reason));
      end if;
    end if;
  end if;
  return null;
end $$;

-- ================================================================== RPC dokumen: UOM dari isian (salinan definisi terakhir + perubahan UOM)
-- quotation_save: dari 20260101007000_quotation_new_pn_request; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
  v_date date := coalesce((p ->> 'quote_date')::date, current_date);
  v_npn text; v_req uuid; v_pending integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Quotation minimal berisi satu item.'); end if;
  select * into c from public.customers where id = (p ->> 'customer_id')::uuid;
  if c.id is null then perform public._fail('Customer wajib dipilih dari Master Customer.'); end if;
  if btrim(coalesce(p ->> 'prepared_by_name', '')) = '' then perform public._fail('Prepared By wajib diisi.'); end if;
  if btrim(coalesce(p -> 'issuer' ->> 'name', '')) = '' then perform public._fail('Nama perusahaan (PT) penerbit wajib diisi.'); end if;
  if v_manual is not null and exists (select 1 from public.quotations where no = v_manual and id is distinct from p_id) then
    perform public._fail(format('Nomor %s sudah dipakai quotation lain.', v_manual));
  end if;

  if p_id is null then
    v_type := (p ->> 'type')::public.quotation_type;
    if v_type is null then perform public._fail('Jenis quotation (RQ/SQ) wajib diisi.'); end if;
    if not c.active then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
    if v_type = 'SQ' and btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;
    if v_manual is not null then v_no := v_manual; else
      loop
        seq := public._next_no((case v_type when 'RQ' then 'RQ:' else 'SQ:' end) || to_char(v_date, 'YYYY'));
        v_no := v_type::text || '.' || public._pad(seq, 4) || '/' || to_char(v_date, 'MM/YY');
        exit when not exists (select 1 from public.quotations where no = v_no);
      end loop;
    end if;
    insert into public.quotations (no, type, customer_id, customer_snapshot, civ_mil, subject, shop, created_by)
    values (v_no, v_type, c.id, '{}'::jsonb, c.category, case when v_type = 'SQ' then btrim(p ->> 'subject') else '' end,
      case when v_type = 'RQ' then nullif(p ->> 'shop', '')::public.shop_line end, me.id)
    returning * into q;
  else
    select * into q from public.quotations where id = p_id for update;
    if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if q.status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s dan tidak dapat diubah. Kembalikan ke Draft (revisi) terlebih dahulu.', q.no, q.status)); end if;
    v_type := q.type;
    if not c.active and c.id <> q.customer_id then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
    if v_type = 'SQ' and btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;
    delete from public.quotation_items where quotation_id = q.id;
  end if;

  update public.quotations set
    quote_date = coalesce((p ->> 'quote_date')::date, quote_date),
    customer_id = c.id,
    customer_snapshot = jsonb_build_object('name', c.name, 'code', c.code, 'category', c.category, 'address', c.address, 'country', c.country, 'contact', c.contact, 'phone', c.phone, 'email', c.email),
    civ_mil = c.category,
    subject = case when v_type = 'SQ' then btrim(coalesce(p ->> 'subject', '')) else '' end,
    shop = case when v_type = 'RQ' then coalesce(nullif(p ->> 'shop', '')::public.shop_line, shop) end,
    intro = regexp_replace(regexp_replace(coalesce(p ->> 'intro', ''), '\s+$', ''), '^\s*\n', ''),
    closing = regexp_replace(regexp_replace(coalesce(p ->> 'closing', ''), '\s+$', ''), '^\s*\n', ''),
    reference = coalesce(p ->> 'reference', ''),
    valid_until = (p ->> 'valid_until')::date,
    attention = coalesce(p ->> 'attention', ''),
    payment_terms = coalesce(p ->> 'payment_terms', ''),
    no = coalesce(v_manual, no),
    prepared_by_name = btrim(p ->> 'prepared_by_name'),
    prepared_by_title = btrim(coalesce(p ->> 'prepared_by_title', '')),
    prepared_signature = nullif(p ->> 'prepared_signature', ''),
    issuer = jsonb_build_object('name', btrim(p -> 'issuer' ->> 'name'), 'address', btrim(coalesce(p -> 'issuer' ->> 'address', '')), 'phone', btrim(coalesce(p -> 'issuer' ->> 'phone', '')), 'email', btrim(coalesce(p -> 'issuer' ->> 'email', ''))),
    conditions = coalesce(array(select jsonb_array_elements_text(p -> 'conditions')), '{}'),
    tax_rate = coalesce((p ->> 'tax_rate')::numeric, 0),
    currency = coalesce(p ->> 'currency', 'IDR'),
    work_package = case when v_type = 'RQ' then public._work_package(p -> 'work_package') else '{}'::jsonb end,
    updated_by = me.id, updated_at = now()
  where id = q.id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; v_req := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master.', n)); end if;
    else
      -- PN diketik Sales: bila ternyata sudah ada di Master langsung dipakai; bila belum, diajukan ke Engineering (PENDING),
      -- sama seperti PN baru di Material Ticket. Pengajuan terbuka untuk PN yang sama dipakai bersama.
      v_npn := btrim(coalesce(x ->> 'pn', ''));
      if v_npn = '' or btrim(coalesce(x ->> 'description', '')) = '' then
        perform public._fail(format('Baris %s: PN dan Description wajib diisi bila PN belum terdaftar di Master.', n));
      end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) order by active desc limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' order by requested_at limit 1;
        if v_req is null then
          insert into public.pn_requests (source, quotation_id, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('quotation', q.id, v_npn, btrim(x ->> 'description'), public._uom_pick(x ->> 'uom', null),
            nullif(x ->> 'category', '')::public.mat_category, btrim(coalesce(x ->> 'manufacturer', '')),
            btrim('Dari ' || q.no || ' ' || coalesce(x ->> 'pn_note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', q.no);
        end if;
        v_pending := v_pending + 1;
      end if;
    end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section, cost_price, markup_pct, pn_request_id, pn_status)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')),
      nullif(x ->> 'cost_price', '')::numeric, nullif(x ->> 'markup_pct', '')::numeric, v_req, case when v_req is null then 'OK' else 'Pending' end);
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n, 'pending_pn', v_pending));
  return q.id;
end $$;

-- mt_create: dari 20260101004900_mt_kind_rq_inspection; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  -- Pembuat MT: divisi yang halaman MT-nya aktif di User & Roles (Maintenance Manager selalu), kecuali Engineering
  if me.role <> 'maintenance_manager' and (me.role = 'engineering' or not public._page_on(me.role, 'mt')) then
    raise exception 'Akses ditolak: role % tidak berwenang menerbitkan MT.', me.role using errcode = '42501';
  end if;
  -- Sumber permintaan: Store (floating stock), Production, Project dari SQ / RQ (PPIC Hangar / PPIC Workshop tidak dipakai lagi)
  if v_src is null or v_src not in ('FLOATING', 'PRODUCTION', 'SQ', 'RQ') then
    perform public._fail('Sumber permintaan wajib Store, Production, Project dari SQ, atau Project dari RQ.');
  end if;
  if v_kind = 'Stock' then v_kind := 'Support'; end if;
  if v_kind is null then perform public._fail('Jenis MT wajib dipilih: Repair, Support, Inspection, Sales, atau RO.'); end if;
  if v_kind not in ('Repair', 'Support', 'Inspection', 'Sales', 'RO') then perform public._fail('Jenis MT wajib Repair, Support, Inspection, Sales, atau RO.'); end if;
  -- Jenis MT per sumber: Production → Repair / Support / RO · Store → Support · Project SQ → Sales · Project RQ → Inspection
  if not ((v_src = 'PRODUCTION' and v_kind in ('Repair', 'Support', 'RO')) or (v_src = 'FLOATING' and v_kind = 'Support')
    or (v_src = 'SQ' and v_kind = 'Sales') or (v_src = 'RQ' and v_kind = 'Inspection')) then
    perform public._fail(format('Jenis MT %s tidak tersedia untuk sumber %s.', v_kind, v_src));
  end if;
  if v_req_type = 'Other' then v_req_type := 'Others'; end if;
  if v_req_type is null or v_req_type not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others') then perform public._fail('Requirement wajib dipilih: Repair, Support, RO, Inspection, Sales, atau Others.'); end if;
  if v_req_type = 'Others' and btrim(coalesce(p ->> 'requirement_other', '')) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  -- Seri dikunci untuk jenis tertentu: Inspection (hangar) → HGR, Sales → SQ, RO → RO
  v_unit := case v_kind when 'Inspection' then 'HGR' when 'Sales' then 'SQ' when 'RO' then 'RO' else upper(btrim(coalesce(p ->> 'unit_code', ''))) end;
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  if v_unit = 'SUP' then perform public._fail('Seri SUP tidak dipakai lagi. Untuk MT pendukung pilih Jenis MT Support (nomor MT.SUP.…), lalu pilih seri unitnya.'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if v_kind in ('Repair', 'Support') and exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
    perform public._fail(format('Kode unit %s tidak terdaftar sebagai seri MT aktif. Pilih dari daftar seri.', v_unit));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  if v_src in ('SQ', 'RQ') then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type::text <> v_src::text then perform public._fail(format('MT sumber %s wajib merujuk %s yang terdaftar.', v_src, v_src)); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s %s belum disetujui customer — belum dapat diteruskan ke proses material.', q.type, q.no)); end if;
  end if;
  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
    if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  end if;

  -- Support: MT.SUP.0001/MM/YY/<SERI> · Repair: MT.0001/MM/YY/<SERI> (satu counter MT)
  v_no := 'MT.' || case when v_kind = 'Support' then 'SUP.' else '' end || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
  -- (5) Customer, (6) Description, (7) P/N / S/N: isian form; bila kosong diambil dari JO / quotation.
  insert into public.material_tickets (no, mt_kind, requirement, requirement_other, source, unit_code, quotation_id, jo_id, priority, ecd, header_customer, header_description, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_kind, v_req_type, case when v_req_type = 'Others' then left(btrim(p ->> 'requirement_other'), 100) else '' end, v_src, v_unit, q.id, j.id, left(coalesce(nullif(btrim(p ->> 'priority'), ''), 'Normal'), 100), (p ->> 'ecd')::date,
    coalesce(nullif(btrim(p ->> 'customer'), ''), nullif(j.customer_name, ''), q.customer_snapshot ->> 'name', ''),
    coalesce(nullif(btrim(p ->> 'description'), ''), j.part_description, ''),
    coalesce(nullif(btrim(p ->> 'header_pn'), ''), j.pn, ''), coalesce(nullif(btrim(p ->> 'header_sn'), ''), j.sn, ''),
    coalesce(p ->> 'note', ''), me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; v_req := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    elsif jsonb_typeof(x -> 'new_pn') = 'object' then
      -- PN diketik pemohon: bila ternyata sudah ada di Master, langsung dipakai; bila belum, diajukan ke Engineering (PENDING).
      v_npn := btrim(coalesce(x -> 'new_pn' ->> 'pn', ''));
      if v_npn = '' or btrim(coalesce(x -> 'new_pn' ->> 'description', '')) = '' then perform public._fail(format('Baris %s: PN baru wajib diisi Part Number dan Description.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' limit 1;
        if v_req is null then
          insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), public._uom_pick(x -> 'new_pn' ->> 'uom', null),
            nullif(x -> 'new_pn' ->> 'category', '')::public.mat_category, btrim(coalesce(x -> 'new_pn' ->> 'manufacturer', '')),
            btrim(coalesce(x -> 'new_pn' ->> 'note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', 'MT ' || v_no);
        end if;
      end if;
    else
      perform public._fail(format('Baris %s: pilih PN dari Master Part Number atau isi PN baru.', n));
    end if;
    if mp.id is not null and not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if mp.id is not null then
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', mp.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', r.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;

-- mt_update: dari 20260101005200_mt_owner_edit_ro_skip_check; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.mt_update(p_id uuid, p jsonb, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  m public.material_tickets; mi public.mt_items; mp public.part_numbers; x jsonb; n integer := 0; keep uuid[] := '{}';
  v_req text; v_qty numeric; v_used boolean; v_changed text[] := '{}';
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage in ('Closed', 'Cancelled', 'Rejected') then perform public._fail(format('MT berstatus %s tidak dapat diedit.', m.stage)); end if;
  if me.role <> 'maintenance_manager' then
    if not m.edit_open then perform public._fail('MT belum dibuka untuk edit oleh Maintenance Manager. Ajukan edit terlebih dahulu.'); end if;
    if m.edit_for is distinct from me.id then perform public._fail('Akses edit MT ini dibuka untuk pengaju edit, bukan untuk Anda.'); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  -- header: kunci yang tidak dikirim = tidak berubah. Sumber, jenis, seri, dan nomor MT tetap.
  v_req := coalesce(nullif(btrim(coalesce(p ->> 'requirement', '')), ''), m.requirement);
  if v_req not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others', 'Procure') then perform public._fail('Requirement tidak valid.'); end if;
  if v_req = 'Others' and btrim(public._jtxt(p, 'requirement_other', m.requirement_other)) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  update public.material_tickets set requirement = v_req,
    requirement_other = case when v_req = 'Others' then left(public._jtxt(p, 'requirement_other', requirement_other), 100) else '' end,
    header_customer = public._jtxt(p, 'customer', header_customer), header_description = public._jtxt(p, 'description', header_description),
    header_pn = public._jtxt(p, 'header_pn', header_pn), header_sn = public._jtxt(p, 'header_sn', header_sn),
    ecd = case when p ? 'ecd' then nullif(btrim(coalesce(p ->> 'ecd', '')), '')::date else ecd end, updated_at = now()
  where id = m.id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; mp := null;
    v_qty := coalesce((x ->> 'qty')::numeric, 0);
    if v_qty <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    end if;
    if coalesce(x ->> 'id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'id')::uuid and mt_id = m.id for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      keep := keep || mi.id;
      v_used := mi.qty_issued > 0 or exists (select 1 from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.mt_item_id = mi.id and o.status::text <> 'Cancelled')
        or exists (select 1 from public.ro_items r where r.mt_item_id = mi.id);
      if v_qty < mi.qty_issued or v_qty < mi.qty_ordered then
        perform public._fail(format('Baris %s: qty %s tidak boleh kurang dari qty yang sudah dikeluarkan / dipesan (%s).', n, mi.pn, public._q(greatest(mi.qty_issued, mi.qty_ordered))));
      end if;
      if mp.id is not null and mp.id is distinct from mi.part_number_id then
        if v_used then perform public._fail(format('Baris %s: PN %s sudah dikeluarkan atau dipesan dan tidak dapat diganti.', n, mi.pn)); end if;
        if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
        v_changed := v_changed || format('%s → %s', mi.pn, mp.pn);
        update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = mp.id, pn = mp.pn, description = mp.description,
          alt_pn = mp.alt_pn, uom = public._uom_pick(x ->> 'uom', mp.uom), pn_status = 'OK', pn_request_id = null,
          -- PN baru belum dicek Store: Submitted → dicek saat stock check; sesudahnya seluruh qty menjadi kebutuhan pembelian
          qty_available = case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end
        where id = mi.id;
      end if;
      if v_used and coalesce(x ->> 'uom', '') <> '' and public._uom_norm(x ->> 'uom') <> (select uom from public.mt_items where id = mi.id) then
        perform public._fail(format('Baris %s: UOM %s tidak dapat diubah karena item sudah dikeluarkan atau dipesan.', n, mi.pn));
      end if;
      update public.mt_items set uom = case when v_used then uom else public._uom_pick(x ->> 'uom', uom) end, qty_request = v_qty, qty_available = case when qty_available is null then null else least(qty_available, v_qty) end,
        sn = btrim(coalesce(x ->> 'sn', sn)), remarks = coalesce(x ->> 'remarks', remarks), line_no = 100000 + n
      where id = mi.id;
    else
      if mp.id is null then perform public._fail(format('Baris %s: item baru wajib memilih PN dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, remarks, qty_available)
      values (m.id, 100000 + n, mp.id, mp.pn, mp.description, mp.alt_pn, btrim(coalesce(x ->> 'sn', '')), public._uom_pick(x ->> 'uom', mp.uom), v_qty, coalesce(x ->> 'remarks', ''),
        case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end)
      returning id into mi.id;
      keep := keep || mi.id;
      v_changed := v_changed || format('+ %s', mp.pn);
    end if;
  end loop;
  -- item yang dihapus: hanya bila belum dikeluarkan / dipesan
  for mi in select * from public.mt_items where mt_id = m.id and not (id = any (keep)) loop
    if mi.qty_issued > 0 or mi.qty_ordered > 0 or exists (select 1 from public.po_items where mt_item_id = mi.id) or exists (select 1 from public.ro_items where mt_item_id = mi.id)
      or exists (select 1 from public.pick_list_items where mt_item_id = mi.id) then
      perform public._fail(format('Item %s sudah dikeluarkan atau dipesan dan tidak dapat dihapus.', mi.pn));
    end if;
    delete from public.mt_items where id = mi.id;
    v_changed := v_changed || format('- %s', mi.pn);
  end loop;
  update public.mt_items set line_no = line_no - 100000 where mt_id = m.id and line_no > 100000;
  perform public._audit('Edit', 'mt', m.id, m.no, null, null, nullif(array_to_string(v_changed, ', '), ''), jsonb_build_object('items', n, 'by', me.id, 'role', me.role));
end $$;

-- po_create: dari 20260101007100_po_form_at069; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.po_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}'; iv public.vendors; v_hdr text := btrim(coalesce(p ->> 'vendor_name', '')); v_iname text; names text[] := '{}';
  v_mtq numeric; v_moq text;
begin
  -- vendor per item: satu PO dapat berisi material dari beberapa vendor. Item tanpa vendor memakai vendor utama (header).
  if jsonb_typeof(p_items) = 'array' then
    for x in select * from jsonb_array_elements(p_items) loop
      v_iname := btrim(coalesce(x ->> 'vendor_name', ''));
      if coalesce(x ->> 'vendor_id', '') <> '' then
        select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid;
        if iv.id is null then perform public._fail('Vendor item tidak ditemukan di Master Vendor.'); end if;
        if not iv.active then perform public._fail(format('Vendor %s berstatus Deactive.', iv.name)); end if;
        v_iname := iv.name;
      end if;
      if v_iname = '' and v_hdr = '' then perform public._fail('Vendor wajib diisi: pilih vendor utama atau vendor pada setiap item.'); end if;
      v_iname := coalesce(nullif(v_iname, ''), v_hdr);
      if not (v_iname = any (names)) then names := names || v_iname; end if;
    end loop;
  end if;
  if v_hdr = '' then v_hdr := case when cardinality(names) = 1 then names[1] else 'Multi vendor' end; end if;
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  if coalesce((p ->> 'other_amount')::numeric, 0) < 0 or coalesce((p ->> 'shipping_cost')::numeric, 0) < 0
     or coalesce((p ->> 'bank_fee')::numeric, 0) < 0 or coalesce((p ->> 'misc_charges')::numeric, 0) < 0 then
    perform public._fail('Disc, Shipping Cost, Bank fee, dan Misc Charges / Hazmat Fee tidak boleh negatif.');
  end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, shipping_cost, bank_fee, misc_charges, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), v_hdr,
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    coalesce((p ->> 'shipping_cost')::numeric, 0), coalesce((p ->> 'bank_fee')::numeric, 0), coalesce((p ->> 'misc_charges')::numeric, 0),
    coalesce(p ->> 'internal_note', ''), me.id)
  returning id into v_id;
  if vd.id is not null then update public.purchase_orders set vendor_id = vd.id where id = v_id; end if;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; m := null; iv := null; v_mtq := null; v_moq := btrim(coalesce(x ->> 'moq_note', ''));
    if coalesce(x ->> 'vendor_id', '') <> '' then select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid; end if;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      select * into m from public.material_tickets where id = mi.mt_id;
      if m.stage <> 'Approved' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
      need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
      if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
      -- MOQ: kelebihan di atas kebutuhan MT wajib beralasan; MT tidak berubah, hanya kebutuhan MT yang tercatat dipesan
      if q > need and v_moq = '' then
        perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need)));
      end if;
      if q <= need then v_moq := ''; end if;
      v_mtq := least(q, need);
      update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
      select * into mp from public.part_numbers where id = mi.part_number_id;
      if not (m.no = any (mts)) then mts := mts || m.no; end if;
    else
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      v_moq := '';
    end if;
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)),
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id,
      coalesce(iv.id, case when nullif(btrim(coalesce(x ->> 'vendor_name', '')), '') is null then vd.id end),
      coalesce(iv.name, nullif(btrim(coalesce(x ->> 'vendor_name', '')), ''), v_hdr), v_mtq, v_moq, btrim(coalesce(x ->> 'remarks', '')));
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', v_hdr, 'vendors', to_jsonb(names)));
  return v_id;
end $$;

-- po_update: dari 20260101007200_po_full_edit; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.po_update(p_id uuid, p jsonb, p_items jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; h jsonb := coalesce(p -> 'header', '{}'::jsonb); v_has_rn boolean; vd public.vendors;
  x jsonb; it public.po_items; mi public.mt_items; m public.material_tickets; mp public.part_numbers;
  q numeric; v_price numeric; need numeric; v_mtq numeric; v_ex numeric; v_moq text; v_keep uuid[] := '{}'; n integer; v_before jsonb; k text;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.status = 'Cancelled' then perform public._fail(format('PO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  v_has_rn := exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id);
  v_before := to_jsonb(o);

  -- ---------- header
  foreach k in array array['other_amount', 'shipping_cost', 'bank_fee', 'misc_charges', 'vat_rate'] loop
    if h ? k and coalesce(public._jnum(h, k, 0), 0) < 0 then perform public._fail('Disc, Shipping Cost, Bank fee, Misc Charges / Hazmat Fee, dan Vat tidak boleh negatif.'); end if;
  end loop;
  if coalesce(public._jnum(h, 'vat_rate', 0), 0) > 100 then perform public._fail('Vat maksimal 100%.'); end if;
  if coalesce(h ->> 'vendor_id', '') <> '' and (h ->> 'vendor_id')::uuid is distinct from o.vendor_id then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; vendor tidak dapat diganti.', o.no)); end if;
    select * into vd from public.vendors where id = (h ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
    update public.purchase_orders set vendor_id = vd.id, vendor_name = vd.name where id = o.id;
    update public.po_items set vendor_id = vd.id, vendor_name = vd.name where po_id = o.id;
  end if;
  if coalesce(h ->> 'currency', '') <> '' and h ->> 'currency' <> o.currency then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; currency tidak dapat diubah.', o.no)); end if;
    if h ->> 'currency' not in ('IDR', 'USD', 'EUR', 'SGD') then perform public._fail('Mata uang harus IDR, USD, EUR, atau SGD.'); end if;
    -- mata uang cetak & kurs biaya mengikuti currency lama: dikosongkan (diisi ulang lewat isian currency di bawah)
    update public.purchase_orders set currency = h ->> 'currency', print_currency = null, cost_fx_rate = null where id = o.id;
  end if;
  if h ? 'vendor_lines' and jsonb_typeof(h -> 'vendor_lines') <> 'array' then perform public._fail('Alamat vendor tidak valid.'); end if;
  update public.purchase_orders set
    reference = public._jtxt(h, 'reference', reference), buyer = public._jtxt(h, 'buyer', buyer), ship_via = public._jtxt(h, 'ship_via', ship_via),
    method = public._jtxt(h, 'method', method), terms = public._jtxt(h, 'terms', terms), fob = public._jtxt(h, 'fob', fob),
    comments = case when h ? 'comments' then coalesce(h ->> 'comments', '') else comments end,
    internal_ref = public._jtxt(h, 'internal_ref', internal_ref), internal_note = case when h ? 'internal_note' then coalesce(h ->> 'internal_note', '') else internal_note end,
    vendor_lines = case when h ? 'vendor_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'vendor_lines') l where btrim(l) <> '') else vendor_lines end,
    vat_rate = coalesce(public._jnum(h, 'vat_rate', vat_rate), 0), other_amount = coalesce(public._jnum(h, 'other_amount', other_amount), 0),
    shipping_cost = coalesce(public._jnum(h, 'shipping_cost', shipping_cost), 0), bank_fee = coalesce(public._jnum(h, 'bank_fee', bank_fee), 0),
    misc_charges = coalesce(public._jnum(h, 'misc_charges', misc_charges), 0)
  where id = o.id;
  select * into o from public.purchase_orders where id = p_id;

  -- ---------- item
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    -- hapus item yang tidak ada lagi
    for it in select * from public.po_items where po_id = o.id and not (id = any (v_keep)) loop
      if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; item tidak dapat dihapus.', o.no)); end if;
      if it.mt_item_id is not null then
        update public.mt_items set qty_ordered = greatest(0, qty_ordered - coalesce(it.mt_qty, it.qty)),
          moq_extra = moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty)) where id = it.mt_item_id;
      end if;
      delete from public.po_items where id = it.id;
    end loop;
    n := 0;
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1;
      q := coalesce(public._jnum(x, 'qty', 0), 0); v_price := coalesce(public._jnum(x, 'unit_price', 0), 0); v_moq := btrim(coalesce(x ->> 'moq_note', ''));
      if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if coalesce(x ->> 'id', '') <> '' then
        select * into it from public.po_items where id = (x ->> 'id')::uuid and po_id = o.id for update;
        if it.id is null then perform public._fail(format('Baris %s: item tidak ada pada PO ini.', n)); end if;
        if v_has_rn and (q <> it.qty or v_price <> it.unit_price or public._uom_pick(x ->> 'uom', it.uom) <> it.uom) then
          perform public._fail(format('PO %s sudah ada penerimaan barang; qty, harga, dan UOM %s tidak dapat diubah.', o.no, it.pn));
        end if;
        v_mtq := it.mt_qty;
        if q <> it.qty and it.mt_item_id is not null then
          select * into mi from public.mt_items where id = it.mt_item_id for update;
          select * into m from public.material_tickets where id = mi.mt_id;
          -- kembalikan bagian item ini, lalu hitung ulang seperti saat PO dibuat
          mi.qty_ordered := greatest(0, mi.qty_ordered - coalesce(it.mt_qty, it.qty));
          mi.moq_extra := mi.moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty));
          need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
          if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
          v_mtq := least(q, need); v_ex := q - v_mtq;
          if v_ex > 0 and v_moq = '' then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need))); end if;
          if v_ex > mi.moq_extra then
            perform public._fail(format('Qty PO %s melebihi kebutuhan MT sebanyak %s: kelebihan (MOQ) wajib diajukan dan disetujui Maintenance Manager (disetujui: %s).',
              mi.pn, public._q(v_ex), public._q(mi.moq_extra)));
          end if;
          update public.mt_items set qty_ordered = mi.qty_ordered + v_mtq, moq_extra = mi.moq_extra - v_ex where id = mi.id;
        end if;
        if it.mt_item_id is not null and q - coalesce(v_mtq, q) > 0 and v_moq = '' then perform public._fail(format('Baris %s: isi alasan MOQ.', n)); end if;
        update public.po_items set qty = q, unit_price = v_price, mt_qty = v_mtq, uom = public._uom_pick(x ->> 'uom', uom),
          condition = coalesce(nullif(btrim(x ->> 'condition'), ''), condition), lead_time = public._jtxt(x, 'lead_time', lead_time),
          remarks = public._jtxt(x, 'remarks', remarks), moq_note = case when it.mt_item_id is not null and q - coalesce(v_mtq, q) > 0 then v_moq else '' end,
          line_no = -n
        where id = it.id;
      else
        -- item baru dari MT Approved (seperti saat membuat PO)
        if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; tambah item lewat PO baru.', o.no)); end if;
        if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item baru harus dari Material Ticket.', n)); end if;
        select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
        if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
        select * into m from public.material_tickets where id = mi.mt_id;
        if m.stage <> 'Approved' or m.mt_kind = 'RO' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
        need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
        if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
        if q > need and v_moq = '' then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need))); end if;
        v_mtq := least(q, need);
        update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
        select * into mp from public.part_numbers where id = mi.part_number_id;
        -- MOQ & pengajuan ganti PN diperiksa trigger po_item_mt_guard
        insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
        values (o.id, -n, mp.id, mi.pn, mi.description, q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)), coalesce(nullif(btrim(x ->> 'condition'), ''), 'NEW'), coalesce(x ->> 'lead_time', ''), v_price,
          m.id, mi.id, o.vendor_id, o.vendor_name, v_mtq, case when q > need then v_moq else '' end, btrim(coalesce(x ->> 'remarks', '')));
      end if;
    end loop;
    update public.po_items set line_no = -line_no where po_id = o.id;
    -- Internal REF otomatis (nomor MT) bila tidak diisi
    if not (h ? 'internal_ref') then
      update public.purchase_orders set internal_ref = coalesce((select string_agg(distinct t.no, ', ') from public.po_items i join public.material_tickets t on t.id = i.mt_id where i.po_id = o.id), '') where id = o.id;
    end if;
  end if;

  -- ---------- bagian lain (validasi & audit masing-masing)
  if p ? 'currency' then perform public.doc_set_currency('po', o.id, p -> 'currency'); end if;
  if p ? 'print' then perform public.po_ro_set_print_fields('po', o.id, p -> 'print'); end if;
  if p ? 'extra' then perform public.po_ro_set_extra('po', o.id, p -> 'extra'); end if;
  if p ? 'exim' then perform public.exim_update('po', o.id, p -> 'exim'); end if;
  if p ? 'costs' then perform public.po_ro_set_costs('po', o.id, p -> 'costs'); end if;

  select * into o from public.purchase_orders where id = p_id;
  perform public._audit('Edit', 'po', o.id, o.no, null, null, null,
    jsonb_build_object('by', me.id, 'items', p_items is not null, 'changes', (select coalesce(jsonb_agg(jsonb_build_object('field', e.key, 'from', v_before -> e.key, 'to', e.value)), '[]'::jsonb)
      from jsonb_each(to_jsonb(o)) e where e.key in ('vendor_name', 'currency', 'reference', 'buyer', 'ship_via', 'method', 'terms', 'fob', 'comments', 'internal_ref', 'vat_rate', 'other_amount', 'shipping_cost', 'bank_fee', 'misc_charges')
        and (v_before -> e.key) is distinct from e.value)));
end $$;

-- ro_create: dari 20260101005100_ro_from_mt_ro; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.ro_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  c public.us_components; x jsonb; mp public.part_numbers; mi public.mt_items; m public.material_tickets; n integer := 0; v_id uuid; v_no text;
  q numeric; rest numeric; v_mt uuid; v_jo uuid; mts text[] := '{}';
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RO minimal berisi satu item.'); end if;
  -- MT pertama menjadi referensi header (JO & US Component)
  select mt.id, mt.jo_id into v_mt, v_jo from public.mt_items i join public.material_tickets mt on mt.id = i.mt_id
  where i.id = nullif(p_items -> 0 ->> 'mt_item_id', '')::uuid;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Komponen berstatus %s tidak dapat dibuatkan RO.', c.status)); end if;
    if exists (select 1 from public.repair_orders where us_component_id = c.id and status in ('Issued', 'Partially Received')) then
      perform public._fail('Komponen ini masih memiliki RO aktif.');
    end if;
  elsif v_jo is not null then
    -- tautan otomatis: komponen dari JO pada MT, hanya bila masih dapat dikirim ke vendor
    select u.* into c from public.job_orders j join public.us_components u on u.id = j.us_component_id
    where j.id = v_jo and u.status not in ('Delivered', 'Completed', 'At Vendor')
      and not exists (select 1 from public.repair_orders r where r.us_component_id = u.id and r.status in ('Issued', 'Partially Received'))
    for update of u;
  end if;
  v_no := 'RO.' || public._pad(public._next_no('RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.repair_orders (no, reference, vendor_name, vendor_lines, bill_lines, ship_lines, buyer, ship_via, method, terms, fob, scope, comments,
    discount, vat_rate, us_component_id, jo_id, eo_no, created_by, mt_id)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(array(select jsonb_array_elements_text(p -> 'bill_lines')), '{}'),
    coalesce(array(select jsonb_array_elements_text(p -> 'ship_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'scope', ''),
    coalesce(array(select jsonb_array_elements_text(p -> 'comments')), '{}'), coalesce((p ->> 'discount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    c.id, coalesce(c.jo_id, v_jo), btrim(coalesce(p ->> 'eo_no', '')), me.id, v_mt)
  returning id into v_id;
  if vd.id is not null then update public.repair_orders set vendor_id = vd.id where id = v_id; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; mi := null; m := null;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item RO wajib berasal dari Material Ticket jenis RO.', n)); end if;
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
    if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
    select * into m from public.material_tickets where id = mi.mt_id;
    if m.mt_kind <> 'RO' then perform public._fail(format('RO hanya dapat dibuat dari MT jenis RO (%s: %s).', m.no, m.mt_kind)); end if;
    if m.stage <> 'Approved' then perform public._fail(format('RO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
    rest := mi.qty_request - mi.qty_ordered;
    if q > rest then perform public._fail(format('Qty RO %s (%s) melebihi sisa MT %s yang belum dibuatkan RO (%s).', mi.pn, public._q(q), m.no, public._q(greatest(rest, 0)))); end if;
    update public.mt_items set qty_ordered = qty_ordered + q where id = mi.id;
    select * into mp from public.part_numbers where id = mi.part_number_id;
    if mp.id is null then perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number.', n, mi.pn)); end if;
    if not (m.no = any (mts)) then mts := mts || m.no; end if;
    insert into public.ro_items (ro_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks, unit_price, mt_id, mt_item_id)
    values (v_id, n, mp.id, mi.pn, mi.description, btrim(coalesce(x ->> 'sn', '')), q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)),
      coalesce(x ->> 'remarks', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id);
  end loop;
  if c.id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Di vendor (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'ro', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name', 'us_component', c.pn));
  return v_id;
end $$;

-- rn_create: dari 20260101003600_rn_us_inspection_mm_admin; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.rn_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_src public.rn_source := (p ->> 'source')::public.rn_source;
  o public.purchase_orders; r public.repair_orders; cu public.customers; x jsonb; pi public.po_items; ri public.ro_items;
  mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_item uuid; outst numeric; tot numeric; v_supplier text; docs jsonb; v_docs text[];
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  perform public._rn_missing(p -> 'missing_items');   -- validasi Missing Item lebih dulu
  docs := coalesce(p -> 'docs_received', '{}'::jsonb);
  if v_src = 'PO' then
    select * into o from public.purchase_orders where id = (p ->> 'po_id')::uuid for update;
    if o.id is null then perform public._fail('PO terkait wajib dipilih.'); end if;
    if o.status in ('Cancelled', 'Received') then perform public._fail(format('PO %s berstatus %s.', o.no, o.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), o.vendor_name);
    -- total per baris PO dihitung dulu (beberapa baris RN dapat merujuk baris PO yang sama)
    for x in select jsonb_build_object('po_item_id', e ->> 'po_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'po_item_id' loop
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid and po_id = o.id for update;
      if pi.id is null then perform public._fail('Item tidak ada pada PO terpilih.'); end if;
      select pi.qty - coalesce(sum(qty), 0) into outst from public.rn_items where po_item_id = pi.id and inspection_status <> 'Rejected';
      tot := (x ->> 'qty')::numeric;
      if tot > outst then perform public._fail(format('Total qty %s untuk %s melebihi outstanding PO (%s) setelah memperhitungkan penerimaan sebelumnya dan barang yang masih diinspeksi/Hold.', public._q(tot), pi.pn, public._q(outst))); end if;
    end loop;
  elsif v_src = 'RO' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid for update;
    if r.id is null then perform public._fail('RO terkait wajib dipilih.'); end if;
    if r.status in ('Cancelled', 'Received') then perform public._fail(format('RO %s berstatus %s.', r.no, r.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), r.vendor_name);
    for x in select jsonb_build_object('ro_item_id', e ->> 'ro_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'ro_item_id' loop
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid and ro_id = r.id for update;
      if ri.id is null then perform public._fail('Item tidak ada pada RO terpilih.'); end if;
      select ri.qty - coalesce(sum(qty), 0) into outst from public.rn_items where ro_item_id = ri.id and inspection_status <> 'Rejected';
      if (x ->> 'qty')::numeric > outst then perform public._fail(format('Qty %s melebihi sisa RO (%s).', ri.pn, public._q(outst))); end if;
    end loop;
  else
    select * into cu from public.customers where id = (p ->> 'customer_id')::uuid;
    if cu.id is null then perform public._fail('Customer pemilik komponen wajib dipilih dari Master Customer.'); end if;
    v_supplier := cu.name;
    v_docs := array_remove(array[
      case when (docs ->> 'po')::boolean then 'PO/RO/WO' end, case when (docs ->> 'dn')::boolean then 'Delivery Note' end,
      case when (docs ->> 'tag')::boolean then 'Unserviceable Tag' end, case when (docs ->> 'other')::boolean then 'Other' end], null);
  end if;

  v_no := case v_src when 'US'
    then 'RN.' || public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/US'
    when 'RO' then 'RN.' || public._pad(public._next_no('RN-RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/RO'
    else 'RN.' || public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/SS' end;
  insert into public.receiving_notices (no, source, po_id, ro_id, customer_id, supplier, your_ref, your_ref_date, our_ref, our_ref_date, missing_items,
    docs_received, nonconformity, suggestion, status, received_by, received_by_name)
  values (v_no, v_src, o.id, r.id, cu.id, v_supplier, coalesce(p ->> 'your_ref', ''), (p ->> 'your_ref_date')::date,
    coalesce(p ->> 'our_ref', coalesce(o.no, r.no, '')), coalesce((p ->> 'our_ref_date')::date, o.po_date, r.ro_date),
    public._rn_missing(p -> 'missing_items'),
    jsonb_build_object('po', coalesce((docs ->> 'po')::boolean, false), 'dn', coalesce((docs ->> 'dn')::boolean, false),
      'tag', coalesce((docs ->> 'tag')::boolean, false), 'other', coalesce((docs ->> 'other')::boolean, false)),
    coalesce(p ->> 'nonconformity', ''), coalesce(p ->> 'suggestion', ''), 'Pending Inspection',
    me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; pi := null; ri := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_src = 'PO' then
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, po_item_id, batch_lot, condition, shelf_life, expiry_date)
      values (v_id, n, pi.part_number_id, pi.pn, pi.description, coalesce(x ->> 'sn', ''), (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', pi.uom), coalesce((x ->> 'conform')::boolean, true),
        pi.id, coalesce(x ->> 'batch_lot', ''), coalesce(nullif(x ->> 'condition', ''), pi.condition), coalesce(x ->> 'shelf_life', ''), (x ->> 'expiry_date')::date);
    elsif v_src = 'RO' then
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, ro_item_id)
      values (v_id, n, ri.part_number_id, ri.pn, ri.description, coalesce(nullif(x ->> 'sn', ''), ri.sn), (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', ri.uom), coalesce((x ->> 'conform')::boolean, true), ri.id);
    else
      mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if mp.id is null then perform public._fail(format('Baris %s: Part Number komponen wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, inspection_status)
      values (v_id, n, mp.id, mp.pn, mp.description, coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce((x ->> 'conform')::boolean, true), 'Pending')
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, mp.description, mp.pn, coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, 'Pending Inspection',
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

-- pn_request_create: dari 20260101001900_management_decisions; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.pn_request_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store'); v_id uuid; v_pn text := btrim(coalesce(p ->> 'pn', ''));
begin
  if v_pn = '' or btrim(coalesce(p ->> 'description', '')) = '' then perform public._fail('PN dan Description wajib diisi.'); end if;
  if exists (select 1 from public.part_numbers where upper(btrim(pn)) = upper(v_pn)) then perform public._fail(format('PN %s sudah ada di Master Part Number. Pilih dari master.', v_pn)); end if;
  if exists (select 1 from public.pn_requests where upper(btrim(pn)) = upper(v_pn) and status = 'Open') then perform public._fail(format('PN %s sudah diajukan dan menunggu review Engineering.', v_pn)); end if;
  insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
  values ('mt', v_pn, btrim(p ->> 'description'), public._uom_pick(p ->> 'uom', null), nullif(p ->> 'category', '')::public.mat_category,
    btrim(coalesce(p ->> 'manufacturer', '')), btrim(coalesce(p ->> 'note', '')), me.id, public._uname(me))
  returning id into v_id;
  perform public._audit('Create', 'pn_request', v_id, v_pn, null, 'Open', 'MT');
  return v_id;
end $$;

-- stock_opening_create: dari 20260101002700_doc_number_format; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.stock_opening_create(p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); x jsonb; mp public.part_numbers; v_id uuid; v_no text; lot uuid; n integer := 0; st public.lot_status;
begin
  if btrim(coalesce(p ->> 'reference', '')) = '' then perform public._fail('Referensi stock opname / saldo awal wajib diisi.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu baris stok.'); end if;
  v_no := 'SO.' || public._pad(public._next_no('SO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.stock_openings (no, so_date, reference, note, created_by)
  values (v_no, coalesce((p ->> 'so_date')::date, current_date), btrim(p ->> 'reference'), coalesce(p ->> 'note', ''), me.id) returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail(format('Baris %s: PN wajib dari Master Part Number.', n)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    st := coalesce(nullif(x ->> 'status', ''), 'Available')::public.lot_status;
    if st = 'Rejected' then perform public._fail('Saldo awal hanya untuk status Available atau Hold.'); end if;
    perform set_config('avims.lot_uom', public._uom_pick(x ->> 'uom', mp.uom), true);   -- UOM lot (stok per PN + UOM)
    lot := public._lot_new(mp.id, st, 'SO', v_no, x ->> 'sn', x ->> 'batch_lot', x ->> 'condition', (x ->> 'expiry_date')::date, x ->> 'store_location', x ->> 'rack');
    perform public._lot_move(lot, 'OPENING', (x ->> 'qty')::numeric, st, 'so', v_id, v_no, null, null, null, btrim(p ->> 'reference'));
  end loop;
  perform set_config('avims.lot_uom', '', true);
  perform public._audit('Create', 'so', v_id, v_no, null, 'Posted', btrim(p ->> 'reference'), jsonb_build_object('lines', n));
  return v_id;
end $$;

-- pl_issue: dari 20260101006500_donny_cost_adjust_reserve_correct; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store', 'production');
  m public.material_tickets; x jsonb; mi public.mt_items; l record; v_id uuid; v_no text; v_line uuid; n integer := 0; q numeric; left_q numeric; take numeric;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  perform set_config('avims.borrow_reason', btrim(coalesce(p ->> 'borrow_reason', '')), true);
  select * into m from public.material_tickets where id = p_mt_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail(format('Material hanya dapat dikeluarkan dari MT yang sudah disetujui (saat ini %s).', m.stage)); end if;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'mt_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', m.id, m.jo_id, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), coalesce(nullif(btrim(p ->> 'on_duty'), ''), case when me.role = 'store' then public._uname(me) else '' end), 'Issued', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid and mt_id = m.id for update;
    if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty %s harus lebih dari 0.', mi.pn)); end if;
    if q > mi.qty_request - mi.qty_issued then perform public._fail(format('Qty %s (%s) melebihi saldo MT (%s).', mi.pn, public._q(q), public._q(mi.qty_request - mi.qty_issued))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, mi.id, mi.part_number_id, mi.pn, mi.description, q, mi.uom, coalesce(nullif(x ->> 'remarks', ''), 'MT ' || m.no))
    returning id into v_line;
    -- FEFO: expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
    left_q := q;
    for l in select id, qty from public.stock_lots
             where part_number_id = mi.part_number_id and uom = public._uom_norm(mi.uom) and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mi.pn || ' (' || mi.uom || ')', public._q(q), public._q(q - left_q))); end if;
    update public.mt_items set qty_issued = qty_issued + q where id = mi.id;
  end loop;

  if not exists (select 1 from public.mt_items where mt_id = m.id and qty_issued < qty_request) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
    perform public._audit('Auto Close', 'mt', m.id, m.no, 'Approved', 'Closed', v_no);
    if m.jo_id is not null then
      update public.us_components set status = 'WIP', stage_note = 'Material lengkap (' || m.no || ')', updated_at = now()
      where jo_id = m.jo_id and status = 'Awaiting Parts';
    end if;
  end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', m.no, jsonb_build_object('items', n));
  return v_id;
end $$;

-- do_create: dari 20260101006500_donny_cost_adjust_reserve_correct; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; r public.repair_orders; j public.job_orders; q public.quotations; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean;
begin
  perform set_config('avims.borrow_reason', btrim(coalesce(p ->> 'borrow_reason', '')), true);
  -- DO ke vendor (RO): tujuan, Reff Internal, dan item dari RO bila tidak diisi
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
  end if;
  -- DO US Component ke customer: komponen harus selesai dan SVC
  if coalesce(p ->> 'us_component_id', '') <> '' then
    if r.id is not null then perform public._fail('Pilih salah satu referensi: RO atau US Component.'); end if;
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
    if c.status <> 'Completed' then perform public._fail(format('Komponen belum selesai proses (status %s).', c.status)); end if;
    if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then 'Serviceability belum dinilai.' else format('Komponen %s tidak dapat dikirim sebagai serviceable.', c.svc) end); end if;
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;
  -- RQ/SQ (opsional): dipilih langsung, atau otomatis dari US Component yang dikerjakan untuk RQ/SQ tersebut
  if coalesce(p ->> 'quotation_id', '') <> '' then
    if r.id is not null then perform public._fail('DO ke vendor (Repair Order) tidak dikaitkan ke RQ/SQ.'); end if;
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s berstatus %s. DO hanya dapat dikaitkan ke RQ/SQ yang sudah disetujui customer (Approved).', q.no, q.status)); end if;
  elsif c.quotation_id is not null then
    select * into q from public.quotations where id = c.quotation_id and status = 'Approved';
  end if;
  -- Mengurangi stok: DO barang stok AVTEK, termasuk barang AVTEK yang dikirim ke vendor (RO tanpa US Component).
  v_out := c.id is null and (r.id is null or r.us_component_id is null);
  if r.id is not null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
      'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
  end if;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end, nullif(c.customer_name, ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;
  if v_out and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    perform public._fail('DO minimal berisi satu item.');
  end if;
  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id, quotation_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to), coalesce(nullif(p ->> 'your_ref', ''), c.customer_wo, ''), coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, q.id)
  returning id into v_id;
  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if v_out and mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
        select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
      end if;
      if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if v_out and mp.id is null then
        if r.id is not null then
          perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO ke vendor untuk barang milik AVTEK mengurangi stok, jadi PN wajib terdaftar dan ada stoknya.', n, btrim(x ->> 'pn')));
        end if;
        perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO barang stok mengurangi stok, jadi PN wajib terdaftar dan ada stoknya. Pengiriman komponen customer / ke vendor pilih referensi US Component atau Repair Order.', n, btrim(x ->> 'pn')));
      end if;
      insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', ''))
      returning * into di;
      if v_out then
        -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
        left_q := di.qty;
        for l in select id, qty from public.stock_lots
                 where part_number_id = mp.id and uom = di.uom and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
                 order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
          exit when left_q <= 0;
          take := least(l.qty, left_q);
          perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null,
            case when r.id is not null then 'Dikirim ke vendor (' || r.no || ')' else 'Delivery Order' end);
          left_q := left_q - take;
        end loop;
        if left_q > 0 then
          if r.id is not null then
            perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn || ' (' || di.uom || ')', public._q(di.qty), public._q(di.qty - left_q)));
          end if;
          perform public._fail(format('Stok eligible %s tidak cukup untuk DO: dikirim %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mp.pn || ' (' || di.uom || ')', public._q(di.qty), public._q(di.qty - left_q)));
        end if;
      end if;
    end loop;
  elsif c.id is not null then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'Each', '');
    n := 1;
  end if;
  if c.id is not null then
    update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  -- RQ/SQ terkirim → Selesai (tidak di-follow up lagi)
  if q.id is not null and q.closed_at is null then
    update public.quotations set closed_at = now(), closed_note = 'Terkirim dengan ' || v_no, closed_by_name = public._uname(me), updated_at = now() where id = q.id;
    perform public._audit('Close', 'quotation', q.id, q.no, 'Approved', 'Selesai', v_no);
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, r.no, q.no, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_component', c.id, 'quotation', q.no, 'stock_out', v_out));
  return v_id;
end $$;

