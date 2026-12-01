-- Persiapan demo (Bahan Demo Simulasi System dari Pak Donny) + jawaban konfirmasi:
-- 1) MT boleh berisi PN baru yang diketik pemohon: baris berstatus PENDING sampai Engineering mendaftarkannya di Master PN
--    (pengajuan PN otomatis dibuat). Selama ada baris PENDING/ditolak, MT belum dapat di-stock check.
-- 2) Store dapat menerbitkan MT dari SQ (pengadaan customer, bukan pekerjaan hangar), tetap di-approve MM.
-- 3) Data Exim PO/RO: Freight Cost dan Duty Tax.
-- 4) Penerimaan dari RO memakai seri sendiri: nnn/MM/YY/RN/RO.
-- 5) Nomor JO otomatis per jenis: JO.<CS|MC|CN|INT>.nnn/DD/MM/YY, urut per jenis, mulai dari 1 tiap tahun.
-- 6) RO mencatat No. EO (Engineering Order) dari Engineering.
-- 7) JO Hangar wajib merujuk RN (pesawat/komponen masuk hangar).
-- 8) PDR diisi Store (seluruh blok); Quality hanya melihat. MM tetap dapat membatalkan.

-- ---------------------------------------------------------------------------------------------- 1) MT dengan PN baru (PENDING)
alter table public.mt_items alter column part_number_id drop not null;
alter table public.mt_items add column if not exists pn_request_id uuid references public.pn_requests (id);
alter table public.mt_items add column if not exists pn_status text not null default 'OK' check (pn_status in ('OK', 'Pending', 'Rejected'));
alter table public.mt_items add constraint mt_items_pn_chk check (part_number_id is not null or pn_status <> 'OK');

-- Saat Engineering memproses pengajuan PN, baris MT yang menunggu ikut diperbarui.
create or replace function public._pn_request_to_mt() returns trigger language plpgsql security definer set search_path = public as $$
declare mp public.part_numbers;
begin
  if new.status = old.status then return new; end if;
  if new.status = 'Registered' then
    select * into mp from public.part_numbers where id = new.part_number_id;
    update public.mt_items set part_number_id = mp.id, pn = mp.pn, description = mp.description, alt_pn = mp.alt_pn, uom = mp.uom, pn_status = 'OK'
    where pn_request_id = new.id and pn_status = 'Pending';
  elsif new.status = 'Rejected' then
    update public.mt_items set pn_status = 'Rejected' where pn_request_id = new.id and pn_status = 'Pending';
  end if;
  return new;
end $$;
drop trigger if exists pn_requests_to_mt on public.pn_requests;
create trigger pn_requests_to_mt after update on public.pn_requests for each row execute function public._pn_request_to_mt();


