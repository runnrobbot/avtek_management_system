-- Stok minimum per Part Number (Pak Donny): diisi Engineering atau Maintenance Manager di Master PN / lewat Import Excel.
-- Indikator di Inventory Stock: merah = stok tersedia habis, kuning = stok tersedia ≤ stok minimum.
alter table public.part_numbers add column if not exists min_stock numeric(14, 3) not null default 0 check (min_stock >= 0);

-- v_stock_summary (dari 0063) + min_stock & stock_level. Kolom baru di akhir sehingga view cukup di-replace.
--   OUT = Available 0 dan PN pernah punya stok (ada lot) atau punya stok minimum; LOW = Available ≤ stok minimum; OK = selain itu.
create or replace view public.v_stock_summary with (security_invoker = true) as
select p.id as part_number_id, p.pn, p.description, p.alt_pn, p.uom, p.category, p.type_code,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date)), 0) as qty_available,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and l.expiry_date < current_date), 0) as qty_expired,
  coalesce(sum(l.qty) filter (where l.status = 'Hold'), 0) as qty_hold,
  count(l.id) filter (where l.qty > 0) as lot_count,
  p.min_stock,
  case
    when coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date)), 0) <= 0
         and (p.min_stock > 0 or count(l.id) > 0) then 'OUT'
    when p.min_stock > 0 and coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date)), 0) <= p.min_stock then 'LOW'
    else 'OK'
  end as stock_level
from public.part_numbers p
left join public.stock_lots l on l.part_number_id = p.id
group by p.id;
revoke all on public.v_stock_summary from anon, public;
grant select on public.v_stock_summary to authenticated;
