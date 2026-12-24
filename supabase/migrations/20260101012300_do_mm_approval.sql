-- 0123 (Firman, 24 Des): DO wajib disetujui Maintenance Manager sebelum terbit.
--   1. DO baru berstatus Pending Approval. MM menyetujui (Approved) atau menolak (Rejected, alasan wajib) lewat do_decide.
--   2. Akibat DO baru berlaku saat disetujui: komponen customer menjadi Delivered / At Vendor, dan barang RO dicatat TEMPORARY STOCK (0120).
--   3. Komponen yang DO-nya masih menunggu approval tidak dapat dibuatkan DO lain; setelah ditolak dapat diajukan lagi.
--   4. DO yang sudah ada sebelum migrasi ini dianggap Approved (approved_at kosong).
-- Membutuhkan 0119, 0120, dan 0122.
do $mig$
begin
  if to_regprocedure('public._temp_stock_log(uuid,text,text,text,numeric,text,uuid,text,uuid,integer,uuid,text,text,uuid)') is null then
    raise exception 'Jalankan migration 0120 (ro_temporary_stock_ledger) terlebih dahulu.';
  end if;
end $mig$;

alter table public.delivery_orders
  add column if not exists status text not null default 'Approved',   -- mengisi DO lama
  add column if not exists approved_by uuid references public.profiles (id),
  add column if not exists approved_by_name text,
  add column if not exists approved_at timestamptz,
  add column if not exists approval_note text not null default '';
alter table public.delivery_orders alter column status set default 'Pending Approval';
alter table public.delivery_orders drop constraint if exists delivery_orders_status_chk;
alter table public.delivery_orders add constraint delivery_orders_status_chk check (status in ('Pending Approval', 'Approved', 'Rejected'));
create index if not exists delivery_orders_status_idx on public.delivery_orders (status);
-- satu DO per komponen: DO yang ditolak tidak ikut dihitung, supaya komponennya dapat diajukan lagi
alter table public.delivery_orders drop constraint if exists delivery_orders_us_component_id_key;
create unique index if not exists delivery_orders_us_component_live_key on public.delivery_orders (us_component_id) where status <> 'Rejected';

-- ------------------------------------------------------------------ (1) do_create: dari 0119 + 0122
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
      if c.status <> 'Completed' then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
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

-- ------------------------------------------------------------------ (2) keputusan MM
-- Catatan TEMPORARY STOCK pindah dari saat item DO dibuat (0120) ke saat DO disetujui.
drop trigger if exists do_items_temp_stock on public.do_items;
drop function if exists public._do_item_temp_stock();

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
      where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
    end if;
  end if;

  update public.delivery_orders set status = p_decision, approved_by = me.id, approved_by_name = public._uname(me), approved_at = now(), approval_note = btrim(coalesce(p_note, ''))
  where id = d.id;
  perform public._audit(case p_decision when 'Approved' then 'Approve' else 'Reject' end, 'do', d.id, d.no, d.status, p_decision, coalesce(r.no, d.our_ref),
    jsonb_build_object('note', btrim(coalesce(p_note, ''))));
end $$;
revoke all on function public.do_decide(uuid, text, text) from public, anon;
grant execute on function public.do_decide(uuid, text, text) to authenticated;

-- ------------------------------------------------------------------ (3) pilihan komponen di Buat DO (dari 0085): tanpa yang DO-nya menunggu approval
create or replace function public.do_us_options(p_search text default '')
returns table (id uuid, pn text, sn text, description text, customer_name text, customer_address text, customer_city text, customer_province text,
  customer_country text, customer_wo text, jo_no text)
language plpgsql stable security definer set search_path = public as $$
declare s text := '%' || btrim(coalesce(p_search, '')) || '%';
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  return query
  select c.id, c.pn, c.sn, c.description, coalesce(nullif(cu.name, ''), c.customer_name), coalesce(cu.address, ''), coalesce(cu.city, ''), coalesce(cu.province, ''),
    coalesce(cu.country, ''), c.customer_wo, j.jo_no
  from public.us_components c left join public.job_orders j on j.id = c.jo_id left join public.customers cu on cu.id = c.customer_id
  where c.status = 'Completed' and c.svc = 'SVC'
    and not exists (select 1 from public.do_items i join public.delivery_orders d on d.id = i.do_id where i.us_component_id = c.id and d.status = 'Pending Approval')
    and (c.pn ilike s or c.sn ilike s or c.customer_name ilike s or c.customer_wo ilike s or coalesce(j.jo_no, '') ilike s)
  order by c.updated_at desc
  limit 30;
end $$;

-- ------------------------------------------------------------------ (4) laporan US Component (0116): hanya DO Approved; progres JO (0112): DO Rejected tidak tampil
do $mig$
declare d text;
  a constant text := 'where o.us_component_id = c.id or exists (select 1 from public.do_items i where i.do_id = o.id and i.us_component_id = c.id))';
  b constant text := 'from public.delivery_orders o where j.us_component_id is not null and o.us_component_id = j.us_component_id)';
begin
  d := pg_get_functiondef('public.us_component_report()'::regprocedure);
  if position('o.status = ''Approved''' in d) = 0 then
    if position(a in d) = 0 then raise exception 'us_component_report belum sesuai. Jalankan migration 0116 terlebih dahulu.'; end if;
    execute replace(d, a, 'where o.status = ''Approved'' and (o.us_component_id = c.id or exists (select 1 from public.do_items i where i.do_id = o.id and i.us_component_id = c.id)))');
  end if;
  d := pg_get_functiondef('public._jo_block(uuid)'::regprocedure);
  if position('o.status <> ''Rejected''' in d) = 0 then
    if position(b in d) = 0 then raise exception '_jo_block belum sesuai. Jalankan migration 0112 terlebih dahulu.'; end if;
    d := replace(d, b, 'from public.delivery_orders o where o.status <> ''Rejected'' and j.us_component_id is not null and o.us_component_id = j.us_component_id)');
    execute replace(d, '''deliver_to'', o.deliver_to)', '''deliver_to'', o.deliver_to, ''status'', o.status)');
  end if;
end $mig$;
