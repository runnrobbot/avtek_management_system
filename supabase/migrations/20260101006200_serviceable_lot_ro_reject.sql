-- Perbaikan teknis stok & komponen (DO US Component tetap tidak menunggu dokumen release, sesuai keputusan di KONFIRMASI.md):
-- (2) Lot dengan kondisi tidak laik pakai (U/S, Unserviceable, AR / As Removed, BER, Scrap) tidak dihitung stok tersedia dan
--     tidak dapat dikeluarkan lewat Pick List maupun DO. Data lot tidak diubah; kolom baru qty_unserviceable di ringkasan stok.
-- (3) Komponen customer yang kembali dari vendor tetapi Rejected saat inspeksi RN tidak lagi tertahan "At Vendor":
--     status kembali WIP dengan catatan. Bila dikirim ulang ke vendor dengan DO yang merujuk RO yang sama, status menjadi At Vendor.

-- ------------------------------------------------------------------ (2) kondisi laik pakai
create or replace function public._cond_serviceable(p text) returns boolean language sql immutable as $$
  select regexp_replace(upper(coalesce(p, '')), '[^A-Z]', '', 'g') not in ('US', 'UNSERVICEABLE', 'AR', 'ASREMOVED', 'BER', 'SCRAP', 'SCRAPPED')
$$;

create or replace function public.stock_available(p_pn uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0) from public.stock_lots
  where part_number_id = p_pn and status = 'Available' and (expiry_date is null or expiry_date >= current_date) and public._cond_serviceable(condition)
$$;

create or replace view public.v_stock_summary with (security_invoker = true) as
select p.id as part_number_id, p.pn, p.description, p.alt_pn, p.uom, p.category, p.type_code,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date) and public._cond_serviceable(l.condition)), 0) as qty_available,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and l.expiry_date < current_date), 0) as qty_expired,
  coalesce(sum(l.qty) filter (where l.status = 'Hold'), 0) as qty_hold,
  count(l.id) filter (where l.qty > 0) as lot_count,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and not public._cond_serviceable(l.condition)), 0) as qty_unserviceable
from public.part_numbers p
left join public.stock_lots l on l.part_number_id = p.id
group by p.id;

create or replace function public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store', 'production');
  m public.material_tickets; x jsonb; mi public.mt_items; l record; v_id uuid; v_no text; v_line uuid; n integer := 0; q numeric; left_q numeric; take numeric;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  select * into m from public.material_tickets where id = p_mt_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail(format('Material hanya dapat dikeluarkan dari MT yang sudah disetujui (saat ini %s).', m.stage)); end if;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'mt_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', m.id, m.jo_id, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), coalesce(nullif(btrim(p ->> 'on_duty'), ''), case when me.role = 'store' then public._uname(me) else '' end), 'Issued', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid and mt_id = m.id for update;
    if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty %s harus lebih dari 0.', mi.pn)); end if;
    if q > mi.qty_request - mi.qty_issued then perform public._fail(format('Qty %s (%s) melebihi saldo MT (%s).', mi.pn, public._q(q), public._q(mi.qty_request - mi.qty_issued))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, mi.id, mi.part_number_id, mi.pn, mi.description, q, mi.uom, coalesce(nullif(x ->> 'remarks', ''), 'MT ' || m.no))
    returning id into v_line;
    -- FEFO: lot laik pakai dengan expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
    left_q := q;
    for l in select id, qty from public.stock_lots
             where part_number_id = mi.part_number_id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
               and public._cond_serviceable(condition)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired / kondisi U/S tidak dihitung).', mi.pn, public._q(q), public._q(q - left_q))); end if;
    update public.mt_items set qty_issued = qty_issued + q where id = mi.id;
  end loop;

  if not exists (select 1 from public.mt_items where mt_id = m.id and qty_issued < qty_request) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
    perform public._audit('Auto Close', 'mt', m.id, m.no, 'Approved', 'Closed', v_no);
    if m.jo_id is not null then
      update public.us_components set status = 'WIP', stage_note = 'Material lengkap (' || m.no || ')', updated_at = now()
      where jo_id = m.jo_id and status = 'Awaiting Parts';
    end if;
  end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', m.no, jsonb_build_object('items', n));
  return v_id;
