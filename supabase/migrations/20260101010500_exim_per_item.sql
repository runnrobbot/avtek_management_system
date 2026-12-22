-- 0105 (Firman, 22 Des): Data Exim diisi PER ITEM PO/RO dari Dashboard Exim, bukan lagi per dokumen.
--   * Satu isian Exim = satu pengiriman (Export atau Import) yang mencakup item terpilih, boleh lintas PO/RO.
--   * Setiap item paling banyak satu pengiriman Export dan satu pengiriman Import.
--   * Biaya satu pengiriman (Freight, BM, PPN, PPH, Duty Tax, PH & Storage) dibagi ke itemnya sesuai nilai barang
--     (Qty x Unit Price x kurs dokumen ke IDR); bila ada item yang kursnya belum diisi, dibagi rata per item.
--   * Data Exim lama per PO/RO dipindahkan otomatis ke semua item dokumennya. Kolom lama di purchase_orders /
--     repair_orders dibiarkan sebagai arsip dan tidak dibaca lagi.
--   * Isian Exim di Edit PO / Edit RO dihapus; exim_update ditolak dengan pesan arahan ke Dashboard Exim.

create table if not exists public.exim_shipments (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('export', 'import')),
  shipper text not null default '',
  awb text not null default '',
  ship_date date,
  freight_cost numeric(18, 2) not null default 0 check (freight_cost >= 0),
  -- khusus Import
  pib_no text not null default '',
  pib_date date,
  pib_cn text not null default '',
  fob_pib numeric(18, 2) not null default 0 check (fob_pib >= 0),
  bm numeric(18, 2) not null default 0 check (bm >= 0),
  ppn numeric(18, 2) not null default 0 check (ppn >= 0),
  pph numeric(18, 2) not null default 0 check (pph >= 0),
  duty_tax numeric(18, 2) not null default 0 check (duty_tax >= 0),
  ph_storage_cost numeric(18, 2) not null default 0 check (ph_storage_cost >= 0),
  note text not null default '',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exim_shipment_items (
  shipment_id uuid not null references public.exim_shipments (id) on delete cascade,
  direction text not null check (direction in ('export', 'import')),
  po_item_id uuid references public.po_items (id) on delete cascade,
  ro_item_id uuid references public.ro_items (id) on delete cascade,
  check (num_nonnulls(po_item_id, ro_item_id) = 1),
  unique (po_item_id, direction),
  unique (ro_item_id, direction)
);
create index if not exists exim_shipment_items_shipment_idx on public.exim_shipment_items (shipment_id);

alter table public.exim_shipments enable row level security;
alter table public.exim_shipment_items enable row level security;
drop policy if exists exim_shipments_read on public.exim_shipments;
create policy exim_shipments_read on public.exim_shipments for select to authenticated using (public.can_read_doc('po') or public.can_read_doc('ro'));
drop policy if exists exim_shipment_items_read on public.exim_shipment_items;
create policy exim_shipment_items_read on public.exim_shipment_items for select to authenticated using (public.can_read_doc('po') or public.can_read_doc('ro'));
revoke all on public.exim_shipments, public.exim_shipment_items from anon, public;
grant select on public.exim_shipments, public.exim_shipment_items to authenticated;

-- Pengiriman tanpa item (mis. itemnya dihapus lewat Edit PO/RO) ikut terhapus.
create or replace function public._exim_drop_empty() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.exim_shipments s where s.id = old.shipment_id and not exists (select 1 from public.exim_shipment_items x where x.shipment_id = old.shipment_id);
  return null;
end $$;
drop trigger if exists exim_shipment_items_drop_empty on public.exim_shipment_items;
create trigger exim_shipment_items_drop_empty after delete on public.exim_shipment_items for each row execute function public._exim_drop_empty();

