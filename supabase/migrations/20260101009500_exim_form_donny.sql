-- 0095 (Pak Donny via Firman, 21 Des): form isian Dashboard Exim, semua diisi manual dalam IDR, di setiap PO dan RO.
--   EXPORT : Shipper, Date Shipment, No. AWB, Freight Cost
--   IMPORT : No AWB, No PIB, Tgl PIB, PIB / CN, Ship Date, Shipper, Freight Cost, Nilai FOB PIB, BM, PPN, PPH, Duty Tax, Biaya PH & Storage
-- Keputusan Firman: PO kini juga punya isian EXPORT (aturan lama "PO hanya Impor" dicabut); BM + PPN + PPH ikut dihitung ke
-- Total biaya (IDR) / harga modal: Freight Export + Freight Import + BM + PPN + PPH + Duty Tax + PH & Storage + biaya lain-lain.
-- Nilai FOB PIB hanya catatan (tidak dijumlahkan). Biaya PH & Storage memakai kolom lama ph_storage_cost.

alter table public.purchase_orders
  add column if not exists exp_shipper text not null default '',
  add column if not exists exp_awb text not null default '',
  add column if not exists exp_ship_date date,
  add column if not exists exp_freight_cost numeric(18, 2) not null default 0 check (exp_freight_cost >= 0);
