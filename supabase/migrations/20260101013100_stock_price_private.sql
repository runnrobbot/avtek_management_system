-- 0131 (Pak Donny lewat Firman, 27 Des): harga stok hanya untuk Purchasing dan Maintenance Manager.
--   1. Harga dasar manual dipindah dari stock_lots (baris lot terbaca Store lewat halaman Inventory Stock) ke tabel privat
--      stock_lot_prices; kolom stock_lots.unit_cost_idr dihapus setelah isinya disalin.
--   2. Unit price (harga jual) per lot dicatat di tabel yang sama.
--   3. Tabel privat tidak dapat dibaca langsung oleh siapa pun; hanya lewat stock_price_list / stock_price_set (Purchasing, MM).
-- Jalankan setelah 0130, sebelum redeploy. Aman dijalankan ulang.
create table if not exists public.stock_lot_prices (
  lot_id uuid primary key references public.stock_lots (id) on delete cascade,
  base_cost numeric(18, 2) check (base_cost >= 0),          -- harga dasar manual (IDR / unit); null = mengikuti PO asal
  unit_price numeric(18, 4) check (unit_price >= 0),        -- harga jual per unit; null = belum diisi
  currency text not null default 'IDR' check (public._currency_ok(currency)),
  updated_by uuid references public.profiles (id),
  updated_by_name text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.stock_lot_prices enable row level security;
revoke all on public.stock_lot_prices from public, anon, authenticated;

do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stock_lots' and column_name = 'unit_cost_idr') then
    execute 'insert into public.stock_lot_prices (lot_id, base_cost) select id, unit_cost_idr from public.stock_lots where unit_cost_idr is not null on conflict (lot_id) do nothing';
  end if;
end $$;

-- Harga dasar lot (dari 0125): isian manual kini dari tabel privat, selain itu dari PO asal + biaya Exim per unit.
create or replace function public._lot_cost(p_lot uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select p.base_cost from public.stock_lot_prices p where p.lot_id = l.id),
    (select round(pi.unit_price * (public._doc_cost('po', pi.po_id) ->> 'factor_base')::numeric
        + coalesce((select sum(d.c / nullif((select sum(x.qty) from public.exim_shipment_items x where x.po_item_id = pi.id and x.direction = d.direction), 0))
            from (select e.direction, sum(e.exp_freight + e.freight + e.import_tax + e.duty + e.ph_storage) c from public._exim_item_costs('po', pi.po_id) e where e.item_id = pi.id group by e.direction) d), 0), 2)
     from public.rn_items it join public.po_items pi on pi.id = it.po_item_id where it.id = l.rn_item_id))
  from public.stock_lots l where l.id = p_lot
$$;
revoke all on function public._lot_cost(uuid) from public, anon, authenticated;

-- Daftar lot beserta harganya, per halaman. p: search, filter ('stock' | 'no_base' | 'no_price' | 'all'), page, size.
create or replace function public.stock_price_list(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  v_s text := lower(btrim(coalesce(p ->> 'search', ''))); v_f text := coalesce(nullif(p ->> 'filter', ''), 'stock');
  v_size int := least(greatest(coalesce((p ->> 'size')::int, 20), 1), 1000); v_page int := greatest(coalesce((p ->> 'page')::int, 1), 1);
  v_ids uuid[]; v_count int; v_rows jsonb;
begin
  select array_agg(l.id order by n.pn, l.created_at desc, l.id) into v_ids
  from public.stock_lots l join public.part_numbers n on n.id = l.part_number_id left join public.stock_lot_prices r on r.lot_id = l.id
  where (v_s = '' or position(v_s in lower(concat_ws(' ', n.pn, n.alt_pn, n.description, l.sn, l.batch_lot, l.source_doc_no))) > 0)
    and case v_f when 'all' then true
      when 'no_price' then l.qty > 0 and r.unit_price is null
      when 'no_base' then l.qty > 0 and r.base_cost is null and public._lot_cost(l.id) is null
      else l.qty > 0 end;
  v_count := coalesce(array_length(v_ids, 1), 0);
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'part_number_id', n.id, 'pn', n.pn, 'description', n.description, 'uom', l.uom, 'qty', l.qty, 'sn', l.sn, 'batch_lot', l.batch_lot, 'condition', l.condition,
      'status', l.status, 'expiry_date', l.expiry_date, 'store_location', l.store_location, 'rack', l.rack, 'source_doc_no', l.source_doc_no,
      'base_cost', public._lot_cost(l.id), 'base_manual', r.base_cost is not null,
      'base_source', case when r.base_cost is not null then 'Manual' else (select 'PO ' || o.no from public.rn_items it join public.po_items pi on pi.id = it.po_item_id
        join public.purchase_orders o on o.id = pi.po_id where it.id = l.rn_item_id) end,
      'unit_price', r.unit_price, 'currency', coalesce(r.currency, 'IDR'), 'updated_by_name', r.updated_by_name, 'updated_at', r.updated_at) order by x.n), '[]'::jsonb) into v_rows
  from unnest(v_ids[(v_page - 1) * v_size + 1 : v_page * v_size]) with ordinality x (id, n)
  join public.stock_lots l on l.id = x.id join public.part_numbers n on n.id = l.part_number_id left join public.stock_lot_prices r on r.lot_id = l.id;
  return jsonb_build_object('count', v_count, 'rows', v_rows);
