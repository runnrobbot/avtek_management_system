-- Keputusan Pak Donny (Maintenance Manager):
-- 1) RQ/SQ tidak terhubung langsung dengan produksi: produksi dapat berjalan tanpa RQ/SQ. Bila ada RQ/SQ,
--    dari RQ/SQ dapat dilihat apa saja yang sedang berjalan di produksi.
-- 2) Dari JO (Bizhub / Hangar) dapat dilihat apa saja yang dikerjakan di produksi.
-- Perubahan:
-- * JO tidak lagi wajib merujuk RQ. Tanpa RQ, customer diambil dari US Component atau dipilih langsung dari Master Customer.
-- * production_progress(): ringkasan produksi per RQ/SQ atau per JO (US Component, MT, Pick List, PO, RO, PDR, DO). Tanpa harga.
-- * production_monitor(): satu baris per JO untuk halaman Monitoring Produksi.
-- Keduanya security definer supaya pembaca RQ/SQ atau JO dapat melihat status dokumen produksi tanpa membuka akses tabel PO/RO.

alter table public.job_orders alter column quotation_id drop not null;

create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; cu public.customers;
  v_id uuid; v_no text; v_cust text;
begin
  v_no := btrim(coalesce(p ->> 'jo_no', ''));
  if v_no = '' then perform public._fail('Nomor JO wajib diisi.'); end if;
  if exists (select 1 from public.job_orders where upper(btrim(jo_no)) = upper(v_no)) then perform public._fail(format('Nomor JO %s sudah dipakai.', v_no)); end if;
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
  -- customer: RQ → US Component → pilihan langsung dari Master Customer
  if q.id is null and c.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa RQ dan tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(q.customer_snapshot ->> 'name', c.customer_name, cu.name);
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by)
  values (v_no, coalesce((p ->> 'jo_date')::date, current_date), (p ->> 'ecd')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'), coalesce(q.civ_mil, c.civ_mil, cu.category),
    case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end::public.shop_line, coalesce(p ->> 'wo', ''), me.id)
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
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', coalesce(q.no, 'Tanpa RQ'), jsonb_build_object('us_component', c.id));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------- progres produksi
-- Material (MT, Pick List, PO) untuk sekumpulan MT.
create or replace function public._mt_block(p_mt uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mts', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'no', m.no, 'mt_date', m.mt_date, 'stage', m.stage, 'priority', m.priority, 'source', m.source,
        'items', s.items, 'qty_request', s.qty_request, 'qty_issued', s.qty_issued) order by m.created_at)
      from public.material_tickets m
      cross join lateral (select count(*)::int items, coalesce(sum(qty_request), 0) qty_request, coalesce(sum(qty_issued), 0) qty_issued from public.mt_items where mt_id = m.id) s
      where m.id = any(p_mt)), '[]'::jsonb),
    'pick_lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'no', l.no, 'pl_date', l.pl_date, 'kind', l.kind, 'status', l.status,
        'items', (select count(*)::int from public.pick_list_items where pick_list_id = l.id)) order by l.created_at)
      from public.pick_lists l where l.mt_id = any(p_mt)), '[]'::jsonb),
    'pos', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'po_date', o.po_date, 'status', o.status, 'vendor_name', o.vendor_name,
        'imp_awb', o.imp_awb, 'imp_ship_date', o.imp_ship_date, 'qty', s.qty, 'qty_received', s.qty_received) order by o.created_at)
      from public.purchase_orders o
      cross join lateral (select coalesce(sum(qty), 0) qty, coalesce(sum(qty_received), 0) qty_received from public.po_items where po_id = o.id and mt_id = any(p_mt)) s
      where exists (select 1 from public.po_items pi where pi.po_id = o.id and pi.mt_id = any(p_mt))), '[]'::jsonb)
  )
$$;

-- Ringkasan satu JO: data JO, US Component, material, RO, PDR, DO.
create or replace function public._jo_block(p_jo uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'jo', jsonb_build_object('id', j.id, 'jo_no', j.jo_no, 'jo_date', j.jo_date, 'ecd', j.ecd, 'status', j.status, 'shop', j.shop, 'customer_name', j.customer_name,
      'part_description', j.part_description, 'pn', j.pn, 'sn', j.sn, 'main_work', j.main_work, 'quotation_id', j.quotation_id,
      'quotation_no', (select no from public.quotations where id = j.quotation_id)),
    'us', (select jsonb_build_object('id', c.id, 'status', c.status, 'svc', c.svc, 'mh_plan', c.mh_plan, 'mh_actual', c.mh_actual, 'stages', c.production_stages,
        'stage_note', c.stage_note, 'target_svc', c.target_svc, 'description', c.description, 'sn', c.sn)
      from public.us_components c where c.id = j.us_component_id),
    'ros', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'no', r.no, 'ro_date', r.ro_date, 'status', r.status, 'vendor_name', r.vendor_name,
        'exp_awb', r.exp_awb, 'imp_awb', r.imp_awb, 'qty', s.qty, 'qty_received', s.qty_received) order by r.created_at)
      from public.repair_orders r
      cross join lateral (select coalesce(sum(qty), 0) qty, coalesce(sum(qty_received), 0) qty_received from public.ro_items where ro_id = r.id) s
      where r.jo_id = j.id or (j.us_component_id is not null and r.us_component_id = j.us_component_id)), '[]'::jsonb),
    'pdrs', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'no', d.no, 'pdr_date', d.pdr_date, 'status', d.status, 'part_name', d.part_name, 'pn', d.pn) order by d.created_at)
      from public.pdrs d where d.jo_id = j.id or (j.us_component_id is not null and d.us_component_id = j.us_component_id)), '[]'::jsonb),
    'dos', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'do_date', o.do_date, 'deliver_to', o.deliver_to) order by o.created_at)
      from public.delivery_orders o where j.us_component_id is not null and o.us_component_id = j.us_component_id), '[]'::jsonb)
  ) || public._mt_block(array(select id from public.material_tickets where jo_id = j.id))
  from public.job_orders j where j.id = p_jo
