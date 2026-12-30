-- 0145 (Firman, 30 Des): Inventory Stock — Effectivity dan Lokasi di tabel depan, pengingat barang yang akan kedaluwarsa dalam satu bulan.
--   v_stock_summary: isi terakhir (0108) + empat kolom di akhir: effectivity, locations (satu lokasi / rak per baris, dari lot yang masih berisi),
--   qty_expiring (Available, kedaluwarsa hari ini s.d. satu bulan ke depan), next_expiry (tanggal kedaluwarsa terdekat). Kolom lama tidak berubah.
--   Jalankan setelah 0144. Aman dijalankan ulang.

create or replace view public.v_stock_summary with (security_invoker = true) as
with com as materialized (select * from public._stock_commit()
), lot as (
  select part_number_id, uom,
    sum(qty) filter (where status = 'Available' and (expiry_date is null or expiry_date >= current_date)) as av,
    sum(qty) filter (where status = 'Available' and expiry_date < current_date) as ex,
    sum(qty) filter (where status = 'Hold') as hd,
    count(*) filter (where qty > 0) as lots,
    count(*) as n,
    -- akan kedaluwarsa: hari ini sampai satu bulan ke depan (0145)
    sum(qty) filter (where status = 'Available' and expiry_date between current_date and (current_date + interval '1 month')::date) as soon,
    min(expiry_date) filter (where status = 'Available' and qty > 0 and expiry_date >= current_date) as next_exp,
    string_agg(distinct nullif(concat_ws(' / ', nullif(btrim(store_location), ''), nullif(btrim(rack), '')), ''), E'\n') filter (where qty > 0 and status <> 'Rejected') as loc
  from public.stock_lots group by part_number_id, uom
), net as (
  select l.*, c.locked_mt, c.reserved, greatest(0, coalesce(l.av, 0) - coalesce(c.locked_mt, 0) - coalesce(c.reserved, 0)) as fr
  from lot l left join com c on c.part_number_id = l.part_number_id and c.uom = l.uom
), k as (
  select id as part_number_id, uom from public.part_numbers
  union
  select part_number_id, uom from public.stock_lots
)
select p.id::text || '|' || k.uom as row_key, p.id as part_number_id, p.pn, p.description, p.alt_pn, k.uom, (k.uom = p.uom) as is_default_uom,
  p.category, p.type_code,
  coalesce(l.fr, 0) as qty_available, coalesce(l.ex, 0) as qty_expired, coalesce(l.hd, 0) as qty_hold, coalesce(l.lots, 0) as lot_count,
  case when k.uom = p.uom then p.min_stock else 0 end as min_stock,
  case
    when coalesce(l.fr, 0) <= 0 and ((k.uom = p.uom and p.min_stock > 0) or coalesce(l.n, 0) > 0) then 'OUT'
    when k.uom = p.uom and p.min_stock > 0 and coalesce(l.fr, 0) <= p.min_stock then 'LOW'
    else 'OK'
  end as stock_level,
  case when btrim(p.alt_pn) = '' then 0 else coalesce((
    select sum(la.fr) from public.part_numbers a join net la on la.part_number_id = a.id and la.uom = k.uom
    where a.id <> p.id and upper(btrim(a.pn)) = any (public._pn_list(p.alt_pn))
  ), 0) end as qty_alt_available,
  coalesce(l.av, 0) as qty_onhand, coalesce(l.locked_mt, 0) as qty_locked_mt, coalesce(l.reserved, 0) as qty_reserved,
  p.effectivity, coalesce(l.loc, '') as locations, coalesce(l.soon, 0) as qty_expiring, l.next_exp as next_expiry
from k join public.part_numbers p on p.id = k.part_number_id
left join net l on l.part_number_id = k.part_number_id and l.uom = k.uom;