end $$;

-- Simpan harga satu lot. p: base_cost (kosong = mengikuti PO), unit_price (kosong = belum diisi), currency. Kunci yang tidak dikirim tidak berubah.
create or replace function public.stock_price_set(p_lot uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); l public.stock_lots; r public.stock_lot_prices; v_pn text; v_base numeric; v_price numeric; v_cur text;
begin
  select * into l from public.stock_lots where id = p_lot for update;
  if l.id is null then perform public._fail('Lot stok tidak ditemukan.'); end if;
  select * into r from public.stock_lot_prices where lot_id = p_lot;
  v_base := public._jnum(p, 'base_cost', r.base_cost); v_price := public._jnum(p, 'unit_price', r.unit_price);
  v_cur := coalesce(nullif(p ->> 'currency', ''), r.currency, 'IDR');
  if not public._currency_ok(v_cur) then perform public._fail('Mata uang tidak dikenal.'); end if;
  if v_base is not distinct from r.base_cost and v_price is not distinct from r.unit_price and v_cur = coalesce(r.currency, 'IDR') then return; end if;
  insert into public.stock_lot_prices (lot_id, base_cost, unit_price, currency, updated_by, updated_by_name, updated_at)
  values (p_lot, v_base, v_price, v_cur, me.id, me.full_name, now())
  on conflict (lot_id) do update set base_cost = excluded.base_cost, unit_price = excluded.unit_price, currency = excluded.currency,
    updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at;
  select pn into v_pn from public.part_numbers where id = l.part_number_id;
  -- doc_type stock_cost: catatan audit harga hanya terbaca Maintenance Manager
  perform public._audit('Harga Stok', 'stock_cost', l.part_number_id, v_pn, null, null, l.source_doc_no, jsonb_build_object('lot', l.id,
    'from', jsonb_build_object('base_cost', r.base_cost, 'unit_price', r.unit_price, 'currency', r.currency), 'to', jsonb_build_object('base_cost', v_base, 'unit_price', v_price, 'currency', v_cur)));
end $$;
revoke all on function public.stock_price_list(jsonb), public.stock_price_set(uuid, jsonb) from public, anon;
grant execute on function public.stock_price_list(jsonb), public.stock_price_set(uuid, jsonb) to authenticated;

-- Fungsi lama tetap ada supaya aplikasi versi sebelum redeploy tidak rusak; isinya memakai tabel privat.
create or replace function public.stock_lot_costs(p_pn uuid)
returns table (lot_id uuid, unit_cost numeric, source text)
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing');
begin
  return query
  select l.id, public._lot_cost(l.id),
    case when exists (select 1 from public.stock_lot_prices r where r.lot_id = l.id and r.base_cost is not null) then 'Manual'
         else (select 'PO ' || o.no from public.rn_items it join public.po_items pi on pi.id = it.po_item_id join public.purchase_orders o on o.id = pi.po_id where it.id = l.rn_item_id) end
  from public.stock_lots l where l.part_number_id = p_pn;
end $$;
create or replace function public.stock_lot_set_cost(p_lot uuid, p_cost numeric)
returns void language sql security definer set search_path = public as $$
  select public.stock_price_set(p_lot, jsonb_build_object('base_cost', p_cost))
$$;

alter table public.stock_lots drop column if exists unit_cost_idr;
