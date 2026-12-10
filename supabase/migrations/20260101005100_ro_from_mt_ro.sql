-- Repair Order ditarik dari Material Ticket jenis RO (bukan dari US Component).
-- Setiap item RO baru wajib merujuk item MT jenis RO yang disetujui MM; qty RO dibatasi sisa qty MT yang belum dibuatkan RO.
-- US Component tertaut otomatis bila JO pada MT berasal dari US Component (status komponen menjadi At Vendor seperti sebelumnya).
-- MT jenis RO tidak dibuatkan PO.

alter table public.repair_orders add column if not exists mt_id uuid references public.material_tickets (id);
alter table public.ro_items
  add column if not exists mt_id uuid references public.material_tickets (id),
  add column if not exists mt_item_id uuid references public.mt_items (id);
create index if not exists repair_orders_mt_idx on public.repair_orders (mt_id);
create index if not exists ro_items_mt_item_idx on public.ro_items (mt_item_id);

create or replace function public.ro_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  vd public.vendors;
  me public.profiles := public._require('purchasing');
  c public.us_components; x jsonb; mp public.part_numbers; mi public.mt_items; m public.material_tickets; n integer := 0; v_id uuid; v_no text;
  q numeric; rest numeric; v_mt uuid; v_jo uuid; mts text[] := '{}';
begin
  if btrim(coalesce(p ->> 'vendor_name', '')) = '' then perform public._fail('Vendor wajib diisi.'); end if;
  if coalesce(p ->> 'vendor_id', '') <> '' then
    select * into vd from public.vendors where id = (p ->> 'vendor_id')::uuid;
    if vd.id is null then perform public._fail('Vendor tidak ditemukan di Master Vendor.'); end if;
    if not vd.active then perform public._fail(format('Vendor %s berstatus Deactive.', vd.name)); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RO minimal berisi satu item.'); end if;
  -- MT pertama menjadi referensi header (JO & US Component)
  select mt.id, mt.jo_id into v_mt, v_jo from public.mt_items i join public.material_tickets mt on mt.id = i.mt_id
  where i.id = nullif(p_items -> 0 ->> 'mt_item_id', '')::uuid;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Komponen berstatus %s tidak dapat dibuatkan RO.', c.status)); end if;
    if exists (select 1 from public.repair_orders where us_component_id = c.id and status in ('Issued', 'Partially Received')) then
      perform public._fail('Komponen ini masih memiliki RO aktif.');
    end if;
  elsif v_jo is not null then
    -- tautan otomatis: komponen dari JO pada MT, hanya bila masih dapat dikirim ke vendor
    select u.* into c from public.job_orders j join public.us_components u on u.id = j.us_component_id
    where j.id = v_jo and u.status not in ('Delivered', 'Completed', 'At Vendor')
      and not exists (select 1 from public.repair_orders r where r.us_component_id = u.id and r.status in ('Issued', 'Partially Received'))
    for update of u;
  end if;
  v_no := 'RO.' || public._pad(public._next_no('RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.repair_orders (no, reference, vendor_name, vendor_lines, bill_lines, ship_lines, buyer, ship_via, method, terms, fob, scope, comments,
    discount, vat_rate, us_component_id, jo_id, eo_no, created_by, mt_id)
  values (v_no, coalesce(p ->> 'reference', ''), btrim(p ->> 'vendor_name'),
    coalesce(array(select jsonb_array_elements_text(p -> 'vendor_lines')), '{}'), coalesce(array(select jsonb_array_elements_text(p -> 'bill_lines')), '{}'),
    coalesce(array(select jsonb_array_elements_text(p -> 'ship_lines')), '{}'), coalesce(p ->> 'buyer', ''), coalesce(p ->> 'ship_via', ''),
    coalesce(p ->> 'method', ''), coalesce(p ->> 'terms', ''), coalesce(p ->> 'fob', ''), coalesce(p ->> 'scope', ''),
    coalesce(array(select jsonb_array_elements_text(p -> 'comments')), '{}'), coalesce((p ->> 'discount')::numeric, 0), coalesce((p ->> 'vat_rate')::numeric, 0),
    c.id, coalesce(c.jo_id, v_jo), btrim(coalesce(p ->> 'eo_no', '')), me.id, v_mt)
  returning id into v_id;
  if vd.id is not null then update public.repair_orders set vendor_id = vd.id where id = v_id; end if;
  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; mi := null; m := null;
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    if coalesce(x ->> 'mt_item_id', '') = '' then perform public._fail(format('Baris %s: item RO wajib berasal dari Material Ticket jenis RO.', n)); end if;
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid for update;
    if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
    select * into m from public.material_tickets where id = mi.mt_id;
    if m.mt_kind <> 'RO' then perform public._fail(format('RO hanya dapat dibuat dari MT jenis RO (%s: %s).', m.no, m.mt_kind)); end if;
    if m.stage <> 'Approved' then perform public._fail(format('RO hanya dapat dibuat dari MT yang disetujui Maintenance Manager (%s: %s).', m.no, m.stage)); end if;
    rest := mi.qty_request - mi.qty_ordered;
    if q > rest then perform public._fail(format('Qty RO %s (%s) melebihi sisa MT %s yang belum dibuatkan RO (%s).', mi.pn, public._q(q), m.no, public._q(greatest(rest, 0)))); end if;
    update public.mt_items set qty_ordered = qty_ordered + q where id = mi.id;
    select * into mp from public.part_numbers where id = mi.part_number_id;
    if mp.id is null then perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number.', n, mi.pn)); end if;
    if not (m.no = any (mts)) then mts := mts || m.no; end if;
    insert into public.ro_items (ro_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks, unit_price, mt_id, mt_item_id)
    values (v_id, n, mp.id, mi.pn, mi.description, btrim(coalesce(x ->> 'sn', '')), q, coalesce(nullif(mi.uom, ''), mp.uom, 'EA'),
      coalesce(x ->> 'remarks', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id);
  end loop;
  if c.id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Di vendor (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'ro', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name', 'us_component', c.pn));
  return v_id;
end $$;

-- MT jenis RO dikerjakan lewat Repair Order, bukan PO
create or replace function public._po_item_not_mt_ro() returns trigger language plpgsql as $$
begin
  if new.mt_id is not null and exists (select 1 from public.material_tickets where id = new.mt_id and mt_kind = 'RO') then
    raise exception 'MT jenis RO dibuatkan Repair Order, bukan PO (%).', new.pn using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists po_item_not_mt_ro on public.po_items;
create trigger po_item_not_mt_ro before insert on public.po_items for each row execute function public._po_item_not_mt_ro();