-- ---------------------------------------------------------------- pindahkan data lama per dokumen ke semua itemnya
do $$
declare d record; v uuid; has_exp boolean; has_imp boolean;
begin
  if exists (select 1 from public.exim_shipments) then return; end if;
  for d in
    select 'po'::text doc, o.id, o.exp_shipper, o.exp_awb, o.exp_ship_date, o.exp_freight_cost, o.imp_shipper, o.imp_awb, o.imp_ship_date, o.imp_pib_no, o.imp_pib_date,
      o.pib_cn, o.freight_cost, o.imp_fob_pib, o.imp_bm, o.imp_ppn, o.imp_pph, o.duty_tax, o.ph_storage_cost, o.exim_note
    from public.purchase_orders o where exists (select 1 from public.po_items i where i.po_id = o.id)
    union all
    select 'ro', r.id, r.exp_shipper, r.exp_awb, r.exp_ship_date, r.exp_freight_cost, r.imp_shipper, r.imp_awb, r.imp_ship_date, r.imp_pib_no, r.imp_pib_date,
      r.pib_cn, r.freight_cost, r.imp_fob_pib, r.imp_bm, r.imp_ppn, r.imp_pph, r.duty_tax, r.ph_storage_cost, r.exim_note
    from public.repair_orders r where exists (select 1 from public.ro_items i where i.ro_id = r.id)
  loop
    has_exp := btrim(d.exp_shipper) <> '' or btrim(d.exp_awb) <> '' or d.exp_ship_date is not null or d.exp_freight_cost > 0;
    has_imp := btrim(d.imp_shipper) <> '' or btrim(d.imp_awb) <> '' or d.imp_ship_date is not null or btrim(d.imp_pib_no) <> '' or d.imp_pib_date is not null
      or btrim(d.pib_cn) <> '' or d.freight_cost > 0 or d.imp_fob_pib > 0 or d.imp_bm > 0 or d.imp_ppn > 0 or d.imp_pph > 0 or d.duty_tax > 0 or d.ph_storage_cost > 0
      or (btrim(d.exim_note) <> '' and not has_exp);
    if has_exp then
      insert into public.exim_shipments (direction, shipper, awb, ship_date, freight_cost, note)
      values ('export', btrim(d.exp_shipper), btrim(d.exp_awb), d.exp_ship_date, d.exp_freight_cost, case when has_imp then '' else btrim(d.exim_note) end)
      returning id into v;
      if d.doc = 'po' then insert into public.exim_shipment_items (shipment_id, direction, po_item_id) select v, 'export', i.id from public.po_items i where i.po_id = d.id;
      else insert into public.exim_shipment_items (shipment_id, direction, ro_item_id) select v, 'export', i.id from public.ro_items i where i.ro_id = d.id; end if;
    end if;
    if has_imp then
      insert into public.exim_shipments (direction, shipper, awb, ship_date, freight_cost, pib_no, pib_date, pib_cn, fob_pib, bm, ppn, pph, duty_tax, ph_storage_cost, note)
      values ('import', btrim(d.imp_shipper), btrim(d.imp_awb), d.imp_ship_date, d.freight_cost, btrim(d.imp_pib_no), d.imp_pib_date, btrim(d.pib_cn), d.imp_fob_pib,
        d.imp_bm, d.imp_ppn, d.imp_pph, d.duty_tax, d.ph_storage_cost, btrim(d.exim_note))
      returning id into v;
      if d.doc = 'po' then insert into public.exim_shipment_items (shipment_id, direction, po_item_id) select v, 'import', i.id from public.po_items i where i.po_id = d.id;
      else insert into public.exim_shipment_items (shipment_id, direction, ro_item_id) select v, 'import', i.id from public.ro_items i where i.ro_id = d.id; end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- pembagian biaya pengiriman ke item (IDR)
-- share = nilai barang item (IDR) / total nilai barang item satu pengiriman; rata per item bila ada kurs yang belum diisi.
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
      coalesce(pi.qty, ri.qty) * coalesce(pi.unit_price, ri.unit_price)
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
revoke all on function public._exim_item_costs(text, uuid) from public, anon, authenticated;

