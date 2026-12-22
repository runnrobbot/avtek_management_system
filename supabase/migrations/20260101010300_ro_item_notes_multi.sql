-- 0103 (Firman, 22 Des): Notes item RO bisa lebih dari satu. Setiap notes dicetak sebagai baris tersendiri di tabel item AT-107
-- (di bawah item terakhir, setelah satu baris kosong), digabung dari Full Description sampai Remaks, tebal.
-- Kolom baru item_notes (text[]) menggantikan item_note (0101; isinya dipindahkan, kolom lama dibiarkan sebagai arsip).
-- ro_update disalin dari 20260101010200_ro_full_edit.sql dengan header item_notes (array) menggantikan item_note.

alter table public.repair_orders add column if not exists item_notes text[] not null default '{}';
update public.repair_orders set item_notes = array[btrim(item_note)] where btrim(item_note) <> '' and item_notes = '{}';

-- Rapikan daftar notes: dipangkas, baris kosong dibuang; maks. 20 notes, masing-masing 2000 karakter.
create or replace function public._ro_notes(p jsonb) returns text[]
language plpgsql immutable set search_path = public as $$
declare v text[];
begin
  if p is null or jsonb_typeof(p) = 'null' then return '{}'; end if;
  if jsonb_typeof(p) <> 'array' then perform public._fail('Notes item tidak valid.'); end if;
  v := array(select left(btrim(e), 2000) from jsonb_array_elements_text(p) with ordinality as x(e, k) where btrim(e) <> '' order by k);
  if coalesce(array_length(v, 1), 0) > 20 then perform public._fail('Notes item maksimal 20 baris.'); end if;
  return v;
end $$;

