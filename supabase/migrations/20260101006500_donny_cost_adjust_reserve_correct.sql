-- Follow-up Pak Donny (lanjutan 0063):
-- (1) Item 16: total biaya PO/RO dalam IDR. Exim mengisi kurs biaya (Rp per 1 mata uang dokumen) dan biaya lain-lain;
--     total = (nilai barang setelah Other/Discount + Vat/PPN) × kurs + Freight + Duty Tax + Freight Ekspor + PH & Storage + biaya lain.
-- (2) Item 17: setiap lot stok punya harga modal (IDR): dari PO (harga × kurs, termasuk porsi biaya Exim) atau diisi manual
--     (saldo awal). Harga modal rata-rata per PN dipakai Sales di RQ/SQ: Harga Modal + Markup % = harga jual. Store tidak melihat harga.
-- (3) Item 10: koreksi stok berkurang (selisih opname, rusak, hilang) diajukan Store dan baru memotong stok setelah disetujui MM.
-- (4) Item 6: barang yang dibeli untuk RQ/SQ dicadangkan (per PN per RQ/SQ). Project lain hanya boleh memakainya sebagai pinjaman
--     darurat dengan alasan; pinjaman tercatat dan otomatis terganti saat pembelian project peminjam datang.
-- (5) Item 9: koreksi dokumen (RO, RN, DO, Pick List, JO) oleh pembuatnya dengan alasan, bukan pembatalan. Qty/stok tidak dapat
--     dikoreksi di sini (pakai Material Return / koreksi stok).
-- (6) Item 18 (persiapan Finance): biaya PO/RO per RQ/SQ dalam IDR (project_cost_idr).

-- ================================================================== (1) biaya PO/RO dalam IDR
alter table public.purchase_orders
  add column if not exists cost_fx_rate numeric(14, 4) check (cost_fx_rate > 0),
  add column if not exists other_costs jsonb not null default '[]'::jsonb;
alter table public.repair_orders
  add column if not exists cost_fx_rate numeric(14, 4) check (cost_fx_rate > 0),
  add column if not exists other_costs jsonb not null default '[]'::jsonb;

-- Rincian biaya satu PO/RO. rate = kurs biaya; bila kosong: IDR = 1, USD = kurs cetak (fx_rate), lainnya belum dapat dihitung.
-- factor = Rp per 1 satuan harga dokumen, termasuk porsi Other/Discount, Vat, dan biaya Exim (dipakai untuk harga modal per item).
create or replace function public._doc_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cur text; v_sub numeric; v_less numeric; v_vat_rate numeric; v_rate numeric; v_fx numeric; v_cfx numeric;
  v_freight numeric; v_duty numeric; v_exp numeric; v_ph numeric; v_oc jsonb; v_other numeric; v_net numeric; v_vat numeric; v_total numeric; v_idr numeric;
begin
  if p_doc = 'po' then
    select o.currency, coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = o.id), 0), o.other_amount, o.vat_rate, o.fx_rate, o.cost_fx_rate,
      o.freight_cost, o.duty_tax, 0, o.ph_storage_cost, o.other_costs
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_oc
    from public.purchase_orders o where o.id = p_id;
  elsif p_doc = 'ro' then
    select r.currency, coalesce((select sum(i.qty * i.unit_price) from public.ro_items i where i.ro_id = r.id), 0), r.discount, r.vat_rate, r.fx_rate, r.cost_fx_rate,
      r.freight_cost, r.duty_tax, r.exp_freight_cost, r.ph_storage_cost, r.other_costs
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_oc
    from public.repair_orders r where r.id = p_id;
  end if;
  if v_cur is null then return null; end if;
  v_rate := case when v_cur = 'IDR' then 1 else coalesce(v_cfx, case when v_cur = 'USD' then v_fx end) end;
  v_other := coalesce((select sum(coalesce((e ->> 'amount')::numeric, 0)) from jsonb_array_elements(coalesce(v_oc, '[]'::jsonb)) e), 0);
  v_sub := round(v_sub, 2); v_net := round(v_sub - coalesce(v_less, 0), 2); v_vat := round(v_net * coalesce(v_vat_rate, 0) / 100, 2); v_total := v_net + v_vat;
  v_idr := case when v_rate is not null then round(v_total * v_rate, 2) + v_freight + v_duty + v_exp + v_ph + v_other end;
  return jsonb_build_object('currency', v_cur, 'sub', v_sub, 'less', coalesce(v_less, 0), 'vat', v_vat, 'total', v_total,
    'rate', v_rate, 'rate_source', case when v_cur = 'IDR' then 'IDR' when v_cfx is not null then 'cost' when v_rate is not null then 'print' end,
    'goods_idr', case when v_rate is not null then round(v_total * v_rate, 2) end,
    'freight', v_freight, 'duty', v_duty, 'exp_freight', v_exp, 'ph_storage', v_ph, 'other_costs', coalesce(v_oc, '[]'::jsonb), 'other', v_other,
    'total_idr', v_idr, 'factor', case when v_idr is not null and v_sub > 0 then v_idr / v_sub end);
