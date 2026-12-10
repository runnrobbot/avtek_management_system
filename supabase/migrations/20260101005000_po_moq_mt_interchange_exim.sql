-- Revisi Pak Donny: (1) PO MOQ, (2) edit MT untuk interchange PN, (3) Exim Ekspor/Impor terpisah, biaya IDR.

-- ============================================ (1) PO MOQ ===========================================
-- Qty PO boleh melebihi kebutuhan MT (MOQ vendor) tanpa mengubah MT: mt_qty = bagian qty yang menutup kebutuhan MT,
-- sisanya (qty - mt_qty) adalah kelebihan MOQ dengan alasan wajib (moq_note).
alter table public.po_items
  add column if not exists mt_qty numeric(14, 3),
  add column if not exists moq_note text not null default '';
update public.po_items set mt_qty = qty where mt_item_id is not null and mt_qty is null;

create or replace function public.po_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  x jsonb; mi public.mt_items; m public.material_tickets; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; need numeric; q numeric;
  mts text[] := '{}'; iv public.vendors; v_hdr text := btrim(coalesce(p ->> 'vendor_name', '')); v_iname text; names text[] := '{}';
  v_mtq numeric; v_moq text;
begin
  -- vendor per item: satu PO dapat berisi material dari beberapa vendor. Item tanpa vendor memakai vendor utama (header).
  if jsonb_typeof(p_items) = 'array' then
    for x in select * from jsonb_array_elements(p_items) loop
      v_iname := btrim(coalesce(x ->> 'vendor_name', ''));
      if coalesce(x ->> 'vendor_id', '') <> '' then
        select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid;
        if iv.id is null then perform public._fail('Vendor item tidak ditemukan di Master Vendor.'); end if;
        if not iv.active then perform public._fail(format('Vendor %s berstatus Deactive.', iv.name)); end if;
        v_iname := iv.name;
      end if;
      if v_iname = '' and v_hdr = '' then perform public._fail('Vendor wajib diisi: pilih vendor utama atau vendor pada setiap item.'); end if;
      v_iname := coalesce(nullif(v_iname, ''), v_hdr);
      if not (v_iname = any (names)) then names := names || v_iname; end if;
    end loop;
  end if;
  if v_hdr = '' then v_hdr := case when cardinality(names) = 1 then names[1] else 'Multi vendor' end; end if;
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), v_hdr,
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0), coalesce(p ->> 'internal_note', ''), me.id)
  returning id into v_id;
  if vd.id is not null then update public.purchase_orders set vendor_id = vd.id where id = v_id; end if;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; m := null; iv := null; v_mtq := null; v_moq := btrim(coalesce(x ->> 'moq_note', ''));
    if coalesce(x ->> 'vendor_id', '') <> '' then select * into iv from public.vendors where id = (x ->> 'vendor_id')::uuid; end if;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      select * into m from public.material_tickets where id = mi.mt_id;
      if m.stage <> 'Approved' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
      need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
      if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
      -- MOQ: kelebihan di atas kebutuhan MT wajib beralasan; MT tidak berubah, hanya kebutuhan MT yang tercatat dipesan
      if q > need and v_moq = '' then
        perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need)));
      end if;
      if q <= need then v_moq := ''; end if;
      v_mtq := least(q, need);
      update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
      select * into mp from public.part_numbers where id = mi.part_number_id;
      if not (m.no = any (mts)) then mts := mts || m.no; end if;
    else
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN wajib dipilih dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      v_moq := '';
    end if;
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, mp.uom,
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id,
      coalesce(iv.id, case when nullif(btrim(coalesce(x ->> 'vendor_name', '')), '') is null then vd.id end),
      coalesce(iv.name, nullif(btrim(coalesce(x ->> 'vendor_name', '')), ''), v_hdr), v_mtq, v_moq);
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', v_hdr, 'vendors', to_jsonb(names)));
  return v_id;
end $$;

