-- 0119 (Firman, 24 Des): barang RO = "Temporary Stock", hanya pencatatan dan tidak pernah ada di stok.
--   1. DO ke vendor (RO) tidak lagi memotong stok, tidak memerlukan stok / Saldo Awal (mengganti aturan 0058/0063).
--   2. RN RO Accepted tidak menambah stok: rn_inspect hanya mengembalikan sebanyak yang pernah dipotong DO untuk RO itu, jadi RO baru = 0.
--      RO lama yang stoknya sudah terpotong DO tetap kembali ke stok saat RN, dan Pick List lanjutannya (0094) tetap dapat dibuat.
--   3. Data stok yang ada tidak diubah.
-- do_create: dari 0112, bagian stok dihapus; selain itu sama.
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
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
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
      v_comps := v_comps || c.id;
    end loop;
    select * into c from public.us_components where id = v_comps[1];
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;

  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to),
    coalesce(nullif(p ->> 'your_ref', ''), nullif(c.customer_wo, ''), ''),
    coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if v_us then
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(c.pn)) limit 1;
      insert into public.do_items (do_id, line_no, part_number_id, us_component_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, c.id, c.pn, coalesce(nullif(btrim(x ->> 'description'), ''), c.description), c.sn, 1, 'Each', coalesce(x ->> 'remarks', ''));
      update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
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
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(r.no, j.jo_no, c1.pn, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'stock_out', false));
  return v_id;
end $function$;