$$;

-- p_kind: 'jo' (p_id = JO) atau 'quotation' (p_id = RQ/SQ).
-- Hasil: { jobs: [ringkasan per JO], direct: material yang diterbitkan langsung dari RQ/SQ tanpa JO }
create or replace function public.production_progress(p_kind text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_kind = 'jo' then
    if not public.can_read_doc('jo') then perform public._fail('Akses ditolak.'); end if;
    if not exists (select 1 from public.job_orders where id = p_id) then perform public._fail('JO tidak ditemukan.'); end if;
    return jsonb_build_object('jobs', jsonb_build_array(public._jo_block(p_id)), 'direct', null);
  elsif p_kind = 'quotation' then
    if not public.can_read_doc('quotation') then perform public._fail('Akses ditolak.'); end if;
    if not exists (select 1 from public.quotations where id = p_id) then perform public._fail('Quotation tidak ditemukan.'); end if;
    return jsonb_build_object(
      'jobs', coalesce((select jsonb_agg(public._jo_block(j.id) order by j.created_at) from public.job_orders j
        where j.quotation_id = p_id or j.us_component_id in (select id from public.us_components where quotation_id = p_id)), '[]'::jsonb),
      'direct', public._mt_block(array(select id from public.material_tickets where quotation_id = p_id and jo_id is null)));
  end if;
  perform public._fail('Jenis progres tidak dikenal.');
end $$;

-- Monitoring Produksi: satu baris per JO.
create or replace function public.production_monitor(p_status text default 'Open')
returns table (
  id uuid, jo_no text, jo_date date, ecd date, status text, shop public.shop_line, customer_name text, part_description text, pn text, sn text, main_work text,
  quotation_id uuid, quotation_no text, us_component_id uuid, us_status text, mh_plan numeric, mh_actual numeric,
  mt_total integer, mt_waiting integer, mt_approved integer, mt_closed integer,
  po_open integer, ro_open integer, pdr_open integer, delivered boolean, late boolean
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('jo') then perform public._fail('Akses ditolak.'); end if;
  return query
  select j.id, j.jo_no, j.jo_date, j.ecd, j.status, j.shop, j.customer_name, j.part_description, j.pn, j.sn, j.main_work,
    j.quotation_id, q.no, j.us_component_id, c.status::text, c.mh_plan, c.mh_actual,
    coalesce(m.total, 0), coalesce(m.waiting, 0), coalesce(m.approved, 0), coalesce(m.closed, 0),
    (select count(distinct o.id)::int from public.purchase_orders o join public.po_items pi on pi.po_id = o.id
      join public.material_tickets mt on mt.id = pi.mt_id where mt.jo_id = j.id and o.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.repair_orders r where (r.jo_id = j.id or (j.us_component_id is not null and r.us_component_id = j.us_component_id))
      and r.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.pdrs d where (d.jo_id = j.id or (j.us_component_id is not null and d.us_component_id = j.us_component_id)) and d.status = 'Open'),
    coalesce(c.status = 'Delivered', false),
    j.status = 'Open' and j.ecd < current_date and coalesce(c.status::text, '') <> 'Delivered'
  from public.job_orders j
  left join public.quotations q on q.id = j.quotation_id
  left join public.us_components c on c.id = j.us_component_id
  left join lateral (
    select count(*)::int total,
      count(*) filter (where x.stage in ('Submitted', 'Pending Approval'))::int waiting,
      count(*) filter (where x.stage = 'Approved')::int approved,
      count(*) filter (where x.stage = 'Closed')::int closed
    from public.material_tickets x where x.jo_id = j.id
  ) m on true
  where p_status is null or p_status = '' or j.status = p_status
  order by j.ecd, j.jo_no
  limit 1000;
end $$;

revoke all on function public._mt_block(uuid[]), public._jo_block(uuid) from public, anon, authenticated;
revoke all on function public.production_progress(text, uuid), public.production_monitor(text) from public, anon;
grant execute on function public.production_progress(text, uuid), public.production_monitor(text) to authenticated;
