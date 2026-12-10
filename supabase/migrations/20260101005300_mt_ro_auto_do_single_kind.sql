-- (1) MT jenis RO: tanpa stock check Store dan tanpa approval MM. Setelah terbit langsung Approved (siap ditarik ke Repair Order);
--     bila ada PN baru, menunggu Engineering mendaftarkan PN lalu otomatis Approved.
--     MT RO otomatis Closed setelah seluruh itemnya dibuatkan RO.
-- (2) Delivery Order: satu form (Material). US Component dipilih sebagai referensi opsional pada DO yang sama
--     (kolom kind tetap terisi 'US Component' bila merujuk komponen, untuk laporan & data lama).

-- ------------------------------------------------------------------ (1) MT RO otomatis
create or replace function public._mt_ro_auto(p_mt uuid) returns void language plpgsql security definer set search_path = public as $$
declare t public.material_tickets;
begin
  select * into t from public.material_tickets where id = p_mt;
  if t.id is null or t.mt_kind <> 'RO' then return; end if;
  -- terbit / PN baru sudah didaftarkan → Approved otomatis
  if t.stage in ('Submitted', 'Pending Approval') and not t.edit_open and t.approved_at is null
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and i.pn_status <> 'OK') then
    update public.mt_items set qty_available = 0 where mt_id = t.id and qty_available is null;
    update public.material_tickets set stage = 'Approved', approved_at = now(), approved_by_name = 'Otomatis (MT RO)', updated_at = now() where id = t.id;
    perform public._audit('Approve', 'mt', t.id, t.no, t.stage::text, 'Approved', 'Otomatis: MT jenis RO tanpa stock check & approval MM');
  -- seluruh item sudah dibuatkan RO → Closed otomatis
  elsif t.stage = 'Approved' and not t.edit_open and exists (select 1 from public.mt_items i where i.mt_id = t.id)
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and i.qty_ordered < i.qty_request) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = t.id;
    perform public._audit('Close', 'mt', t.id, t.no, 'Approved', 'Closed', 'Otomatis: seluruh item sudah dibuatkan Repair Order');
  end if;
end $$;
revoke all on function public._mt_ro_auto(uuid) from public, anon, authenticated;

create or replace function public._mt_ro_skip_check() returns trigger language plpgsql as $$
begin
  perform public._mt_ro_auto(new.mt_id);
  return null;
end $$;
-- dijalankan di akhir transaksi agar seluruh item MT sudah tersimpan
drop trigger if exists mt_ro_skip_check on public.mt_items;
create constraint trigger mt_ro_skip_check after insert or update of pn_status, qty_ordered, qty_request on public.mt_items
  deferrable initially deferred for each row execute function public._mt_ro_skip_check();

-- MT RO yang masih menunggu (stock check / approval) diteruskan otomatis
do $$ declare r record; begin
  for r in select id from public.material_tickets where mt_kind = 'RO' and stage in ('Submitted', 'Pending Approval', 'Approved') loop
    perform public._mt_ro_auto(r.id);
  end loop;
end $$;

-- ------------------------------------------------------------------ (2) DO satu jenis
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; r public.repair_orders; j public.job_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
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
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end, nullif(c.customer_name, ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;
  if r.id is null and c.id is null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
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
      if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''));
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
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, r.no, p ->> 'our_ref'), jsonb_build_object('items', n, 'ro', r.no, 'us_component', c.id));
  return v_id;
end $$;

-- ------------------------------------------------------------------ batal MT
-- Pemohon (role apa pun yang dapat menerbitkan MT) dapat membatalkan MT sebelum disetujui; MT RO (otomatis Approved) dapat dibatalkan selama belum dibuatkan RO.
create or replace function public.mt_cancel(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require(variadic enum_range(null::public.app_role)); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.requested_by <> me.id then perform public._fail('Hanya pemohon yang dapat membatalkan MT.'); end if;
  if not (m.stage in ('Submitted', 'Pending Approval')
      or (m.mt_kind = 'RO' and m.stage = 'Approved' and not exists (select 1 from public.ro_items r join public.mt_items i on i.id = r.mt_item_id where i.mt_id = m.id))) then
    perform public._fail(format('MT berstatus %s tidak dapat dibatalkan.', m.stage));
  end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan pembatalan wajib diisi.'); end if;
  update public.material_tickets set stage = 'Cancelled', approval_note = p_note, edit_open = false, updated_at = now() where id = m.id;
  perform public._audit('Cancel', 'mt', m.id, m.no, m.stage::text, 'Cancelled', null, jsonb_build_object('note', p_note));
end $$;