-- Porsi biaya Exim satu item (IDR) untuk Dashboard Exim; Store tidak melihat (null).
create or replace function public.exim_item_cost_idr(p_doc text, p_doc_id uuid, p_item uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when public.my_role() is distinct from 'store' then
    coalesce((select round(sum(e.exp_freight + e.freight + e.import_tax + e.duty + e.ph_storage), 2) from public._exim_item_costs(p_doc, p_doc_id) e where e.item_id = p_item), 0) end
$$;
revoke all on function public.exim_item_cost_idr(text, uuid, uuid) from public, anon;
grant execute on function public.exim_item_cost_idr(text, uuid, uuid) to authenticated;

-- Total biaya (IDR): salinan 0095; biaya Exim kini jumlah porsi item dokumen dari pengiriman Exim.
-- Kunci baru 'factor_base' = faktor tanpa biaya Exim (biaya Exim per item ditambahkan terpisah pada harga modal lot).
create or replace function public._doc_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cur text; v_sub numeric; v_less numeric; v_vat_rate numeric; v_rate numeric; v_fx numeric; v_cfx numeric; v_chg numeric := 0;
  v_freight numeric; v_duty numeric; v_exp numeric; v_ph numeric; v_tax numeric; v_oc jsonb; v_other numeric; v_net numeric; v_vat numeric; v_total numeric; v_idr numeric;
begin
  if p_doc = 'po' then
    select o.currency, coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = o.id), 0), o.other_amount, o.vat_rate, o.fx_rate, o.cost_fx_rate,
      o.other_costs, o.shipping_cost + o.bank_fee + o.misc_charges
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_oc, v_chg
    from public.purchase_orders o where o.id = p_id;
  elsif p_doc = 'ro' then
    select r.currency, coalesce((select sum(i.qty * i.unit_price) from public.ro_items i where i.ro_id = r.id), 0), r.discount, r.vat_rate, r.fx_rate, r.cost_fx_rate,
      r.other_costs
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_oc
    from public.repair_orders r where r.id = p_id;
  end if;
  if v_cur is null then return null; end if;
  select round(coalesce(sum(e.freight), 0), 2), round(coalesce(sum(e.duty), 0), 2), round(coalesce(sum(e.exp_freight), 0), 2),
    round(coalesce(sum(e.ph_storage), 0), 2), round(coalesce(sum(e.import_tax), 0), 2)
  into v_freight, v_duty, v_exp, v_ph, v_tax from public._exim_item_costs(p_doc, p_id) e;
  v_rate := case when v_cur = 'IDR' then 1 else coalesce(v_cfx, v_fx) end;
  v_other := coalesce((select sum(coalesce((e ->> 'amount')::numeric, 0)) from jsonb_array_elements(coalesce(v_oc, '[]'::jsonb)) e), 0);
  v_sub := round(v_sub, 2); v_net := round(v_sub - coalesce(v_less, 0), 2); v_vat := round(v_net * coalesce(v_vat_rate, 0) / 100, 2);
  v_total := v_net + v_vat + coalesce(v_chg, 0);
  v_idr := case when v_rate is not null then round(v_total * v_rate, 2) + v_freight + v_duty + v_exp + v_ph + v_tax + v_other end;
  return jsonb_build_object('currency', v_cur, 'sub', v_sub, 'less', coalesce(v_less, 0), 'vat', v_vat, 'charges', coalesce(v_chg, 0), 'total', v_total,
    'rate', v_rate, 'rate_source', case when v_cur = 'IDR' then 'IDR' when v_cfx is not null then 'cost' when v_rate is not null then 'print' end,
    'goods_idr', case when v_rate is not null then round(v_total * v_rate, 2) end,
    'freight', v_freight, 'duty', v_duty, 'exp_freight', v_exp, 'ph_storage', v_ph, 'import_tax', v_tax, 'other_costs', coalesce(v_oc, '[]'::jsonb), 'other', v_other,
    'total_idr', v_idr, 'factor', case when v_idr is not null and v_sub > 0 then v_idr / v_sub end,
    'factor_base', case when v_idr is not null and v_sub > 0 then (v_idr - v_freight - v_duty - v_exp - v_ph - v_tax) / v_sub end);
end $$;
revoke all on function public._doc_cost(text, uuid) from public, anon, authenticated;

