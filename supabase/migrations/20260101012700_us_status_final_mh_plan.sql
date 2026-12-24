-- 0127 (Firman, 24 Des), jawaban atas pertanyaan 0126. Jalankan setelah 0126.
--   (1) Status Update progress hanya WIP / WAP / WPT / WSP. At Workshop, Awaiting Parts, Awaiting Stage tidak dipakai lagi; komponen yang masih memakainya dipindahkan.
--   (2) WPT dan WSP juga dapat dipilih setelah Penilaian SVC. Komponen itu tetap dihitung selesai: DO dapat dibuat, JO dapat ditutup, progress terkunci.
--   (3) Man hours plan = jumlah plan per tahap (seperti actual). Tanpa isian tahap, total lama tidak berubah.

-- ------------------------------------------------------------------ pembantu
-- Komponen selesai diproses: Completed, atau WPT / WSP yang sudah dinilai. (teks, agar nilai enum 0126 aman dipakai)
create or replace function public._us_done(p_status text, p_svc text) returns boolean language sql immutable set search_path = public as $$
  select p_status = 'Completed' or (p_status in ('WPT', 'WSP') and p_svc <> 'Not Assessed') $$;
-- Jumlah plan / actual seluruh tahap; null = belum ada tahap yang diisi.
create or replace function public._stage_sum(p_stages jsonb, p_key text) returns numeric language sql immutable set search_path = public as $$
  select round(sum((s.value ->> p_key)::numeric), 2) from jsonb_each(coalesce(p_stages, '{}'::jsonb)) s where coalesce(s.value ->> p_key, '') <> '' $$;
revoke all on function public._us_done(text, text), public._stage_sum(jsonb, text) from public, anon;
grant execute on function public._us_done(text, text) to authenticated;   -- dipakai view security_invoker

-- ------------------------------------------------------------------ (1) data lama
-- Status lama disimpan di Audit Trail; bila Remarks PPIC kosong, Awaiting Parts / Awaiting Stage ditulis di sana.
insert into public.audit_log (user_name, action, doc_type, doc_id, doc_no, from_status, to_status, details)
select 'SISTEM', 'Update Status', 'us', id, pn || ' / ' || sn, status::text, case when jo_id is null then 'At Store' else 'WIP' end, jsonb_build_object('note', 'Status lama dihapus (0127)')
from public.us_components where status in ('At Workshop', 'Awaiting Parts', 'Awaiting Stage');
update public.us_components set
  stage_note = case when btrim(coalesce(stage_note, '')) = '' and status <> 'At Workshop' then status::text else stage_note end,
  status = case when jo_id is null then 'At Store'::public.us_status else 'WIP'::public.us_status end
where status in ('At Workshop', 'Awaiting Parts', 'Awaiting Stage');

-- ------------------------------------------------------------------ (1)(2)(3) Update progress
CREATE OR REPLACE FUNCTION public.us_update_progress(p_id uuid, p_status us_status, p_mh_actual numeric DEFAULT NULL::numeric, p_stages jsonb DEFAULT NULL::jsonb, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
  v_done boolean; v_stages jsonb; v_plan numeric; v_act numeric;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status in ('Delivered', 'At Vendor') then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
  v_done := public._us_done(c.status::text, c.svc::text);
  if v_done then
    -- sudah dinilai SVC / U/S / RAI: hanya status (Completed / WPT / WSP) dan remarks
    if p_status not in ('Completed', 'WPT', 'WSP') then perform public._fail('Komponen sudah dinilai serviceability-nya; status hanya dapat Completed, WPT, atau WSP.'); end if;
    if p_stages is not null or p_mh_actual is not null then perform public._fail('Komponen sudah dinilai serviceability-nya; progress dan man-hours tidak dapat diubah.'); end if;
  elsif p_status not in ('WIP', 'WAP', 'WPT', 'WSP') then perform public._fail('Status progress tidak valid.'); end if;
  if c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if p_mh_actual is not null and p_mh_actual < 0 then perform public._fail('Man-hour aktual tidak valid.'); end if;
  perform public._check_stages(p_stages);
  -- total man-hours = jumlah isian per tahap; tanpa isian tahap: actual manual, plan memakai total lama
  v_stages := coalesce(p_stages, c.production_stages); v_plan := public._stage_sum(v_stages, 'plan'); v_act := public._stage_sum(v_stages, 'actual');
  if not v_done then
    v_plan := coalesce(v_plan, case when public._stage_sum(c.production_stages, 'plan') is null then c.mh_plan else 0 end);
    v_act := coalesce(v_act, p_mh_actual, c.mh_actual);
  else v_plan := c.mh_plan; v_act := c.mh_actual; end if;
  update public.us_components set status = p_status, mh_plan = v_plan, mh_actual = v_act,
    production_stages = v_stages, stage_note = coalesce(nullif(p_note, ''), stage_note), updated_at = now()
  where id = c.id;
  perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, c.status::text, p_status::text, null,
    jsonb_build_object('mh_plan', v_plan, 'mh_actual', v_act, 'note', p_note, 'progress', public._stage_pct(v_stages,
      (select weights from public.progress_categories where id = c.progress_category_id))));
