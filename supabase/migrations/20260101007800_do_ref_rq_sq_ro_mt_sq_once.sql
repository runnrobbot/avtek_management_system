-- 0078 (Firman, 16 Des):
-- 1. DO wajib merujuk salah satu: RQ, SQ, atau Repair Order. Referensi US Component dihapus dari form DO.
--    - RQ: seperti DO US Component lama: item = komponen US Component dari RQ (langsung / lewat JO) yang Completed & SVC;
--      tidak mengubah stok; komponen otomatis Delivered. Komponen tanpa RQ tidak dapat di-DO (hubungkan RQ di JO dulu).
--    - SQ: hanya SQ yang barangnya sudah keluar lewat Pick List (MT dari SQ). DO tidak memotong stok lagi
--      (stok sudah berkurang saat Pick List); qty per PN + UOM dibatasi sisa Pick List yang belum di-DO.
--    - RO: tidak berubah (barang AVTEK ke vendor memotong stok).
-- 2. MT: satu SQ hanya untuk satu MT aktif (MT Cancelled / Rejected membebaskan SQ). Berlaku untuk MT sumber SQ dan isian SQ Number.
-- 3. jo_set_quotation: PPIC menghubungkan JO (dan komponennya) ke RQ setelah JO terbit.

alter table public.do_items add column if not exists us_component_id uuid references public.us_components (id);
create index if not exists do_items_us_component_idx on public.do_items (us_component_id);

-- ---------------------------------------------------------------------------------------------
-- MT: SQ sekali pakai selama MT-nya aktif
create or replace function public._mt_sq_once() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_sq uuid; v_no text; q public.quotations;
begin
  if new.stage::text in ('Cancelled', 'Rejected') then return new; end if;
  foreach v_sq in array array[new.quotation_id, new.sq_id]::uuid[] loop
    continue when v_sq is null;
    continue when tg_op = 'UPDATE' and (v_sq = old.quotation_id or v_sq = old.sq_id);
    select * into q from public.quotations where id = v_sq for update;
    continue when q.id is null or q.type::text <> 'SQ';
    select m.no into v_no from public.material_tickets m
    where m.id <> new.id and m.stage::text not in ('Cancelled', 'Rejected') and (m.quotation_id = v_sq or m.sq_id = v_sq)
    order by m.created_at limit 1;
    if v_no is not null then
      perform public._fail(format('%s sudah dipakai di %s. Satu SQ hanya untuk satu MT aktif; SQ dapat dipakai lagi bila MT tersebut dibatalkan atau ditolak.', q.no, v_no));
    end if;
  end loop;
  return new;
end $$;
revoke all on function public._mt_sq_once() from public, anon, authenticated;
drop trigger if exists mt_sq_once on public.material_tickets;
create trigger mt_sq_once before insert or update of quotation_id, sq_id on public.material_tickets
  for each row execute function public._mt_sq_once();

-- SQ yang sudah dipakai MT aktif (untuk menyaring pilihan SQ di Buat MT)
create or replace function public.mt_sq_used(p_ids uuid[])
returns table (quotation_id uuid, mt_no text)
language sql stable security definer set search_path = public as $$
  select distinct on (x.q) x.q, m.no
  from public.material_tickets m cross join lateral (values (m.quotation_id), (m.sq_id)) x (q)
  where x.q = any (p_ids) and m.stage::text not in ('Cancelled', 'Rejected')
  order by x.q, m.created_at
