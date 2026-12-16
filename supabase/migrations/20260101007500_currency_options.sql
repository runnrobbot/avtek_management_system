-- 0075 · Pilihan mata uang dokumen: USD, EUR, GBP, IDR, SGD, AUD (permintaan Firman, 16 Des 2026)
-- Berlaku untuk mata uang harga RQ/SQ, PO, dan RO (sebelumnya RQ/SQ hanya IDR/USD; PO/RO IDR/USD/EUR/SGD).
-- Tidak berubah: "Cetak dalam" (konversi cetak) tetap hanya IDR <-> USD; dokumen EUR/GBP/SGD/AUD dicetak apa adanya.
-- Biaya Exim tetap IDR.

create or replace function public._currency_ok(p text) returns boolean
language sql immutable set search_path = public as $$
  select p in ('USD', 'EUR', 'GBP', 'IDR', 'SGD', 'AUD')
$$;
revoke all on function public._currency_ok(text) from public, anon;
grant execute on function public._currency_ok(text) to authenticated;

-- ganti constraint daftar mata uang lama (nama constraint dibuat otomatis; dicari dari definisinya)
do $$
declare t text; c record;
begin
  foreach t in array array['quotations', 'purchase_orders', 'repair_orders'] loop
    for c in select conname from pg_constraint
             where conrelid = format('public.%I', t)::regclass and contype = 'c'
               and pg_get_constraintdef(oid) ~ '\(currency = ANY' and pg_get_constraintdef(oid) !~ 'print_currency' loop
      execute format('alter table public.%I drop constraint %I', t, c.conname);
    end loop;
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_currency_list_chk');
    execute format('alter table public.%I add constraint %I check (public._currency_ok(currency))', t, t || '_currency_list_chk');
  end loop;
end $$;