-- batal PO mengembalikan hanya bagian qty yang tercatat untuk MT (tanpa kelebihan MOQ)
create or replace function public.po_cancel(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.purchase_orders;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.status <> 'Issued' then perform public._fail(format('PO berstatus %s tidak dapat dibatalkan.', o.status)); end if;
  if exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id) then
    perform public._fail('PO sudah memiliki Receiving Notice dan tidak dapat dibatalkan.');
  end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.mt_items mi set qty_ordered = greatest(0, mi.qty_ordered - s.q)
  from (select mt_item_id, sum(coalesce(mt_qty, qty)) as q from public.po_items where po_id = o.id and mt_item_id is not null group by mt_item_id) s
  where s.mt_item_id = mi.id;
  update public.purchase_orders set status = 'Cancelled', cancel_reason = p_reason where id = o.id;
  perform public._audit('Cancel', 'po', o.id, o.no, 'Issued', 'Cancelled', null, jsonb_build_object('reason', p_reason, 'by', me.id));
end $$;

-- ============================================ (2) MT interchange PN ===========================================
-- Alur: Purchasing mengajukan edit (opsional) → MM membuka akses edit (MT kembali Pending Approval, tidak bisa di-PO) →
-- Purchasing mengganti PN item dengan PN pengganti yang sudah didaftarkan Engineering di Master → MM approve lagi (terkunci).
-- Nomor MT tetap. MT yang salah satu itemnya sudah memiliki PO aktif terkunci (batalkan PO terlebih dahulu).
alter table public.material_tickets
  add column if not exists edit_open boolean not null default false,
  add column if not exists edit_note text not null default '',
  add column if not exists edit_requested_at timestamptz,
  add column if not exists edit_requested_by_name text not null default '';
alter table public.mt_items add column if not exists original_pn text not null default '';

create or replace function public._mt_has_po(p_mt uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.mt_id = p_mt and o.status::text <> 'Cancelled')
$$;

create or replace function public.mt_edit_request(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('Edit hanya dapat diajukan untuk MT Approved (saat ini %s).', m.stage)); end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan edit wajib diisi.'); end if;
  update public.material_tickets set edit_note = btrim(p_note), edit_requested_at = now(), edit_requested_by_name = public._uname(me), updated_at = now() where id = m.id;
  perform public._audit('Ajukan Edit', 'mt', m.id, m.no, null, null, null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.mt_edit_open(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' or m.edit_open then perform public._fail(format('Akses edit hanya dapat dibuka untuk MT Approved (saat ini %s).', m.stage)); end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  update public.material_tickets set stage = 'Pending Approval', edit_open = true,
    edit_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), edit_note), updated_at = now() where id = m.id;
  perform public._audit('Buka Edit', 'mt', m.id, m.no, 'Approved', 'Pending Approval', null, jsonb_build_object('note', p_note, 'by', me.id));
end $$;

create or replace function public.mt_item_interchange(p_item uuid, p_part_number uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); mi public.mt_items; m public.material_tickets; np public.part_numbers;
begin
  select * into mi from public.mt_items where id = p_item for update;
  if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
  select * into m from public.material_tickets where id = mi.mt_id for update;
  if not m.edit_open then perform public._fail('MT belum dibuka untuk edit oleh Maintenance Manager.'); end if;
  if public._mt_has_po(m.id) then perform public._fail('MT sudah memiliki PO dan terkunci. Batalkan PO terlebih dahulu.'); end if;
  if mi.qty_issued > 0 then perform public._fail(format('Item %s sudah dikeluarkan Store dan tidak dapat diganti.', mi.pn)); end if;
  select * into np from public.part_numbers where id = p_part_number;
  if np.id is null then perform public._fail('PN pengganti wajib dipilih dari Master Part Number (didaftarkan Engineering).'); end if;
  if not np.active then perform public._fail(format('PN %s tidak aktif.', np.pn)); end if;
  if np.id = mi.part_number_id then perform public._fail('PN pengganti sama dengan PN saat ini.'); end if;
  -- stok PN pengganti belum dicek Store: seluruh qty menjadi kebutuhan pembelian
  update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = np.id, pn = np.pn, description = np.description,
    uom = np.uom, qty_available = 0,
    remarks = btrim(concat_ws(' ', nullif(remarks, ''), nullif(format('Interchange %s → %s. %s', mi.pn, np.pn, btrim(coalesce(p_note, ''))), '')))
  where id = mi.id;
  update public.material_tickets set updated_at = now() where id = m.id;
  perform public._audit('Interchange PN', 'mt', m.id, m.no, null, null, format('%s → %s', mi.pn, np.pn), jsonb_build_object('item', mi.line_no, 'from', mi.pn, 'to', np.pn, 'note', p_note, 'by', me.id));