end $$;

-- ------------------------------------------------------------------ (2)(3) Delivery Order
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; r public.repair_orders; j public.job_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean;
begin
  -- DO ke vendor (RO): tujuan, Reff Internal, dan item dari RO bila tidak diisi
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
  end if;
  -- DO US Component ke customer: komponen harus selesai dan SVC
  if coalesce(p ->> 'us_component_id', '') <> '' then
    if r.id is not null then perform public._fail('Pilih salah satu referensi: RO atau US Component.'); end if;
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
    if c.status <> 'Completed' then perform public._fail(format('Komponen belum selesai proses (status %s).', c.status)); end if;
    if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then 'Serviceability belum dinilai.' else format('Komponen %s tidak dapat dikirim sebagai serviceable.', c.svc) end); end if;
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;
  v_out := r.id is null and c.id is null;   -- hanya DO barang stok AVTEK yang mengurangi stok
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end, nullif(c.customer_name, ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;
  if v_out and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    perform public._fail('DO minimal berisi satu item.');
  end if;
  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to), coalesce(nullif(p ->> 'your_ref', ''), c.customer_wo, ''), coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id)
  returning id into v_id;
  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if v_out and mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
        select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
      end if;
      if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if v_out and mp.id is null then
        perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO barang stok mengurangi stok, jadi PN wajib terdaftar dan ada stoknya. Pengiriman komponen customer / ke vendor pilih referensi US Component atau Repair Order.', n, btrim(x ->> 'pn')));
      end if;
      insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''))
      returning * into di;
      if v_out then
        -- FEFO, hanya lot laik pakai (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
        left_q := di.qty;
        for l in select id, qty from public.stock_lots
                 where part_number_id = mp.id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
                   and public._cond_serviceable(condition)
                 order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
          exit when left_q <= 0;
          take := least(l.qty, left_q);
          perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null, 'Delivery Order');
          left_q := left_q - take;
        end loop;
        if left_q > 0 then
          perform public._fail(format('Stok eligible %s tidak cukup untuk DO: dikirim %s, tersedia %s (Hold / Rejected / Expired / kondisi U/S tidak dihitung).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
        end if;
      end if;
    end loop;
  elsif c.id is not null then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'EA', '');
    n := 1;
  else
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    select v_id, ri.line_no, ri.part_number_id, ri.pn, ri.description, ri.sn, ri.qty, ri.uom, ri.remarks from public.ro_items ri where ri.ro_id = r.id order by ri.line_no;
    get diagnostics n = row_count;
  end if;
  if c.id is not null then
    update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, r.no, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_component', c.id, 'stock_out', v_out));
  return v_id;
end $$;

-- ------------------------------------------------------------------ (3) RN dari RO: Rejected
create or replace function public._rn_ro_rejected() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rn text;
begin
  if new.inspection_status = 'Rejected' and old.inspection_status is distinct from 'Rejected' and new.ro_item_id is not null then
    select no into v_rn from public.receiving_notices where id = new.rn_id;
    update public.us_components u set status = 'WIP', updated_at = now(),
      stage_note = 'Ditolak saat diterima kembali dari vendor (' || v_rn || '): ' || btrim(new.inspection_note)
        || ' — kirim ulang ke vendor (DO dengan RO yang sama) atau proses internal.'
    from public.ro_items ri join public.repair_orders r on r.id = ri.ro_id
    where ri.id = new.ro_item_id and u.id = r.us_component_id and u.status = 'At Vendor';
  end if;
  return null;
end $$;
revoke all on function public._rn_ro_rejected() from public, anon, authenticated;
drop trigger if exists rn_items_ro_rejected on public.rn_items;
create trigger rn_items_ro_rejected after update of inspection_status on public.rn_items
  for each row execute function public._rn_ro_rejected();