-- Harga modal lot dari PO: harga x factor_base + porsi biaya Exim item tersebut / qty item (salinan 0065 selain itu).
create or replace function public._lot_cost(p_lot uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(l.unit_cost_idr,
    (select round(pi.unit_price * (public._doc_cost('po', pi.po_id) ->> 'factor_base')::numeric
        + coalesce((select sum(e.exp_freight + e.freight + e.import_tax + e.duty + e.ph_storage) from public._exim_item_costs('po', pi.po_id) e where e.item_id = pi.id), 0) / nullif(pi.qty, 0), 2)
     from public.rn_items it join public.po_items pi on pi.id = it.po_item_id where it.id = l.rn_item_id))
  from public.stock_lots l where l.id = p_lot
$$;
revoke all on function public._lot_cost(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- RPC isian Exim (Purchasing)
create or replace function public._exim_row(s public.exim_shipments) returns jsonb language sql immutable as $$
  select to_jsonb(s) - 'id' - 'created_by' - 'created_at' - 'updated_at'
$$;

-- Item pengiriman satu dokumen sebagai teks untuk audit, mis. ["Line 1 · PN-1", ...]
create or replace function public._exim_doc_lines(p_shipment uuid, p_doc text, p_doc_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x.t order by x.n), '[]'::jsonb) from (
    select i.line_no n, 'Line ' || i.line_no || ' · ' || i.pn t from public.exim_shipment_items e join public.po_items i on i.id = e.po_item_id
    where e.shipment_id = p_shipment and p_doc = 'po' and i.po_id = p_doc_id
    union all
    select i.line_no, 'Line ' || i.line_no || ' · ' || i.pn from public.exim_shipment_items e join public.ro_items i on i.id = e.ro_item_id
    where e.shipment_id = p_shipment and p_doc = 'ro' and i.ro_id = p_doc_id
  ) x
$$;

create or replace function public._exim_docs(p_shipment uuid) returns table (doc text, doc_id uuid, doc_no text)
language sql stable security definer set search_path = public as $$
  select distinct 'po'::text, o.id, o.no from public.exim_shipment_items e join public.po_items i on i.id = e.po_item_id join public.purchase_orders o on o.id = i.po_id where e.shipment_id = p_shipment
  union
  select distinct 'ro', r.id, r.no from public.exim_shipment_items e join public.ro_items i on i.id = e.ro_item_id join public.repair_orders r on r.id = i.ro_id where e.shipment_id = p_shipment
$$;

-- p_id null = isian baru. p: direction (hanya saat baru), shipper, awb, ship_date, freight_cost, (Import) pib_no, pib_date, pib_cn, fob_pib, bm, ppn, pph,
-- duty_tax, ph_storage_cost, note. p_items: [{doc: 'po'|'ro', id: item id}] minimal satu; item dari PO/RO yang tidak dibatalkan.
create or replace function public.exim_shipment_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  s public.exim_shipments; v_dir text; v_before jsonb; v_after jsonb; k text; x jsonb; v_item uuid; v_no text; v_line int; v_st text; v_other uuid;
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
      select o.no, i.line_no, o.status::text into v_no, v_line, v_st from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.id = v_item;
      if v_no is null then perform public._fail('Item PO tidak ditemukan.'); end if;
      select e.shipment_id into v_other from public.exim_shipment_items e where e.po_item_id = v_item and e.direction = v_dir;
      v_keep := v_keep || v_item;
    elsif lower(coalesce(x ->> 'doc', '')) = 'ro' then
      select r.no, i.line_no, r.status::text into v_no, v_line, v_st from public.ro_items i join public.repair_orders r on r.id = i.ro_id where i.id = v_item;
      if v_no is null then perform public._fail('Item RO tidak ditemukan.'); end if;
      select e.shipment_id into v_other from public.exim_shipment_items e where e.ro_item_id = v_item and e.direction = v_dir;
      v_keep_ro := v_keep_ro || v_item;
    else
      perform public._fail('Jenis dokumen item harus PO atau RO.');
    end if;
    if v_other is not null and v_other <> s.id then
      perform public._fail(format('%s line %s sudah ada di data %s lain. Lepas dulu dari data tersebut.', v_no, v_line, initcap(v_dir)));
    end if;
    if v_other is null then
      if v_st = 'Cancelled' then perform public._fail(format('%s sudah dibatalkan.', v_no)); end if;
      if lower(x ->> 'doc') = 'po' then insert into public.exim_shipment_items (shipment_id, direction, po_item_id) values (s.id, v_dir, v_item);
      else insert into public.exim_shipment_items (shipment_id, direction, ro_item_id) values (s.id, v_dir, v_item); end if;
    end if;
    v_no := null; v_other := null;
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

create or replace function public.exim_shipment_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); s public.exim_shipments; d record;
begin
  select * into s from public.exim_shipments where id = p_id for update;
  if s.id is null then perform public._fail('Data Exim tidak ditemukan.'); end if;
  for d in select * from public._exim_docs(s.id) loop
    perform public._audit('Update Exim', d.doc, d.doc_id, d.doc_no, null, null, 'Exim ' || initcap(s.direction),
      jsonb_build_object('shipment', s.id, 'direction', s.direction, 'deleted', true, 'from', public._exim_row(s), 'items_from', public._exim_doc_lines(s.id, d.doc, d.doc_id), 'by', me.id));
  end loop;
  delete from public.exim_shipments where id = s.id;
