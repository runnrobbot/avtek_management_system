-- 0141 (Firman, 30 Des): isian PIC Sales dan PIC Shop pada JO; tampil di daftar halaman US Component & Production Monitoring.
--   Isian opsional, tidak tercetak pada AT-009. production_monitor juga mengirim nama Shop untuk filter.
-- jo_set_extra, production_monitor, v_production_progress: isi terakhir di database + kolom baru. Jalankan setelah 0140. Aman dijalankan ulang.

alter table public.job_orders add column if not exists pic_sales text not null default '', add column if not exists pic_shop text not null default '';

CREATE OR REPLACE FUNCTION public.jo_set_extra(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if coalesce(p ->> 'capability', j.capability) not in ('', 'Cap Civil', 'Cap Military', 'No Cap', 'Caplist', 'No Caplist') then perform public._fail('Capability tidak valid (Cap Civil, Cap Military, atau No Cap).'); end if;
  update public.job_orders set
    ac_reg = public._jtxt(p, 'ac_reg', ac_reg), msn = public._jtxt(p, 'msn', msn), ac_hours = public._jtxt(p, 'ac_hours', ac_hours),
    capability = public._jtxt(p, 'capability', capability), manual_ref = public._jtxt(p, 'manual_ref', manual_ref),
    shop_name = public._jtxt(p, 'shop_name', shop_name), pic_sales = public._jtxt(p, 'pic_sales', pic_sales), pic_shop = public._jtxt(p, 'pic_shop', pic_shop), scope = public._jtxt(p, 'scope', scope),
    mh_plan = public._jnum(p, 'mh_plan', mh_plan), mh_actual = public._jnum(p, 'mh_actual', mh_actual), progress = public._jtxt(p, 'progress', progress)
  where id = j.id;
  perform public._audit('Update Additional', 'jo', j.id, j.jo_no, j.status, j.status, null, p);
end $function$;

drop function if exists public.production_monitor(text);   -- kolom hasil bertambah
CREATE OR REPLACE FUNCTION public.production_monitor(p_status text DEFAULT 'Open'::text)
 RETURNS TABLE(id uuid, jo_no text, jo_date date, ecd date, status text, shop shop_line, customer_name text, part_description text, pn text, sn text, main_work text, us_component_id uuid, us_status text, mh_plan numeric, mh_actual numeric, mt_total integer, mt_waiting integer, mt_approved integer, mt_closed integer, po_open integer, ro_open integer, pdr_open integer, delivered boolean, late boolean, shop_name text, pic_sales text, pic_shop text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.can_read_doc('jo') then perform public._fail('Akses ditolak.'); end if;
  return query
  select j.id, j.jo_no, j.jo_date, j.ecd, j.status, j.shop, j.customer_name, j.part_description, j.pn, j.sn, j.main_work,
    j.us_component_id, c.status::text, c.mh_plan, c.mh_actual,
    coalesce(m.total, 0), coalesce(m.waiting, 0), coalesce(m.approved, 0), coalesce(m.closed, 0),
    (select count(distinct o.id)::int from public.purchase_orders o join public.po_items pi on pi.po_id = o.id
      join public.material_tickets mt on mt.id = pi.mt_id where mt.jo_id = j.id and o.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.repair_orders r where (r.jo_id = j.id or (j.us_component_id is not null and r.us_component_id = j.us_component_id))
      and r.status in ('Issued', 'Partially Received')),
    (select count(*)::int from public.pdrs d where (d.jo_id = j.id or (j.us_component_id is not null and d.us_component_id = j.us_component_id)) and d.status = 'Open'),
    coalesce(c.status = 'Delivered', false),
    j.status = 'Open' and j.ecd < current_date and coalesce(c.status::text, '') <> 'Delivered',
    coalesce(nullif(j.shop_name, ''), c.shop, ''), j.pic_sales, j.pic_shop
  from public.job_orders j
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
end $function$;
revoke all on function public.production_monitor(text) from public, anon;
grant execute on function public.production_monitor(text) to authenticated;

create or replace view public.v_production_progress with (security_invoker = true) as
SELECT 'us'::text AS kind,
    c.id,
    c.customer_name AS customer,
    c.description,
    c.pn,
    c.sn,
    COALESCE(j.jo_no, ''::text) AS job_no,
    c.shop,
    c.status::text AS status,
    c.production_stages,
    c.stage_note,
    _stage_pct(c.production_stages, pc.weights) AS pct,
    c.target_svc,
    c.updated_at,
    c.progress_category_id,
    pc.name AS category_name,
    COALESCE(j.pic_sales, ''::text) AS pic_sales,
    COALESCE(j.pic_shop, ''::text) AS pic_shop
   FROM us_components c
     LEFT JOIN job_orders j ON j.id = c.jo_id
     LEFT JOIN progress_categories pc ON pc.id = c.progress_category_id
  WHERE c.status <> 'Delivered'::us_status AND NOT _us_done(c.status::text, c.svc::text)
UNION ALL
 SELECT 'legacy'::text AS kind,
    u.id,
    u.customer,
    u.description,
    u.pn,
    u.sn,
    u.job_no,
    u.shop,
    u.status,
    u.production_stages,
    u.stage_note,
    _stage_pct(u.production_stages, pc.weights) AS pct,
    u.estimate_svc AS target_svc,
    u.updated_at,
    u.progress_category_id,
    pc.name AS category_name,
    ''::text AS pic_sales,
    ''::text AS pic_shop
   FROM us_legacy u
     LEFT JOIN progress_categories pc ON pc.id = u.progress_category_id
  WHERE u.active;
