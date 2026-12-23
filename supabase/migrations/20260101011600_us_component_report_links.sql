-- 0116 · Link MT dan RO di laporan US Component
-- us_component_report(): menambah 'mts' (id, nomor, status MT milik JO komponen) dan 'id' pada 'ros', untuk link ke halaman MT / RO di Excel dan CSV.
-- Isi lain, hak akses, dan format hasil sama dengan 0107.
create or replace function public.us_component_report() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('us') then perform public._fail('Akses ditolak.'); end if;
  return jsonb_build_object(
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'rn_no', rn.no, 'jo_no', j.jo_no, 'jo_date', j.jo_date, 'jo_ecd', j.ecd, 'jo_status', j.status, 'main_work', j.main_work,
        'mts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'no', x.no, 'status', x.stage) order by x.created_at)
          from public.material_tickets x where x.jo_id = c.jo_id), '[]'::jsonb),
        'mt_total', coalesce(m.total, 0), 'mt_open', coalesce(m.open, 0),
        'po_open', (select count(distinct o.id) from public.purchase_orders o join public.po_items pi on pi.po_id = o.id join public.material_tickets mt on mt.id = pi.mt_id
          where mt.jo_id = c.jo_id and o.status in ('Issued', 'Partially Received')),
        'ros', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'no', r.no, 'vendor', r.vendor_name, 'status', r.status) order by r.created_at)
          from public.repair_orders r where r.us_component_id = c.id or r.jo_id = c.jo_id), '[]'::jsonb),
        'pdr_open', (select count(*) from public.pdrs d where (d.us_component_id = c.id or d.jo_id = c.jo_id) and d.status = 'Open'),
        'dos', coalesce((select jsonb_agg(jsonb_build_object('no', o.no, 'date', o.do_date) order by o.created_at)
          from public.delivery_orders o where o.us_component_id = c.id or exists (select 1 from public.do_items i where i.do_id = o.id and i.us_component_id = c.id)), '[]'::jsonb)))
      from public.us_components c
      left join public.receiving_notices rn on rn.id = c.rn_id
      left join public.job_orders j on j.id = c.jo_id
      left join lateral (select count(*) total, count(*) filter (where x.stage not in ('Closed', 'Cancelled', 'Rejected')) open
        from public.material_tickets x where x.jo_id = c.jo_id) m on true), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.doc_id, 'at', a.at, 'by', a.user_name, 'from', a.from_status, 'to', a.to_status,
        'progress', a.details -> 'progress', 'mh_actual', a.details -> 'mh_actual', 'note', coalesce(a.details ->> 'note', '')) order by a.at desc)
      from public.audit_log a join public.us_components c on c.id = a.doc_id
      where a.doc_type = 'us' and a.action = 'Update Progress'), '[]'::jsonb));
end $$;
revoke all on function public.us_component_report() from public, anon;
grant execute on function public.us_component_report() to authenticated;