create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  if not (
    (v_src in ('SQ', 'RQ', 'PPIC_WORKSHOP') and me.role = 'ppic_workshop') or (v_src in ('SQ', 'RQ', 'PPIC_HANGAR') and me.role = 'ppic_hangar') or
    (v_src = 'PRODUCTION' and me.role = 'production') or (v_src in ('FLOATING', 'SQ') and me.role = 'store')
  ) then perform public._fail(format('Role %s tidak dapat menerbitkan MT sumber %s.', me.role, v_src)); end if;
  v_unit := upper(btrim(coalesce(p ->> 'unit_code', '')));
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
    perform public._fail(format('Kode unit %s tidak terdaftar sebagai seri MT aktif. Pilih dari daftar seri.', v_unit));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  if v_src in ('SQ', 'RQ') then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type::text <> v_src::text then perform public._fail(format('MT sumber %s wajib merujuk %s yang terdaftar.', v_src, v_src)); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s %s belum disetujui customer — belum dapat diteruskan ke proses material.', q.type, q.no)); end if;
  end if;
  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
    if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  end if;

  v_no := public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/MT/' || v_unit;
  insert into public.material_tickets (no, source, unit_code, quotation_id, jo_id, priority, ecd, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_src, v_unit, q.id, j.id, coalesce(nullif(p ->> 'priority', ''), 'Normal'), (p ->> 'ecd')::date,
    coalesce(j.pn, ''), coalesce(j.sn, ''), coalesce(p ->> 'note', ''), me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; v_req := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    elsif jsonb_typeof(x -> 'new_pn') = 'object' then
      -- PN diketik pemohon: bila ternyata sudah ada di Master, langsung dipakai; bila belum, diajukan ke Engineering (PENDING).
      v_npn := btrim(coalesce(x -> 'new_pn' ->> 'pn', ''));
      if v_npn = '' or btrim(coalesce(x -> 'new_pn' ->> 'description', '')) = '' then perform public._fail(format('Baris %s: PN baru wajib diisi Part Number dan Description.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' limit 1;
        if v_req is null then
          insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), coalesce(nullif(upper(btrim(x -> 'new_pn' ->> 'uom')), ''), 'EA'),
            nullif(x -> 'new_pn' ->> 'category', '')::public.mat_category, btrim(coalesce(x -> 'new_pn' ->> 'manufacturer', '')),
            btrim(coalesce(x -> 'new_pn' ->> 'note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', 'MT ' || v_no);
        end if;
      end if;
    else
      perform public._fail(format('Baris %s: pilih PN dari Master Part Number atau isi PN baru.', n));
    end if;
    if mp.id is not null and not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if mp.id is not null then
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), mp.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), r.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;

create or replace function public.mt_stock_check(p_id uuid, p_lines jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric;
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
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    sys := public.stock_available(i.part_number_id) - coalesce((used ->> i.part_number_id::text)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then perform public._fail(format('%s: qty tersedia (%s) melebihi stok eligible sistem (%s).', i.pn, public._q(v), public._q(greatest(sys, 0)))); end if;
    used := used || jsonb_build_object(i.part_number_id::text, coalesce((used ->> i.part_number_id::text)::numeric, 0) + v);
    update public.mt_items set qty_available = v where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $$;

alter table public.purchase_orders
  add column if not exists freight_cost numeric(18, 2) not null default 0 check (freight_cost >= 0),
  add column if not exists duty_tax numeric(18, 2) not null default 0 check (duty_tax >= 0),
  add column if not exists exim_currency text not null default 'IDR' check (exim_currency in ('IDR', 'USD', 'EUR', 'SGD'));
alter table public.repair_orders
  add column if not exists freight_cost numeric(18, 2) not null default 0 check (freight_cost >= 0),
  add column if not exists duty_tax numeric(18, 2) not null default 0 check (duty_tax >= 0),
  add column if not exists exim_currency text not null default 'IDR' check (exim_currency in ('IDR', 'USD', 'EUR', 'SGD')),
  add column if not exists eo_no text not null default '';

create or replace function public.exim_update(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; r public.repair_orders;
  v_before jsonb; v_after jsonb;
  s text := nullif(btrim(coalesce(p ->> 'imp_ship_date', '')), ''); se text := nullif(btrim(coalesce(p ->> 'exp_ship_date', '')), '');
  v_fc numeric := coalesce(nullif(p ->> 'freight_cost', '')::numeric, 0); v_dt numeric := coalesce(nullif(p ->> 'duty_tax', '')::numeric, 0);
  v_cur text := coalesce(nullif(p ->> 'exim_currency', ''), 'IDR');
begin
  if v_fc < 0 or v_dt < 0 then perform public._fail('Freight Cost dan Duty Tax tidak boleh negatif.'); end if;
  if v_cur not in ('IDR', 'USD', 'EUR', 'SGD') then perform public._fail('Mata uang biaya Exim tidak valid.'); end if;
  if p_doc = 'po' then
    select * into o from public.purchase_orders where id = p_id for update;
    if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('imp_shipper', o.imp_shipper, 'imp_awb', o.imp_awb, 'imp_ship_date', o.imp_ship_date, 'exim_note', o.exim_note, 'freight_cost', o.freight_cost, 'duty_tax', o.duty_tax, 'exim_currency', o.exim_currency);
    update public.purchase_orders set
      imp_shipper = btrim(coalesce(p ->> 'imp_shipper', '')), imp_awb = btrim(coalesce(p ->> 'imp_awb', '')),
      imp_ship_date = s::date, exim_note = btrim(coalesce(p ->> 'exim_note', '')), freight_cost = v_fc, duty_tax = v_dt, exim_currency = v_cur
    where id = o.id
    returning jsonb_build_object('imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note, 'freight_cost', freight_cost, 'duty_tax', duty_tax, 'exim_currency', exim_currency) into v_after;
    perform public._audit('Update Exim', 'po', o.id, o.no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
  elsif p_doc = 'ro' then
    select * into r from public.repair_orders where id = p_id for update;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('exp_shipper', r.exp_shipper, 'exp_awb', r.exp_awb, 'exp_ship_date', r.exp_ship_date,
      'imp_shipper', r.imp_shipper, 'imp_awb', r.imp_awb, 'imp_ship_date', r.imp_ship_date, 'exim_note', r.exim_note, 'freight_cost', r.freight_cost, 'duty_tax', r.duty_tax, 'exim_currency', r.exim_currency);
    update public.repair_orders set
      exp_shipper = btrim(coalesce(p ->> 'exp_shipper', '')), exp_awb = btrim(coalesce(p ->> 'exp_awb', '')), exp_ship_date = se::date,
      imp_shipper = btrim(coalesce(p ->> 'imp_shipper', '')), imp_awb = btrim(coalesce(p ->> 'imp_awb', '')), imp_ship_date = s::date,
      exim_note = btrim(coalesce(p ->> 'exim_note', '')), freight_cost = v_fc, duty_tax = v_dt, exim_currency = v_cur
    where id = r.id
    returning jsonb_build_object('exp_shipper', exp_shipper, 'exp_awb', exp_awb, 'exp_ship_date', exp_ship_date,
      'imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note, 'freight_cost', freight_cost, 'duty_tax', duty_tax, 'exim_currency', exim_currency) into v_after;
    perform public._audit('Update Exim', 'ro', r.id, r.no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
  else
    perform public._fail('Jenis dokumen harus PO atau RO.');
  end if;
end $$;

create or replace view public.v_exim_items with (security_invoker = true) as
select 'PO'::text as doc, o.id as doc_id, o.no as doc_no, o.po_date as doc_date, o.vendor_name, o.status::text as doc_status,
  i.id as id, i.line_no, i.pn, ''::text as sn, i.description, i.qty, i.uom, i.qty_received,
  o.internal_ref, o.reference,
  ''::text as exp_shipper, ''::text as exp_awb, null::date as exp_ship_date,
  o.imp_shipper, o.imp_awb, o.imp_ship_date, o.exim_note,
  rcv.last_rn_no, rcv.last_rn_date,
  case
    when o.status::text = 'Cancelled' then 'Dibatalkan'
    when i.qty_received >= i.qty then 'Diterima'
    when i.qty_received > 0 then 'Diterima sebagian'
    when o.imp_awb <> '' or o.imp_ship_date is not null then 'Dalam pengiriman'
    else 'Belum ada data Exim'
  end as stage,
  o.freight_cost, o.duty_tax, o.exim_currency, ''::text as eo_no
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
  r.freight_cost, r.duty_tax, r.exim_currency, r.eo_no
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;

create or replace function public.rn_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_src public.rn_source := (p ->> 'source')::public.rn_source;
  o public.purchase_orders; r public.repair_orders; cu public.customers; x jsonb; pi public.po_items; ri public.ro_items;
  mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_item uuid; outst numeric; tot numeric; v_supplier text; docs jsonb; v_docs text[];
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  perform public._rn_missing(p -> 'missing_items');   -- validasi Missing Item lebih dulu
  docs := coalesce(p -> 'docs_received', '{}'::jsonb);
  if v_src = 'PO' then
    select * into o from public.purchase_orders where id = (p ->> 'po_id')::uuid for update;
    if o.id is null then perform public._fail('PO terkait wajib dipilih.'); end if;
    if o.status in ('Cancelled', 'Received') then perform public._fail(format('PO %s berstatus %s.', o.no, o.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), o.vendor_name);
    -- total per baris PO dihitung dulu (beberapa baris RN dapat merujuk baris PO yang sama)
    for x in select jsonb_build_object('po_item_id', e ->> 'po_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'po_item_id' loop
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid and po_id = o.id for update;
      if pi.id is null then perform public._fail('Item tidak ada pada PO terpilih.'); end if;
      select pi.qty - coalesce(sum(qty), 0) into outst from public.rn_items where po_item_id = pi.id and inspection_status <> 'Rejected';
      tot := (x ->> 'qty')::numeric;
      if tot > outst then perform public._fail(format('Total qty %s untuk %s melebihi outstanding PO (%s) setelah memperhitungkan penerimaan sebelumnya dan barang yang masih diinspeksi/Hold.', public._q(tot), pi.pn, public._q(outst))); end if;
    end loop;
  elsif v_src = 'RO' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid for update;
    if r.id is null then perform public._fail('RO terkait wajib dipilih.'); end if;
    if r.status in ('Cancelled', 'Received') then perform public._fail(format('RO %s berstatus %s.', r.no, r.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), r.vendor_name);
    for x in select jsonb_build_object('ro_item_id', e ->> 'ro_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'ro_item_id' loop
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid and ro_id = r.id for update;
      if ri.id is null then perform public._fail('Item tidak ada pada RO terpilih.'); end if;
      select ri.qty - coalesce(sum(qty), 0) into outst from public.rn_items where ro_item_id = ri.id and inspection_status <> 'Rejected';
      if (x ->> 'qty')::numeric > outst then perform public._fail(format('Qty %s melebihi sisa RO (%s).', ri.pn, public._q(outst))); end if;
    end loop;
  else
    select * into cu from public.customers where id = (p ->> 'customer_id')::uuid;
    if cu.id is null then perform public._fail('Customer pemilik komponen wajib dipilih dari Master Customer.'); end if;
    v_supplier := cu.name;
    v_docs := array_remove(array[
      case when (docs ->> 'po')::boolean then 'PO/RO/WO' end, case when (docs ->> 'dn')::boolean then 'Delivery Note' end,
      case when (docs ->> 'tag')::boolean then 'Unserviceable Tag' end, case when (docs ->> 'other')::boolean then 'Other' end], null);
  end if;

  v_no := case v_src when 'US'
    then public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/RN/US'
    when 'RO' then public._pad(public._next_no('RN-RO:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/RN/RO'
    else public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/RN/SS' end;
  insert into public.receiving_notices (no, source, po_id, ro_id, customer_id, supplier, your_ref, your_ref_date, our_ref, our_ref_date, missing_items,
    docs_received, nonconformity, suggestion, status, received_by, received_by_name)
  values (v_no, v_src, o.id, r.id, cu.id, v_supplier, coalesce(p ->> 'your_ref', ''), (p ->> 'your_ref_date')::date,
    coalesce(p ->> 'our_ref', coalesce(o.no, r.no, '')), coalesce((p ->> 'our_ref_date')::date, o.po_date, r.ro_date),
    public._rn_missing(p -> 'missing_items'),
    jsonb_build_object('po', coalesce((docs ->> 'po')::boolean, false), 'dn', coalesce((docs ->> 'dn')::boolean, false),
      'tag', coalesce((docs ->> 'tag')::boolean, false), 'other', coalesce((docs ->> 'other')::boolean, false)),
    coalesce(p ->> 'nonconformity', ''), coalesce(p ->> 'suggestion', ''), case when v_src = 'US' then 'Recorded' else 'Pending Inspection' end,
    me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; pi := null; ri := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_src = 'PO' then
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, po_item_id, batch_lot, condition, shelf_life, expiry_date)
      values (v_id, n, pi.part_number_id, pi.pn, pi.description, coalesce(x ->> 'sn', ''), (x ->> 'qty')::numeric, pi.uom, coalesce((x ->> 'conform')::boolean, true),
        pi.id, coalesce(x ->> 'batch_lot', ''), coalesce(nullif(x ->> 'condition', ''), pi.condition), coalesce(x ->> 'shelf_life', ''), (x ->> 'expiry_date')::date);
    elsif v_src = 'RO' then
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, ro_item_id)
      values (v_id, n, ri.part_number_id, ri.pn, ri.description, coalesce(nullif(x ->> 'sn', ''), ri.sn), (x ->> 'qty')::numeric, ri.uom, coalesce((x ->> 'conform')::boolean, true), ri.id);
    else
      mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if mp.id is null then perform public._fail(format('Baris %s: Part Number komponen wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, inspection_status)
      values (v_id, n, mp.id, mp.pn, mp.description, coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, mp.uom, coalesce((x ->> 'conform')::boolean, true), 'N/A')
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, mp.description, mp.pn, coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, case when v_src = 'US' then 'Recorded' else 'Pending Inspection' end,
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;

create or replace function public.ro_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  c public.us_components; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text;
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RO minimal berisi satu item.'); end if;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Komponen berstatus %s tidak dapat dibuatkan RO.', c.status)); end if;
    if exists (select 1 from public.repair_orders where us_component_id = c.id and status in ('Issued', 'Partially Received')) then
      perform public._fail('Komponen ini masih memiliki RO aktif.');
    end if;
  end if;
  v_no := 'RO.' || public._pad(public._next_no('RO:' || to_char(current_date, 'YYYY')), 3) || '.' || to_char(current_date, 'MM.YYYY');
  insert into public.repair_orders (no, reference, vendor_name, vendor_lines, bill_lines, ship_lines, buyer, ship_via, method, terms, fob, scope, comments,
    discount, vat_rate, us_component_id, jo_id, eo_no, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(array(select jsonb_array_elements_text(p -> 'bill_lines')), '{}'),
    coalesce(array(select jsonb_array_elements_text(p -> 'ship_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'scope', ''),
    coalesce(array(select jsonb_array_elements_text(p -> 'comments')), '{}'), coalesce((p ->> 'discount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    c.id, c.jo_id, btrim(coalesce(p ->> 'eo_no', '')), me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null then perform public._fail(format('Baris %s: Part Number wajib dipilih dari Master Part Number.', n)); end if;
    if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.ro_items (ro_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks, unit_price)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''), coalesce((x ->> 'unit_price')::numeric, 0));
  end loop;
  if c.id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Di vendor (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'ro', v_id, v_no, null, 'Issued', c.pn, jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name'));
  return v_id;
end $$;

alter table public.job_orders
  add column if not exists jo_type text check (jo_type in ('CS', 'MC', 'CN', 'INT')),
  add column if not exists rn_id uuid references public.receiving_notices (id);
-- Label jenis JO (dikonfirmasi): CS = Civil Caplist, MC = Militer Caplist/No Cap, CN = Civil No Cap, INT = Internal.
create or replace function public._jo_type_label(t text) returns text language sql immutable as $$
  select case t when 'CS' then 'JO.Civil Caplist' when 'MC' then 'JO.Militer Caplist/No Cap' when 'CN' then 'JO.Civil No Cap' when 'INT' then 'JO.Int' end
$$;

create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; cu public.customers; rn public.receiving_notices;
  v_id uuid; v_no text; v_cust text; v_type text := upper(btrim(coalesce(p ->> 'jo_type', ''))); v_date date := coalesce(nullif(p ->> 'jo_date', '')::date, current_date);
begin
  -- nomor otomatis: JO.<jenis>.nnn/DD/MM/YY, urut per jenis dan per tahun
  if v_type not in ('CS', 'MC', 'CN', 'INT') then perform public._fail('Jenis JO wajib dipilih (Civil Caplist, Militer Caplist/No Cap, Civil No Cap, atau Internal).'); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if (p ->> 'ecd') is null then perform public._fail('ECD wajib diisi.'); end if;
  -- RQ opsional
  if coalesce(p ->> 'quotation_id', '') <> '' then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type <> 'RQ' then perform public._fail('RQ yang dirujuk tidak ditemukan.'); end if;
    if q.status in ('Rejected', 'Cancelled') then perform public._fail(format('RQ %s berstatus %s.', q.no, q.status)); end if;
    select * into f from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted') order by forwarded_at desc limit 1 for update;
    if f.id is not null and f.target_role <> me.role then perform public._fail('RQ ini diteruskan ke PPIC jalur lain.'); end if;
    select * into it from public.quotation_items where quotation_id = q.id order by line_no limit 1;
  end if;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.jo_id is not null then perform public._fail('Komponen sudah memiliki JO.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  end if;
  -- RN referensi: dari komponen, atau dipilih langsung (RN US saat pesawat/komponen masuk). Wajib untuk JO Hangar.
  select * into rn from public.receiving_notices where id = coalesce(c.rn_id, nullif(p ->> 'rn_id', '')::uuid);
  if coalesce(p ->> 'rn_id', '') <> '' and rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if rn.id is not null and rn.source <> 'US' then perform public._fail(format('RN %s bukan penerimaan barang customer (US).', rn.no)); end if;
  if me.role = 'ppic_hangar' and rn.id is null then perform public._fail('JO Hangar wajib merujuk RN saat pesawat/komponen masuk hangar.'); end if;
  if q.id is null and c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: RQ → US Component → pilihan langsung dari Master Customer
  if q.id is null and c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa RQ dan tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(q.customer_snapshot ->> 'name', c.customer_name, cu.name);
  v_no := 'JO.' || v_type || '.' || public._pad(public._next_no('JO-' || v_type || ':' || to_char(v_date, 'YYYY')), 3) || '/' || to_char(v_date, 'DD/MM/YY');
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id)
  values (v_no, v_date, (p ->> 'ecd')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(q.civ_mil, c.civ_mil, cu.category) end,
    case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end::public.shop_line, coalesce(p ->> 'wo', ''), me.id, v_type, rn.id)
  returning id into v_id;
  if f.id is not null and f.status = 'Pending' then
    update public.quotation_forwards set status = 'Accepted', responded_by = me.id, responded_at = now(), response_note = 'JO ' || v_no where id = f.id;
  end if;
  if c.id is not null then
    update public.us_components set jo_id = v_id, quotation_id = coalesce(q.id, quotation_id), scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', coalesce(q.no, 'Tanpa RQ'), jsonb_build_object('us_component', c.id, 'type', public._jo_type_label(v_type), 'rn', rn.no));
  return v_id;
end $$;

create or replace function public.admin_set_counter(p_key text, p_last_no integer)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|RN-RO|PL|DO|RQ|SQ|SO|PDR|JO-CS|JO-MC|JO-CN|JO-INT):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $$;

create or replace function public.pdr_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  d public.pdrs; ri public.rn_items; rn public.receiving_notices; mp public.part_numbers; j public.job_orders; o public.purchase_orders;
  v_id uuid; v_no text; v_pn text; v_pn_id uuid; v_name text; v_jo text; v_po_id uuid;
  rec numeric := nullif(btrim(coalesce(p ->> 'total_received', '')), '')::numeric;
  rej numeric := nullif(btrim(coalesce(p ->> 'total_rejected', '')), '')::numeric;
begin
  if p_id is not null then
    select * into d from public.pdrs where id = p_id for update;
    if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
    if d.status <> 'Open' then perform public._fail(format('PDR %s berstatus %s dan tidak dapat diubah.', d.no, d.status)); end if;
    if d.qa_date is not null then perform public._fail('PDR sudah ditandatangani Quality & Safety (blok 24) dan tidak dapat diubah.'); end if;
  end if;
  if btrim(coalesce(p ->> 'description', '')) = '' then perform public._fail('(14) Description of Discrepancy wajib diisi.'); end if;
  if rec is not null and rej is not null and rej > rec then perform public._fail('(11) Total Rejected tidak boleh melebihi (10) Total Received.'); end if;

  -- Part Number: dari item RN, dari Master Part Number, atau NPN (no Part Number) sesuai catatan form.
  if coalesce(p ->> 'rn_item_id', '') <> '' then
    select * into ri from public.rn_items where id = (p ->> 'rn_item_id')::uuid;
    if ri.id is null then perform public._fail('Item Receiving Notice tidak ditemukan.'); end if;
    select * into rn from public.receiving_notices where id = ri.rn_id;
    v_pn := ri.pn; v_pn_id := ri.part_number_id; v_name := ri.description; v_po_id := rn.po_id;
  elsif coalesce(p ->> 'part_number_id', '') <> '' then
    select * into mp from public.part_numbers where id = (p ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail('(4) Part Number tidak ditemukan di Master Part Number.'); end if;
    v_pn := mp.pn; v_pn_id := mp.id; v_name := mp.description;
  elsif coalesce((p ->> 'npn')::boolean, false) then
    v_pn := 'NPN'; v_pn_id := null;
  else
    perform public._fail('(4) Part Number wajib dipilih dari Master Part Number, atau tandai NPN (no Part Number).');
  end if;
  v_name := coalesce(nullif(btrim(p ->> 'part_name'), ''), v_name);
  if coalesce(btrim(v_name), '') = '' then perform public._fail('(3) Part Name wajib diisi.'); end if;

  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('(1) Job Order tidak ditemukan.'); end if;
    v_jo := j.jo_no;
  else v_jo := btrim(coalesce(p ->> 'jo_no', ''));
  end if;
  if v_po_id is null and coalesce(p ->> 'po_id', '') <> '' then v_po_id := (p ->> 'po_id')::uuid; end if;
  if v_po_id is not null then select * into o from public.purchase_orders where id = v_po_id; end if;

  if p_id is null then
    v_no := public._pad(public._next_no('PDR:' || to_char(current_date, 'YYYY')), 3) || '/' || to_char(current_date, 'MM/YY') || '/PDR';
    insert into public.pdrs (no, part_name, pn, description, created_by) values (v_no, v_name, v_pn, btrim(p ->> 'description'), me.id) returning * into d;
  end if;
  update public.pdrs set
    pdr_date = coalesce((p ->> 'pdr_date')::date, pdr_date),
    rn_id = ri.rn_id, rn_item_id = ri.id, po_id = o.id, jo_id = j.id,
    us_component_id = coalesce(nullif(p ->> 'us_component_id', '')::uuid, (select c.id from public.us_components c where c.rn_item_id = ri.id)),
    part_number_id = v_pn_id,
    jo_no = coalesce(v_jo, ''), wo_no = btrim(coalesce(p ->> 'wo_no', '')),
    part_name = btrim(v_name), pn = v_pn, sn = btrim(coalesce(p ->> 'sn', '')),
    part_req_no = btrim(coalesce(p ->> 'part_req_no', '')), supplier = btrim(coalesce(p ->> 'supplier', '')),
    buyer_code = btrim(coalesce(p ->> 'buyer_code', '')), po_no = coalesce(nullif(btrim(p ->> 'po_no'), ''), o.no, ''),
    total_received = rec, total_rejected = rej,
    inspection_stamp = btrim(coalesce(p ->> 'inspection_stamp', '')), area = btrim(coalesce(p ->> 'area', '')),
    description = btrim(p ->> 'description'),
    rec_retest = coalesce((p ->> 'rec_retest')::boolean, false), rec_rts = coalesce((p ->> 'rec_rts')::boolean, false),
    rec_scrap = coalesce((p ->> 'rec_scrap')::boolean, false), rec_cust_disp = coalesce((p ->> 'rec_cust_disp')::boolean, false),
    rec_completed = coalesce((p ->> 'rec_completed')::boolean, false), routing_to = btrim(coalesce(p ->> 'routing_to', '')),
    test_result = coalesce(p ->> 'test_result', ''), disposition = coalesce(p ->> 'disposition', ''), corrective_action = coalesce(p ->> 'corrective_action', ''),
    updated_by = me.id, updated_at = now()
  where id = d.id;
  perform public._audit(case when p_id is null then 'Create' else 'Update' end, 'pdr', d.id, d.no, case when p_id is null then null else 'Open' end, 'Open',
    coalesce(nullif(v_pn, ''), v_name), jsonb_build_object('rn_item', ri.id));
  return d.id;
exception when unique_violation then
  perform public._fail('Item Receiving Notice ini sudah memiliki PDR aktif.');
end $$;

create or replace function public.pdr_sign(p_id uuid, p_block text, p_name text, p_signature text, p_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles; d public.pdrs; v_name text := btrim(coalesce(p_name, '')); v_sig text := nullif(p_signature, '');
begin
  me := case p_block
    when 'qs' then public._require('store')
    when 'logistic' then public._require('store')
    when 'qa' then public._require('store')
    when 'additional' then public._require('store')
  end;
  if me.id is null then perform public._fail('Blok tanda tangan tidak dikenal.'); end if;
  select * into d from public.pdrs where id = p_id for update;
  if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
  if d.status = 'Cancelled' then perform public._fail(format('PDR %s dibatalkan.', d.no)); end if;
  if d.status = 'Closed' and p_block <> 'additional' then perform public._fail(format('PDR %s sudah Closed.', d.no)); end if;
  if v_name = '' then perform public._fail('Nama penanda tangan wajib diisi.'); end if;
  if v_sig is not null and v_sig not like 'data:image/png;base64,%' then perform public._fail('Format tanda tangan tidak valid.'); end if;
  if p_block = 'qs' then
    update public.pdrs set qs_name = v_name, qs_signature = v_sig, qs_by = me.id, qs_at = now(), updated_by = me.id, updated_at = now() where id = d.id;
  elsif p_block = 'logistic' then
    update public.pdrs set logistic_name = v_name, logistic_signature = v_sig, logistic_by = me.id, logistic_at = now(), updated_by = me.id, updated_at = now() where id = d.id;
  elsif p_block = 'qa' then
    if not (d.rec_retest or d.rec_rts or d.rec_scrap or d.rec_cust_disp or d.rec_completed or btrim(d.routing_to) <> '') then
      perform public._fail('Isi minimal satu rekomendasi (17)–(22) sebelum ditandatangani Quality & Safety.');
    end if;
    update public.pdrs set qa_name = v_name, qa_signature = v_sig, qa_date = coalesce(p_date, current_date), qa_by = me.id,
      status = 'Closed', updated_by = me.id, updated_at = now() where id = d.id;
  else
    update public.pdrs set add_name = v_name, add_signature = v_sig, add_date = coalesce(p_date, current_date), add_by = me.id, updated_by = me.id, updated_at = now() where id = d.id;
  end if;
  perform public._audit(case p_block when 'qs' then 'Sign (15) Quality & Safety' when 'logistic' then 'Sign (16) Logistic' when 'qa' then 'Sign (24) Quality & Safety — Closed' else 'Sign (26) Additional Approval' end,
    'pdr', d.id, d.no, d.status, case when p_block = 'qa' then 'Closed' else d.status end, v_name);
end $$;

create or replace function public.pdr_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store', 'maintenance_manager'); d public.pdrs;
begin
  select * into d from public.pdrs where id = p_id for update;
  if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
  if d.status <> 'Open' then perform public._fail(format('PDR %s berstatus %s.', d.no, d.status)); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.pdrs set status = 'Cancelled', cancel_reason = btrim(p_reason), updated_by = me.id, updated_at = now() where id = d.id;
  perform public._audit('Cancel', 'pdr', d.id, d.no, 'Open', 'Cancelled', btrim(p_reason));
end $$;
