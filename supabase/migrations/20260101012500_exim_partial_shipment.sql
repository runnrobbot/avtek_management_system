-- 0125 (Firman, 24 Des, hasil rapat): pengiriman Exim bertahap (partial).
--   * Setiap item di satu isian Exim kini punya Qty dikirim. Item tetap dapat dipilih untuk isian berikutnya selama masih ada sisa qty.
--   * Batas 'satu item satu Export dan satu Import' (0105) dicabut; diganti: jumlah Qty dikirim per jenis tidak boleh melebihi Qty PO/RO.
--   * Isian lama dianggap mengirim seluruh qty item. Bila ternyata sebagian, ubah Qty dikirim di isian tersebut.
--   * Biaya satu isian dibagi menurut nilai barang yang dikirim di isian itu (Qty dikirim x harga x kurs).
--   * Item dengan beberapa pengiriman: AWB dan catatan digabung, biaya dijumlahkan, tanggal = pengiriman terakhir. Satu baris per item tetap.

alter table public.exim_shipment_items add column if not exists qty numeric(14, 3);
update public.exim_shipment_items x set qty = coalesce((select i.qty from public.po_items i where i.id = x.po_item_id), (select i.qty from public.ro_items i where i.id = x.ro_item_id)) where x.qty is null;
alter table public.exim_shipment_items alter column qty set not null;
alter table public.exim_shipment_items drop constraint if exists exim_shipment_items_qty_chk;
alter table public.exim_shipment_items add constraint exim_shipment_items_qty_chk check (qty > 0);
alter table public.exim_shipment_items drop constraint if exists exim_shipment_items_po_item_id_direction_key;
alter table public.exim_shipment_items drop constraint if exists exim_shipment_items_ro_item_id_direction_key;
create unique index if not exists exim_shipment_items_po_once on public.exim_shipment_items (po_item_id, shipment_id) where po_item_id is not null;
create unique index if not exists exim_shipment_items_ro_once on public.exim_shipment_items (ro_item_id, shipment_id) where ro_item_id is not null;

-- qty kosong (pemindahan data lama 0105) = seluruh qty item
create or replace function public._exim_item_qty() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.qty is null then
    new.qty := coalesce((select i.qty from public.po_items i where i.id = new.po_item_id), (select i.qty from public.ro_items i where i.id = new.ro_item_id));
  end if;
  return new;
end $$;
drop trigger if exists exim_shipment_items_qty on public.exim_shipment_items;
create trigger exim_shipment_items_qty before insert on public.exim_shipment_items for each row execute function public._exim_item_qty();

-- Edit PO/RO: qty item tidak boleh lebih kecil dari qty yang sudah dikirim
create or replace function public._exim_qty_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare v numeric;
begin
  select max(t.q) into v from (select sum(x.qty) q from public.exim_shipment_items x where x.po_item_id = new.id or x.ro_item_id = new.id group by x.direction) t;
  if new.qty < v then
    perform public._fail(format('%s: Qty tidak boleh kurang dari qty yang sudah ada di data Exim (%s %s). Ubah dulu di Dashboard Exim.', new.pn, trim_scale(v), new.uom));
  end if;
  return new;
end $$;
drop trigger if exists po_items_exim_qty on public.po_items;
create trigger po_items_exim_qty before update of qty on public.po_items for each row when (new.qty < old.qty) execute function public._exim_qty_guard();
drop trigger if exists ro_items_exim_qty on public.ro_items;
create trigger ro_items_exim_qty before update of qty on public.ro_items for each row when (new.qty < old.qty) execute function public._exim_qty_guard();
revoke all on function public._exim_item_qty(), public._exim_qty_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------- pembagian biaya (dari 0105; qty = Qty dikirim)
create or replace function public._exim_item_costs(p_doc text default null, p_doc_id uuid default null)
returns table (doc text, doc_id uuid, item_id uuid, shipment_id uuid, direction text, share numeric,
  exp_freight numeric, freight numeric, import_tax numeric, duty numeric, ph_storage numeric)