-- doc_set_currency: dari 20260101002200_print_currency; daftar mata uang harga RO mengikuti _currency_ok.
create or replace function public.doc_set_currency(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles; v_no text; v_cur text; v_status text; v_recv numeric;
  v_pc text := nullif(btrim(coalesce(p ->> 'print_currency', '')), '');
  v_rate numeric := nullif(btrim(coalesce(p ->> 'fx_rate', '')), '')::numeric;
begin
  if p_doc = 'quotation' then
    me := public._require('sales');
    select no, currency, status::text into v_no, v_cur, v_status from public.quotations where id = p_id for update;
    if v_no is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if v_status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s. Mata uang cetak hanya dapat diubah saat Draft.', v_no, v_status)); end if;
  elsif p_doc = 'po' then
    me := public._require('purchasing');
    select no, currency, status into v_no, v_cur, v_status from public.purchase_orders where id = p_id for update;
    if v_no is null then perform public._fail('PO tidak ditemukan.'); end if;
  elsif p_doc = 'ro' then
    me := public._require('purchasing');
    select no, currency, status into v_no, v_cur, v_status from public.repair_orders where id = p_id for update;
    if v_no is null then perform public._fail('RO tidak ditemukan.'); end if;
    if coalesce(p ->> 'currency', '') <> '' and p ->> 'currency' <> v_cur then
      if not public._currency_ok(p ->> 'currency') then perform public._fail('Mata uang harus USD, EUR, GBP, IDR, SGD, atau AUD.'); end if;
      select coalesce(sum(qty_received), 0) into v_recv from public.ro_items where ro_id = p_id;
      if v_recv > 0 then perform public._fail(format('RO %s sudah ada penerimaan. Mata uang harga tidak dapat diubah.', v_no)); end if;
      v_cur := p ->> 'currency';
    end if;
  else
    perform public._fail('Jenis dokumen harus quotation, PO, atau RO.');
  end if;
  if v_status = 'Cancelled' then perform public._fail(format('%s sudah dibatalkan.', v_no)); end if;
  if v_pc is not null and v_pc not in ('IDR', 'USD') then perform public._fail('Mata uang cetak harus IDR atau USD.'); end if;
  if v_pc = v_cur then v_pc := null; end if;
  if v_pc is not null then
    if v_cur not in ('IDR', 'USD') then perform public._fail(format('Harga dalam %s tidak dapat dikonversi. Konversi hanya IDR ↔ USD.', v_cur)); end if;
    if v_rate is null or v_rate <= 0 then perform public._fail('Kurs (Rp per 1 USD) wajib diisi dan lebih dari 0.'); end if;
  end if;

  if p_doc = 'quotation' then
    update public.quotations set print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end, updated_at = now() where id = p_id;
  elsif p_doc = 'po' then
    update public.purchase_orders set print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end where id = p_id;
  else
    update public.repair_orders set currency = v_cur, print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end where id = p_id;
  end if;
  perform public._audit('Update Currency', p_doc, p_id, v_no, null, coalesce(v_pc, v_cur), case when v_pc is not null then 'Kurs ' || v_rate end,
    jsonb_build_object('currency', v_cur, 'print_currency', v_pc, 'fx_rate', v_rate, 'by', me.id));
end $$;
revoke all on function public.doc_set_currency(text, uuid, jsonb) from public, anon;
grant execute on function public.doc_set_currency(text, uuid, jsonb) to authenticated;

-- po_update: dari 20260101007400_uom_master_stock_per_uom; daftar mata uang mengikuti _currency_ok.
create or replace function public.po_update(p_id uuid, p jsonb, p_items jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.purchase_orders; h jsonb := coalesce(p -> 'header', '{}'::jsonb); v_has_rn boolean; vd public.vendors;
  x jsonb; it public.po_items; mi public.mt_items; m public.material_tickets; mp public.part_numbers;
  q numeric; v_price numeric; need numeric; v_mtq numeric; v_ex numeric; v_moq text; v_keep uuid[] := '{}'; n integer; v_before jsonb; k text;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.status = 'Cancelled' then perform public._fail(format('PO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  v_has_rn := exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id);
  v_before := to_jsonb(o);

  -- ---------- header
  foreach k in array array['other_amount', 'shipping_cost', 'bank_fee', 'misc_charges', 'vat_rate'] loop
    if h ? k and coalesce(public._jnum(h, k, 0), 0) < 0 then perform public._fail('Disc, Shipping Cost, Bank fee, Misc Charges / Hazmat Fee, dan Vat tidak boleh negatif.'); end if;
  end loop;
  if coalesce(public._jnum(h, 'vat_rate', 0), 0) > 100 then perform public._fail('Vat maksimal 100%.'); end if;
  if coalesce(h ->> 'vendor_id', '') <> '' and (h ->> 'vendor_id')::uuid is distinct from o.vendor_id then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; vendor tidak dapat diganti.', o.no)); end if;
    select * into vd from public.vendors where id = (h ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
    update public.purchase_orders set vendor_id = vd.id, vendor_name = vd.name where id = o.id;
    update public.po_items set vendor_id = vd.id, vendor_name = vd.name where po_id = o.id;
  end if;
  if coalesce(h ->> 'currency', '') <> '' and h ->> 'currency' <> o.currency then
    if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; currency tidak dapat diubah.', o.no)); end if;
    if not public._currency_ok(h ->> 'currency') then perform public._fail('Mata uang harus USD, EUR, GBP, IDR, SGD, atau AUD.'); end if;
    -- mata uang cetak & kurs biaya mengikuti currency lama: dikosongkan (diisi ulang lewat isian currency di bawah)
    update public.purchase_orders set currency = h ->> 'currency', print_currency = null, cost_fx_rate = null where id = o.id;
  end if;
  if h ? 'vendor_lines' and jsonb_typeof(h -> 'vendor_lines') <> 'array' then perform public._fail('Alamat vendor tidak valid.'); end if;
  update public.purchase_orders set
    reference = public._jtxt(h, 'reference', reference), buyer = public._jtxt(h, 'buyer', buyer), ship_via = public._jtxt(h, 'ship_via', ship_via),
    method = public._jtxt(h, 'method', method), terms = public._jtxt(h, 'terms', terms), fob = public._jtxt(h, 'fob', fob),
    comments = case when h ? 'comments' then coalesce(h ->> 'comments', '') else comments end,
    internal_ref = public._jtxt(h, 'internal_ref', internal_ref), internal_note = case when h ? 'internal_note' then coalesce(h ->> 'internal_note', '') else internal_note end,
    vendor_lines = case when h ? 'vendor_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'vendor_lines') l where btrim(l) <> '') else vendor_lines end,
    vat_rate = coalesce(public._jnum(h, 'vat_rate', vat_rate), 0), other_amount = coalesce(public._jnum(h, 'other_amount', other_amount), 0),
    shipping_cost = coalesce(public._jnum(h, 'shipping_cost', shipping_cost), 0), bank_fee = coalesce(public._jnum(h, 'bank_fee', bank_fee), 0),
    misc_charges = coalesce(public._jnum(h, 'misc_charges', misc_charges), 0)
  where id = o.id;
  select * into o from public.purchase_orders where id = p_id;

  -- ---------- item
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('PO minimal berisi satu item.'); end if;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    -- hapus item yang tidak ada lagi
    for it in select * from public.po_items where po_id = o.id and not (id = any (v_keep)) loop
      if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; item tidak dapat dihapus.', o.no)); end if;
      if it.mt_item_id is not null then
        update public.mt_items set qty_ordered = greatest(0, qty_ordered - coalesce(it.mt_qty, it.qty)),
          moq_extra = moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty)) where id = it.mt_item_id;
      end if;
      delete from public.po_items where id = it.id;
    end loop;
    n := 0;
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1;
      q := coalesce(public._jnum(x, 'qty', 0), 0); v_price := coalesce(public._jnum(x, 'unit_price', 0), 0); v_moq := btrim(coalesce(x ->> 'moq_note', ''));
      if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if coalesce(x ->> 'id', '') <> '' then
        select * into it from public.po_items where id = (x ->> 'id')::uuid and po_id = o.id for update;
        if it.id is null then perform public._fail(format('Baris %s: item tidak ada pada PO ini.', n)); end if;
        if v_has_rn and (q <> it.qty or v_price <> it.unit_price or public._uom_pick(x ->> 'uom', it.uom) <> it.uom) then
          perform public._fail(format('PO %s sudah ada penerimaan barang; qty, harga, dan UOM %s tidak dapat diubah.', o.no, it.pn));
        end if;
        v_mtq := it.mt_qty;
        if q <> it.qty and it.mt_item_id is not null then
          select * into mi from public.mt_items where id = it.mt_item_id for update;
          select * into m from public.material_tickets where id = mi.mt_id;
          -- kembalikan bagian item ini, lalu hitung ulang seperti saat PO dibuat
          mi.qty_ordered := greatest(0, mi.qty_ordered - coalesce(it.mt_qty, it.qty));
          mi.moq_extra := mi.moq_extra + greatest(0, it.qty - coalesce(it.mt_qty, it.qty));
          need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
          if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
          v_mtq := least(q, need); v_ex := q - v_mtq;
          if v_ex > 0 and v_moq = '' then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need))); end if;
          if v_ex > mi.moq_extra then
            perform public._fail(format('Qty PO %s melebihi kebutuhan MT sebanyak %s: kelebihan (MOQ) wajib diajukan dan disetujui Maintenance Manager (disetujui: %s).',
              mi.pn, public._q(v_ex), public._q(mi.moq_extra)));
          end if;
          update public.mt_items set qty_ordered = mi.qty_ordered + v_mtq, moq_extra = mi.moq_extra - v_ex where id = mi.id;
        end if;
        if it.mt_item_id is not null and q - coalesce(v_mtq, q) > 0 and v_moq = '' then perform public._fail(format('Baris %s: isi alasan MOQ.', n)); end if;
        update public.po_items set qty = q, unit_price = v_price, mt_qty = v_mtq, uom = public._uom_pick(x ->> 'uom', uom),
          condition = coalesce(nullif(btrim(x ->> 'condition'), ''), condition), lead_time = public._jtxt(x, 'lead_time', lead_time),
          remarks = public._jtxt(x, 'remarks', remarks), moq_note = case when it.mt_item_id is not null and q - coalesce(v_mtq, q) > 0 then v_moq else '' end,
          line_no = -n
        where id = it.id;
      else
        -- item baru dari MT Approved (seperti saat membuat PO)
        if v_has_rn then perform public._fail(format('PO %s sudah ada penerimaan barang; tambah item lewat PO baru.', o.no)); end if;
        if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item baru harus dari Material Ticket.', n)); end if;
        select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
        if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
        select * into m from public.material_tickets where id = mi.mt_id;
        if m.stage <> 'Approved' or m.mt_kind = 'RO' then perform public._fail(format('PO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
        need := mi.qty_request - coalesce(mi.qty_available, 0) - mi.qty_ordered;
        if need <= 0 then perform public._fail(format('Kebutuhan pembelian %s pada MT %s sudah dipesan seluruhnya.', mi.pn, m.no)); end if;
        if q > need and v_moq = '' then perform public._fail(format('Qty PO %s (%s) melebihi kebutuhan MT %s (%s): isi alasan MOQ.', mi.pn, public._q(q), m.no, public._q(need))); end if;
        v_mtq := least(q, need);
        update public.mt_items set qty_ordered = qty_ordered + v_mtq where id = mi.id;
        select * into mp from public.part_numbers where id = mi.part_number_id;
        -- MOQ & pengajuan ganti PN diperiksa trigger po_item_mt_guard
        insert into public.po_items (po_id, line_no, part_number_id, pn, description, qty, uom, condition, lead_time, unit_price, mt_id, mt_item_id, vendor_id, vendor_name, mt_qty, moq_note, remarks)
        values (o.id, -n, mp.id, mi.pn, mi.description, q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)), coalesce(nullif(btrim(x ->> 'condition'), ''), 'NEW'), coalesce(x ->> 'lead_time', ''), v_price,
          m.id, mi.id, o.vendor_id, o.vendor_name, v_mtq, case when q > need then v_moq else '' end, btrim(coalesce(x ->> 'remarks', '')));
      end if;
    end loop;
    update public.po_items set line_no = -line_no where po_id = o.id;
    -- Internal REF otomatis (nomor MT) bila tidak diisi
    if not (h ? 'internal_ref') then
      update public.purchase_orders set internal_ref = coalesce((select string_agg(distinct t.no, ', ') from public.po_items i join public.material_tickets t on t.id = i.mt_id where i.po_id = o.id), '') where id = o.id;
    end if;
  end if;

  -- ---------- bagian lain (validasi & audit masing-masing)
  if p ? 'currency' then perform public.doc_set_currency('po', o.id, p -> 'currency'); end if;
  if p ? 'print' then perform public.po_ro_set_print_fields('po', o.id, p -> 'print'); end if;
  if p ? 'extra' then perform public.po_ro_set_extra('po', o.id, p -> 'extra'); end if;
  if p ? 'exim' then perform public.exim_update('po', o.id, p -> 'exim'); end if;
  if p ? 'costs' then perform public.po_ro_set_costs('po', o.id, p -> 'costs'); end if;

  select * into o from public.purchase_orders where id = p_id;
  perform public._audit('Edit', 'po', o.id, o.no, null, null, null,
    jsonb_build_object('by', me.id, 'items', p_items is not null, 'changes', (select coalesce(jsonb_agg(jsonb_build_object('field', e.key, 'from', v_before -> e.key, 'to', e.value)), '[]'::jsonb)
      from jsonb_each(to_jsonb(o)) e where e.key in ('vendor_name', 'currency', 'reference', 'buyer', 'ship_via', 'method', 'terms', 'fob', 'comments', 'internal_ref', 'vat_rate', 'other_amount', 'shipping_cost', 'bank_fee', 'misc_charges')
        and (v_before -> e.key) is distinct from e.value)));
end $$;

