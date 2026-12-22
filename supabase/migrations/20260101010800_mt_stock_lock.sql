-- 0108 (Firman, 22 Des): dua pengguna meminta item yang sama lewat MT tidak boleh bentrok.
--   1. Setelah stock check, qty MT dikunci dan Available di Inventory Stock langsung berkurang. Stok fisik (lot / Stock Ledger) tetap dipotong saat Pick List / DO.
--      Available = stok fisik eligible − dikunci MT − cadangan RQ/SQ (rumus stok bebas 0073/0074, sama dengan dasar Qty Balance di cetak MT).
--   2. Pick List / DO lain yang mengambil stok terkunci DITOLAK (tidak ada pinjam); MT pengunci harus dibatalkan / ditutup dulu.
--   3. MT Approved dapat dibatalkan pemohon atau MM selama belum ada Pick List dan belum ada PO aktif. Batal / tolak / tutup = kunci lepas otomatis
--      (kunci dihitung dari MT yang berstatus Pending Approval / Approved, tidak disimpan terpisah, sehingga tidak bisa tertinggal).

-- ------------------------------------------------------------------ stok terikat per PN + UOM (rincian dari rumus _stock_free)
create or replace function public._stock_commit()
returns table (part_number_id uuid, uom text, locked_mt numeric, reserved numeric)
language sql stable security definer set search_path = public as $$
  with prom as (
    select i.part_number_id as pn, i.uom as u, public._quotation_of_mt(m.id) as q, sum(public._mt_item_promise(i)) as p
    from public.mt_items i join public.material_tickets m on m.id = i.mt_id
    where i.part_number_id is not null and m.stage in ('Pending Approval', 'Approved')
    group by 1, 2, 3),
  res as (
    select r.part_number_id as pn, r.uom as u, r.quotation_id as q, r.qty as r from public.stock_reservations r
    where r.qty > 0 and public._reservation_active(r.quotation_id)),
  per as (
    select coalesce(prom.pn, res.pn) as pn, coalesce(prom.u, res.u) as u, coalesce(prom.p, 0) as p, greatest(0, coalesce(res.r, 0) - coalesce(prom.p, 0)) as r
    from prom full join res on res.pn = prom.pn and res.u = prom.u and res.q = prom.q)
  select per.pn, per.u, sum(per.p), sum(per.r) from per
  where public.can_read_doc('stock') group by 1, 2 having sum(per.p) + sum(per.r) > 0
$$;
revoke all on function public._stock_commit() from public, anon;
grant execute on function public._stock_commit() to authenticated;   -- dipakai view security_invoker di bawah