language sql stable security definer set search_path = public as $$
  with sh as (
    select distinct x.shipment_id from public.exim_shipment_items x
      left join public.po_items pi on pi.id = x.po_item_id left join public.ro_items ri on ri.id = x.ro_item_id
    where p_doc_id is null or (p_doc = 'po' and pi.po_id = p_doc_id) or (p_doc = 'ro' and ri.ro_id = p_doc_id)
  ), si as (
    select x.shipment_id, case when x.po_item_id is not null then 'po' else 'ro' end doc, coalesce(pi.po_id, ri.ro_id) doc_id, coalesce(x.po_item_id, x.ro_item_id) item_id,
      x.qty * coalesce(pi.unit_price, ri.unit_price)
        * case when coalesce(o.currency, r.currency) = 'IDR' then 1 else coalesce(o.cost_fx_rate, o.fx_rate, r.cost_fx_rate, r.fx_rate) end w
    from public.exim_shipment_items x join sh on sh.shipment_id = x.shipment_id
      left join public.po_items pi on pi.id = x.po_item_id left join public.purchase_orders o on o.id = pi.po_id
      left join public.ro_items ri on ri.id = x.ro_item_id left join public.repair_orders r on r.id = ri.ro_id
  ), t as (
    select si.shipment_id, count(*) n, sum(si.w) sw, bool_and(si.w is not null) ok from si group by si.shipment_id
  ), a as (
    select si.*, case when t.ok and t.sw > 0 then si.w / t.sw else 1.0 / t.n end share from si join t on t.shipment_id = si.shipment_id
  )
  select a.doc, a.doc_id, a.item_id, s.id, s.direction, a.share,
    case when s.direction = 'export' then s.freight_cost * a.share else 0 end,
    case when s.direction = 'import' then s.freight_cost * a.share else 0 end,
    (s.bm + s.ppn + s.pph) * a.share, s.duty_tax * a.share, s.ph_storage_cost * a.share
  from a join public.exim_shipments s on s.id = a.shipment_id
  where p_doc_id is null or (a.doc = p_doc and a.doc_id = p_doc_id)
$$;

-- Harga modal lot (dari 0105): biaya Exim per unit = biaya / qty yang sudah dikirim, bukan qty PO.
create or replace function public._lot_cost(p_lot uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(l.unit_cost_idr,
    (select round(pi.unit_price * (public._doc_cost('po', pi.po_id) ->> 'factor_base')::numeric
        + coalesce((select sum(d.c / nullif((select sum(x.qty) from public.exim_shipment_items x where x.po_item_id = pi.id and x.direction = d.direction), 0))
            from (select e.direction, sum(e.exp_freight + e.freight + e.import_tax + e.duty + e.ph_storage) c from public._exim_item_costs('po', pi.po_id) e where e.item_id = pi.id group by e.direction) d), 0), 2)
     from public.rn_items it join public.po_items pi on pi.id = it.po_item_id where it.id = l.rn_item_id))
  from public.stock_lots l where l.id = p_lot
$$;

-- ---------------------------------------------------------------- simpan isian (dari 0105 + qty per item). p_items: [{doc, id, qty}]
create or replace function public._exim_doc_lines(p_shipment uuid, p_doc text, p_doc_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.t order by x.n), '[]'::jsonb) from (
    select i.line_no n, 'Line ' || i.line_no || ' · ' || i.pn || ' · ' || trim_scale(e.qty) || ' ' || i.uom t from public.exim_shipment_items e join public.po_items i on i.id = e.po_item_id
    where e.shipment_id = p_shipment and p_doc = 'po' and i.po_id = p_doc_id
    union all
    select i.line_no, 'Line ' || i.line_no || ' · ' || i.pn || ' · ' || trim_scale(e.qty) || ' ' || i.uom from public.exim_shipment_items e join public.ro_items i on i.id = e.ro_item_id
    where e.shipment_id = p_shipment and p_doc = 'ro' and i.ro_id = p_doc_id
  ) x
$$;

