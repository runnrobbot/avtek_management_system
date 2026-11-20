-- Data Export/Import (Exim) pada PO dan RO: diisi Purchasing, opsional, TIDAK dicetak pada form AT-069 / Repair Order.
-- Kolom mengikuti rekap "US COMP-REKAP PO DAN RO" (blok PURCHASING & EXPORT IMPORT): Shipper, AWB, Date Shipment.
-- Rekap lengkap tersedia lewat view v_rekap_po / v_rekap_ro (satu baris per item per penerimaan RN).
alter table public.purchase_orders
  add column if not exists imp_shipper text not null default '',
  add column if not exists imp_awb text not null default '',
  add column if not exists imp_ship_date date,
  add column if not exists exim_note text not null default '';
alter table public.repair_orders
  add column if not exists exp_shipper text not null default '',
  add column if not exists exp_awb text not null default '',
  add column if not exists exp_ship_date date,
  add column if not exists imp_shipper text not null default '',
  add column if not exists imp_awb text not null default '',
  add column if not exists imp_ship_date date,
  add column if not exists exim_note text not null default '';

-- Dapat diubah pada status apa pun (proses pengiriman berjalan setelah PO/RO terbit). Isi PO/RO lain tetap terkunci.
create or replace function public.exim_update(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; r public.repair_orders;
  v_before jsonb; v_after jsonb;
  s text := nullif(btrim(coalesce(p ->> 'imp_ship_date', '')), ''); se text := nullif(btrim(coalesce(p ->> 'exp_ship_date', '')), '');
begin
  if p_doc = 'po' then
    select * into o from public.purchase_orders where id = p_id for update;
    if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('imp_shipper', o.imp_shipper, 'imp_awb', o.imp_awb, 'imp_ship_date', o.imp_ship_date, 'exim_note', o.exim_note);
    update public.purchase_orders set
      imp_shipper = btrim(coalesce(p ->> 'imp_shipper', '')), imp_awb = btrim(coalesce(p ->> 'imp_awb', '')),
      imp_ship_date = s::date, exim_note = btrim(coalesce(p ->> 'exim_note', ''))
    where id = o.id
    returning jsonb_build_object('imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note) into v_after;
    perform public._audit('Update Exim', 'po', o.id, o.no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
  elsif p_doc = 'ro' then
    select * into r from public.repair_orders where id = p_id for update;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('exp_shipper', r.exp_shipper, 'exp_awb', r.exp_awb, 'exp_ship_date', r.exp_ship_date,
      'imp_shipper', r.imp_shipper, 'imp_awb', r.imp_awb, 'imp_ship_date', r.imp_ship_date, 'exim_note', r.exim_note);
    update public.repair_orders set
      exp_shipper = btrim(coalesce(p ->> 'exp_shipper', '')), exp_awb = btrim(coalesce(p ->> 'exp_awb', '')), exp_ship_date = se::date,
      imp_shipper = btrim(coalesce(p ->> 'imp_shipper', '')), imp_awb = btrim(coalesce(p ->> 'imp_awb', '')), imp_ship_date = s::date,
      exim_note = btrim(coalesce(p ->> 'exim_note', ''))
    where id = r.id
    returning jsonb_build_object('exp_shipper', exp_shipper, 'exp_awb', exp_awb, 'exp_ship_date', exp_ship_date,
      'imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note) into v_after;
    perform public._audit('Update Exim', 'ro', r.id, r.no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
  else
    perform public._fail('Jenis dokumen harus PO atau RO.');
  end if;
end $$;
revoke all on function public.exim_update(text, uuid, jsonb) from public, anon;
grant execute on function public.exim_update(text, uuid, jsonb) to authenticated;

-- Rekap PO (mengikuti sheet "REKAP PO"): satu baris per item PO per penerimaan RN; item belum diterima tetap tampil.
create view public.v_rekap_po with (security_invoker = true) as
select o.id as po_id, o.po_date, o.no as po_no, o.vendor_name, i.line_no, i.description, i.pn, i.qty, i.uom, i.condition,
  o.internal_ref, o.reference, o.currency, i.unit_price, o.status as po_status,
  o.imp_shipper, o.imp_awb, o.imp_ship_date, o.exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, ri.expiry_date, rn.received_by_name, ri.inspection_status
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join public.rn_items ri on ri.po_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;

-- Rekap RO (mengikuti sheet "REKAP RO"): data export (kirim ke vendor) dan import (kembali dari vendor).
create view public.v_rekap_ro with (security_invoker = true) as
select r.id as ro_id, r.ro_date, r.no as ro_no, r.vendor_name, i.line_no, i.description, i.pn, i.sn, i.qty, i.uom, r.scope, r.status as ro_status,
  r.exp_shipper, r.exp_awb, r.exp_ship_date, r.imp_shipper, r.imp_awb, r.imp_ship_date, r.exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, rn.received_by_name, ri.inspection_status
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join public.rn_items ri on ri.ro_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;

revoke all on public.v_rekap_po, public.v_rekap_ro from anon, public;
grant select on public.v_rekap_po, public.v_rekap_ro to authenticated;
