-- 0073 · Komitmen stok SQ & stok bebas (keputusan Firman, 15 Des 2026)
-- Masalah: SQ yang dikirim/di-approve tidak mengikat stok, dan stock check MT melihat seluruh stok Available,
-- sehingga beberapa SQ/MT (3–5 pengguna bersamaan) bisa menjanjikan stok fisik yang sama; benturan baru ketahuan saat Pick List / DO.
-- Keputusan:
--  (1) Stok dicadangkan saat SQ Approved (customer setuju). Saat Kirim ke customer hanya peringatan (lihat quotation_stock).
--  (2) Stok bebas kurang → dicadangkan sebagian, kekurangan ditandai "perlu PO" (tidak menolak approval).
--  (3) Stock check MT memakai STOK BEBAS = Available − cadangan project lain − qty yang sudah dijanjikan ke MT lain
--      (belum dikeluarkan). Cadangan project MT itu sendiri tetap boleh dipakai. (Mengganti keputusan KONFIRMASI item 6:
--      "Stock check MT tetap menampilkan seluruh stok Available".)
--  (4) Cadangan RQ/SQ yang belum Approved otomatis tidak berlaku setelah Valid Until lewat (dihitung saat dicek, tanpa job).
-- Konkurensi: setiap proses yang membaca stok bebas lalu mengikatnya mengunci baris PN (FOR NO KEY UPDATE, urut id)
-- sehingga approval SQ / stock check MT untuk PN yang sama berjalan antre, tidak saling menimpa.

-- ------------------------------------------------------------------ (4) masa berlaku cadangan
create or replace function public._reservation_active(p_q uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.quotations q where q.id = p_q and q.status not in ('Rejected', 'Cancelled') and q.closed_at is null
    and (q.status = 'Approved' or q.valid_until is null or q.valid_until >= current_date))