end $$;
revoke all on function public._doc_cost(text, uuid) from public, anon, authenticated;

create or replace function public.po_ro_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_doc not in ('po', 'ro') then perform public._fail('Dokumen harus PO atau RO.'); end if;
  -- Store tidak melihat harga Sales/Purchasing (meski membaca PO/RO untuk penerimaan barang)
  if public.my_role() = 'store' or not (public.can_read_doc(p_doc) or public.can_read_doc('project_cost')) then perform public._fail('Akses ditolak.'); end if;
  return public._doc_cost(p_doc, p_id);
end $$;

-- Kurs biaya & biaya lain-lain (diisi Exim/Purchasing). other_costs = [{label, amount}] dalam IDR.
create or replace function public.po_ro_set_costs(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); v_no text; v_before jsonb; v_oc jsonb := '[]'::jsonb; e jsonb; v_rate numeric;
begin
  if p_doc not in ('po', 'ro') then perform public._fail('Dokumen harus PO atau RO.'); end if;
  v_rate := public._jnum(p, 'cost_fx_rate', null);
  if v_rate is not null and v_rate <= 0 then perform public._fail('Kurs harus lebih dari 0.'); end if;
  if jsonb_typeof(coalesce(p -> 'other_costs', '[]'::jsonb)) <> 'array' then perform public._fail('Biaya lain-lain tidak valid.'); end if;
  for e in select * from jsonb_array_elements(coalesce(p -> 'other_costs', '[]'::jsonb)) loop
    if btrim(coalesce(e ->> 'label', '')) = '' and coalesce(public._jnum(e, 'amount', 0), 0) = 0 then continue; end if;
    if btrim(coalesce(e ->> 'label', '')) = '' then perform public._fail('Nama biaya lain-lain wajib diisi.'); end if;
    v_oc := v_oc || jsonb_build_array(jsonb_build_object('label', btrim(e ->> 'label'), 'amount', coalesce(public._jnum(e, 'amount', 0), 0)));
  end loop;
  if p_doc = 'po' then
    select jsonb_build_object('cost_fx_rate', cost_fx_rate, 'other_costs', other_costs) into v_before from public.purchase_orders where id = p_id;
    update public.purchase_orders set cost_fx_rate = case when currency = 'IDR' then null else v_rate end, other_costs = v_oc where id = p_id returning no into v_no;
  else
    select jsonb_build_object('cost_fx_rate', cost_fx_rate, 'other_costs', other_costs) into v_before from public.repair_orders where id = p_id;
    update public.repair_orders set cost_fx_rate = case when currency = 'IDR' then null else v_rate end, other_costs = v_oc where id = p_id returning no into v_no;
  end if;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  perform public._audit('Update Biaya', p_doc, p_id, v_no, null, null, null,
    jsonb_build_object('from', v_before, 'to', jsonb_build_object('cost_fx_rate', v_rate, 'other_costs', v_oc), 'by', me.id));
end $$;
revoke all on function public.po_ro_cost(text, uuid), public.po_ro_set_costs(text, uuid, jsonb) from public, anon;
grant execute on function public.po_ro_cost(text, uuid), public.po_ro_set_costs(text, uuid, jsonb) to authenticated;

