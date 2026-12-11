-- Delivery Order mengurangi stok (barang keluar dari gudang AVTEK).
--  * DO Material tanpa referensi (pengiriman barang stok AVTEK, mis. penjualan part SQ): setiap item WAJIB PN terdaftar di
--    Master Part Number dan stok eligible (Available, belum kedaluwarsa) harus cukup. Stok dikurangi FEFO; lot dengan S/N
--    yang sama dengan isian item didahulukan. Tercatat di stock_ledger sebagai DELIVERY (dokumen 'do').
--  * DO yang merujuk Repair Order (komponen ke vendor) atau US Component (komponen customer) TIDAK mengubah stok,
--    karena barang tersebut tidak pernah masuk stok (RN RO / RN US tidak menambah stok).
--  * Material yang sudah dikeluarkan lewat Pick List tidak boleh dikirim lagi dengan DO tanpa referensi (akan terpotong dua kali).

alter type public.movement_type add value if not exists 'DELIVERY' after 'ISSUE';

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
      -- DO barang stok: PN diketik manual dicocokkan ke Master Part Number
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
        -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
        left_q := di.qty;
        for l in select id, qty from public.stock_lots
                 where part_number_id = mp.id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
                 order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
          exit when left_q <= 0;
          take := least(l.qty, left_q);
          perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null, 'Delivery Order');
          left_q := left_q - take;
        end loop;
        if left_q > 0 then
          perform public._fail(format('Stok eligible %s tidak cukup untuk DO: dikirim %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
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
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, r.no, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_component', c.id, 'stock_out', v_out));
  return v_id;
end $$;
