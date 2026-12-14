-- Format PO AT-069 mengikuti sheet PO pada "ISIAN FIELD SESUAI DENGAN FORM.xlsx":
--  (22) Sub Total, (23) Disc, (24) Shipping Cost, (25) Bank fee, (26) Misc Charges / Hazmat Fee, (27) Grand Total.
--  Vat tetap ada sebagai isian: baris Vat hanya tercetak bila Vat > 0 (vendor lokal). Disc = kolom lama other_amount (potongan).
--  Grand Total = (Sub Total − Disc) + Vat + Shipping Cost + Bank fee + Misc/Hazmat.
--  (5) Bill To & (6) Ship To dapat diubah per PO (nilai awal alamat Avtek), External Ref, (28) tick box dokumen yang wajib disertakan vendor.
--  Harga satuan PO 4 desimal (contoh USD 0,177).

alter table public.purchase_orders
  add column if not exists shipping_cost numeric(18, 2) not null default 0 check (shipping_cost >= 0),
  add column if not exists bank_fee numeric(18, 2) not null default 0 check (bank_fee >= 0),
  add column if not exists misc_charges numeric(18, 2) not null default 0 check (misc_charges >= 0),
  add column if not exists bill_lines text[] not null default array['PT AVTEK TRANSUTAMA', 'Jl. Kemukus No 32 Blok A18', 'Jakarta 11110', 'Phone : +62216900088', 'Tax Nbr. 0017776089037000'],
  add column if not exists ship_lines text[] not null default array['PT AVTEK TRANSUTAMA', 'Pergudangan Bizhub, Blok GJ3-5-6', 'Jl Raya Serpong, Gunung Sindur', 'Bogor, Jawa Barat, Indonesia - 16340', 'Phone : +622175675007', 'exim@avtektransutama.com'],
  add column if not exists external_ref text not null default 'PLEASE RELEASE THE ORDER SHIP COMPLETE. Kindly Notify once shipping paperwork and Tracking available',
  -- PO lama tercetak tanpa centang (seperti sebelumnya); PO baru memakai nilai awal seperti contoh form
  add column if not exists delivery_docs text[] not null default '{}';
alter table public.purchase_orders alter column delivery_docs set default array['Certificate of Conformance', 'FAA Form 8130 / JAR Form 1', 'Packing Slip'];
alter table public.po_items add column if not exists remarks text not null default '';

-- harga satuan 4 desimal; v_rekap_po memakai kolom ini sehingga dibuat ulang (definisi sama dengan 0012)
drop view if exists public.v_rekap_po;
alter table public.po_items alter column unit_price type numeric(18, 4);
create view public.v_rekap_po with (security_invoker = true) as
select o.id as po_id, o.po_date, o.no as po_no, o.vendor_name, i.line_no, i.description, i.pn, i.qty, i.uom, i.condition,
  o.internal_ref, o.reference, o.currency, i.unit_price, o.status as po_status,
  o.imp_shipper, o.imp_awb, o.imp_ship_date, o.exim_note,
  rn.rn_date, rn.no as rn_no, ri.qty as rn_qty, ri.uom as rn_uom, ri.expiry_date, rn.received_by_name, ri.inspection_status
from public.purchase_orders o
join public.po_items i on i.po_id = o.id
left join public.rn_items ri on ri.po_item_id = i.id
left join public.receiving_notices rn on rn.id = ri.rn_id;
revoke all on public.v_rekap_po from anon, public;
grant select on public.v_rekap_po to authenticated;

