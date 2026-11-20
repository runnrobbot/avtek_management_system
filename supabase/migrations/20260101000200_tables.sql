-- Tabel transaksi. Semua dokumen menyimpan snapshot PN/description/customer agar perubahan master data
-- tidak mengubah dokumen yang sudah terbit. Kuantitas memakai numeric(14,3) (UOM seperti LTR/CAN).

-- ============================================ SALES (RQ / SQ) ==================================================
create type public.quotation_type as enum ('RQ', 'SQ');
create type public.quotation_status as enum ('Draft', 'Submitted', 'Approved', 'Rejected', 'Cancelled');

create table public.quotations (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  type public.quotation_type not null,
  quote_date date not null default current_date,
  customer_id uuid not null references public.customers (id),
  customer_snapshot jsonb not null,
  civ_mil public.civ_mil not null,
  subject text not null check (btrim(subject) <> ''),
  shop public.shop_line,
  reference text not null default '',
  valid_until date,
  attention text not null default '',
  payment_terms text not null default '',
  prepared_by_name text not null default '',
  conditions text[] not null default '{}',
  tax_rate numeric(5, 2) not null default 0 check (tax_rate >= 0 and tax_rate <= 100),
  currency text not null default 'IDR' check (currency in ('IDR', 'USD')),
  status public.quotation_status not null default 'Draft',
  customer_approval_date date,
  customer_approval_ref text not null default '',
  status_note text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  check (type = 'SQ' or shop is not null),
  check (status <> 'Approved' or customer_approval_date is not null)
);
create index quotations_customer_idx on public.quotations (customer_id);

create table public.quotation_items (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid references public.part_numbers (id),   -- null = PN belum ada di Master (boleh pada tahap quotation)
  pn text not null check (btrim(pn) <> ''),
  description text not null check (btrim(description) <> ''),
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  unit_price numeric(18, 2) not null default 0 check (unit_price >= 0),
  tat text not null default '',
  note text not null default '',
  unique (quotation_id, line_no)
);

-- Pengajuan PN baru ke Engineering (Sales tidak boleh membuat Master PN).
create table public.pn_requests (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations (id),
  quotation_item_id uuid not null unique references public.quotation_items (id),
  pn text not null,
  description text not null,
  uom text not null default 'EA',
  status text not null default 'Open' check (status in ('Open', 'Registered', 'Rejected')),
  part_number_id uuid references public.part_numbers (id),
  request_note text not null default '',
  response_note text not null default '',
  requested_by uuid not null references public.profiles (id),
  requested_at timestamptz not null default now(),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  check (status <> 'Registered' or part_number_id is not null)
);

-- Penerusan quotation yang disetujui customer ke PPIC (konfirmasi / dikembalikan untuk input ulang).
create table public.quotation_forwards (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations (id),
  target_role public.app_role not null check (target_role in ('ppic_workshop', 'ppic_hangar')),
  status text not null default 'Pending' check (status in ('Pending', 'Accepted', 'Returned')),
  note text not null default '',
  response_note text not null default '',
  forwarded_by uuid not null references public.profiles (id),
  forwarded_at timestamptz not null default now(),
  responded_by uuid references public.profiles (id),
  responded_at timestamptz
);
create unique index quotation_forwards_one_pending on public.quotation_forwards (quotation_id) where status = 'Pending';

-- ============================================ US COMPONENT & JOB ORDER =========================================
create type public.us_status as enum ('At Store', 'At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage', 'At Vendor', 'Completed', 'Delivered');
create type public.svc_result as enum ('Not Assessed', 'SVC', 'U/S', 'RAI');