-- ================================================================== (6) biaya PO/RO per RQ/SQ dalam IDR (persiapan Finance)
-- Per baris: amount_idr = Qty × Unit Price × factor dokumen (null bila kurs belum diisi).
create or replace function public.project_cost_idr(p_quotation uuid default null)
returns table (quotation_id uuid, doc text, doc_id uuid, doc_no text, pn text, amount numeric, currency text, amount_idr numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('project_cost') then perform public._fail('Akses ditolak: Laporan Biaya Proyek.'); end if;
  return query
  with l as (select * from public._project_doc_lines() x where x.status <> 'Cancelled' and (p_quotation is null or x.quotation_id = p_quotation)),
       f as (select d.doc, d.doc_id, (public._doc_cost(d.doc, d.doc_id) ->> 'factor')::numeric factor from (select distinct l.doc, l.doc_id from l) d)
  select l.quotation_id, l.doc, l.doc_id, l.doc_no, l.pn, l.amount, l.currency, round(l.amount * f.factor, 2)
  from l join f on f.doc = l.doc and f.doc_id = l.doc_id
  order by l.doc_date, l.doc_no;
end $$;
revoke all on function public.project_cost_idr(uuid) from public, anon;
grant execute on function public.project_cost_idr(uuid) to authenticated;

-- ================================================================== (2) harga modal lot & harga modal per PN
alter table public.stock_lots add column if not exists unit_cost_idr numeric(18, 2) check (unit_cost_idr >= 0);

-- Harga modal satu lot (IDR / unit): isian manual, selain itu dari PO asal (harga × factor PO).
create or replace function public._lot_cost(p_lot uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(l.unit_cost_idr,
    (select round(pi.unit_price * (public._doc_cost('po', pi.po_id) ->> 'factor')::numeric, 2)
     from public.rn_items it join public.po_items pi on pi.id = it.po_item_id where it.id = l.rn_item_id))
  from public.stock_lots l where l.id = p_lot
$$;
revoke all on function public._lot_cost(uuid) from public, anon, authenticated;

-- Harga modal per lot satu PN (tidak untuk Store: harga Sales/Purchasing).
create or replace function public.stock_lot_costs(p_pn uuid)
returns table (lot_id uuid, unit_cost numeric, source text)
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'purchasing');
begin
  return query
  select l.id, public._lot_cost(l.id),
    case when l.unit_cost_idr is not null then 'Manual'
         else (select 'PO ' || o.no from public.rn_items it join public.po_items pi on pi.id = it.po_item_id join public.purchase_orders o on o.id = pi.po_id where it.id = l.rn_item_id) end
  from public.stock_lots l where l.part_number_id = p_pn;
end $$;

-- Harga modal rata-rata (tertimbang qty lot yang masih ada) dan harga modal terakhir per PN.
create or replace function public.pn_costs(p_ids uuid[])
returns table (part_number_id uuid, avg_cost numeric, last_cost numeric, qty_basis numeric)
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'purchasing');
begin
  return query
  with c as (select l.part_number_id pid, l.qty, l.created_at, public._lot_cost(l.id) cost from public.stock_lots l where l.part_number_id = any (p_ids))
  select p.id,
    (select round(sum(c.qty * c.cost) / nullif(sum(c.qty), 0), 2) from c where c.pid = p.id and c.cost is not null and c.qty > 0),
    (select c.cost from c where c.pid = p.id and c.cost is not null order by c.created_at desc limit 1),
    coalesce((select sum(c.qty) from c where c.pid = p.id and c.cost is not null and c.qty > 0), 0)
  from public.part_numbers p where p.id = any (p_ids);
end $$;

create or replace function public.stock_lot_set_cost(p_lot uuid, p_cost numeric)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); l public.stock_lots; v_pn text;
begin
  if p_cost is not null and p_cost < 0 then perform public._fail('Harga modal tidak boleh negatif.'); end if;
  update public.stock_lots set unit_cost_idr = p_cost, updated_at = now() where id = p_lot returning * into l;
  if l.id is null then perform public._fail('Lot stok tidak ditemukan.'); end if;
  select pn into v_pn from public.part_numbers where id = l.part_number_id;
  perform public._audit('Harga Modal', 'stock_cost', l.part_number_id, v_pn, null, null, l.source_doc_no, jsonb_build_object('lot', l.id, 'unit_cost_idr', p_cost));
end $$;
revoke all on function public.stock_lot_costs(uuid), public.pn_costs(uuid[]), public.stock_lot_set_cost(uuid, numeric) from public, anon;
grant execute on function public.stock_lot_costs(uuid), public.pn_costs(uuid[]), public.stock_lot_set_cost(uuid, numeric) to authenticated;

-- Harga modal & markup pada item RQ/SQ (internal Sales, tidak dicetak).
alter table public.quotation_items
  add column if not exists cost_price numeric(18, 2) check (cost_price >= 0),
  add column if not exists markup_pct numeric(7, 2);