$$;
revoke all on function public._reservation_active(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ kunci PN (antrean per PN untuk proses bersamaan)
create or replace function public._lock_pns(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  for x in select id from public.part_numbers where id = any(coalesce(p_ids, '{}')) order by id for no key update loop null; end loop;
end $$;
revoke all on function public._lock_pns(uuid[]) from public, anon, authenticated;

-- ------------------------------------------------------------------ janji stok MT (sudah stock check, belum dikeluarkan)
-- Per item MT berstatus Pending Approval / Approved: min(qty request, qty tersedia saat check + qty PO yang sudah diterima) − qty dikeluarkan.
create or replace function public._mt_item_promise(i public.mt_items) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(0, least(i.qty_request, coalesce(i.qty_available, 0)
    + coalesce((select sum(pi.qty_received) from public.po_items pi join public.purchase_orders o on o.id = pi.po_id
                where pi.mt_item_id = i.id and o.status <> 'Cancelled'), 0)) - i.qty_issued)
$$;
revoke all on function public._mt_item_promise(public.mt_items) from public, anon, authenticated;

-- ------------------------------------------------------------------ stok bebas
-- p_q  : RQ/SQ peminta (cadangannya sendiri tidak dikurangkan; janji MT lain di project yang sama tetap dikurangkan)
-- p_mt : MT yang sedang dicek (janjinya sendiri tidak dikurangkan)
-- Per project: max(cadangan, janji MT) agar barang yang dicadangkan untuk project dan dijanjikan ke MT project tsb tidak terhitung dua kali.
create or replace function public._stock_free(p_pn uuid, p_q uuid default null, p_mt uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  with prom as (
    select public._quotation_of_mt(m.id) as q, sum(public._mt_item_promise(i)) as p
    from public.mt_items i join public.material_tickets m on m.id = i.mt_id
    where i.part_number_id = p_pn and m.stage in ('Pending Approval', 'Approved') and m.id is distinct from p_mt
    group by 1),
  res as (
    select r.quotation_id as q, r.qty as r from public.stock_reservations r
    where r.part_number_id = p_pn and r.qty > 0 and public._reservation_active(r.quotation_id)),
  per as (
    select coalesce(prom.q, res.q) as q, coalesce(res.r, 0) as r, coalesce(prom.p, 0) as p
    from prom full join res on res.q = prom.q)
  select public.stock_available(p_pn)
    - coalesce((select sum(case when per.q is null then per.p when per.q = p_q then per.p else greatest(per.r, per.p) end) from per), 0)
$$;
revoke all on function public._stock_free(uuid, uuid, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ (1)(2) cadangan otomatis saat SQ Approved
create or replace function public._sq_reserve(p_q uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q public.quotations; x record; cur numeric; free numeric; tgt numeric; v_res jsonb := '[]'::jsonb;
begin
  select * into q from public.quotations where id = p_q;
  if q.id is null or q.type <> 'SQ' then return; end if;
  perform public._lock_pns(array(select distinct part_number_id from public.quotation_items where quotation_id = q.id and part_number_id is not null));
  for x in select i.part_number_id, p.pn, sum(i.qty) as want from public.quotation_items i join public.part_numbers p on p.id = i.part_number_id
           where i.quotation_id = q.id group by i.part_number_id, p.pn order by i.part_number_id loop
    select coalesce(max(qty), 0) into cur from public.stock_reservations where part_number_id = x.part_number_id and quotation_id = q.id;
    free := greatest(0, public._stock_free(x.part_number_id, q.id, null));
    tgt := greatest(cur, least(x.want, free));
    if tgt > cur then
      insert into public.stock_reservations (part_number_id, quotation_id, qty, note) values (x.part_number_id, q.id, tgt, 'Otomatis: SQ Approved')
      on conflict (part_number_id, quotation_id) do update set qty = excluded.qty, note = excluded.note, updated_at = now();
    end if;
    v_res := v_res || jsonb_build_object('pn', x.pn, 'qty', x.want, 'reserved', tgt, 'shortage', greatest(0, x.want - tgt));
  end loop;
  if jsonb_array_length(v_res) > 0 then
    perform public._audit('Cadangan Stok', 'quotation', q.id, q.no, null, 'Approved',
      coalesce((select string_agg((e ->> 'pn') || ' kurang ' || (e ->> 'shortage'), ', ') from jsonb_array_elements(v_res) e where (e ->> 'shortage')::numeric > 0), 'Stok cukup'),
      jsonb_build_object('items', v_res));
  end if;
end $$;
revoke all on function public._sq_reserve(uuid) from public, anon, authenticated;

create or replace function public._sq_reserve_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'SQ' and new.status = 'Approved' and old.status is distinct from 'Approved' then perform public._sq_reserve(new.id); end if;
  return null;
end $$;
drop trigger if exists quotations_sq_reserve on public.quotations;
create trigger quotations_sq_reserve after update of status on public.quotations for each row execute function public._sq_reserve_trg();

-- ------------------------------------------------------------------ ketersediaan stok per item RQ/SQ (panel Sales; peringatan saat Kirim ke customer)
create or replace function public.quotation_stock(p_id uuid)
returns table (part_number_id uuid, pn text, uom text, qty numeric, available numeric, free numeric, reserved numeric, shortage numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('quotation') then perform public._fail('Akses ditolak: Quotation.'); end if;
  return query
  select x.part_number_id, x.pn, x.uom, x.want, public.stock_available(x.part_number_id),
    greatest(0, public._stock_free(x.part_number_id, p_id, null)),
    coalesce(r.qty, 0)::numeric,
    greatest(0, x.want - case when q.status = 'Approved' then coalesce(r.qty, 0) else greatest(0, public._stock_free(x.part_number_id, p_id, null)) end)
  from (select i.part_number_id, p.pn, p.uom, sum(i.qty) as want from public.quotation_items i join public.part_numbers p on p.id = i.part_number_id
        where i.quotation_id = p_id group by i.part_number_id, p.pn, p.uom) x
  join public.quotations q on q.id = p_id
  left join public.stock_reservations r on r.part_number_id = x.part_number_id and r.quotation_id = p_id and public._reservation_active(p_id)
  order by x.pn;
end $$;
revoke all on function public.quotation_stock(uuid) from public, anon;
grant execute on function public.quotation_stock(uuid) to authenticated;

-- ------------------------------------------------------------------ (3) stock check MT memakai stok bebas
create or replace function public.mt_stock_free(p_mt uuid)
returns table (part_number_id uuid, available numeric, free numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.can_read_doc('mt') or public.can_read_doc('stock')) then perform public._fail('Akses ditolak: Material Ticket.'); end if;
  return query
  select d.part_number_id, public.stock_available(d.part_number_id), greatest(0, public._stock_free(d.part_number_id, public._quotation_of_mt(p_mt), p_mt))
  from (select distinct i.part_number_id from public.mt_items i where i.mt_id = p_mt and i.part_number_id is not null) d;
end $$;
revoke all on function public.mt_stock_free(uuid) from public, anon;
grant execute on function public.mt_stock_free(uuid) to authenticated;

-- mt_stock_check: dari 20260101002400; stok sistem = stok bebas (bukan seluruh Available) + kunci PN.
create or replace function public.mt_stock_check(p_id uuid, p_lines jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric; v_q uuid;
  used jsonb := '{}'::jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Submitted' then perform public._fail(format('Stock check hanya untuk MT berstatus Submitted (saat ini %s).', m.stage)); end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Pending') then
    perform public._fail(format('MT %s masih berisi PN baru yang menunggu verifikasi Engineering (PENDING).', m.no));
  end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Rejected') then
    perform public._fail(format('MT %s berisi PN baru yang ditolak Engineering. Pemohon perlu membatalkan dan membuat MT baru.', m.no));
  end if;
  v_q := public._quotation_of_mt(m.id);
  perform public._lock_pns(array(select distinct part_number_id from public.mt_items where mt_id = m.id and part_number_id is not null));
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    sys := public._stock_free(i.part_number_id, v_q, m.id) - coalesce((used ->> i.part_number_id::text)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then
      perform public._fail(format('%s: qty tersedia (%s) melebihi stok bebas sistem (%s). Stok lainnya sudah dicadangkan untuk RQ/SQ lain atau dijanjikan ke MT lain; muat ulang stock check.', i.pn, public._q(v), public._q(greatest(sys, 0))));
    end if;
    used := used || jsonb_build_object(i.part_number_id::text, coalesce((used ->> i.part_number_id::text)::numeric, 0) + v);
    update public.mt_items set qty_available = v where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $$;

-- ------------------------------------------------------------------ trigger cadangan ledger: dari 20260101006500; cadangan project lain memakai _reservation_active (ikut masa berlaku).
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
    where r.part_number_id = new.part_number_id and r.qty > 0 and r.quotation_id is distinct from v_q and public._reservation_active(q.id);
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