end $function$;

-- ------------------------------------------------------------------ (2) WPT / WSP setelah penilaian = selesai
CREATE OR REPLACE FUNCTION public.progress_set_category(p_kind text, p_id uuid, p_category uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components; u public.us_legacy;
  cat public.progress_categories; v_old text;
begin
  if p_category is not null then
    select * into cat from public.progress_categories where id = p_category;
    if cat.id is null then perform public._fail('Jenis komponen tidak ditemukan.'); end if;
  end if;
  if p_kind = 'us' then
    select * into c from public.us_components where id = p_id for update;
    if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    if c.progress_category_id is not distinct from p_category then return; end if;
    if c.status in ('Delivered', 'At Vendor') or public._us_done(c.status::text, c.svc::text) then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
    if cat.id is not null and not cat.active then perform public._fail(format('Jenis komponen %s sudah dinonaktifkan.', cat.name)); end if;
    select name into v_old from public.progress_categories where id = c.progress_category_id;
    update public.us_components set progress_category_id = p_category, updated_at = now() where id = c.id;
    perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, coalesce(v_old, 'Tanpa jenis'), coalesce(cat.name, 'Tanpa jenis'), null,
      jsonb_build_object('jenis_komponen', cat.name, 'progress', public._stage_pct(c.production_stages, cat.weights)));
  elsif p_kind = 'legacy' then
    select * into u from public.us_legacy where id = p_id for update;
    if u.id is null then perform public._fail('Pekerjaan tidak ditemukan.'); end if;
    if u.progress_category_id is not distinct from p_category then return; end if;
    if cat.id is not null and not cat.active then perform public._fail(format('Jenis komponen %s sudah dinonaktifkan.', cat.name)); end if;
    select name into v_old from public.progress_categories where id = u.progress_category_id;
    update public.us_legacy set progress_category_id = p_category, updated_at = now(), updated_by_name = public._uname(me) where id = u.id;
    perform public._audit('Update Progress', 'us', u.id, coalesce(nullif(u.job_no, ''), u.pn) || ' / ' || u.sn, coalesce(v_old, 'Tanpa jenis'), coalesce(cat.name, 'Tanpa jenis'), null,
      jsonb_build_object('jenis_komponen', cat.name, 'progress', public._stage_pct(u.production_stages, cat.weights), 'legacy', true));
  else
    perform public._fail('Jenis data progress tidak valid.');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.ro_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    if c.status in ('Delivered', 'At Vendor') or public._us_done(c.status::text, c.svc::text) then perform public._fail(format('Komponen berstatus %s tidak dapat dibuatkan RO.', c.status)); end if;
    if exists (select 1 from public.repair_orders where us_component_id = c.id and status in ('Issued', 'Partially Received')) then
      perform public._fail('Komponen ini masih memiliki RO aktif.');
    end if;
  elsif v_jo is not null then
    -- tautan otomatis: komponen dari JO pada MT, hanya bila masih dapat dikirim ke vendor
    select u.* into c from public.job_orders j join public.us_components u on u.id = j.us_component_id
    where j.id = v_jo and u.status not in ('Delivered', 'At Vendor') and not public._us_done(u.status::text, u.svc::text)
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
    values (v_id, n, mp.id, mi.pn, mi.description, btrim(coalesce(x ->> 'sn', '')), q, public._uom_pick(x ->> 'uom', coalesce(nullif(mi.uom, ''), mp.uom)),
      coalesce(x ->> 'remarks', ''), coalesce((x ->> 'unit_price')::numeric, 0), m.id, mi.id);
  end loop;
  if c.id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Di vendor (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  perform public._audit('Create', 'ro', v_id, v_no, null, 'Issued', array_to_string(mts, ', '), jsonb_build_object('items', n, 'vendor', p ->> 'vendor_name', 'us_component', c.pn));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.do_create(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('store');
  c public.us_components; c1 public.us_components; r public.repair_orders; j public.job_orders; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  v_comps uuid[] := '{}'; v_wait text;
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
      if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then format('Serviceability komponen %s / SN %s belum dinilai.', c.pn, c.sn) else format('Komponen %s / SN %s %s tidak dapat dikirim sebagai serviceable.', c.pn, c.sn, c.svc) end); end if;
      select d.no into v_wait from public.delivery_orders d join public.do_items i on i.do_id = d.id
      where i.us_component_id = c.id and d.status = 'Pending Approval' limit 1;
      if v_wait is not null then perform public._fail(format('Komponen %s / SN %s sudah diajukan di %s dan menunggu approval Maintenance Manager.', c.pn, c.sn, v_wait)); end if;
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
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, 'Pending Approval')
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
  -- status komponen dan catatan Temporary Stock baru berlaku saat DO disetujui (do_decide)
  perform public._audit('Create', 'do', v_id, v_no, null, 'Pending Approval', coalesce(r.no, j.jo_no, c1.pn, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'stock_out', false));
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.do_decide(p_id uuid, p_decision text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('maintenance_manager'); d public.delivery_orders; r public.repair_orders; c public.us_components; i public.do_items;
begin
  if p_decision is null or p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  select * into d from public.delivery_orders where id = p_id for update;
  if d.id is null then perform public._fail('DO tidak ditemukan.'); end if;
  if d.status <> 'Pending Approval' then perform public._fail(format('DO %s tidak sedang menunggu approval (status %s).', d.no, d.status)); end if;
  if p_decision = 'Rejected' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;

  if p_decision = 'Approved' then
    if d.ro_id is not null then
      select * into r from public.repair_orders where id = d.ro_id;
      if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
    end if;
    for i in select * from public.do_items where do_id = d.id order by line_no loop
      if i.us_component_id is not null then
        -- kondisi komponen dapat berubah selama DO menunggu, jadi diperiksa lagi
        select * into c from public.us_components where id = i.us_component_id for update;
        if c.status = 'Delivered' then perform public._fail(format('Komponen %s / SN %s sudah dikirim.', c.pn, c.sn)); end if;
        if not public._us_done(c.status::text, c.svc::text) then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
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
  end if;

  update public.delivery_orders set status = p_decision, approved_by = me.id, approved_by_name = public._uname(me), approved_at = now(), approval_note = btrim(coalesce(p_note, ''))
  where id = d.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'do', d.id, d.no, d.status, p_decision, coalesce(r.no, d.our_ref),
    jsonb_build_object('note', btrim(coalesce(p_note, ''))));
