-- 0120 (Firman, 24 Des): barang RO (Temporary Stock, 0119) tetap dicatat di Stock Ledger dan Audit Trail, hanya untuk laporan.
--   DO ke vendor (RO)  : movement TEMPORARY STOCK, qty minus (keluar ke vendor)
--   RN RO Accepted     : movement TEMPORARY STOCK, qty plus (kembali dari vendor)
--   Baris ini tidak punya lot, jadi tidak pernah menambah / mengurangi Inventory Stock dan tidak ikut rekonsiliasi.
--   RO lama yang stoknya sudah dipotong DO tetap tercatat RECEIPT saat RN; hanya selisihnya yang dicatat sebagai TEMPORARY STOCK.
--   DO / RN RO yang terbit sebelum migrasi ini tidak dicatat susulan.
alter type public.movement_type add value if not exists 'TEMPORARY STOCK';

alter table public.stock_ledger
  alter column lot_id drop not null,
  alter column lot_status_after drop not null,
  alter column lot_qty_after drop not null,
  alter column part_number_id drop not null,                  -- item RO boleh memakai PN yang belum ada di Master
  add column if not exists pn text,                           -- pn & uom hanya diisi untuk TEMPORARY STOCK (tidak ada lot)
  add column if not exists uom text;
-- Dibandingkan sebagai teks: nilai enum baru belum boleh dipakai di transaksi yang sama.
alter table public.stock_ledger drop constraint if exists stock_ledger_temp_chk;
alter table public.stock_ledger add constraint stock_ledger_temp_chk check (
  case when movement::text = 'TEMPORARY STOCK'
    then lot_id is null and lot_status_after is null and lot_qty_after is null and pn is not null and uom is not null
    else lot_id is not null and lot_status_after is not null and lot_qty_after is not null and part_number_id is not null end);

create or replace function public._temp_stock_log(p_pn_id uuid, p_pn text, p_sn text, p_uom text, p_qty numeric, p_doc_type text, p_doc_id uuid, p_doc_no text,
  p_line uuid, p_line_no integer, p_mt uuid, p_ro_no text, p_note text, p_by uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.stock_ledger (part_number_id, pn, uom, movement, qty, doc_type, doc_id, doc_no, doc_line_id, jo_id, mt_id, note, created_by)
  values (p_pn_id, p_pn, p_uom, 'TEMPORARY STOCK', p_qty, p_doc_type, p_doc_id, p_doc_no, p_line,
    (select jo_id from public.material_tickets where id = p_mt), p_mt,
    p_note || ' (' || p_ro_no || ')' || case when btrim(coalesce(p_sn, '')) <> '' then ' SN ' || btrim(p_sn) else '' end, coalesce(auth.uid(), p_by));
  perform public._audit('Temporary Stock', p_doc_type, p_doc_id, p_doc_no, null, null, p_ro_no,
    jsonb_build_object('line', p_line_no, 'pn', p_pn, 'sn', coalesce(p_sn, ''), 'qty', p_qty, 'uom', p_uom, 'stock_changed', false));
end $$;
revoke all on function public._temp_stock_log(uuid, text, text, text, numeric, text, uuid, text, uuid, integer, uuid, text, text, uuid) from public, anon, authenticated;

create or replace function public._do_item_temp_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare d public.delivery_orders; r public.repair_orders;
begin
  select * into d from public.delivery_orders where id = new.do_id;
  if d.ro_id is null then return null; end if;
  select * into r from public.repair_orders where id = d.ro_id;
  perform public._temp_stock_log(new.part_number_id, new.pn, new.sn, new.uom, -new.qty, 'do', d.id, d.no, new.id, new.line_no, r.mt_id, r.no, 'Dikirim ke vendor', d.shipped_by);
  return null;
end $$;
revoke all on function public._do_item_temp_stock() from public, anon, authenticated;
drop trigger if exists do_items_temp_stock on public.do_items;
create trigger do_items_temp_stock after insert on public.do_items for each row execute function public._do_item_temp_stock();

create or replace function public._rn_item_temp_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare n public.receiving_notices; ri public.ro_items; r public.repair_orders; q numeric;
begin
  select * into n from public.receiving_notices where id = new.rn_id;
  if n.source <> 'RO' then return null; end if;
  select * into ri from public.ro_items where id = new.ro_item_id;
  select * into r from public.repair_orders where id = ri.ro_id;
  -- bagian yang benar-benar kembali ke stok (RO lama) sudah tercatat sebagai RECEIPT
  q := new.qty - coalesce((select sum(g.qty) from public.stock_ledger g where g.doc_type = 'rn' and g.doc_line_id = new.id and g.movement = 'RECEIPT'), 0);
  if q > 0 then
    perform public._temp_stock_log(new.part_number_id, new.pn, new.sn, new.uom, q, 'rn', n.id, n.no, new.id, new.line_no, coalesce(ri.mt_id, r.mt_id), r.no, 'Kembali dari vendor', new.inspected_by);
  end if;
  return null;
end $$;
revoke all on function public._rn_item_temp_stock() from public, anon, authenticated;
drop trigger if exists rn_items_temp_stock on public.rn_items;
create trigger rn_items_temp_stock after update of inspection_status on public.rn_items for each row
  when (new.inspection_status = 'Accepted' and old.inspection_status is distinct from new.inspection_status and new.ro_item_id is not null)
  execute function public._rn_item_temp_stock();