create or replace function public.exim_shipment_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  s public.exim_shipments; v_dir text; v_before jsonb; v_after jsonb; k text; x jsonb; v_item uuid; v_no text; v_line int; v_st text; v_qty numeric; v_left numeric; v_uom text; q numeric; v_own boolean;
  imp boolean; d record; v_lines_before jsonb := '{}'::jsonb; v_keep uuid[] := '{}'; v_keep_ro uuid[] := '{}';
begin
  if p_id is not null then
    select * into s from public.exim_shipments where id = p_id for update;
    if s.id is null then perform public._fail('Data Exim tidak ditemukan.'); end if;
    v_dir := s.direction; v_before := public._exim_row(s);
    for d in select * from public._exim_docs(s.id) loop
      v_lines_before := v_lines_before || jsonb_build_object(d.doc || ':' || d.doc_id, public._exim_doc_lines(s.id, d.doc, d.doc_id));
    end loop;
  else
    v_dir := lower(btrim(coalesce(p ->> 'direction', '')));
  end if;
  if v_dir not in ('export', 'import') then perform public._fail('Jenis data Exim harus Export atau Import.'); end if;
  imp := v_dir = 'import';
  foreach k in array array['freight_cost', 'fob_pib', 'bm', 'ppn', 'pph', 'duty_tax', 'ph_storage_cost'] loop
    if coalesce(public._jnum(p, k, 0), 0) < 0 then perform public._fail('Freight Cost, Nilai FOB PIB, BM, PPN, PPH, Duty Tax, dan Biaya PH & Storage tidak boleh negatif.'); end if;
  end loop;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Pilih minimal satu item PO/RO.'); end if;

  if p_id is null then
    insert into public.exim_shipments (direction, created_by) values (v_dir, me.id) returning * into s;
  end if;
  update public.exim_shipments set
    shipper = btrim(coalesce(p ->> 'shipper', '')), awb = btrim(coalesce(p ->> 'awb', '')),
    ship_date = nullif(btrim(coalesce(p ->> 'ship_date', '')), '')::date,
    freight_cost = coalesce(public._jnum(p, 'freight_cost', 0), 0),
    pib_no = case when imp then btrim(coalesce(p ->> 'pib_no', '')) else '' end,
    pib_date = case when imp then nullif(btrim(coalesce(p ->> 'pib_date', '')), '')::date end,
    pib_cn = case when imp then btrim(coalesce(p ->> 'pib_cn', '')) else '' end,
    fob_pib = case when imp then coalesce(public._jnum(p, 'fob_pib', 0), 0) else 0 end,
    bm = case when imp then coalesce(public._jnum(p, 'bm', 0), 0) else 0 end,
    ppn = case when imp then coalesce(public._jnum(p, 'ppn', 0), 0) else 0 end,
    pph = case when imp then coalesce(public._jnum(p, 'pph', 0), 0) else 0 end,
    duty_tax = case when imp then coalesce(public._jnum(p, 'duty_tax', 0), 0) else 0 end,
    ph_storage_cost = case when imp then coalesce(public._jnum(p, 'ph_storage_cost', 0), 0) else 0 end,
    note = btrim(coalesce(p ->> 'note', '')), updated_at = now()
  where id = s.id returning * into s;

  -- item baru dimasukkan dulu, baru item yang dilepas dihapus (pengiriman tanpa item terhapus otomatis)
  for x in select distinct value from jsonb_array_elements(p_items) loop
    begin v_item := (x ->> 'id')::uuid; exception when others then perform public._fail('Item tidak valid.'); end;
    if lower(coalesce(x ->> 'doc', '')) = 'po' then
      select o.no, i.line_no, o.status::text, i.qty, i.uom into v_no, v_line, v_st, v_qty, v_uom from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.id = v_item for update of i;
      if v_no is null then perform public._fail('Item PO tidak ditemukan.'); end if;
      select v_qty - coalesce(sum(e.qty) filter (where e.shipment_id <> s.id), 0), coalesce(bool_or(e.shipment_id = s.id), false) into v_left, v_own from public.exim_shipment_items e where e.po_item_id = v_item and e.direction = v_dir;
      v_keep := v_keep || v_item;
    elsif lower(coalesce(x ->> 'doc', '')) = 'ro' then
      select r.no, i.line_no, r.status::text, i.qty, i.uom into v_no, v_line, v_st, v_qty, v_uom from public.ro_items i join public.repair_orders r on r.id = i.ro_id where i.id = v_item for update of i;
      if v_no is null then perform public._fail('Item RO tidak ditemukan.'); end if;
      select v_qty - coalesce(sum(e.qty) filter (where e.shipment_id <> s.id), 0), coalesce(bool_or(e.shipment_id = s.id), false) into v_left, v_own from public.exim_shipment_items e where e.ro_item_id = v_item and e.direction = v_dir;
      v_keep_ro := v_keep_ro || v_item;
    else
      perform public._fail('Jenis dokumen item harus PO atau RO.');
    end if;
    if v_left <= 0 then
      perform public._fail(format('%s line %s: seluruh qty sudah ada di data %s lain.', v_no, v_line, initcap(v_dir)));
    end if;
    q := coalesce(public._jnum(x, 'qty', null), v_left);   -- qty kosong = seluruh sisa
    if q <= 0 then perform public._fail(format('%s line %s: Qty dikirim harus lebih dari 0.', v_no, v_line)); end if;
    if q > v_left then perform public._fail(format('%s line %s: Qty dikirim melebihi sisa (%s %s).', v_no, v_line, trim_scale(v_left), v_uom)); end if;
    if v_own then
      update public.exim_shipment_items e set qty = q where e.shipment_id = s.id and (e.po_item_id = v_item or e.ro_item_id = v_item);
    else
      if v_st = 'Cancelled' then perform public._fail(format('%s sudah dibatalkan.', v_no)); end if;
      if lower(x ->> 'doc') = 'po' then insert into public.exim_shipment_items (shipment_id, direction, po_item_id, qty) values (s.id, v_dir, v_item, q);
      else insert into public.exim_shipment_items (shipment_id, direction, ro_item_id, qty) values (s.id, v_dir, v_item, q); end if;
    end if;
    v_no := null;
  end loop;
  delete from public.exim_shipment_items e where e.shipment_id = s.id
    and not (coalesce(e.po_item_id = any (v_keep), false) or coalesce(e.ro_item_id = any (v_keep_ro), false));

  -- audit di setiap PO/RO yang tersentuh (sebelum atau sesudah)
  v_after := public._exim_row(s);
  for d in
    select * from public._exim_docs(s.id)
    union
    select split_part(e.key, ':', 1), split_part(e.key, ':', 2)::uuid,
      case split_part(e.key, ':', 1) when 'po' then (select no from public.purchase_orders where id = split_part(e.key, ':', 2)::uuid)
        else (select no from public.repair_orders where id = split_part(e.key, ':', 2)::uuid) end
    from jsonb_each(v_lines_before) e
  loop
    if p_id is null or v_before is distinct from v_after or (v_lines_before -> (d.doc || ':' || d.doc_id)) is distinct from public._exim_doc_lines(s.id, d.doc, d.doc_id) then
      perform public._audit('Update Exim', d.doc, d.doc_id, d.doc_no, null, null, 'Exim ' || initcap(v_dir),
        jsonb_build_object('shipment', s.id, 'direction', v_dir, 'from', case when p_id is not null then v_before end, 'to', v_after,
          'items_from', v_lines_before -> (d.doc || ':' || d.doc_id), 'items_to', public._exim_doc_lines(s.id, d.doc, d.doc_id), 'by', me.id));
    end if;
  end loop;
  return s.id;