-- ------------------------------------------------------------------ Inventory Stock: qty_available = sisa setelah kunci MT & cadangan; kolom baru di akhir
create or replace view public.v_stock_summary with (security_invoker = true) as
with com as materialized (select * from public._stock_commit()
), lot as (
  select part_number_id, uom,
    sum(qty) filter (where status = 'Available' and (expiry_date is null or expiry_date >= current_date)) as av,
    sum(qty) filter (where status = 'Available' and expiry_date < current_date) as ex,
    sum(qty) filter (where status = 'Hold') as hd,
    count(*) filter (where qty > 0) as lots,
    count(*) as n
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
  coalesce(l.av, 0) as qty_onhand, coalesce(l.locked_mt, 0) as qty_locked_mt, coalesce(l.reserved, 0) as qty_reserved
from k join public.part_numbers p on p.id = k.part_number_id
left join net l on l.part_number_id = k.part_number_id and l.uom = k.uom;

-- MT yang sedang mengunci stok suatu PN (Detail stok)
create or replace function public.stock_mt_locks(p_pn uuid)
returns table (mt_id uuid, mt_no text, stage text, uom text, qty numeric, requested_by_name text, checked_at timestamptz, jo_no text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('stock') then perform public._fail('Akses ditolak.'); end if;
  return query
  select m.id, m.no, m.stage::text, i.uom, sum(public._mt_item_promise(i)), m.requested_by_name, m.checked_at, j.jo_no
  from public.mt_items i join public.material_tickets m on m.id = i.mt_id left join public.job_orders j on j.id = m.jo_id
  where i.part_number_id = p_pn and m.stage in ('Pending Approval', 'Approved')
  group by m.id, i.uom, j.jo_no having sum(public._mt_item_promise(i)) > 0
  order by m.checked_at nulls last, m.no;
end $$;

-- Stok bebas satu PN + UOM untuk form Buat MT (hanya angka); p_quotation = RQ/SQ rujukan, cadangannya sendiri dihitung bebas
create or replace function public.stock_free(p_pn uuid, p_uom text, p_quotation uuid default null) returns numeric
language sql stable security definer set search_path = public as $$ select greatest(0, public._stock_free(p_pn, p_uom, p_quotation, null)) $$;

-- Qty yang dikunci MT lain untuk PN + UOM
create or replace function public._mt_locked_other(p_pn uuid, p_uom text, p_mt uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(public._mt_item_promise(i)), 0) from public.mt_items i join public.material_tickets m on m.id = i.mt_id
  where i.part_number_id = p_pn and i.uom = public._uom_norm(p_uom) and m.stage in ('Pending Approval', 'Approved') and m.id is distinct from p_mt
$$;

-- Batas pengeluaran Pick List per PN + UOM untuk MT: kunci sendiri, atau sisa stok fisik di luar kunci MT lain
create or replace function public.mt_stock_issue(p_mt uuid)
returns table (part_number_id uuid, uom text, onhand numeric, max_issue numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('mt') then perform public._fail('Akses ditolak.'); end if;
  return query
  select d.pn, d.u, d.av, least(d.av, greatest(d.own, d.av - public._mt_locked_other(d.pn, d.u, p_mt)))
  from (select i.part_number_id as pn, i.uom as u, public.stock_available(i.part_number_id, i.uom) as av, sum(public._mt_item_promise(i)) as own
        from public.mt_items i where i.mt_id = p_mt and i.part_number_id is not null group by 1, 2) d;
end $$;

revoke all on function public.stock_mt_locks(uuid), public.stock_free(uuid, text, uuid), public.mt_stock_issue(uuid) from public, anon;
revoke all on function public._mt_locked_other(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.stock_mt_locks(uuid), public.stock_free(uuid, text, uuid), public.mt_stock_issue(uuid) to authenticated;

-- ------------------------------------------------------------------ pengeluaran tidak boleh mengambil stok yang dikunci MT lain
-- Diperiksa per mutasi stok, jadi berlaku untuk semua jalur: Pick List MT, Pick List RN RO, dan DO ke vendor.
-- MT selalu boleh mengeluarkan qty yang dikuncinya sendiri; hanya kelebihannya yang dibandingkan dengan kunci MT lain. Koreksi stok (ADJUST) tidak dibatasi.
create or replace function public._mt_lock_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_uom text; v_exp date; v_qty numeric; v_own numeric; v_line numeric; v_after numeric; v_lock numeric; v_short numeric; v_mts text;
begin
  select uom, expiry_date into v_uom, v_exp from public.stock_lots where id = new.lot_id;
  if v_exp is not null and v_exp < current_date then return null; end if;   -- lot kedaluwarsa tidak termasuk stok yang dapat dikunci
  perform public._lock_pns(array[new.part_number_id]);   -- antre dengan stock check MT / approval SQ untuk PN yang sama
  v_lock := public._mt_locked_other(new.part_number_id, v_uom, new.mt_id);
  if v_lock <= 0 then return null; end if;
  v_qty := -new.qty;
  if new.mt_id is not null then
    -- qty_issued baru bertambah setelah baris Pick List selesai: kurangi mutasi baris yang sama yang sudah tercatat
    select coalesce(sum(public._mt_item_promise(i)), 0) into v_own from public.mt_items i where i.mt_id = new.mt_id and i.part_number_id = new.part_number_id and i.uom = v_uom;
    select coalesce(-sum(s.qty), 0) into v_line from public.stock_ledger s
    where s.doc_type = new.doc_type and s.doc_id = new.doc_id and s.doc_line_id = new.doc_line_id and s.id <> new.id;
    v_qty := greatest(0, v_qty - greatest(0, v_own - v_line));
  end if;
  if v_qty <= 0 then return null; end if;
  v_after := public.stock_available(new.part_number_id, v_uom);
  v_short := least(v_qty, greatest(0, v_lock - v_after) - greatest(0, v_lock - (v_after - new.qty)));
  if v_short > 0 then
    select string_agg(distinct m.no, ', ' order by m.no) into v_mts from public.mt_items i join public.material_tickets m on m.id = i.mt_id
    where i.part_number_id = new.part_number_id and i.uom = v_uom and m.stage in ('Pending Approval', 'Approved') and m.id is distinct from new.mt_id and public._mt_item_promise(i) > 0;
    perform public._fail(format('Stok %s sebanyak %s sudah dikunci untuk MT lain (%s) sejak stock check. Kurangi qty, atau batalkan / tutup MT tersebut dulu.',
      (select pn from public.part_numbers where id = new.part_number_id) || ' (' || v_uom || ')', public._q(v_short), v_mts));
  end if;
  return null;
end $$;
revoke all on function public._mt_lock_trg() from public, anon, authenticated;
drop trigger if exists stock_ledger_mt_lock on public.stock_ledger;
create trigger stock_ledger_mt_lock after insert on public.stock_ledger
  for each row when (new.movement in ('ISSUE', 'DELIVERY') and new.qty < 0) execute function public._mt_lock_trg();

-- Kunci semua PN dokumen sekaligus, berurutan, sebelum lot diambil: dua proses bersamaan antre dan tidak saling menunggu (deadlock).
create or replace function public._issue_lock_pns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'pick_lists' then
    if new.mt_id is not null then perform public._lock_pns(array(select distinct part_number_id from public.mt_items where mt_id = new.mt_id and part_number_id is not null));
    elsif new.rn_id is not null then perform public._lock_pns(array(select distinct part_number_id from public.rn_items where rn_id = new.rn_id and part_number_id is not null)); end if;
  elsif new.ro_id is not null then
    perform public._lock_pns(array(select distinct part_number_id from public.ro_items where ro_id = new.ro_id and part_number_id is not null));
  end if;
  return null;
end $$;
revoke all on function public._issue_lock_pns() from public, anon, authenticated;
drop trigger if exists pick_lists_lock_pns on public.pick_lists;
create trigger pick_lists_lock_pns after insert on public.pick_lists for each row when (new.kind = 'ISSUE') execute function public._issue_lock_pns();
drop trigger if exists delivery_orders_lock_pns on public.delivery_orders;
create trigger delivery_orders_lock_pns after insert on public.delivery_orders for each row execute function public._issue_lock_pns();

-- ------------------------------------------------------------------ PN / UOM item diganti sesudah stock check: hasil check lama tidak berlaku
-- (sebelumnya ganti UOM saja membawa qty hasil check UOM lama, sehingga MT mengunci stok yang tidak pernah dicek)
create or replace function public._mt_item_recheck() returns trigger language plpgsql set search_path = public as $$
begin
  if new.qty_available is not null then new.qty_available := 0; end if;
  new.qty_stock := null;
  return new;
end $$;
drop trigger if exists mt_items_recheck on public.mt_items;
create trigger mt_items_recheck before update on public.mt_items for each row
  when (old.qty_available is not null and (new.part_number_id is distinct from old.part_number_id or new.uom is distinct from old.uom)) execute function public._mt_item_recheck();

-- ------------------------------------------------------------------ batal MT (dari 20260101005300): + MM, + MT Approved yang belum dipakai
create or replace function public.mt_cancel(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require(variadic enum_range(null::public.app_role)); m public.material_tickets; v_rel jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.requested_by <> me.id and me.role <> 'maintenance_manager' then perform public._fail('Hanya pemohon atau Maintenance Manager yang dapat membatalkan MT.'); end if;
  if m.stage not in ('Submitted', 'Pending Approval', 'Approved') then perform public._fail(format('MT berstatus %s tidak dapat dibatalkan.', m.stage)); end if;
  perform 1 from public.mt_items where mt_id = m.id order by id for update;   -- antre dengan pembuatan PO / RO dari item MT ini
  if exists (select 1 from public.pick_lists where mt_id = m.id) then
    perform public._fail('MT tidak dapat dibatalkan karena materialnya sudah dikeluarkan lewat Pick List. Gunakan Tutup MT; sisa qty yang belum keluar otomatis bebas.');
  end if;
  if exists (select 1 from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.mt_id = m.id and o.status <> 'Cancelled') then
    perform public._fail('MT tidak dapat dibatalkan karena sudah dibuatkan PO. Batalkan PO-nya dulu.');
  end if;
  if exists (select 1 from public.ro_items r join public.mt_items i on i.id = r.mt_item_id where i.mt_id = m.id) then
    perform public._fail('MT tidak dapat dibatalkan karena sudah dibuatkan RO.');
  end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  if m.stage in ('Pending Approval', 'Approved') then
    select jsonb_agg(jsonb_build_object('pn', i.pn, 'uom', i.uom, 'qty', public._mt_item_promise(i)) order by i.line_no) into v_rel
    from public.mt_items i where i.mt_id = m.id and public._mt_item_promise(i) > 0;
  end if;
  update public.material_tickets set stage = 'Cancelled', approval_note = p_note, edit_open = false, updated_at = now() where id = m.id;
  perform public._audit('Cancel', 'mt', m.id, m.no, m.stage::text, 'Cancelled', null, jsonb_strip_nulls(jsonb_build_object('note', p_note, 'stock_released', v_rel)));
end $$;