create table public.job_orders (
  id uuid primary key default gen_random_uuid(),
  jo_no text not null,
  jo_date date not null default current_date,
  ecd date not null,
  quotation_id uuid not null references public.quotations (id),
  forward_id uuid references public.quotation_forwards (id),
  us_component_id uuid,                                  -- FK ditambahkan setelah us_components dibuat
  customer_id uuid references public.customers (id),
  customer_name text not null,
  cust_ro text not null default '',
  amendment text not null default 'NIL',
  part_description text not null default '',
  pn text not null default '',
  sn text not null default '',
  qty_text text not null default '',
  main_work text not null check (btrim(main_work) <> ''),
  additional_work text not null default 'NIL',
  civ_mil public.civ_mil not null,
  shop public.shop_line not null,
  wo text not null default '',
  status text not null default 'Open' check (status in ('Open', 'Closed')),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create unique index job_orders_no_uq on public.job_orders (upper(btrim(jo_no)));

create table public.us_components (
  id uuid primary key default gen_random_uuid(),
  received_date date not null default current_date,
  rn_id uuid not null,                                   -- FK ditambahkan setelah receiving_notices dibuat
  rn_item_id uuid not null unique,
  customer_id uuid references public.customers (id),
  customer_name text not null,
  civ_mil public.civ_mil not null,
  description text not null,
  pn text not null,
  sn text not null default '',
  manufacturer text not null default '',
  reason text not null default '',
  docs_attached text[] not null default '{}',
  manual_ref text not null default '',
  capability text not null default 'Review' check (capability in ('Review', 'Capable', 'No Cap')),
  shop text not null default '',
  shop_line public.shop_line not null default 'Workshop',
  scope text not null default '',
  status public.us_status not null default 'At Store',
  svc public.svc_result not null default 'Not Assessed',
  svc_date date,
  svc_note text not null default '',
  release_docs_by uuid references public.profiles (id),
  release_docs_at timestamptz,
  release_auth_by uuid references public.profiles (id),
  release_auth_at timestamptz,
  mh_plan numeric(8, 2) not null default 0 check (mh_plan >= 0),
  mh_actual numeric(8, 2) not null default 0 check (mh_actual >= 0),
  production_stages jsonb not null default '{}'::jsonb,  -- {stage: {plan, actual}} sesuai kolom PRODUCTION MHRS rekap
  target_svc date,
  project_code text not null default '',
  customer_wo text not null default '',
  quotation_id uuid references public.quotations (id),
  jo_id uuid references public.job_orders (id),
  stage_note text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (release_auth_at is null or release_docs_at is not null),
  check (release_docs_at is null or svc = 'SVC')
);
alter table public.job_orders add constraint job_orders_us_fk foreign key (us_component_id) references public.us_components (id);
create unique index job_orders_one_per_component on public.job_orders (us_component_id) where us_component_id is not null;

-- ============================================ MATERIAL TICKET (AT-011) ==========================================
create type public.mt_source as enum ('SQ', 'RQ', 'PPIC_HANGAR', 'PRODUCTION', 'FLOATING');
create type public.mt_stage as enum ('Submitted', 'Pending Approval', 'Approved', 'Rejected', 'Closed', 'Cancelled');

create table public.material_tickets (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  mt_date date not null default current_date,
  source public.mt_source not null,
  unit_code text not null check (unit_code ~ '^[A-Z]{2,5}$'),
  quotation_id uuid references public.quotations (id),
  jo_id uuid references public.job_orders (id),
  priority text not null default 'Normal' check (priority in ('Normal', 'Urgent', 'AOG')),
  ecd date,
  header_pn text not null default '',
  header_sn text not null default '',
  note text not null default '',
  stage public.mt_stage not null default 'Submitted',
  requested_by uuid not null references public.profiles (id),
  requested_by_name text not null,
  checked_by uuid references public.profiles (id),
  checked_at timestamptz,
  approved_by uuid references public.profiles (id),
  approved_by_name text,
  approved_at timestamptz,
  approval_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source not in ('SQ', 'RQ') or quotation_id is not null)
);

