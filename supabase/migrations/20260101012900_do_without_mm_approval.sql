-- 0129 (Firman, 24 Des): approval Maintenance Manager untuk DO dihapus. DO langsung terbit saat dibuat Store, seperti sebelum 0123.
--   1. do_create langsung menjalankan akibat DO: komponen Delivered / At Vendor, barang RO dicatat TEMPORARY STOCK. do_decide dihapus.
--   2. DO yang masih menunggu approval diterbitkan otomatis; yang sudah tidak memenuhi syarat (mis. komponen WPT, RO dibatalkan) menjadi Rejected
--      dengan alasannya, dan DO baru dapat dibuat. DO yang pernah ditolak MM tetap Rejected.
--   3. Koreksi DO: PN, Qty, UOM, tambah / hapus item DO ke vendor kini dapat dikoreksi setelah terbit; selisihnya dicatat sebagai TEMPORARY STOCK.
--      DO lama yang sudah memotong stok tetap terkunci.
--   Penahanan DO selama komponen WPT (0128) tetap berlaku. Jalankan setelah 0128, sebelum redeploy.
do $mig$
begin
  if to_regprocedure('public.do_correct(uuid,jsonb,jsonb,text)') is null or to_regprocedure('public._us_done(text,text)') is null then
    raise exception 'Jalankan migration 0124 sampai 0128 terlebih dahulu.';
  end if;
end $mig$;

-- ------------------------------------------------------------------ (1) akibat DO
create or replace function public._do_apply(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d public.delivery_orders; r public.repair_orders; c public.us_components; i public.do_items;
begin
  select * into d from public.delivery_orders where id = p_id for update;
  if d.ro_id is not null then
    select * into r from public.repair_orders where id = d.ro_id;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
  end if;
  for i in select * from public.do_items where do_id = d.id order by line_no loop
    if i.us_component_id is not null then
      select * into c from public.us_components where id = i.us_component_id for update;
      if c.status = 'Delivered' then perform public._fail(format('Komponen %s / SN %s sudah dikirim.', c.pn, c.sn)); end if;
      if not public._us_done(c.status::text, c.svc::text) then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
      if c.status::text = 'WPT' then perform public._fail(format('Komponen %s / SN %s masih WPT (Waiting Payment); DO belum dapat dibuat. Setelah pembayaran diterima, PPIC mengubah statusnya ke WSP atau Completed.', c.pn, c.sn)); end if;
      if c.svc <> 'SVC' then perform public._fail(format('Komponen %s / SN %s %s tidak dapat dikirim sebagai serviceable.', c.pn, c.sn, c.svc)); end if;
      update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || d.no || ')', updated_at = now() where id = c.id;
    end if;
    if d.ro_id is not null then
      perform public._temp_stock_log(i.part_number_id, i.pn, i.sn, i.uom, -i.qty, 'do', d.id, d.no, i.id, i.line_no, r.mt_id, r.no, 'Dikirim ke vendor', d.shipped_by);
    end if;
  end loop;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || d.no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('WIP', 'WAP', 'WPT', 'WSP') and not public._us_done(status::text, svc::text);
  end if;
end $$;
revoke all on function public._do_apply(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.do_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('store');
  c public.us_components; c1 public.us_components; r public.repair_orders; j public.job_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  v_comps uuid[] := '{}';
  v_us boolean := false;   -- DO komponen customer: merujuk US Component langsung
begin
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
    if coalesce(p ->> 'us_component_id', '') <> '' then perform public._fail('Pilih salah satu referensi: US Component atau RO.'); end if;
  else
    if coalesce(p ->> 'us_component_id', '') = '' then perform public._fail('Pilih referensi DO: US Component atau Repair Order.'); end if;
    select * into c1 from public.us_components where id = (p ->> 'us_component_id')::uuid;
    if c1.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    v_us := true;
  end if;

  -- item bawaan bila tidak diisi
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    if r.id is not null then
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
        'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
    else
      p_items := jsonb_build_array(jsonb_build_object('us_component_id', c1.id));
    end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('DO minimal berisi satu item.'); end if;

  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end,
    nullif(btrim(c1.customer_name), ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Tear Down Report', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;

  -- US Component: validasi komponen lebih dulu (kolom us_component_id DO = komponen pertama)
  if v_us then
    for x in select * from jsonb_array_elements(p_items) loop
      if coalesce(x ->> 'us_component_id', '') = '' then
        perform public._fail('DO US Component: setiap item wajib komponen US Component yang dirujuk.');
      end if;
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid for update;
      if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      if c.id <> c1.id then perform public._fail(format('Komponen %s / SN %s bukan US Component yang dirujuk DO ini.', c.pn, c.sn)); end if;
      if c.id = any (v_comps) then perform public._fail(format('Komponen %s / SN %s tercantum dua kali.', c.pn, c.sn)); end if;
      if c.status = 'Delivered' then perform public._fail(format('Komponen %s / SN %s sudah dikirim.', c.pn, c.sn)); end if;
      if not public._us_done(c.status::text, c.svc::text) then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
      if c.status::text = 'WPT' then perform public._fail(format('Komponen %s / SN %s masih WPT (Waiting Payment); DO belum dapat dibuat. Setelah pembayaran diterima, PPIC mengubah statusnya ke WSP atau Completed.', c.pn, c.sn)); end if;
      if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then format('Serviceability komponen %s / SN %s belum dinilai.', c.pn, c.sn) else format('Komponen %s / SN %s %s tidak dapat dikirim sebagai serviceable.', c.pn, c.sn, c.svc) end); end if;
      v_comps := v_comps || c.id;
    end loop;
    select * into c from public.us_components where id = v_comps[1];
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;

  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id, status)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to),
    coalesce(nullif(p ->> 'your_ref', ''), nullif(c.customer_wo, ''), ''),
    coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, 'Approved')
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if v_us then
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(c.pn)) limit 1;
      insert into public.do_items (do_id, line_no, part_number_id, us_component_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, c.id, c.pn, coalesce(nullif(btrim(x ->> 'description'), ''), c.description), c.sn, 1, 'Each', coalesce(x ->> 'remarks', ''));
      continue;
    end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
    end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', ''));
  end loop;
  perform public._do_apply(v_id);   -- langsung berlaku, tanpa approval
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(r.no, j.jo_no, c1.pn, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'stock_out', false));
  return v_id;