-- ================================================================== (3) koreksi stok berkurang (approval MM)
create table if not exists public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  adj_date date not null default current_date,
  reason text not null check (reason in ('Selisih stock opname', 'Rusak', 'Hilang', 'Kedaluwarsa', 'Lainnya')),
  note text not null check (btrim(note) <> ''),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  created_by uuid not null references public.profiles (id),
  created_by_name text not null,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id),
  decided_by_name text not null default '',
  decided_at timestamptz,
  decision_note text not null default ''
);
create table if not exists public.stock_adjustment_items (
  id uuid primary key default gen_random_uuid(),
  adjustment_id uuid not null references public.stock_adjustments (id) on delete cascade,
  line_no integer not null,
  lot_id uuid not null references public.stock_lots (id),
  part_number_id uuid not null references public.part_numbers (id),
  pn text not null,
  description text not null default '',
  lot_label text not null default '',
  qty numeric(14, 3) not null check (qty > 0),
  qty_lot_before numeric(14, 3) not null,
  unique (adjustment_id, line_no)
);
create index if not exists stock_adjustment_items_lot_idx on public.stock_adjustment_items (lot_id);
alter table public.stock_adjustments enable row level security;
alter table public.stock_adjustment_items enable row level security;
drop policy if exists stock_adjustments_read on public.stock_adjustments;
create policy stock_adjustments_read on public.stock_adjustments for select to authenticated using (public.can_read_doc('so') or public.can_read_doc('stock'));
drop policy if exists stock_adjustment_items_read on public.stock_adjustment_items;
create policy stock_adjustment_items_read on public.stock_adjustment_items for select to authenticated using (public.can_read_doc('so') or public.can_read_doc('stock'));
revoke all on public.stock_adjustments, public.stock_adjustment_items from anon, public;
grant select on public.stock_adjustments, public.stock_adjustment_items to authenticated;