end $function$;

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
  where public._us_done(c.status::text, c.svc::text) and c.svc = 'SVC'
    and not exists (select 1 from public.do_items i join public.delivery_orders d on d.id = i.do_id where i.us_component_id = c.id and d.status = 'Pending Approval')
    and (c.pn ilike s or c.sn ilike s or c.customer_name ilike s or c.customer_wo ilike s or coalesce(j.jo_no, '') ilike s)
  order by c.updated_at desc
  limit 30;
end $function$;

CREATE OR REPLACE FUNCTION public.jo_close(p_id uuid, p_note text DEFAULT ''::text, p_date date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if j.status <> 'Open' then perform public._fail('JO sudah ditutup.'); end if;
  if exists (select 1 from public.material_tickets where jo_id = j.id and stage in ('Submitted', 'Pending Approval', 'Approved')) then
    perform public._fail('Masih ada Material Ticket aktif untuk JO ini.');
  end if;
  if exists (select 1 from public.us_components where jo_id = j.id and status <> 'Delivered' and not public._us_done(status::text, svc::text)) then
    perform public._fail('Komponen pada JO ini belum selesai proses.');
  end if;
  update public.job_orders set status = 'Closed', ecd = coalesce(p_date, ecd) where id = j.id;
  perform public._audit('Close', 'jo', j.id, j.jo_no, 'Open', 'Closed', null, jsonb_build_object('note', p_note, 'by_role', me.role, 'actual_close', p_date));
end $function$;

CREATE OR REPLACE FUNCTION public.us_verify_release_docs(p_id uuid, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('engineering'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.svc <> 'SVC' or not public._us_done(c.status::text, c.svc::text) then perform public._fail('Verifikasi dokumen release hanya untuk komponen SVC yang selesai proses.'); end if;
  if c.release_docs_at is not null then perform public._fail('Dokumen release sudah diverifikasi.'); end if;
  update public.us_components set release_docs_by = me.id, release_docs_at = now(), stage_note = 'Dokumen release terverifikasi — menunggu otorisasi release', updated_at = now() where id = c.id;
  perform public._audit('Verify Release Docs', 'us', c.id, c.pn || ' / ' || c.sn, 'Belum', 'Terverifikasi', null, jsonb_build_object('note', p_note));
end $function$;

-- Monitoring Produksi (dari 0090): komponen yang sudah selesai tidak tampil
create or replace view public.v_production_progress with (security_invoker = true) as
select 'us'::text as kind, c.id, c.customer_name as customer, c.description, c.pn, c.sn, coalesce(j.jo_no, '') as job_no, c.shop,
  c.status::text as status, c.production_stages, c.stage_note, public._stage_pct(c.production_stages, pc.weights) as pct, c.target_svc, c.updated_at,
  c.progress_category_id, pc.name as category_name
from public.us_components c left join public.job_orders j on j.id = c.jo_id left join public.progress_categories pc on pc.id = c.progress_category_id
where c.status <> 'Delivered' and not public._us_done(c.status::text, c.svc::text)
union all
select 'legacy', u.id, u.customer, u.description, u.pn, u.sn, u.job_no, u.shop, u.status, u.production_stages, u.stage_note,
  public._stage_pct(u.production_stages, pc.weights), u.estimate_svc, u.updated_at, u.progress_category_id, pc.name
from public.us_legacy u left join public.progress_categories pc on pc.id = u.progress_category_id where u.active;