end $$;

-- ---------------------------------------------------------------- ringkasan pengiriman per item dan jenis
drop view if exists public.v_exim_items;
drop view if exists public.v_rekap_po;
drop view if exists public.v_rekap_ro;
drop view if exists public.v_exim_item_shipments;
create view public.v_exim_item_shipments with (security_invoker = true) as
select x.po_item_id, x.ro_item_id, x.direction, sum(x.qty) as qty, (array_agg(s.id order by s.created_at desc, s.id))[1] as id,
  string_agg(distinct nullif(s.shipper, ''), ', ') as shipper, string_agg(distinct nullif(s.awb, ''), ', ') as awb, max(s.ship_date) as ship_date,
  string_agg(distinct nullif(s.pib_no, ''), ', ') as pib_no, max(s.pib_date) as pib_date, string_agg(distinct nullif(s.pib_cn, ''), ', ') as pib_cn, string_agg(distinct nullif(s.note, ''), E'\n') as note,
  sum(s.freight_cost) as freight_cost, sum(s.fob_pib) as fob_pib, sum(s.bm) as bm, sum(s.ppn) as ppn, sum(s.pph) as pph, sum(s.duty_tax) as duty_tax, sum(s.ph_storage_cost) as ph_storage_cost,
  jsonb_agg(jsonb_build_object('id', s.id, 'awb', s.awb, 'ship_date', s.ship_date, 'pib_date', s.pib_date, 'qty', x.qty) order by s.created_at, s.id) as shipments