-- Purchasing (dan Maintenance Manager): isi / ubah Notes item (daftar). Dipanggil setelah ro_create.
create or replace function public.ro_set_item_notes(p_id uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.repair_orders; v text[] := public._ro_notes(p_notes);
begin
  select * into o from public.repair_orders where id = p_id for update;
  if o.id is null then perform public._fail('RO tidak ditemukan.'); end if;
  if o.item_notes = v then return; end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  update public.repair_orders set item_notes = v where id = o.id;
  perform public._audit('Update', 'ro', o.id, o.no, null, null, 'Notes item',
    jsonb_build_object('field', 'item_notes', 'from', to_jsonb(o.item_notes), 'to', to_jsonb(v)));
end $$;

-- 0101 tetap dapat dipanggil: satu notes = daftar berisi satu baris.
create or replace function public.ro_set_item_note(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ro_set_item_notes(p_id, case when btrim(coalesce(p_note, '')) = '' then '[]'::jsonb else jsonb_build_array(p_note) end);
end $$;

create or replace function public.ro_update(p_id uuid, p jsonb, p_items jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('purchasing');
  o public.repair_orders; h jsonb := coalesce(p -> 'header', '{}'::jsonb); v_has_rn boolean; vd public.vendors;
  x jsonb; it public.ro_items; mi public.mt_items; m public.material_tickets; mp public.part_numbers;
  q numeric; v_price numeric; rest numeric; v_keep uuid[] := '{}'; n integer := 0; v_before jsonb; k text; v_pkg boolean; v_pkg_before text; v_pkg_after text;
begin
  select * into o from public.repair_orders where id = p_id for update;
  if o.id is null then perform public._fail('RO tidak ditemukan.'); end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  v_has_rn := exists (select 1 from public.rn_items r join public.ro_items i on i.id = r.ro_item_id where i.ro_id = o.id);
  v_before := to_jsonb(o);

  -- ---------- header
  foreach k in array array['vendor_lines', 'bill_lines', 'ship_lines', 'comments', 'item_notes'] loop
    if h ? k and jsonb_typeof(h -> k) <> 'array' then perform public._fail('Isian alamat / Comments tidak valid.'); end if;
  end loop;
  if h ? 'discount' and coalesce(public._jnum(h, 'discount', 0), 0) < 0 then perform public._fail('Discount tidak boleh negatif.'); end if;
  if h ? 'vat_rate' and (coalesce(public._jnum(h, 'vat_rate', 0), 0) < 0 or coalesce(public._jnum(h, 'vat_rate', 0), 0) > 100) then perform public._fail('PPN harus 0–100%.'); end if;
  if h ? 'vendor_name' and btrim(coalesce(h ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if coalesce(h ->> 'vendor_id', '') <> '' and (h ->> 'vendor_id')::uuid is distinct from o.vendor_id then
    select * into vd from public.vendors where id = (h ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if v_has_rn and ((vd.id is not null) or (h ? 'vendor_name' and btrim(h ->> 'vendor_name') <> o.vendor_name)) then
    perform public._fail(format('RO %s sudah ada penerimaan barang; vendor tidak dapat diganti.', o.no));
  end if;
  update public.repair_orders set
    vendor_id = coalesce(vd.id, vendor_id),
    vendor_name = coalesce(vd.name, case when h ? 'vendor_name' then btrim(h ->> 'vendor_name') else vendor_name end),
    vendor_lines = case when h ? 'vendor_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'vendor_lines') l where btrim(l) <> '') else vendor_lines end,
    bill_lines = case when h ? 'bill_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'bill_lines') l where btrim(l) <> '') else bill_lines end,
    ship_lines = case when h ? 'ship_lines' then array(select btrim(l) from jsonb_array_elements_text(h -> 'ship_lines') l where btrim(l) <> '') else ship_lines end,
    comments = case when h ? 'comments' then array(select btrim(l) from jsonb_array_elements_text(h -> 'comments') l where btrim(l) <> '') else comments end,
    reference = public._jtxt(h, 'reference', reference), eo_no = btrim(public._jtxt(h, 'eo_no', eo_no)), buyer = public._jtxt(h, 'buyer', buyer),
    ship_via = public._jtxt(h, 'ship_via', ship_via), method = public._jtxt(h, 'method', method), terms = public._jtxt(h, 'terms', terms), fob = public._jtxt(h, 'fob', fob),
    item_notes = case when h ? 'item_notes' then public._ro_notes(h -> 'item_notes') else item_notes end,
    vat_rate = coalesce(public._jnum(h, 'vat_rate', vat_rate), 0), discount = coalesce(public._jnum(h, 'discount', discount), 0)
  where id = o.id;

  -- ---------- item
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RO minimal berisi satu item.'); end if;
    select coalesce(string_agg(line_no::text, ', ' order by line_no), '-') into v_pkg_before from public.ro_items where ro_id = o.id and package_detail;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    -- hapus item yang tidak ada lagi: qty kembali ke sisa MT
    for it in select * from public.ro_items where ro_id = o.id and not (id = any (v_keep)) loop
      if v_has_rn then perform public._fail(format('RO %s sudah ada penerimaan barang; item tidak dapat dihapus.', o.no)); end if;
      if it.mt_item_id is not null then update public.mt_items set qty_ordered = greatest(0, qty_ordered - it.qty) where id = it.mt_item_id; end if;
      delete from public.ro_items where id = it.id;
    end loop;
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1;
      q := coalesce(public._jnum(x, 'qty', 0), 0); v_price := coalesce(public._jnum(x, 'unit_price', 0), 0);
      if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      v_pkg := coalesce((x ->> 'package_detail')::boolean, false);   -- rincian paket (0100): harga dipaksa 0 oleh trigger
      if v_price < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
      if coalesce(x ->> 'id', '') <> '' then
        select * into it from public.ro_items where id = (x ->> 'id')::uuid and ro_id = o.id for update;
        if it.id is null then perform public._fail(format('Baris %s: item tidak ada pada RO ini.', n)); end if;
        if v_has_rn and (q <> it.qty or public._uom_pick(x ->> 'uom', it.uom) <> it.uom) then
          perform public._fail(format('RO %s sudah ada penerimaan barang; qty dan UOM %s tidak dapat diubah.', o.no, it.pn));
        end if;
        if q <> it.qty and it.mt_item_id is not null then
          select * into mi from public.mt_items where id = it.mt_item_id for update;
          select * into m from public.material_tickets where id = mi.mt_id;
          rest := mi.qty_request - (mi.qty_ordered - it.qty);
          if q > rest then perform public._fail(format('Qty RO %s (%s) melebihi sisa MT %s yang belum dibuatkan RO (%s).', it.pn, public._q(q), m.no, public._q(greatest(rest, 0)))); end if;
          update public.mt_items set qty_ordered = qty_ordered - it.qty + q where id = mi.id;
        end if;
        update public.ro_items set qty = q, unit_price = v_price, uom = public._uom_pick(x ->> 'uom', uom),
          sn = btrim(public._jtxt(x, 'sn', sn)), description = coalesce(nullif(btrim(x ->> 'description'), ''), description),
          remarks = public._jtxt(x, 'remarks', remarks), package_detail = v_pkg, line_no = -n
        where id = it.id;
      else
        -- item baru dari MT jenis RO yang disetujui (seperti saat membuat RO)
        if v_has_rn then perform public._fail(format('RO %s sudah ada penerimaan barang; tambah item lewat RO baru.', o.no)); end if;
        if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item baru harus dari Material Ticket jenis RO.', n)); end if;
        select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
        if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
        select * into m from public.material_tickets where id = mi.mt_id;
        if m.mt_kind <> 'RO' then perform public._fail(format('RO hanya dapat dibuat dari MT jenis RO (%s: %s).', m.no, m.mt_kind)); end if;
        if m.stage <> 'Approved' then perform public._fail(format('RO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
        rest := mi.qty_request - mi.qty_ordered;
        if q > rest then perform public._fail(format('Qty RO %s (%s) melebihi sisa MT %s yang belum dibuatkan RO (%s).', mi.pn, public._q(q), m.no, public._q(greatest(rest, 0)))); end if;
        select * into mp from public.part_numbers where id = mi.part_number_id;
        if mp.id is null then perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number.', n, mi.pn)); end if;
        update public.mt_items set qty_ordered = qty_ordered + q where id = mi.id;
        insert into public.ro_items (ro_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks, unit_price, mt_id, mt_item_id, package_detail)
        values (o.id, -n, mp.id, mi.pn, coalesce(nullif(btrim(x ->> 'description'), ''), mi.description), btrim(coalesce(x ->> 'sn', '')), q,
          public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)), coalesce(x ->> 'remarks', ''), v_price, m.id, mi.id, v_pkg);
      end if;
    end loop;
    update public.ro_items set line_no = -line_no where ro_id = o.id;
    if (select package_detail from public.ro_items where ro_id = o.id order by line_no limit 1) then
      perform public._fail('Item pertama RO tidak dapat menjadi rincian paket (rincian mengikuti harga item di atasnya).');
    end if;
    select coalesce(string_agg(line_no::text, ', ' order by line_no), '-') into v_pkg_after from public.ro_items where ro_id = o.id and package_detail;
  end if;

  -- ---------- bagian lain (validasi & audit masing-masing)
  if p ? 'disc' then perform public.ro_set_disc_pct(o.id, public._jnum(p -> 'disc', 'pct', null), public._jnum(p -> 'disc', 'amount', null)); end if;
  if p ? 'currency' then perform public.doc_set_currency('ro', o.id, p -> 'currency'); end if;
  if p ? 'print' then perform public.po_ro_set_print_fields('ro', o.id, p -> 'print'); end if;
  if p ? 'extra' then perform public.po_ro_set_extra('ro', o.id, p -> 'extra'); end if;
  if p ? 'exim' then perform public.exim_update('ro', o.id, p -> 'exim'); end if;
  if p ? 'costs' then perform public.po_ro_set_costs('ro', o.id, p -> 'costs'); end if;

  select * into o from public.repair_orders where id = p_id;
  perform public._audit('Edit', 'ro', o.id, o.no, null, null, null,
    jsonb_build_object('by', me.id, 'items', p_items is not null, 'package_detail', case when v_pkg_before is distinct from v_pkg_after then jsonb_build_object('from', v_pkg_before, 'to', v_pkg_after) end, 'changes', (select coalesce(jsonb_agg(jsonb_build_object('field', e.key, 'from', v_before -> e.key, 'to', e.value)), '[]'::jsonb)
      from jsonb_each(to_jsonb(o)) e where e.key in ('vendor_name', 'vendor_lines', 'bill_lines', 'ship_lines', 'reference', 'eo_no', 'buyer', 'ship_via', 'method', 'terms', 'fob',
        'comments', 'item_notes', 'vat_rate', 'discount', 'disc_pct', 'currency')
        and (v_before -> e.key) is distinct from e.value)));
end $$;

revoke all on function public.ro_update(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.ro_update(uuid, jsonb, jsonb) to authenticated;

revoke all on function public.ro_set_item_notes(uuid, jsonb), public._ro_notes(jsonb) from public, anon;
grant execute on function public.ro_set_item_notes(uuid, jsonb) to authenticated;
