-- Dashboard Exim (Purchasing): satu baris per item PO/RO, dari terbit PO/RO sampai proses Export/Import dan penerimaan RN.
-- Tanpa harga (aman dibaca role lain yang punya akses baca PO/RO). Tahap (stage) dihitung dari data Exim + qty_received.
create or replace view public.v_exim_items with (security_invoker = true) as
select 'PO'::text as doc, o.id as doc_id, o.no as doc_no, o.po_date as doc_date, o.vendor_name, o.status::text as doc_status,
  i.id as id, i.line_no, i.pn, ''::text as sn, i.description, i.qty, i.uom, i.qty_received,
  o.internal_ref, o.reference,
  ''::text as exp_shipper, ''::text as exp_awb, null::date as exp_ship_date,
  o.imp_shipper, o.imp_awb, o.imp_ship_date, o.exim_note,
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when o.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when o.imp_awb <> '' or o.imp_ship_date is not null then 'Dalam pengiriman'
    else 'Belum ada data Exim'
  end as stage
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.po_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true
union all
select 'RO', r.id, r.no, r.ro_date, r.vendor_name, r.status::text,
  i.id, i.line_no, i.pn, i.sn, i.description, i.qty, i.uom, i.qty_received,
  ''::text, r.scope,
  r.exp_shipper, r.exp_awb, r.exp_ship_date,
  r.imp_shipper, r.imp_awb, r.imp_ship_date, r.exim_note,
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when r.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when r.imp_awb <> '' or r.imp_ship_date is not null then 'Dalam pengiriman'
    when r.exp_awb <> '' or r.exp_ship_date is not null then 'Dikirim ke vendor'
    else 'Belum ada data Exim'
  end
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;

revoke all on public.v_exim_items from anon, public;
grant select on public.v_exim_items to authenticated;