end $$;

-- Isian Exim per dokumen tidak dipakai lagi (po_update / ro_update dengan kunci 'exim' ikut ditolak).
create or replace function public.exim_update(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._require('purchasing');
  perform public._fail('Data Exim kini diisi per item di Dashboard Exim.');
end $$;

revoke all on function public.exim_shipment_save(uuid, jsonb, jsonb), public.exim_shipment_delete(uuid) from public, anon;
grant execute on function public.exim_shipment_save(uuid, jsonb, jsonb), public.exim_shipment_delete(uuid) to authenticated;
revoke all on function public._exim_row(public.exim_shipments), public._exim_doc_lines(uuid, text, uuid), public._exim_docs(uuid), public._exim_drop_empty() from public, anon, authenticated;

-- ---------------------------------------------------------------- Dashboard Exim & rekap: data Exim dari pengiriman item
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
  case when se.id is not null or sm.id is not null then public.exim_item_cost_idr('po', o.id, i.id) else 0 end as exim_cost_idr
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.po_item_id = i.id and x.direction = 'export') se on true
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.po_item_id = i.id and x.direction = 'import') sm on true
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
  case when se.id is not null or sm.id is not null then public.exim_item_cost_idr('ro', r.id, i.id) else 0 end
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.ro_item_id = i.id and x.direction = 'export') se on true
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.ro_item_id = i.id and x.direction = 'import') sm on true
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;
revoke all on public.v_exim_items from anon, public;
grant select on public.v_exim_items to authenticated;

-- Daftar isian Exim (satu baris per pengiriman) untuk tab di Dashboard Exim.
create or replace view public.v_exim_shipments with (security_invoker = true) as
select s.id, s.direction, s.shipper, s.awb, s.ship_date, s.pib_no, s.pib_date, s.pib_cn, s.note, s.updated_at,
  s.freight_cost, s.bm + s.ppn + s.pph as import_tax, s.duty_tax, s.ph_storage_cost, s.fob_pib,
  s.freight_cost + s.bm + s.ppn + s.pph + s.duty_tax + s.ph_storage_cost as total_cost,
  (select count(*)::int from public.exim_shipment_items x where x.shipment_id = s.id) as item_count,
  (select string_agg(d.no, ', ' order by d.no) from (
     select distinct o.no from public.exim_shipment_items x join public.po_items i on i.id = x.po_item_id join public.purchase_orders o on o.id = i.po_id where x.shipment_id = s.id
     union select distinct r.no from public.exim_shipment_items x join public.ro_items i on i.id = x.ro_item_id join public.repair_orders r on r.id = i.ro_id where x.shipment_id = s.id) d) as doc_nos
from public.exim_shipments s;
revoke all on public.v_exim_shipments from anon, public;
grant select on public.v_exim_shipments to authenticated;

-- Rekap PO / RO (Daftar PO / RO → Ekspor rekap): kolom sama, data Exim dari pengiriman item.
drop view if exists public.v_rekap_po;
create view public.v_rekap_po with (security_invoker = true) as
select o.id as po_id, o.po_date, o.no as po_no, o.vendor_name, i.line_no, i.description, i.pn, i.qty, i.uom, i.condition,
  o.internal_ref, o.reference, o.currency, i.unit_price, o.status as po_status,
  coalesce(sm.shipper, '') as imp_shipper, coalesce(sm.awb, '') as imp_awb, sm.ship_date as imp_ship_date,
  concat_ws(E'\n', nullif(se.note, ''), nullif(sm.note, '')) as exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, ri.expiry_date, rn.received_by_name, ri.inspection_status
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.po_item_id = i.id and x.direction = 'export') se on true
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.po_item_id = i.id and x.direction = 'import') sm on true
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
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.ro_item_id = i.id and x.direction = 'export') se on true
left join lateral (select s.* from public.exim_shipment_items x join public.exim_shipments s on s.id = x.shipment_id where x.ro_item_id = i.id and x.direction = 'import') sm on true
left join public.rn_items ri on ri.ro_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;
revoke all on public.v_rekap_po, public.v_rekap_ro from anon, public;
grant select on public.v_rekap_po, public.v_rekap_ro to authenticated;