create table public.mt_items (
  id uuid primary key default gen_random_uuid(),
  mt_id uuid not null references public.material_tickets (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid not null references public.part_numbers (id),
  pn text not null,
  description text not null,
  alt_pn text not null default '',
  sn text not null default '',
  uom text not null default 'EA',
  qty_request numeric(14, 3) not null check (qty_request > 0),
  qty_available numeric(14, 3) check (qty_available >= 0),         -- hasil stock check Store
  qty_issued numeric(14, 3) not null default 0 check (qty_issued >= 0),
  qty_returned numeric(14, 3) not null default 0 check (qty_returned >= 0),
  qty_ordered numeric(14, 3) not null default 0 check (qty_ordered >= 0),
  qty_received numeric(14, 3) not null default 0 check (qty_received >= 0),
  supplier text not null default '',
  remarks text not null default '',
  unique (mt_id, line_no),
  check (qty_issued <= qty_request),
  check (qty_returned <= qty_issued),
  check (qty_available is null or qty_available <= qty_request)
);

-- ============================================ PURCHASE ORDER (AT-069) ===========================================
create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  po_date date not null default current_date,
  reference text not null default '',
  vendor_name text not null check (btrim(vendor_name) <> ''),
  vendor_lines text[] not null default '{}',
  buyer text not null default '',
  ship_via text not null default '',
  method text not null default '',
  terms text not null default '',
  fob text not null default '',
  currency text not null default 'IDR' check (currency in ('IDR', 'USD', 'EUR', 'SGD')),
  comments text not null default '',
  internal_ref text not null default '',
  other_amount numeric(18, 2) not null default 0 check (other_amount >= 0),
  vat_rate numeric(5, 2) not null default 0 check (vat_rate >= 0 and vat_rate <= 100),
  internal_note text not null default '',
  status text not null default 'Issued' check (status in ('Issued', 'Partially Received', 'Received', 'Cancelled')),
  cancel_reason text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.po_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid not null references public.part_numbers (id),
  pn text not null,
  description text not null,
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  condition text not null default 'NEW',
  lead_time text not null default '',
  unit_price numeric(18, 2) not null default 0 check (unit_price >= 0),
  qty_received numeric(14, 3) not null default 0 check (qty_received >= 0),
  mt_id uuid references public.material_tickets (id),
  mt_item_id uuid references public.mt_items (id),
  unique (po_id, line_no),
  check (qty_received <= qty),
  check ((mt_id is null) = (mt_item_id is null))
);
create index po_items_mt_item_idx on public.po_items (mt_item_id);