-- po_create: dari 20260101005000_po_moq_mt_interchange_exim.sql + Shipping Cost, Bank fee, Misc/Hazmat, keterangan item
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
  if coalesce((p ->> 'other_amount')::numeric, 0) < 0 or coalesce((p ->> 'shipping_cost')::numeric, 0) < 0
     or coalesce((p ->> 'bank_fee')::numeric, 0) < 0 or coalesce((p ->> 'misc_charges')::numeric, 0) < 0 then
    perform public._fail('Disc, Shipping Cost, Bank fee, dan Misc Charges / Hazmat Fee tidak boleh negatif.');
  end if;
  v_no := 'PO.' || public._pad(public._next_no('PO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.purchase_orders (no, reference, vendor_name, vendor_lines, buyer, ship_via, method, terms, fob, currency, comments,
    other_amount, vat_rate, shipping_cost, bank_fee, misc_charges, internal_note, created_by)
  values (v_no, coalesce(p ->> 'reference', ''), v_hdr,
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'currency', 'IDR'), coalesce(p ->> 'comments', ''),
    coalesce((p ->> 'other_amount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    coalesce((p ->> 'shipping_cost')::numeric, 0), coalesce((p ->> 'bank_fee')::numeric, 0), coalesce((p ->> 'misc_charges')::numeric, 0),
    coalesce(p ->> 'internal_note', ''), me.id)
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
    insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
    values (v_id, n, mp.id, coalesce(mi.pn, mp.pn), coalesce(mi.description, mp.description), q, mp.uom,
      coalesce(nullif(x ->> 'condition', ''), 'NEW'), coalesce(x ->> 'lead_time', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id,
      coalesce(iv.id, case when nullif(btrim(coalesce(x ->> 'vendor_name', '')), '') is null then vd.id end),
      coalesce(iv.name, nullif(btrim(coalesce(x ->> 'vendor_name', '')), ''), v_hdr), v_mtq, v_moq, btrim(coalesce(x ->> 'remarks', '')));
  end loop;
  update public.purchase_orders set internal_ref = coalesce(nullif(p ->> 'internal_ref', ''), array_to_string(mts, ', ')) where id = v_id;
  perform public._audit('Create', 'po', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', v_hdr, 'vendors', to_jsonb(names)));
  return v_id;
end $$;

-- Isian cetak PO/RO: dari 20260101001700_print_actual_values.sql + (PO) Bill To, Ship To, External Ref, tick box dokumen.
-- Hanya kunci yang dikirim yang diubah (kunci yang tidak ada tetap seperti semula).
create or replace function public.po_ro_set_print_fields(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing'); v_no text;
  v_docs text[] := array['Certificate of Conformance', 'DAC Form 21-18 Rev.1 (10/05)', 'FAA Form 8130 / JAR Form 1', 'Certificate of Origin', 'Packing Slip'];
  v_bad text;
begin
  if p_doc = 'po' then
    if p ? 'delivery_docs' then
      if jsonb_typeof(p -> 'delivery_docs') <> 'array' then perform public._fail('Isian dokumen yang disertakan tidak valid.'); end if;
      select d into v_bad from jsonb_array_elements_text(p -> 'delivery_docs') d where not (d = any (v_docs)) limit 1;
      if v_bad is not null then perform public._fail(format('Dokumen %s tidak ada pada form AT-069.', v_bad)); end if;
    end if;
    if (p ? 'bill_lines' and jsonb_typeof(p -> 'bill_lines') <> 'array') or (p ? 'ship_lines' and jsonb_typeof(p -> 'ship_lines') <> 'array') then
      perform public._fail('Bill To / Ship To tidak valid.');
    end if;
    update public.purchase_orders set
      ship_attn = case when p ? 'ship_attn' then btrim(coalesce(p ->> 'ship_attn', '')) else ship_attn end,
      signer_name = coalesce(nullif(btrim(p ->> 'signer_name'), ''), signer_name), signer_title = coalesce(nullif(btrim(p ->> 'signer_title'), ''), signer_title),
      bill_lines = case when p ? 'bill_lines' then array(select btrim(l) from jsonb_array_elements_text(p -> 'bill_lines') l where btrim(l) <> '') else bill_lines end,
      ship_lines = case when p ? 'ship_lines' then array(select btrim(l) from jsonb_array_elements_text(p -> 'ship_lines') l where btrim(l) <> '') else ship_lines end,
      external_ref = case when p ? 'external_ref' then btrim(coalesce(p ->> 'external_ref', '')) else external_ref end,
      delivery_docs = case when p ? 'delivery_docs' then array(select d from unnest(v_docs) with ordinality as x(d, k) where d in (select jsonb_array_elements_text(p -> 'delivery_docs')) order by k) else delivery_docs end
    where id = p_id returning no into v_no;
  elsif p_doc = 'ro' then
    update public.repair_orders set signer_name = coalesce(nullif(btrim(p ->> 'signer_name'), ''), signer_name), signer_title = coalesce(nullif(btrim(p ->> 'signer_title'), ''), signer_title)
    where id = p_id returning no into v_no;
  else perform public._fail('Jenis dokumen harus PO atau RO.');
  end if;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  perform public._audit('Update Print Fields', p_doc, p_id, v_no, null, null, null, p || jsonb_build_object('by', me.id));
end $$;

-- _doc_cost: dari 20260101006500_donny_cost_adjust_reserve_correct.sql; total PO kini = Grand Total (termasuk Shipping Cost, Bank fee, Misc/Hazmat),
-- sehingga harga modal per item ikut menanggung biaya tersebut. RO tidak berubah (charges = 0).
create or replace function public._doc_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cur text; v_sub numeric; v_less numeric; v_vat_rate numeric; v_rate numeric; v_fx numeric; v_cfx numeric; v_chg numeric := 0;
  v_freight numeric; v_duty numeric; v_exp numeric; v_ph numeric; v_oc jsonb; v_other numeric; v_net numeric; v_vat numeric; v_total numeric; v_idr numeric;
begin
  if p_doc = 'po' then
    select o.currency, coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = o.id), 0), o.other_amount, o.vat_rate, o.fx_rate, o.cost_fx_rate,
      o.freight_cost, o.duty_tax, 0, o.ph_storage_cost, o.other_costs, o.shipping_cost + o.bank_fee + o.misc_charges
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_oc, v_chg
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
  v_sub := round(v_sub, 2); v_net := round(v_sub - coalesce(v_less, 0), 2); v_vat := round(v_net * coalesce(v_vat_rate, 0) / 100, 2);
  v_total := v_net + v_vat + coalesce(v_chg, 0);
  v_idr := case when v_rate is not null then round(v_total * v_rate, 2) + v_freight + v_duty + v_exp + v_ph + v_other end;
  return jsonb_build_object('currency', v_cur, 'sub', v_sub, 'less', coalesce(v_less, 0), 'vat', v_vat, 'charges', coalesce(v_chg, 0), 'total', v_total,
    'rate', v_rate, 'rate_source', case when v_cur = 'IDR' then 'IDR' when v_cfx is not null then 'cost' when v_rate is not null then 'print' end,
    'goods_idr', case when v_rate is not null then round(v_total * v_rate, 2) end,
    'freight', v_freight, 'duty', v_duty, 'exp_freight', v_exp, 'ph_storage', v_ph, 'other_costs', coalesce(v_oc, '[]'::jsonb), 'other', v_other,
    'total_idr', v_idr, 'factor', case when v_idr is not null and v_sub > 0 then v_idr / v_sub end);
end $$;
revoke all on function public._doc_cost(text, uuid) from public, anon, authenticated;