end $function$;

drop function if exists public.do_decide(uuid, text, text);

CREATE OR REPLACE FUNCTION public.do_us_options(p_search text DEFAULT ''::text)
 RETURNS TABLE(id uuid, pn text, sn text, description text, customer_name text, customer_address text, customer_city text, customer_province text, customer_country text, customer_wo text, jo_no text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s text := '%' || btrim(coalesce(p_search, '')) || '%';
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  return query
  select c.id, c.pn, c.sn, c.description, coalesce(nullif(cu.name, ''), c.customer_name), coalesce(cu.address, ''), coalesce(cu.city, ''), coalesce(cu.province, ''),
    coalesce(cu.country, ''), c.customer_wo, j.jo_no
  from public.us_components c left join public.job_orders j on j.id = c.jo_id left join public.customers cu on cu.id = c.customer_id
  where public._us_done(c.status::text, c.svc::text) and c.svc = 'SVC' and c.status::text <> 'WPT'   -- belum dibayar: ditahan
    and (c.pn ilike s or c.sn ilike s or c.customer_name ilike s or c.customer_wo ilike s or coalesce(j.jo_no, '') ilike s)
  order by c.updated_at desc
  limit 30;
end $function$;

-- ------------------------------------------------------------------ (2) DO yang masih menunggu approval
do $mig$
declare d public.delivery_orders; v_err text;
begin
  for d in select * from public.delivery_orders where status = 'Pending Approval' order by created_at loop
    v_err := null;
    begin
      perform public._do_apply(d.id);
    exception when others then v_err := sqlerrm;
    end;
    update public.delivery_orders set status = case when v_err is null then 'Approved' else 'Rejected' end,
      approval_note = coalesce('Tidak dapat diterbitkan otomatis: ' || v_err, '') where id = d.id;
    perform public._audit(case when v_err is null then 'Create' else 'Reject' end, 'do', d.id, d.no, 'Pending Approval', case when v_err is null then 'Shipped' else 'Rejected' end, d.our_ref,
      jsonb_build_object('note', coalesce(v_err, 'Approval Maintenance Manager dihapus; DO terbit otomatis (0129)')));
  end loop;
end $mig$;
alter table public.delivery_orders alter column status set default 'Approved';
alter table public.delivery_orders drop constraint if exists delivery_orders_status_chk;
alter table public.delivery_orders add constraint delivery_orders_status_chk check (status in ('Approved', 'Rejected'));

-- ------------------------------------------------------------------ (3) koreksi DO (dari 0124)
create or replace function public.do_correct(p_id uuid, p jsonb, p_items jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store'); d public.delivery_orders; i public.do_items; mp public.part_numbers; x jsonb; n integer := 0;
  v_keep uuid[]; v_uom text; v_pn text; changes jsonb := '[]'::jsonb; v_text boolean;
  r public.repair_orders; v_log boolean;
begin
  select * into d from public.delivery_orders where id = p_id for update;
  if d.id is null then perform public._fail('DO tidak ditemukan.'); end if;
  if d.shipped_by is distinct from me.id and me.role <> 'maintenance_manager' then perform public._fail(format('Koreksi %s hanya dapat dilakukan oleh pembuat dokumen.', d.no)); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan koreksi wajib diisi.'); end if;
  if d.status = 'Rejected' then perform public._fail('DO yang ditolak tidak dapat dikoreksi.'); end if;

  v_text := coalesce(p -> 'header', '{}'::jsonb) <> '{}'::jsonb or jsonb_array_length(coalesce(p -> 'items', '[]'::jsonb)) > 0;
  if v_text then perform public.doc_correct('do', p_id, p, p_reason); end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'null' then
    if d.ro_id is null then perform public._fail('Item DO US Component mengikuti komponennya dan tidak dapat diganti.'); end if;
    if exists (select 1 from public.stock_ledger g where g.doc_type = 'do' and g.doc_id = d.id and g.lot_id is not null) then
      perform public._fail('PN, Qty, UOM, dan jumlah item DO lama yang sudah memotong stok tidak dapat diubah.');
    end if;
    select * into r from public.repair_orders where id = d.ro_id;
    -- DO yang tercatat TEMPORARY STOCK: selisih koreksi ikut dicatat, baris lama tidak diubah
    v_log := exists (select 1 from public.stock_ledger g where g.doc_type = 'do' and g.doc_id = d.id and g.movement::text = 'TEMPORARY STOCK');
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('DO minimal berisi satu item.'); end if;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    if exists (select 1 from unnest(v_keep) k group by k having count(*) > 1)
       or exists (select 1 from unnest(v_keep) k where not exists (select 1 from public.do_items q where q.id = k and q.do_id = d.id)) then
      perform public._fail('Item tidak ditemukan pada dokumen ini.');
    end if;
    for i in select * from public.do_items where do_id = d.id and not (id = any (v_keep)) order by line_no loop
      changes := changes || jsonb_build_array(jsonb_build_object('item', i.line_no || '. ' || i.pn, 'field', 'item', 'from', i.pn || ' x ' || trim_scale(i.qty) || ' ' || i.uom, 'to', null));
      if v_log then perform public._temp_stock_log(i.part_number_id, i.pn, i.sn, i.uom, i.qty, 'do', d.id, d.no, i.id, i.line_no, r.mt_id, r.no, 'Koreksi DO: item dihapus', me.id); end if;
      delete from public.do_items where id = i.id;
    end loop;
    update public.do_items set line_no = -line_no where do_id = d.id;   -- nomor baris disusun ulang tanpa bentrok
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; v_pn := btrim(coalesce(x ->> 'pn', ''));
      if v_pn = '' then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_pn) limit 1;
      v_pn := coalesce(mp.pn, v_pn);
      if coalesce(x ->> 'id', '') = '' then
        if btrim(coalesce(x ->> 'description', '')) = '' and mp.id is null then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
        insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
        values (d.id, n, mp.id, v_pn, coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
          (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', '')) returning * into i;
        changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || i.pn, 'field', 'item', 'from', null, 'to', i.pn || ' x ' || trim_scale(i.qty) || ' ' || i.uom));
        if v_log then perform public._temp_stock_log(i.part_number_id, i.pn, i.sn, i.uom, -i.qty, 'do', d.id, d.no, i.id, n, r.mt_id, r.no, 'Koreksi DO: item ditambah', me.id); end if;
        continue;
      end if;
      select * into i from public.do_items where id = (x ->> 'id')::uuid;
      v_uom := case when upper(btrim(coalesce(x ->> 'uom', ''))) = upper(i.uom) then i.uom else public._uom_pick(x ->> 'uom', mp.uom) end;
      if i.pn is distinct from v_pn then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'pn', 'from', i.pn, 'to', v_pn)); end if;
      if i.qty <> (x ->> 'qty')::numeric then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'qty', 'from', trim_scale(i.qty), 'to', trim_scale((x ->> 'qty')::numeric))); end if;
      if i.uom is distinct from v_uom then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'uom', 'from', i.uom, 'to', v_uom)); end if;
      if v_log and (i.pn is distinct from v_pn or i.uom is distinct from v_uom) then
        perform public._temp_stock_log(i.part_number_id, i.pn, i.sn, i.uom, i.qty, 'do', d.id, d.no, i.id, n, r.mt_id, r.no, 'Koreksi DO: PN / UOM lama', me.id);
        perform public._temp_stock_log(case when i.pn = v_pn then i.part_number_id else mp.id end, v_pn, i.sn, v_uom, -(x ->> 'qty')::numeric, 'do', d.id, d.no, i.id, n, r.mt_id, r.no, 'Koreksi DO: PN / UOM baru', me.id);
      elsif v_log and i.qty <> (x ->> 'qty')::numeric then
        perform public._temp_stock_log(i.part_number_id, i.pn, i.sn, i.uom, i.qty - (x ->> 'qty')::numeric, 'do', d.id, d.no, i.id, n, r.mt_id, r.no, 'Koreksi DO: selisih qty', me.id);
      end if;
      update public.do_items set line_no = n, pn = v_pn, qty = (x ->> 'qty')::numeric, uom = v_uom,
        part_number_id = case when i.pn = v_pn then part_number_id else mp.id end where id = i.id;
    end loop;
  end if;

  if jsonb_array_length(changes) > 0 then
    perform public._audit('Koreksi', 'do', d.id, d.no, null, null, btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', changes));
  elsif not v_text then
    perform public._fail('Tidak ada perubahan untuk dikoreksi.');
  end if;
end $$;
revoke all on function public.do_correct(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.do_correct(uuid, jsonb, jsonb, text) to authenticated;
