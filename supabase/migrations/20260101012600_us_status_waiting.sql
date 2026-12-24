-- 0126 (Firman, 24 Des): status baru pada Update progress US Component.
--   WIP = Work in Progress (sudah ada), WAP = Waiting Approval, WPT = Waiting Payment, WSP = Waiting Shipment.
--   Status lama (At Workshop, Awaiting Parts, Awaiting Stage) tetap ada.
alter type public.us_status add value if not exists 'WAP' after 'WIP';
alter type public.us_status add value if not exists 'WPT' after 'WAP';
alter type public.us_status add value if not exists 'WSP' after 'WPT';

-- dari 0090: hanya daftar status yang bertambah
create or replace function public.us_update_progress(p_id uuid, p_status public.us_status, p_mh_actual numeric default null,
  p_stages jsonb default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
  if p_status not in ('At Workshop', 'WIP', 'WAP', 'WPT', 'WSP', 'Awaiting Parts', 'Awaiting Stage') then perform public._fail('Status progress tidak valid.'); end if;
  if p_status <> 'At Workshop' and c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if p_mh_actual is not null and p_mh_actual < 0 then perform public._fail('Man-hour aktual tidak valid.'); end if;
  perform public._check_stages(p_stages);
  update public.us_components set status = p_status, mh_actual = coalesce(p_mh_actual, mh_actual),
    production_stages = coalesce(p_stages, production_stages), stage_note = coalesce(nullif(p_note, ''), stage_note), updated_at = now()
  where id = c.id;
  perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, c.status::text, p_status::text, null,
    jsonb_build_object('mh_actual', p_mh_actual, 'note', p_note, 'progress', public._stage_pct(coalesce(p_stages, c.production_stages),
      (select weights from public.progress_categories where id = c.progress_category_id))));
end $$;

-- dari 0123: komponen berstatus WAP / WPT / WSP juga berpindah ke At Vendor saat DO ke vendor disetujui
create or replace function public.do_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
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
        if c.status <> 'Completed' then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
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
      where id = r.us_component_id and status in ('At Workshop', 'WIP', 'WAP', 'WPT', 'WSP', 'Awaiting Parts', 'Awaiting Stage');
    end if;
  end if;

  update public.delivery_orders set status = p_decision, approved_by = me.id, approved_by_name = public._uname(me), approved_at = now(), approval_note = btrim(coalesce(p_note, ''))
  where id = d.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'do', d.id, d.no, d.status, p_decision, coalesce(r.no, d.our_ref),
    jsonb_build_object('note', btrim(coalesce(p_note, ''))));
end $$;