create or replace function public.stock_adjust_create(p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  x jsonb; l public.stock_lots; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; q numeric; v_pending numeric;
begin
  if coalesce(p ->> 'reason', '') not in ('Selisih stock opname', 'Rusak', 'Hilang', 'Kedaluwarsa', 'Lainnya') then perform public._fail('Alasan koreksi stok wajib dipilih.'); end if;
  if btrim(coalesce(p ->> 'note', '')) = '' then perform public._fail('Keterangan koreksi stok wajib diisi (mis. nomor berita acara).'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu lot yang dikoreksi.'); end if;
  if (select count(distinct e ->> 'lot_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Lot yang sama dipilih lebih dari sekali.'); end if;
  v_no := 'ADJ.' || public._pad(public._next_no('ADJ:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.stock_adjustments (no, reason, note, created_by, created_by_name)
  values (v_no, p ->> 'reason', btrim(p ->> 'note'), me.id, public._uname(me)) returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into l from public.stock_lots where id = (x ->> 'lot_id')::uuid;
    if l.id is null then perform public._fail(format('Baris %s: lot stok tidak ditemukan.', n)); end if;
    select * into mp from public.part_numbers where id = l.part_number_id;
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    v_pending := coalesce((select sum(i.qty) from public.stock_adjustment_items i join public.stock_adjustments a on a.id = i.adjustment_id
                           where i.lot_id = l.id and a.status = 'Pending' and a.id <> v_id), 0);
    if q + v_pending > l.qty then
      perform public._fail(format('Baris %s: koreksi %s melebihi qty lot %s (%s, sudah diajukan %s).', n, public._q(q), mp.pn, public._q(l.qty), public._q(v_pending)));
    end if;
    insert into public.stock_adjustment_items (adjustment_id, line_no, lot_id, part_number_id, pn, description, lot_label, qty, qty_lot_before)
    values (v_id, n, l.id, mp.id, mp.pn, mp.description,
      concat_ws(' · ', l.source_doc_no, nullif(l.sn, ''), nullif(l.batch_lot, ''), nullif(concat_ws(' / ', nullif(l.store_location, ''), nullif(l.rack, '')), ''), l.status::text), q, l.qty);
  end loop;
  perform public._audit('Create', 'so', v_id, v_no, null, 'Pending', p ->> 'reason', jsonb_build_object('lines', n, 'note', btrim(p ->> 'note')));
  return v_id;
end $$;

-- Hanya Maintenance Manager. Disetujui = stok lot berkurang (ADJUST); ditolak = stok tidak berubah.
create or replace function public.stock_adjust_decide(p_id uuid, p_approve boolean, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); a public.stock_adjustments; i public.stock_adjustment_items; l public.stock_lots;
begin
  select * into a from public.stock_adjustments where id = p_id for update;
  if a.id is null then perform public._fail('Koreksi stok tidak ditemukan.'); end if;
  if a.status <> 'Pending' then perform public._fail(format('Koreksi stok %s sudah diputuskan (%s).', a.no, a.status)); end if;
  if not p_approve and btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
  if p_approve then
    for i in select * from public.stock_adjustment_items where adjustment_id = a.id order by line_no loop
      select * into l from public.stock_lots where id = i.lot_id for update;
      if l.qty < i.qty then
        perform public._fail(format('Qty lot %s saat ini %s, kurang dari koreksi %s (stok sudah berubah). Tolak dan ajukan ulang.', i.pn, public._q(l.qty), public._q(i.qty)));
      end if;
      perform public._lot_move(l.id, 'ADJUST', -i.qty, l.status, 'adj', a.id, a.no, i.id, null, null, a.reason || ': ' || a.note);
    end loop;
  end if;
  update public.stock_adjustments set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = me.id, decided_by_name = public._uname(me),
    decided_at = now(), decision_note = btrim(coalesce(p_note, '')) where id = a.id;
  perform public._audit(case when p_approve then 'Approve' else 'Reject' end, 'so', a.id, a.no, 'Pending', case when p_approve then 'Approved' else 'Rejected' end, a.reason,
    jsonb_build_object('note', p_note));
end $$;
revoke all on function public.stock_adjust_create(jsonb, jsonb), public.stock_adjust_decide(uuid, boolean, text) from public, anon;
grant execute on function public.stock_adjust_create(jsonb, jsonb), public.stock_adjust_decide(uuid, boolean, text) to authenticated;

-- ================================================================== (4) cadangan stok per RQ/SQ & pinjaman darurat
create table if not exists public.stock_reservations (
  part_number_id uuid not null references public.part_numbers (id),
  quotation_id uuid not null references public.quotations (id),
  qty numeric(14, 3) not null default 0 check (qty >= 0),
  note text not null default '',
  updated_at timestamptz not null default now(),
  primary key (part_number_id, quotation_id)
);
create table if not exists public.stock_borrows (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  part_number_id uuid not null references public.part_numbers (id),
  qty numeric(14, 3) not null check (qty > 0),
  qty_open numeric(14, 3) not null check (qty_open >= 0),
  borrower_quotation_id uuid references public.quotations (id),
  lenders text not null default '',
  doc_type text not null,
  doc_id uuid not null,
  doc_no text not null,
  reason text not null,
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  repaid_at timestamptz
);
create index if not exists stock_borrows_pn_idx on public.stock_borrows (part_number_id, borrower_quotation_id) where qty_open > 0;
alter table public.stock_reservations enable row level security;
alter table public.stock_borrows enable row level security;
drop policy if exists stock_reservations_read on public.stock_reservations;
create policy stock_reservations_read on public.stock_reservations for select to authenticated
  using (public.can_read_doc('stock') or public.can_read_doc('pl') or public.can_read_doc('mt'));
drop policy if exists stock_borrows_read on public.stock_borrows;
create policy stock_borrows_read on public.stock_borrows for select to authenticated
  using (public.can_read_doc('stock') or public.can_read_doc('pl') or public.can_read_doc('mt'));
revoke all on public.stock_reservations, public.stock_borrows from anon, public;
grant select on public.stock_reservations, public.stock_borrows to authenticated;

-- RQ/SQ yang cadangannya masih berlaku: tidak ditolak/dibatalkan dan belum Selesai.
create or replace function public._reservation_active(p_q uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.quotations q where q.id = p_q and q.status not in ('Rejected', 'Cancelled') and q.closed_at is null)
$$;
revoke all on function public._reservation_active(uuid) from public, anon, authenticated;

-- Dipanggil setiap baris Stock Ledger:
--  (a) penerimaan PO (RN Accepted / Hold dilepas) untuk RQ/SQ → melunasi pinjaman project tsb lebih dulu, sisanya dicadangkan;
--  (b) pengeluaran (Pick List / DO) → memakai cadangan project sendiri; bila mengambil stok cadangan project lain wajib alasan pinjam.
create or replace function public._stock_reserve_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_q uuid; v_qty numeric; v_left numeric; b record; take numeric; v_others numeric; v_lenders text; v_free numeric; v_borrow numeric; v_reason text; v_pn text;
begin
  if new.doc_type = 'rn' and new.movement in ('RECEIPT', 'HOLD_RELEASE') and new.lot_status_after = 'Available' then
    select coalesce(public._quotation_of_mt(pi.mt_id), o.sq_id) into v_q
    from public.rn_items it join public.po_items pi on pi.id = it.po_item_id join public.purchase_orders o on o.id = pi.po_id where it.id = new.doc_line_id;
    v_qty := case when new.movement = 'RECEIPT' then new.qty else new.lot_qty_after end;
    if v_q is null or coalesce(v_qty, 0) <= 0 then return null; end if;
    v_left := v_qty;
    for b in select id, qty_open from public.stock_borrows where part_number_id = new.part_number_id and borrower_quotation_id = v_q and qty_open > 0 order by at for update loop
      exit when v_left <= 0;
      take := least(b.qty_open, v_left);
      update public.stock_borrows set qty_open = qty_open - take, repaid_at = case when qty_open - take = 0 then now() end where id = b.id;
      v_left := v_left - take;
    end loop;
    if v_left > 0 and public._reservation_active(v_q) then
      insert into public.stock_reservations (part_number_id, quotation_id, qty) values (new.part_number_id, v_q, v_left)
      on conflict (part_number_id, quotation_id) do update set qty = public.stock_reservations.qty + excluded.qty, updated_at = now();
    end if;
    return null;
  end if;

  if new.movement in ('ISSUE', 'DELIVERY') and new.qty < 0 then
    v_q := case when new.doc_type = 'pl' then public._quotation_of_mt(new.mt_id)
                when new.doc_type = 'do' then (select d.quotation_id from public.delivery_orders d where d.id = new.doc_id) end;
    v_qty := -new.qty;
    if v_q is not null then
      update public.stock_reservations set qty = greatest(0, qty - v_qty), updated_at = now() where part_number_id = new.part_number_id and quotation_id = v_q;
    end if;
    select coalesce(sum(r.qty), 0), string_agg(q.no, ', ' order by q.no) into v_others, v_lenders
    from public.stock_reservations r join public.quotations q on q.id = r.quotation_id
    where r.part_number_id = new.part_number_id and r.qty > 0 and r.quotation_id is distinct from v_q and q.status not in ('Rejected', 'Cancelled') and q.closed_at is null;
    if v_others > 0 then
      v_free := public.stock_available(new.part_number_id);
      v_borrow := greatest(0, v_others - v_free) - greatest(0, v_others - (v_free + v_qty));
      if v_borrow > 0 then
        v_reason := btrim(coalesce(current_setting('avims.borrow_reason', true), ''));
        select pn into v_pn from public.part_numbers where id = new.part_number_id;
        if v_reason = '' then
          perform public._fail(format('Stok %s sebanyak %s dicadangkan untuk project lain (%s). Dalam keadaan darurat centang "Pinjam stok cadangan" dan isi alasannya; stok diganti otomatis saat pembelian project ini datang.', v_pn, public._q(v_borrow), v_lenders));
        end if;
        insert into public.stock_borrows (part_number_id, qty, qty_open, borrower_quotation_id, lenders, doc_type, doc_id, doc_no, reason, created_by, created_by_name)
        values (new.part_number_id, v_borrow, v_borrow, v_q, v_lenders, new.doc_type, new.doc_id, new.doc_no, v_reason, auth.uid(),
          coalesce((select public._uname(p) from public.profiles p where p.id = auth.uid()), ''));
        perform public._audit('Pinjam Cadangan', new.doc_type, new.doc_id, new.doc_no, null, null, v_lenders, jsonb_build_object('pn', v_pn, 'qty', v_borrow, 'reason', v_reason));
      end if;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists stock_ledger_reserve on public.stock_ledger;
create trigger stock_ledger_reserve after insert on public.stock_ledger for each row execute function public._stock_reserve_trg();

-- Atur cadangan manual (mis. stok yang ada disisihkan untuk RQ/SQ, atau dilepas karena project batal). qty 0 = lepas.
create or replace function public.stock_reserve_set(p_pn uuid, p_quotation uuid, p_qty numeric, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store', 'purchasing'); v_pn text; v_qno text; v_before numeric;
begin
  select pn into v_pn from public.part_numbers where id = p_pn;
  if v_pn is null then perform public._fail('PN tidak ditemukan.'); end if;
  select no into v_qno from public.quotations where id = p_quotation;
  if v_qno is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
  if coalesce(p_qty, -1) < 0 then perform public._fail('Qty cadangan tidak boleh negatif.'); end if;
  if p_qty > 0 and not public._reservation_active(p_quotation) then perform public._fail(format('%s sudah ditolak, dibatalkan, atau Selesai; tidak dapat dicadangkan.', v_qno)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Keterangan wajib diisi.'); end if;
  select qty into v_before from public.stock_reservations where part_number_id = p_pn and quotation_id = p_quotation;
  insert into public.stock_reservations (part_number_id, quotation_id, qty, note) values (p_pn, p_quotation, p_qty, btrim(p_note))
  on conflict (part_number_id, quotation_id) do update set qty = excluded.qty, note = excluded.note, updated_at = now();
  perform public._audit('Cadangan Stok', 'stock', p_pn, v_pn, public._q(coalesce(v_before, 0)), public._q(p_qty), v_qno, jsonb_build_object('note', btrim(p_note)));
end $$;
revoke all on function public.stock_reserve_set(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.stock_reserve_set(uuid, uuid, numeric, text) to authenticated;

-- Daftar cadangan per PN beserta nomor RQ/SQ (tanpa harga; terbaca semua divisi yang melihat stok/MT/Pick List).
create or replace function public.stock_reservation_list(p_pn uuid default null)
returns table (part_number_id uuid, pn text, quotation_id uuid, quotation_no text, customer text, active boolean, qty numeric, note text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.part_number_id, p.pn, r.quotation_id, q.no, q.customer_snapshot ->> 'name', public._reservation_active(q.id), r.qty, r.note, r.updated_at
  from public.stock_reservations r join public.part_numbers p on p.id = r.part_number_id join public.quotations q on q.id = r.quotation_id
  where (public.can_read_doc('stock') or public.can_read_doc('pl') or public.can_read_doc('mt')) and r.qty > 0 and (p_pn is null or r.part_number_id = p_pn)
  order by p.pn, q.no
$$;
revoke all on function public.stock_reservation_list(uuid) from public, anon;
grant execute on function public.stock_reservation_list(uuid) to authenticated;

-- pl_issue & do_create: dari 20260101006300; + alasan pinjam stok cadangan (p.borrow_reason) untuk trigger cadangan.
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
             where part_number_id = mi.part_number_id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mi.pn, public._q(q), public._q(q - left_q))); end if;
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
        (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''))
      returning * into di;
      if v_out then
        -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
        left_q := di.qty;
        for l in select id, qty from public.stock_lots
                 where part_number_id = mp.id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
                 order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
          exit when left_q <= 0;
          take := least(l.qty, left_q);
          perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null,
            case when r.id is not null then 'Dikirim ke vendor (' || r.no || ')' else 'Delivery Order' end);
          left_q := left_q - take;
        end loop;
        if left_q > 0 then
          if r.id is not null then
            perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
          end if;
          perform public._fail(format('Stok eligible %s tidak cukup untuk DO: dikirim %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
        end if;
      end if;
    end loop;
  elsif c.id is not null then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'EA', '');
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

-- quotation_save: dari 20260101006300; + harga modal & markup per item (internal Sales).
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
  v_date date := coalesce((p ->> 'quote_date')::date, current_date);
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
    n := n + 1; mp := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master.', n)); end if;
    end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then
      perform public._fail(format('Baris %s: PN dan Description wajib diisi bila PN belum terdaftar di Master.', n));
    end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section, cost_price, markup_pct)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')),
      nullif(x ->> 'cost_price', '')::numeric, nullif(x ->> 'markup_pct', '')::numeric);
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $$;

-- ================================================================== (5) koreksi dokumen dengan alasan (RO, RN, DO, Pick List, JO)
-- p = {header: {kolom: nilai}, items: [{id, kolom: nilai}]}. Hanya kolom teks/tanggal/harga yang tidak menggerakkan stok.
-- Yang mengoreksi: pembuat dokumen (MM tetap dapat sebagai administrator). Setiap koreksi tercatat di audit trail beserta alasan & perubahan.
create or replace function public.doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality');
  v_tbl text; v_itbl text; v_fk text; v_owner_col text; v_no_col text; v_cols text[]; v_icols text[];
  v_owner uuid; v_no text; h jsonb := coalesce(p -> 'header', '{}'::jsonb); k text; ks text[]; v_before jsonb; v_after jsonb;
  x jsonb; changes jsonb := '[]'::jsonb; v_item_label text;
begin
  case p_doc
    when 'ro' then v_tbl := 'repair_orders'; v_itbl := 'ro_items'; v_fk := 'ro_id'; v_owner_col := 'created_by'; v_no_col := 'no';
      v_cols := array['reference', 'vendor_lines', 'bill_lines', 'ship_lines', 'buyer', 'ship_via', 'method', 'terms', 'fob', 'scope', 'comments', 'discount', 'vat_rate'];
      v_icols := array['description', 'sn', 'remarks', 'unit_price'];
    when 'rn' then v_tbl := 'receiving_notices'; v_itbl := 'rn_items'; v_fk := 'rn_id'; v_owner_col := 'received_by'; v_no_col := 'no';
      v_cols := array['supplier', 'your_ref', 'your_ref_date', 'our_ref', 'our_ref_date', 'nonconformity', 'suggestion', 'others_note'];
      v_icols := array['description', 'sn', 'batch_lot', 'condition', 'shelf_life', 'expiry_date'];
    when 'do' then v_tbl := 'delivery_orders'; v_itbl := 'do_items'; v_fk := 'do_id'; v_owner_col := 'shipped_by'; v_no_col := 'no';
      v_cols := array['deliver_to', 'your_ref', 'our_ref', 'comment', 'note', 'received_by_name'];
      v_icols := array['description', 'sn', 'remarks'];
    when 'pl' then v_tbl := 'pick_lists'; v_itbl := 'pick_list_items'; v_fk := 'pick_list_id'; v_owner_col := 'created_by'; v_no_col := 'no';
      v_cols := array['name', 'wo', 'take_at', 'return_at', 'received_by_name', 'on_duty_name', 'note'];
      v_icols := array['remarks'];
    when 'jo' then v_tbl := 'job_orders'; v_itbl := null; v_fk := null; v_owner_col := 'created_by'; v_no_col := 'jo_no';
      v_cols := array['cust_ro', 'amendment', 'part_description', 'pn', 'sn', 'qty_text', 'main_work', 'additional_work', 'wo', 'location_code'];
      v_icols := array[]::text[];
    else perform public._fail('Dokumen tidak dapat dikoreksi.');
  end case;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan koreksi wajib diisi.'); end if;

  execute format('select %I, %I from public.%I where id = $1 for update', v_owner_col, v_no_col, v_tbl) into v_owner, v_no using p_id;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  if v_owner is distinct from me.id and me.role <> 'maintenance_manager' then
    perform public._fail(format('Koreksi %s hanya dapat dilakukan oleh pembuat dokumen.', v_no));
  end if;

  -- header
  ks := array(select jsonb_object_keys(h));
  foreach k in array ks loop
    if not (k = any (v_cols)) then perform public._fail(format('Isian %s tidak dapat dikoreksi di sini.', k)); end if;
  end loop;
  if array_length(ks, 1) > 0 then
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_tbl) into v_before using p_id;
    execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2) r) where t.id = $1',
      v_tbl, array_to_string(array(select format('%I', c) from unnest(ks) c), ', '), array_to_string(array(select format('r.%I', c) from unnest(ks) c), ', '), v_tbl)
      using p_id, h;
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_tbl) into v_after using p_id;
    foreach k in array ks loop
      if (v_before -> k) is distinct from (v_after -> k) then
        changes := changes || jsonb_build_array(jsonb_build_object('field', k, 'from', v_before -> k, 'to', v_after -> k));
      end if;
    end loop;
  end if;

  -- item
  for x in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    if v_itbl is null then perform public._fail('Dokumen ini tidak memiliki item.'); end if;
    ks := array(select jsonb_object_keys(x - 'id'));
    foreach k in array ks loop
      if not (k = any (v_icols)) then perform public._fail(format('Isian item %s tidak dapat dikoreksi di sini.', k)); end if;
    end loop;
    execute format('select to_jsonb(t) from public.%I t where id = $1 and %I = $2', v_itbl, v_fk) into v_before using (x ->> 'id')::uuid, p_id;
    if v_before is null then perform public._fail('Item tidak ditemukan pada dokumen ini.'); end if;
    continue when coalesce(array_length(ks, 1), 0) = 0;
    execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2) r) where t.id = $1',
      v_itbl, array_to_string(array(select format('%I', c) from unnest(ks) c), ', '), array_to_string(array(select format('r.%I', c) from unnest(ks) c), ', '), v_itbl)
      using (x ->> 'id')::uuid, x - 'id';
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_itbl) into v_after using (x ->> 'id')::uuid;
    v_item_label := coalesce(v_after ->> 'line_no', '') || '. ' || coalesce(v_after ->> 'pn', '');
    foreach k in array ks loop
      if (v_before -> k) is distinct from (v_after -> k) then
        changes := changes || jsonb_build_array(jsonb_build_object('item', v_item_label, 'field', k, 'from', v_before -> k, 'to', v_after -> k));
      end if;
    end loop;
    -- RN: identitas barang ikut dikoreksi pada lot stok yang berasal dari item ini
    if p_doc = 'rn' and ks && array['sn', 'batch_lot', 'condition', 'expiry_date'] then
      update public.stock_lots set sn = (v_after ->> 'sn'), batch_lot = (v_after ->> 'batch_lot'),
        condition = coalesce(nullif(v_after ->> 'condition', ''), condition), expiry_date = (v_after ->> 'expiry_date')::date, updated_at = now()
      where rn_item_id = (x ->> 'id')::uuid;
    end if;
  end loop;

  if jsonb_array_length(changes) = 0 then perform public._fail('Tidak ada perubahan untuk dikoreksi.'); end if;
  perform public._audit('Koreksi', p_doc, p_id, v_no, null, null, btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', changes));
end $$;
revoke all on function public.doc_correct(text, uuid, jsonb, text) from public, anon;
grant execute on function public.doc_correct(text, uuid, jsonb, text) to authenticated;