from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id
group by x.po_item_id, x.ro_item_id, x.direction;
revoke all on public.v_exim_item_shipments from anon, public;
grant select on public.v_exim_item_shipments to authenticated;

drop view if exists public.v_exim_items;
create view public.v_exim_items with (security_invoker = true) as
select 'PO'::text as doc, o.id as doc_id, o.no as doc_no, o.po_date as doc_date, o.vendor_name, o.status::text as doc_status,
  i.id as id, i.line_no, i.pn, ''::text as sn, i.description, i.qty, i.uom, i.qty_received,
  o.internal_ref, o.reference,
  coalesce(se.shipper, '') as exp_shipper, coalesce(se.awb, '') as exp_awb, se.ship_date as exp_ship_date,
  coalesce(sm.shipper, '') as imp_shipper, coalesce(sm.awb, '') as imp_awb, sm.ship_date as imp_ship_date,
  concat_ws(E'\n', nullif(se.note, ''), nullif(sm.note, '')) as exim_note,
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when o.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when coalesce(sm.awb, '') <> '' or sm.ship_date is not null then 'Dalam pengiriman'
    when coalesce(se.awb, '') <> '' or se.ship_date is not null then 'Dikirim ke vendor'
    else 'Belum ada data Exim'
  end as stage,
  coalesce(sm.freight_cost, 0) as freight_cost, coalesce(sm.duty_tax, 0) as duty_tax, 'IDR'::text as exim_currency, ''::text as eo_no,
  coalesce(sm.pib_cn, '') as pib_cn, coalesce(se.freight_cost, 0) as exp_freight_cost,
  coalesce(sm.pib_no, '') as imp_pib_no, sm.pib_date as imp_pib_date, coalesce(sm.fob_pib, 0) as imp_fob_pib,
  coalesce(sm.bm, 0) as imp_bm, coalesce(sm.ppn, 0) as imp_ppn, coalesce(sm.pph, 0) as imp_pph, coalesce(sm.ph_storage_cost, 0) as ph_storage_cost,
  se.id as exp_shipment_id, sm.id as imp_shipment_id,
  case when se.id is not null or sm.id is not null then public.exim_item_cost_idr('po', o.id, i.id) else 0 end as exim_cost_idr,
  coalesce(se.qty, 0) as exp_qty, greatest(i.qty - coalesce(se.qty, 0), 0) as exp_left, coalesce(sm.qty, 0) as imp_qty, greatest(i.qty - coalesce(sm.qty, 0), 0) as imp_left,
  coalesce(se.qty, 0) < i.qty as exp_open, coalesce(sm.qty, 0) < i.qty as imp_open,
  coalesce(se.shipments, '[]'::jsonb) as exp_shipments, coalesce(sm.shipments, '[]'::jsonb) as imp_shipments
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join public.v_exim_item_shipments se on se.po_item_id = i.id and se.direction = 'export'
left join public.v_exim_item_shipments sm on sm.po_item_id = i.id and sm.direction = 'import'
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.po_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true
union all
select 'RO', r.id, r.no, r.ro_date, r.vendor_name, r.status::text,
  i.id, i.line_no, i.pn, i.sn, i.description, i.qty, i.uom, i.qty_received,
  ''::text, r.scope,
  coalesce(se.shipper, ''), coalesce(se.awb, ''), se.ship_date,
  coalesce(sm.shipper, ''), coalesce(sm.awb, ''), sm.ship_date,
  concat_ws(E'\n', nullif(se.note, ''), nullif(sm.note, '')),
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when r.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when coalesce(sm.awb, '') <> '' or sm.ship_date is not null then 'Dalam pengiriman'
    when coalesce(se.awb, '') <> '' or se.ship_date is not null then 'Dikirim ke vendor'
    else 'Belum ada data Exim'
  end,
  coalesce(sm.freight_cost, 0), coalesce(sm.duty_tax, 0), 'IDR'::text, r.eo_no,
  coalesce(sm.pib_cn, ''), coalesce(se.freight_cost, 0),
  coalesce(sm.pib_no, ''), sm.pib_date, coalesce(sm.fob_pib, 0),
  coalesce(sm.bm, 0), coalesce(sm.ppn, 0), coalesce(sm.pph, 0), coalesce(sm.ph_storage_cost, 0),
  se.id, sm.id,
  case when se.id is not null or sm.id is not null then public.exim_item_cost_idr('ro', r.id, i.id) else 0 end,
  coalesce(se.qty, 0), greatest(i.qty - coalesce(se.qty, 0), 0), coalesce(sm.qty, 0), greatest(i.qty - coalesce(sm.qty, 0), 0),
  coalesce(se.qty, 0) < i.qty, coalesce(sm.qty, 0) < i.qty, coalesce(se.shipments, '[]'::jsonb), coalesce(sm.shipments, '[]'::jsonb)
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join public.v_exim_item_shipments se on se.ro_item_id = i.id and se.direction = 'export'
left join public.v_exim_item_shipments sm on sm.ro_item_id = i.id and sm.direction = 'import'
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;
revoke all on public.v_exim_items from anon, public;
grant select on public.v_exim_items to authenticated;