-- ============================================ REPAIR ORDER (AT-TBA) =============================================
create table public.repair_orders (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  ro_date date not null default current_date,
  reference text not null default '',
  vendor_name text not null check (btrim(vendor_name) <> ''),
  vendor_lines text[] not null default '{}',
  bill_lines text[] not null default '{}',
  ship_lines text[] not null default '{}',
  buyer text not null default '',
  ship_via text not null default '',
  method text not null default '',
  terms text not null default '',
  fob text not null default '',
  scope text not null default '',
  comments text[] not null default '{}',
  discount numeric(18, 2) not null default 0 check (discount >= 0),
  vat_rate numeric(5, 2) not null default 0 check (vat_rate >= 0 and vat_rate <= 100),
  us_component_id uuid references public.us_components (id),
  jo_id uuid references public.job_orders (id),
  status text not null default 'Issued' check (status in ('Issued', 'Partially Received', 'Received', 'Cancelled')),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create table public.ro_items (
  id uuid primary key default gen_random_uuid(),
  ro_id uuid not null references public.repair_orders (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid references public.part_numbers (id),
  pn text not null,
  description text not null,
  sn text not null default '',
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  remarks text not null default '',
  unit_price numeric(18, 2) not null default 0 check (unit_price >= 0),
  qty_received numeric(14, 3) not null default 0 check (qty_received >= 0),
  unique (ro_id, line_no),
  check (qty_received <= qty)
);

-- ============================================ RECEIVING NOTICE (AT-008R1) =======================================
create type public.rn_source as enum ('PO', 'RO', 'US');
create type public.inspection_status as enum ('Pending', 'Hold', 'Accepted', 'Rejected', 'N/A');

create table public.receiving_notices (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  rn_date date not null default current_date,
  source public.rn_source not null,
  po_id uuid references public.purchase_orders (id),
  ro_id uuid references public.repair_orders (id),
  customer_id uuid references public.customers (id),
  supplier text not null check (btrim(supplier) <> ''),
  your_ref text not null default '',
  your_ref_date date,
  our_ref text not null default '',
  our_ref_date date,
  missing_items jsonb not null default '[]'::jsonb,       -- [{desc, pn, qty}]
  docs_received jsonb not null default '{"po":false,"dn":false,"tag":false,"other":false}'::jsonb,
  nonconformity text not null default '',
  suggestion text not null default '',
  status text not null default 'Pending Inspection' check (status in ('Pending Inspection', 'Hold', 'Completed', 'Recorded')),
  received_by uuid not null references public.profiles (id),
  received_by_name text not null,
  created_at timestamptz not null default now(),
  check ((source = 'PO') = (po_id is not null)),
  check ((source = 'RO') = (ro_id is not null))
);

create table public.rn_items (
  id uuid primary key default gen_random_uuid(),
  rn_id uuid not null references public.receiving_notices (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid references public.part_numbers (id),
  pn text not null,
  description text not null,
  sn text not null default '',
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  conform boolean not null default true,
  po_item_id uuid references public.po_items (id),
  ro_item_id uuid references public.ro_items (id),
  -- data internal: TIDAK dicetak pada AT-008R1
  batch_lot text not null default '',
  condition text not null default '',
  shelf_life text not null default '',
  expiry_date date,
  inspection_status public.inspection_status not null default 'Pending',
  inspection_note text not null default '',
  inspected_by uuid references public.profiles (id),
  inspected_at timestamptz,
  hold_decided boolean not null default false,
  unique (rn_id, line_no)
);
create index rn_items_po_item_idx on public.rn_items (po_item_id);
create index rn_items_ro_item_idx on public.rn_items (ro_item_id);

alter table public.us_components add constraint us_components_rn_fk foreign key (rn_id) references public.receiving_notices (id);
alter table public.us_components add constraint us_components_rn_item_fk foreign key (rn_item_id) references public.rn_items (id);

-- ============================================ STOK & STOCK LEDGER ===============================================
create type public.lot_status as enum ('Available', 'Hold', 'Rejected');
create type public.movement_type as enum ('OPENING', 'RECEIPT', 'RECEIPT_HOLD', 'HOLD_RELEASE', 'REJECT', 'ISSUE', 'RETURN', 'RETURN_HOLD');

create table public.stock_lots (
  id uuid primary key default gen_random_uuid(),
  part_number_id uuid not null references public.part_numbers (id),
  sn text not null default '',
  batch_lot text not null default '',
  condition text not null default 'NEW',
  expiry_date date,
  owner text not null default 'AVTEK',
  store_location text not null default '',
  rack text not null default '',
  status public.lot_status not null,
  qty numeric(14, 3) not null default 0 check (qty >= 0),    -- tidak pernah negatif
  source_doc_type text not null,
  source_doc_no text not null,
  rn_item_id uuid references public.rn_items (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index stock_lots_pn_idx on public.stock_lots (part_number_id, status);

create table public.stock_ledger (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  part_number_id uuid not null references public.part_numbers (id),
  lot_id uuid not null references public.stock_lots (id),
  movement public.movement_type not null,
  qty numeric(14, 3) not null,                              -- bertanda: + masuk ke lot, − keluar dari lot
  lot_status_after public.lot_status not null,
  lot_qty_after numeric(14, 3) not null check (lot_qty_after >= 0),
  doc_type text not null,
  doc_id uuid not null,
  doc_no text not null,
  doc_line_id uuid,
  jo_id uuid references public.job_orders (id),
  mt_id uuid references public.material_tickets (id),
  note text not null default '',
  created_by uuid not null references public.profiles (id)
);
create index stock_ledger_pn_idx on public.stock_ledger (part_number_id, at desc);
create index stock_ledger_lot_idx on public.stock_ledger (lot_id);
create index stock_ledger_doc_idx on public.stock_ledger (doc_type, doc_id);

-- Saldo awal / stock opname (satu-satunya cara memasukkan stok tanpa PO, wajib referensi).
create table public.stock_openings (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  so_date date not null default current_date,
  reference text not null check (btrim(reference) <> ''),
  note text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

-- ============================================ PICK LIST (AT-074) & MATERIAL RETURN ==============================
create table public.pick_lists (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  kind text not null check (kind in ('ISSUE', 'RETURN')),
  pl_date date not null default current_date,
  mt_id uuid not null references public.material_tickets (id),
  jo_id uuid references public.job_orders (id),
  ref_issue_id uuid references public.pick_lists (id),
  name text not null check (btrim(name) <> ''),           -- NAME pada form: pengambil / pengembali
  wo text not null default '',
  take_at text not null default '',
  return_at text not null default '',
  categories text[] not null default '{}',
  received_by_name text not null default '',
  on_duty_name text not null default '',
  status text not null check (status in ('Issued', 'Pending Verification', 'Verified')),
  verified_condition text check (verified_condition in ('Available', 'Hold')),
  note text not null default '',
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  verified_by uuid references public.profiles (id),
  verified_at timestamptz,
  check ((kind = 'RETURN') = (ref_issue_id is not null))
);
create table public.pick_list_items (
  id uuid primary key default gen_random_uuid(),
  pick_list_id uuid not null references public.pick_lists (id) on delete cascade,
  line_no integer not null,
  mt_item_id uuid not null references public.mt_items (id),
  ref_item_id uuid references public.pick_list_items (id),   -- RETURN: baris issue asal
  part_number_id uuid not null references public.part_numbers (id),
  pn text not null,
  description text not null,
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  remarks text not null default '',
  unique (pick_list_id, line_no)
);

-- ============================================ DELIVERY ORDER (AT-031) ===========================================
create table public.delivery_orders (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  do_date date not null default current_date,
  kind text not null check (kind in ('Material', 'US Component')),
  deliver_to text not null check (btrim(deliver_to) <> ''),
  your_ref text not null default '',
  our_ref text not null default '',
  docs_shipped jsonb not null default '{}'::jsonb,
  comment text not null default '',
  received_by_name text not null default '',
  shipped_by uuid not null references public.profiles (id),
  shipped_by_name text not null,
  us_component_id uuid unique references public.us_components (id),
  created_at timestamptz not null default now(),
  check ((kind = 'US Component') = (us_component_id is not null))
);
create table public.do_items (
  id uuid primary key default gen_random_uuid(),
  do_id uuid not null references public.delivery_orders (id) on delete cascade,
  line_no integer not null,
  part_number_id uuid references public.part_numbers (id),
  pn text not null,
  description text not null,
  sn text not null default '',
  qty numeric(14, 3) not null check (qty > 0),
  uom text not null default 'EA',
  remarks text not null default '',
  unique (do_id, line_no)
);

-- ============================================ LAMPIRAN (Supabase Storage) =======================================
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('part_number', 'customer', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'jo', 'us', 'so')),
  doc_id uuid not null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null default '',
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  uploaded_by uuid not null default auth.uid() references public.profiles (id),
  uploaded_at timestamptz not null default now(),
  check (storage_path like doc_type || '/' || doc_id::text || '/%')
);
create index attachments_doc_idx on public.attachments (doc_type, doc_id);

-- Kode PN yang sudah dipakai dokumen tidak boleh diganti (dokumen menyimpan snapshot, tetapi relasi harus tetap jujur).
create or replace function public._guard_pn_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if upper(btrim(new.pn)) <> upper(btrim(old.pn)) and (
    exists (select 1 from public.mt_items where part_number_id = old.id) or
    exists (select 1 from public.po_items where part_number_id = old.id) or
    exists (select 1 from public.rn_items where part_number_id = old.id) or
    exists (select 1 from public.quotation_items where part_number_id = old.id) or
    exists (select 1 from public.stock_lots where part_number_id = old.id)
  ) then
    perform public._fail(format('Kode PN %s sudah dipakai dokumen dan tidak dapat diubah. Ubah atribut lain atau daftarkan PN baru.', old.pn));
  end if;
  return new;
end $$;
create trigger part_numbers_guard_code before update on public.part_numbers for each row execute function public._guard_pn_code();

-- ============================================ VIEW (security_invoker: tetap tunduk RLS) =========================
create view public.v_stock_summary with (security_invoker = true) as
select p.id as part_number_id, p.pn, p.description, p.alt_pn, p.uom, p.category, p.type_code,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date)), 0) as qty_available,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and l.expiry_date < current_date), 0) as qty_expired,
  coalesce(sum(l.qty) filter (where l.status = 'Hold'), 0) as qty_hold,
  count(l.id) filter (where l.qty > 0) as lot_count
from public.part_numbers p
left join public.stock_lots l on l.part_number_id = p.id
group by p.id;

-- Rekonsiliasi: qty lot harus sama dengan jumlah pergerakannya di ledger.
create view public.v_stock_reconciliation with (security_invoker = true) as
select l.id as lot_id, l.part_number_id, l.qty as lot_qty, coalesce(sum(g.qty), 0) as ledger_qty,
  l.qty = coalesce(sum(g.qty), 0) as balanced
from public.stock_lots l left join public.stock_ledger g on g.lot_id = l.id
group by l.id;

create view public.v_po_outstanding with (security_invoker = true) as
select i.id as po_item_id, i.po_id, o.no as po_no, i.pn, i.description, i.qty, i.qty_received,
  coalesce((select sum(r.qty) from public.rn_items r where r.po_item_id = i.id and r.inspection_status in ('Pending', 'Hold')), 0) as qty_in_inspection,
  i.qty - coalesce((select sum(r.qty) from public.rn_items r where r.po_item_id = i.id and r.inspection_status <> 'Rejected'), 0) as qty_outstanding
from public.po_items i join public.purchase_orders o on o.id = i.po_id;