end $$;

-- approve ulang oleh MM menutup akses edit (MT terkunci kembali)
create or replace function public.mt_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Pending Approval' then perform public._fail(format('MT tidak sedang menunggu approval (saat ini %s).', m.stage)); end if;
  if p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  if p_decision = 'Rejected' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
  update public.material_tickets set stage = p_decision::public.mt_stage, approved_by = me.id, approved_by_name = public._uname(me),
    approved_at = now(), approval_note = coalesce(p_note, ''), edit_open = false, edit_requested_at = null, updated_at = now()
  where id = m.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'mt', m.id, m.no, 'Pending Approval', p_decision,
    case when m.edit_open then 'Kunci kembali setelah edit' end, jsonb_build_object('note', p_note));
end $$;

revoke all on function public._mt_has_po(uuid) from public, anon;
grant execute on function public._mt_has_po(uuid) to authenticated;
revoke all on function public.mt_edit_request(uuid, text) from public, anon;
grant execute on function public.mt_edit_request(uuid, text) to authenticated;
revoke all on function public.mt_edit_open(uuid, text) from public, anon;
grant execute on function public.mt_edit_open(uuid, text) to authenticated;
revoke all on function public.mt_item_interchange(uuid, uuid, text) from public, anon;
grant execute on function public.mt_item_interchange(uuid, uuid, text) to authenticated;

-- ============================================ (3) Exim Ekspor / Impor ===========================================
-- Biaya Exim hanya IDR. PO: Impor saja. RO: Ekspor (kirim ke vendor) + Impor (kembali dari vendor).
-- Impor: PIB/CN, Shipper, Date of Shipment, AWB, Freight Cost (freight_cost), Duty Tax. Ekspor: Shipper, Date of Shipment, AWB, Freight Cost (exp_freight_cost).
alter table public.repair_orders add column if not exists exp_freight_cost numeric(18, 2) not null default 0 check (exp_freight_cost >= 0);