do $$ declare t text; begin
  foreach t in array array['purchase_orders', 'repair_orders'] loop
    execute format('alter table public.%I
      add column if not exists imp_pib_no text not null default '''',
      add column if not exists imp_pib_date date,
      add column if not exists imp_fob_pib numeric(18, 2) not null default 0 check (imp_fob_pib >= 0),
      add column if not exists imp_bm numeric(18, 2) not null default 0 check (imp_bm >= 0),
      add column if not exists imp_ppn numeric(18, 2) not null default 0 check (imp_ppn >= 0),
      add column if not exists imp_pph numeric(18, 2) not null default 0 check (imp_pph >= 0)', t);
  end loop;
end $$;

-- exim_update: salinan 0050 + isian baru; PO dan RO sama (Export + Import); Biaya PH & Storage ikut di form Exim.
create or replace function public.exim_update(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  k text; v_no text; v_before jsonb; v_after jsonb;
  cols constant text[] := array['exp_shipper', 'exp_awb', 'exp_ship_date', 'exp_freight_cost', 'imp_awb', 'imp_pib_no', 'imp_pib_date', 'pib_cn', 'imp_ship_date',
    'imp_shipper', 'freight_cost', 'imp_fob_pib', 'imp_bm', 'imp_ppn', 'imp_pph', 'duty_tax', 'ph_storage_cost', 'exim_note'];
begin
  foreach k in array array['exp_freight_cost', 'freight_cost', 'imp_fob_pib', 'imp_bm', 'imp_ppn', 'imp_pph', 'duty_tax', 'ph_storage_cost'] loop
    if coalesce(public._jnum(p, k, 0), 0) < 0 then perform public._fail('Freight Cost, Nilai FOB PIB, BM, PPN, PPH, Duty Tax, dan Biaya PH & Storage tidak boleh negatif.'); end if;
  end loop;
  if p_doc not in ('po', 'ro') then perform public._fail('Jenis dokumen harus PO atau RO.'); end if;
  execute format('select no, (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(d)) e where e.key = any($2)) from public.%I d where id = $1 for update',
    case p_doc when 'po' then 'purchase_orders' else 'repair_orders' end) into v_no, v_before using p_id, cols;
  if v_no is null then perform public._fail(case p_doc when 'po' then 'PO tidak ditemukan.' else 'RO tidak ditemukan.' end); end if;
  execute format($f$update public.%I set
      exp_shipper = public._jtxt($2, 'exp_shipper', exp_shipper), exp_awb = public._jtxt($2, 'exp_awb', exp_awb),
      exp_ship_date = case when $2 ? 'exp_ship_date' then nullif(btrim(coalesce($2 ->> 'exp_ship_date', '')), '')::date else exp_ship_date end,
      exp_freight_cost = coalesce(public._jnum($2, 'exp_freight_cost', exp_freight_cost), 0),
      imp_awb = public._jtxt($2, 'imp_awb', imp_awb), imp_pib_no = public._jtxt($2, 'imp_pib_no', imp_pib_no),
      imp_pib_date = case when $2 ? 'imp_pib_date' then nullif(btrim(coalesce($2 ->> 'imp_pib_date', '')), '')::date else imp_pib_date end,
      pib_cn = public._jtxt($2, 'pib_cn', pib_cn),
      imp_ship_date = case when $2 ? 'imp_ship_date' then nullif(btrim(coalesce($2 ->> 'imp_ship_date', '')), '')::date else imp_ship_date end,
      imp_shipper = public._jtxt($2, 'imp_shipper', imp_shipper), freight_cost = coalesce(public._jnum($2, 'freight_cost', freight_cost), 0),
      imp_fob_pib = coalesce(public._jnum($2, 'imp_fob_pib', imp_fob_pib), 0), imp_bm = coalesce(public._jnum($2, 'imp_bm', imp_bm), 0),
      imp_ppn = coalesce(public._jnum($2, 'imp_ppn', imp_ppn), 0), imp_pph = coalesce(public._jnum($2, 'imp_pph', imp_pph), 0),
      duty_tax = coalesce(public._jnum($2, 'duty_tax', duty_tax), 0), ph_storage_cost = coalesce(public._jnum($2, 'ph_storage_cost', ph_storage_cost), 0),
      exim_note = public._jtxt($2, 'exim_note', exim_note), exim_currency = 'IDR'
    where id = $1
    returning (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(%I)) e where e.key = any($3))$f$,
    case p_doc when 'po' then 'purchase_orders' else 'repair_orders' end, case p_doc when 'po' then 'purchase_orders' else 'repair_orders' end)
    into v_after using p_id, p, cols;
  perform public._audit('Update Exim', p_doc, p_id, v_no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
end $$;

-- Dashboard Exim: kolom PO Export dari data PO; kolom baru ditambahkan di akhir view.
create or replace view public.v_exim_items with (security_invoker = true) as
select 'PO'::text as doc, o.id as doc_id, o.no as doc_no, o.po_date as doc_date, o.vendor_name, o.status::text as doc_status,
  i.id as id, i.line_no, i.pn, ''::text as sn, i.description, i.qty, i.uom, i.qty_received,
  o.internal_ref, o.reference,
  o.exp_shipper, o.exp_awb, o.exp_ship_date,
  o.imp_shipper, o.imp_awb, o.imp_ship_date, o.exim_note,
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when o.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when o.imp_awb <> '' or o.imp_ship_date is not null then 'Dalam pengiriman'
    when o.exp_awb <> '' or o.exp_ship_date is not null then 'Dikirim ke vendor'
    else 'Belum ada data Exim'
  end as stage,
  o.freight_cost, o.duty_tax, o.exim_currency, ''::text as eo_no,
  o.pib_cn, o.exp_freight_cost,
  o.imp_pib_no, o.imp_pib_date, o.imp_fob_pib, o.imp_bm, o.imp_ppn, o.imp_pph, o.ph_storage_cost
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
  end,
  r.freight_cost, r.duty_tax, r.exim_currency, r.eo_no,
  r.pib_cn, r.exp_freight_cost,
  r.imp_pib_no, r.imp_pib_date, r.imp_fob_pib, r.imp_bm, r.imp_ppn, r.imp_pph, r.ph_storage_cost
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;

-- Total biaya (IDR): salinan 0076 + Freight Export PO + BM + PPN + PPH (kunci baru 'import_tax' = BM + PPN + PPH).
create or replace function public._doc_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cur text; v_sub numeric; v_less numeric; v_vat_rate numeric; v_rate numeric; v_fx numeric; v_cfx numeric; v_chg numeric := 0;
  v_freight numeric; v_duty numeric; v_exp numeric; v_ph numeric; v_tax numeric; v_oc jsonb; v_other numeric; v_net numeric; v_vat numeric; v_total numeric; v_idr numeric;
begin
  if p_doc = 'po' then
    select o.currency, coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = o.id), 0), o.other_amount, o.vat_rate, o.fx_rate, o.cost_fx_rate,
      o.freight_cost, o.duty_tax, o.exp_freight_cost, o.ph_storage_cost, o.imp_bm + o.imp_ppn + o.imp_pph, o.other_costs, o.shipping_cost + o.bank_fee + o.misc_charges
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_tax, v_oc, v_chg
    from public.purchase_orders o where o.id = p_id;
  elsif p_doc = 'ro' then
    select r.currency, coalesce((select sum(i.qty * i.unit_price) from public.ro_items i where i.ro_id = r.id), 0), r.discount, r.vat_rate, r.fx_rate, r.cost_fx_rate,
      r.freight_cost, r.duty_tax, r.exp_freight_cost, r.ph_storage_cost, r.imp_bm + r.imp_ppn + r.imp_pph, r.other_costs
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_tax, v_oc
    from public.repair_orders r where r.id = p_id;
  end if;
  if v_cur is null then return null; end if;
  v_rate := case when v_cur = 'IDR' then 1 else coalesce(v_cfx, v_fx) end;
  v_other := coalesce((select sum(coalesce((e ->> 'amount')::numeric, 0)) from jsonb_array_elements(coalesce(v_oc, '[]'::jsonb)) e), 0);
  v_sub := round(v_sub, 2); v_net := round(v_sub - coalesce(v_less, 0), 2); v_vat := round(v_net * coalesce(v_vat_rate, 0) / 100, 2);
  v_total := v_net + v_vat + coalesce(v_chg, 0);
  v_idr := case when v_rate is not null then round(v_total * v_rate, 2) + v_freight + v_duty + v_exp + v_ph + coalesce(v_tax, 0) + v_other end;
  return jsonb_build_object('currency', v_cur, 'sub', v_sub, 'less', coalesce(v_less, 0), 'vat', v_vat, 'charges', coalesce(v_chg, 0), 'total', v_total,
    'rate', v_rate, 'rate_source', case when v_cur = 'IDR' then 'IDR' when v_cfx is not null then 'cost' when v_rate is not null then 'print' end,
    'goods_idr', case when v_rate is not null then round(v_total * v_rate, 2) end,
    'freight', v_freight, 'duty', v_duty, 'exp_freight', v_exp, 'ph_storage', v_ph, 'import_tax', coalesce(v_tax, 0), 'other_costs', coalesce(v_oc, '[]'::jsonb), 'other', v_other,
    'total_idr', v_idr, 'factor', case when v_idr is not null and v_sub > 0 then v_idr / v_sub end);
end $$;
revoke all on function public._doc_cost(text, uuid) from public, anon, authenticated;
