-- 0113 (Firman, 22 Des): HAPUS PERMANEN data RQ/SQ lama beserta tautannya.
-- TIDAK DAPAT DIKEMBALIKAN. Buat backup database dulu, lalu jalankan setelah 0112.
--   Dihapus : seluruh quotation (item, revisi, penerusan PPIC), catatan lampiran quotation, pengajuan PN dari quotation yang masih Open,
--             cadangan & pinjaman stok, dan kolom tautan RQ/SQ di MT, JO, PO, RO, DO, US Component.
--   Tetap   : MT, JO, PO, RO, DO, US Component, stok, Master PN/Customer, audit trail, dan urutan nomor RQ/SQ.
-- Bila dijalankan lagi, file ini tidak menghapus apa pun (RQ/SQ baru aman): penandanya kolom material_tickets.quotation_id.
do $$
declare v_open uuid[];
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'material_tickets' and column_name = 'quotation_id') then
    raise notice '0113 sudah pernah dijalankan; tidak ada data yang dihapus.';
    return;
  end if;

  -- tautan
  alter table public.material_tickets drop column quotation_id, drop column sq_id;
  alter table public.job_orders drop column quotation_id, drop column forward_id;
  alter table public.purchase_orders drop column sq_id;
  alter table public.repair_orders drop column rq_id;
  alter table public.delivery_orders drop column quotation_id;
  alter table public.us_components drop column quotation_id;
  drop table public.stock_reservations, public.stock_borrows, public.quotation_forwards;

  -- pengajuan PN: yang sudah diproses atau dipakai MT/RN tetap ada (tanpa tautan); yang masih Open dan hanya milik quotation dihapus
  alter table public.pn_requests drop constraint if exists pn_requests_source_ref;
  update public.pn_requests r set source = 'mt' where r.source = 'quotation' and r.status = 'Open' and exists (select 1 from public.mt_items i where i.pn_request_id = r.id);
  update public.pn_requests r set source = 'rn' where r.source = 'quotation' and r.status = 'Open' and exists (select 1 from public.rn_items i where i.pn_request_id = r.id);
  select coalesce(array_agg(r.id), '{}') into v_open from public.pn_requests r where r.source = 'quotation' and r.status = 'Open';
  update public.quotation_items set pn_request_id = null where pn_request_id is not null;
  update public.pn_requests set quotation_id = null, quotation_item_id = null where quotation_id is not null or quotation_item_id is not null;
  delete from public.pn_requests where id = any (v_open);

  delete from public.attachments where doc_type = 'quotation';
  delete from public.quotations;

  -- pengajuan lama yang sudah diproses kini tanpa tautan; pengajuan Open dari quotation tetap wajib punya rujukan
  alter table public.pn_requests add constraint pn_requests_source_ref check (source <> 'quotation' or status <> 'Open' or quotation_id is not null);
end $$;