-- kunci yang tidak dikirim = tidak diubah, sehingga form Ekspor dan Impor disimpan terpisah
create or replace function public.exim_update(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; r public.repair_orders; v_before jsonb; v_after jsonb;
begin
  if coalesce(public._jnum(p, 'freight_cost', 0), 0) < 0 or coalesce(public._jnum(p, 'duty_tax', 0), 0) < 0 or coalesce(public._jnum(p, 'exp_freight_cost', 0), 0) < 0 then
    perform public._fail('Freight Cost dan Duty Tax tidak boleh negatif.');
  end if;
  if p_doc = 'po' then
    if p ?| array['exp_shipper', 'exp_awb', 'exp_ship_date', 'exp_freight_cost'] then perform public._fail('PO hanya terhubung ke proses Impor.'); end if;
    select * into o from public.purchase_orders where id = p_id for update;
    if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('pib_cn', o.pib_cn, 'imp_shipper', o.imp_shipper, 'imp_awb', o.imp_awb, 'imp_ship_date', o.imp_ship_date, 'exim_note', o.exim_note, 'freight_cost', o.freight_cost, 'duty_tax', o.duty_tax);
    update public.purchase_orders set
      pib_cn = public._jtxt(p, 'pib_cn', pib_cn), imp_shipper = public._jtxt(p, 'imp_shipper', imp_shipper), imp_awb = public._jtxt(p, 'imp_awb', imp_awb),
      imp_ship_date = case when p ? 'imp_ship_date' then nullif(btrim(coalesce(p ->> 'imp_ship_date', '')), '')::date else imp_ship_date end,
      exim_note = public._jtxt(p, 'exim_note', exim_note), freight_cost = coalesce(public._jnum(p, 'freight_cost', freight_cost), 0),
      duty_tax = coalesce(public._jnum(p, 'duty_tax', duty_tax), 0), exim_currency = 'IDR'
    where id = o.id
    returning jsonb_build_object('pib_cn', pib_cn, 'imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note, 'freight_cost', freight_cost, 'duty_tax', duty_tax) into v_after;
    perform public._audit('Update Exim', 'po', o.id, o.no, null, null, null, jsonb_build_object('from', v_before, 'to', v_after, 'by', me.id));
  elsif p_doc = 'ro' then
    select * into r from public.repair_orders where id = p_id for update;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    v_before := jsonb_build_object('exp_shipper', r.exp_shipper, 'exp_awb', r.exp_awb, 'exp_ship_date', r.exp_ship_date, 'exp_freight_cost', r.exp_freight_cost,
      'pib_cn', r.pib_cn, 'imp_shipper', r.imp_shipper, 'imp_awb', r.imp_awb, 'imp_ship_date', r.imp_ship_date, 'exim_note', r.exim_note, 'freight_cost', r.freight_cost, 'duty_tax', r.duty_tax);
    update public.repair_orders set
      exp_shipper = public._jtxt(p, 'exp_shipper', exp_shipper), exp_awb = public._jtxt(p, 'exp_awb', exp_awb),
      exp_ship_date = case when p ? 'exp_ship_date' then nullif(btrim(coalesce(p ->> 'exp_ship_date', '')), '')::date else exp_ship_date end,
      exp_freight_cost = coalesce(public._jnum(p, 'exp_freight_cost', exp_freight_cost), 0),
      pib_cn = public._jtxt(p, 'pib_cn', pib_cn), imp_shipper = public._jtxt(p, 'imp_shipper', imp_shipper), imp_awb = public._jtxt(p, 'imp_awb', imp_awb),
      imp_ship_date = case when p ? 'imp_ship_date' then nullif(btrim(coalesce(p ->> 'imp_ship_date', '')), '')::date else imp_ship_date end,
      exim_note = public._jtxt(p, 'exim_note', exim_note), freight_cost = coalesce(public._jnum(p, 'freight_cost', freight_cost), 0),
      duty_tax = coalesce(public._jnum(p, 'duty_tax', duty_tax), 0), exim_currency = 'IDR'
    where id = r.id
    returning jsonb_build_object('exp_shipper', exp_shipper, 'exp_awb', exp_awb, 'exp_ship_date', exp_ship_date, 'exp_freight_cost', exp_freight_cost,
      'pib_cn', pib_cn, 'imp_shipper', imp_shipper, 'imp_awb', imp_awb, 'imp_ship_date', imp_ship_date, 'exim_note', exim_note, 'freight_cost', freight_cost, 'duty_tax', duty_tax) into v_after;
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
  o.freight_cost, o.duty_tax, o.exim_currency, ''::text as eo_no,
  o.pib_cn, 0::numeric(18, 2) as exp_freight_cost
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
  r.freight_cost, r.duty_tax, r.exim_currency, r.eo_no,
  r.pib_cn, r.exp_freight_cost
from public.repair_orders r
join public.ro_items i on i.ro_id = r.id
left join lateral (
  select rn.no as last_rn_no, rn.rn_date as last_rn_date
  from public.rn_items ri join public.receiving_notices rn on rn.id = ri.rn_id
  where ri.ro_item_id = i.id order by rn.rn_date desc, rn.no desc limit 1
) rcv on true;