-- Rekap PO / RO (dari 0105)
drop view if exists public.v_rekap_po;
create view public.v_rekap_po with (security_invoker = true) as
select o.id as po_id, o.po_date, o.no as po_no, o.vendor_name, i.line_no, i.description, i.pn, i.qty, i.uom, i.condition,
  o.internal_ref, o.reference, o.currency, i.unit_price, o.status as po_status,
  coalesce(sm.shipper, '') as imp_shipper, coalesce(sm.awb, '') as imp_awb, sm.ship_date as imp_ship_date,
  concat_ws(E'\n', nullif(se.note, ''), nullif(sm.note, '')) as exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, ri.expiry_date, rn.received_by_name, ri.inspection_status
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join public.v_exim_item_shipments se on se.po_item_id = i.id and se.direction = 'export'
left join public.v_exim_item_shipments sm on sm.po_item_id = i.id and sm.direction = 'import'
left join public.rn_items ri on ri.po_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;

drop view if exists public.v_rekap_ro;
create view public.v_rekap_ro with (security_invoker = true) as
select r.id as ro_id, r.ro_date, r.no as ro_no, r.vendor_name, i.line_no, i.description, i.pn, i.sn, i.qty, i.uom, r.scope, r.status as ro_status,
  coalesce(se.shipper, '') as exp_shipper, coalesce(se.awb, '') as exp_awb, se.ship_date as exp_ship_date,
  coalesce(sm.shipper, '') as imp_shipper, coalesce(sm.awb, '') as imp_awb, sm.ship_date as imp_ship_date,
  concat_ws(E'\n', nullif(se.note, ''), nullif(sm.note, '')) as exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, rn.received_by_name, ri.inspection_status
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join public.v_exim_item_shipments se on se.ro_item_id = i.id and se.direction = 'export'
left join public.v_exim_item_shipments sm on sm.ro_item_id = i.id and sm.direction = 'import'
left join public.rn_items ri on ri.ro_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;
revoke all on public.v_rekap_po, public.v_rekap_ro from anon, public;
grant select on public.v_rekap_po, public.v_rekap_ro to authenticated;