$$;
revoke all on function public.mt_sq_used(uuid[]) from public, anon;
grant execute on function public.mt_sq_used(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- SQ: barang yang sudah keluar lewat Pick List (issue − return) dikurangi yang sudah dikirim dengan DO, per PN + UOM
create or replace function public._sq_pick_outstanding(p_sq uuid)
returns table (part_number_id uuid, pn text, description text, uom text, issued numeric, delivered numeric, outstanding numeric)
language sql stable security definer set search_path = public as $$
  with pl as (
    select pi.part_number_id, public._uom_norm(pi.uom) u, min(pi.uom) uom, min(pi.pn) pn, min(pi.description) description,
      sum(case when p.kind = 'ISSUE' then pi.qty else -pi.qty end) q, min(pi.id::text) first_line
    from public.pick_list_items pi join public.pick_lists p on p.id = pi.pick_list_id
    where public._quotation_of_mt(p.mt_id) = p_sq
    group by pi.part_number_id, public._uom_norm(pi.uom)
  ), dd as (
    select di.part_number_id, public._uom_norm(di.uom) u, sum(di.qty) q
    from public.do_items di join public.delivery_orders d on d.id = di.do_id
    where d.quotation_id = p_sq and di.part_number_id is not null
    group by di.part_number_id, public._uom_norm(di.uom)
  )
  select pl.part_number_id, pl.pn, pl.description, pl.uom, pl.q, coalesce(dd.q, 0), greatest(pl.q - coalesce(dd.q, 0), 0)
  from pl left join dd on dd.part_number_id = pl.part_number_id and dd.u = pl.u
  where pl.q > 0
  order by pl.pn, pl.uom
$$;
revoke all on function public._sq_pick_outstanding(uuid) from public, anon, authenticated;

-- RQ: komponen US Component dari RQ (langsung atau lewat JO)
create or replace function public._rq_components(p_rq uuid)
returns setof public.us_components
language sql stable security definer set search_path = public as $$
  select c.* from public.us_components c left join public.job_orders j on j.id = c.jo_id
  where coalesce(c.quotation_id, j.quotation_id) = p_rq
  order by c.created_at
$$;
revoke all on function public._rq_components(uuid) from public, anon, authenticated;

-- Pilihan RQ / SQ di form DO: RQ dengan komponen siap kirim, SQ dengan barang Pick List yang belum di-DO
create or replace function public.do_quotation_options(p_type text, p_search text default '')
returns table (id uuid, no text, customer text, subject text, ready numeric)
language plpgsql stable security definer set search_path = public as $$
declare s text := '%' || btrim(coalesce(p_search, '')) || '%';
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  if p_type not in ('RQ', 'SQ') then perform public._fail('Jenis referensi wajib RQ atau SQ.'); end if;
  return query
  select q.id, q.no, q.customer_snapshot ->> 'name', q.subject, r.n
  from public.quotations q
  cross join lateral (
    select case when p_type = 'SQ' then (select coalesce(sum(o.outstanding), 0) from public._sq_pick_outstanding(q.id) o)
                else (select count(*)::numeric from public._rq_components(q.id) c where c.status = 'Completed' and c.svc = 'SVC') end
  ) r (n)
  where q.type::text = p_type and q.status = 'Approved' and r.n > 0
    and (q.no ilike s or q.subject ilike s or coalesce(q.customer_snapshot ->> 'name', '') ilike s)
  order by q.created_at desc
  limit 30;
end $$;
revoke all on function public.do_quotation_options(text, text) from public, anon;
grant execute on function public.do_quotation_options(text, text) to authenticated;

-- Item siap kirim untuk RQ (komponen) / SQ (sisa Pick List)
create or replace function public.do_quotation_lines(p_quotation uuid)
returns table (part_number_id uuid, us_component_id uuid, pn text, description text, sn text, qty numeric, uom text)
language plpgsql stable security definer set search_path = public as $$
declare q public.quotations;
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  select * into q from public.quotations where id = p_quotation;
  if q.id is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
  if q.type::text = 'SQ' then
    return query select o.part_number_id, null::uuid, o.pn, o.description, ''::text, o.outstanding, o.uom
      from public._sq_pick_outstanding(q.id) o where o.outstanding > 0;
  else
    return query select (select p.id from public.part_numbers p where upper(btrim(p.pn)) = upper(btrim(c.pn)) limit 1), c.id, c.pn, c.description, c.sn, 1::numeric, 'Each'::text
      from public._rq_components(q.id) c where c.status = 'Completed' and c.svc = 'SVC';
  end if;
end $$;
revoke all on function public.do_quotation_lines(uuid) from public, anon;
grant execute on function public.do_quotation_lines(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- JO → RQ setelah JO terbit (agar komponennya dapat dikirim dengan DO RQ)
create or replace function public.jo_set_quotation(p_id uuid, p_quotation uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'maintenance_manager'); j public.job_orders; q public.quotations;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if j.quotation_id is not null then perform public._fail(format('JO %s sudah terhubung ke RQ/SQ.', j.jo_no)); end if;
  select * into q from public.quotations where id = p_quotation;
  if q.id is null or q.type::text <> 'RQ' then perform public._fail('Pilih RQ yang terdaftar.'); end if;
  if q.status <> 'Approved' then perform public._fail(format('%s berstatus %s. Hanya RQ yang sudah disetujui customer (Approved).', q.no, q.status)); end if;
  if j.customer_id is not null and q.customer_id is not null and j.customer_id <> q.customer_id then
    perform public._fail(format('Customer %s berbeda dengan customer JO %s.', q.no, j.jo_no));
  end if;
  update public.job_orders set quotation_id = q.id where id = j.id;
  update public.us_components set quotation_id = q.id, updated_at = now() where jo_id = j.id and quotation_id is null;
  perform public._audit('Hubungkan RQ', 'jo', j.id, j.jo_no, null, q.no, null, null);
end $$;
revoke all on function public.jo_set_quotation(uuid, uuid) from public, anon;
grant execute on function public.jo_set_quotation(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- do_create: dari 20260101007400; referensi wajib RQ / SQ / RO.
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; c1 public.us_components; r public.repair_orders; j public.job_orders; q public.quotations; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean; v_comps uuid[] := '{}'; v_left numeric;
begin
  perform set_config('avims.borrow_reason', btrim(coalesce(p ->> 'borrow_reason', '')), true);
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
    if coalesce(p ->> 'quotation_id', '') <> '' then perform public._fail('DO ke vendor (Repair Order) tidak dikaitkan ke RQ/SQ. Pilih salah satu referensi: RQ, SQ, atau RO.'); end if;
    if coalesce(p ->> 'us_component_id', '') <> '' then perform public._fail('Pilih salah satu referensi: RQ, SQ, atau RO.'); end if;
  else
    -- kompatibel: hanya US Component dikirim → RQ dari komponen
    if coalesce(p ->> 'quotation_id', '') = '' and coalesce(p ->> 'us_component_id', '') <> '' then
      select * into c1 from public.us_components where id = (p ->> 'us_component_id')::uuid;
      if c1.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      select coalesce(c1.quotation_id, jj.quotation_id) into q.id from public.job_orders jj where jj.id = c1.jo_id;
      if q.id is null then q.id := c1.quotation_id; end if;
      if q.id is null then perform public._fail('Komponen belum terhubung ke RQ. DO komponen customer wajib merujuk RQ: hubungkan RQ di JO komponen tersebut.'); end if;
      p := p || jsonb_build_object('quotation_id', q.id);
    end if;
    if coalesce(p ->> 'quotation_id', '') = '' then perform public._fail('Pilih referensi DO: RQ, SQ, atau Repair Order.'); end if;
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s berstatus %s. DO hanya dapat dikaitkan ke RQ/SQ yang sudah disetujui customer (Approved).', q.no, q.status)); end if;
  end if;

  -- item bawaan bila tidak diisi
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    if r.id is not null then
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
        'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
    elsif q.type::text = 'RQ' then
      p_items := case when c1.id is not null then jsonb_build_array(jsonb_build_object('us_component_id', c1.id))
        else coalesce((select jsonb_agg(jsonb_build_object('us_component_id', cc.id)) from public._rq_components(q.id) cc where cc.status = 'Completed' and cc.svc = 'SVC'), '[]'::jsonb) end;
    else
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', o.part_number_id, 'qty', o.outstanding, 'uom', o.uom))
        from public._sq_pick_outstanding(q.id) o where o.outstanding > 0), '[]'::jsonb);
    end if;
  end if;
  if q.type::text = 'SQ' and not exists (select 1 from public._sq_pick_outstanding(q.id)) then
    perform public._fail(format('%s belum memiliki Pick List. DO SQ hanya untuk barang SQ yang sudah dikeluarkan lewat Pick List (MT dari SQ).', q.no));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    perform public._fail(case when q.type::text = 'RQ' then format('Belum ada komponen %s yang selesai (Completed) dan SVC untuk dikirim.', q.no)
      when q.type::text = 'SQ' then format('Seluruh barang Pick List %s sudah dikirim dengan DO.', q.no) else 'DO minimal berisi satu item.' end);
  end if;

  -- Mengurangi stok hanya DO ke vendor untuk barang AVTEK (RO tanpa US Component); RQ = barang customer, SQ = stok sudah keluar lewat Pick List.
  v_out := r.id is not null and r.us_component_id is null;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end,
    nullif(q.customer_snapshot ->> 'name', ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;

  -- RQ: validasi komponen lebih dulu (kolom us_component_id DO = komponen pertama)
  if q.type::text = 'RQ' then
    for x in select * from jsonb_array_elements(p_items) loop
      if coalesce(x ->> 'us_component_id', '') = '' then perform public._fail(format('DO %s: setiap item wajib komponen US Component dari RQ tersebut.', q.no)); end if;
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid for update;
      if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      if not exists (select 1 from public._rq_components(q.id) cc where cc.id = c.id) then perform public._fail(format('Komponen %s / SN %s bukan bagian dari %s.', c.pn, c.sn, q.no)); end if;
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
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id, quotation_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to),
    coalesce(nullif(p ->> 'your_ref', ''), nullif(c.customer_wo, ''), nullif(q.customer_approval_ref, ''), ''),
    coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, q.no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, q.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if q.type::text = 'RQ' then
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
    if v_out and mp.id is null then
      perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO ke vendor untuk barang milik AVTEK mengurangi stok, jadi PN wajib terdaftar dan ada stoknya.', n, btrim(x ->> 'pn')));
    end if;
    if q.type::text = 'SQ' then
      if mp.id is null then perform public._fail(format('Baris %s: PN %s tidak ada di Pick List %s.', n, btrim(x ->> 'pn'), q.no)); end if;
      v_left := null;
      select o.outstanding into v_left from public._sq_pick_outstanding(q.id) o
      where o.part_number_id = mp.id and public._uom_norm(o.uom) = public._uom_norm(public._uom_pick(x ->> 'uom', mp.uom));
      if v_left is null then perform public._fail(format('Baris %s: %s tidak ada di Pick List %s.', n, mp.pn || ' (' || public._uom_pick(x ->> 'uom', mp.uom) || ')', q.no)); end if;
      -- sisa dihitung sebelum DO ini; baris sebelumnya di DO yang sama sudah tercatat di do_items (ikut terhitung)
      if (x ->> 'qty')::numeric > v_left then
        perform public._fail(format('Baris %s: %s dikirim %s melebihi sisa Pick List %s yang belum di-DO (%s).', n, mp.pn || ' (' || public._uom_pick(x ->> 'uom', mp.uom) || ')', public._q((x ->> 'qty')::numeric), q.no, public._q(v_left)));
      end if;
    end if;
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', ''))
    returning * into di;
    if v_out then
      -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
      left_q := di.qty;
      for l in select id, qty from public.stock_lots
               where part_number_id = mp.id and uom = di.uom and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
               order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
        exit when left_q <= 0;
        take := least(l.qty, left_q);
        perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null, 'Dikirim ke vendor (' || r.no || ')');
        left_q := left_q - take;
      end loop;
      if left_q > 0 then
        perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn || ' (' || di.uom || ')', public._q(di.qty), public._q(di.qty - left_q)));
      end if;
    end if;
  end loop;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  -- RQ/SQ terkirim → Selesai (tidak di-follow up lagi)
  if q.id is not null and q.closed_at is null then
    update public.quotations set closed_at = now(), closed_note = 'Terkirim dengan ' || v_no, closed_by_name = public._uname(me), updated_at = now() where id = q.id;
    perform public._audit('Close', 'quotation', q.id, q.no, 'Approved', 'Selesai', v_no);
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(r.no, q.no, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'quotation', q.no, 'stock_out', v_out));
  return v_id;
end $$;
