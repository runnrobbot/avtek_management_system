-- 0097 · Material Ticket: isian WO customer (Pak Donny / Firman 22 Des)
-- WO tercetak sebagai baris baru di bawah "4. JO." pada form MT dan terisi awal ke W.O Pick List dari MT.
-- Bawaan saat MT dibuat: isian form → Customer RO/WO JO → No. WO customer SQ/RQ. Dapat diubah lewat Edit MT.

alter table public.material_tickets add column if not exists header_wo text not null default '';

-- MT lama yang punya JO: isi WO dari Customer RO/WO JO (sekali)
update public.material_tickets m set header_wo = left(btrim(j.cust_ro), 200)
from public.job_orders j where j.id = m.jo_id and m.header_wo = '' and btrim(coalesce(j.cust_ro, '')) <> '';

-- mt_create & mt_update: salinan dari 20260101007400_uom_master_stock_per_uom, ditambah header_wo.
create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  -- Pembuat MT: divisi yang halaman MT-nya aktif di User & Roles (Maintenance Manager selalu), kecuali Engineering
  if me.role <> 'maintenance_manager' and (me.role = 'engineering' or not public._page_on(me.role, 'mt')) then
    raise exception 'Akses ditolak: role % tidak berwenang menerbitkan MT.', me.role using errcode = '42501';
  end if;
  -- Sumber permintaan: Store (floating stock), Production, Project dari SQ / RQ (PPIC Hangar / PPIC Workshop tidak dipakai lagi)
  if v_src is null or v_src not in ('FLOATING', 'PRODUCTION', 'SQ', 'RQ') then
    perform public._fail('Sumber permintaan wajib Store, Production, Project dari SQ, atau Project dari RQ.');
  end if;
  if v_kind = 'Stock' then v_kind := 'Support'; end if;
  if v_kind is null then perform public._fail('Jenis MT wajib dipilih: Repair, Support, Inspection, Sales, atau RO.'); end if;
  if v_kind not in ('Repair', 'Support', 'Inspection', 'Sales', 'RO') then perform public._fail('Jenis MT wajib Repair, Support, Inspection, Sales, atau RO.'); end if;
  -- Jenis MT per sumber: Production → Repair / Support / RO · Store → Support · Project SQ → Sales · Project RQ → Inspection
  if not ((v_src = 'PRODUCTION' and v_kind in ('Repair', 'Support', 'RO')) or (v_src = 'FLOATING' and v_kind = 'Support')
    or (v_src = 'SQ' and v_kind = 'Sales') or (v_src = 'RQ' and v_kind = 'Inspection')) then
    perform public._fail(format('Jenis MT %s tidak tersedia untuk sumber %s.', v_kind, v_src));
  end if;
  if v_req_type = 'Other' then v_req_type := 'Others'; end if;
  if v_req_type is null or v_req_type not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others') then perform public._fail('Requirement wajib dipilih: Repair, Support, RO, Inspection, Sales, atau Others.'); end if;
  if v_req_type = 'Others' and btrim(coalesce(p ->> 'requirement_other', '')) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  -- Seri dikunci untuk jenis tertentu: Inspection (hangar) → HGR, Sales → SQ, RO → RO
  v_unit := case v_kind when 'Inspection' then 'HGR' when 'Sales' then 'SQ' when 'RO' then 'RO' else upper(btrim(coalesce(p ->> 'unit_code', ''))) end;
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  if v_unit = 'SUP' then perform public._fail('Seri SUP tidak dipakai lagi. Untuk MT pendukung pilih Jenis MT Support (nomor MT.SUP.…), lalu pilih seri unitnya.'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if v_kind in ('Repair', 'Support') and exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
    perform public._fail(format('Kode unit %s tidak terdaftar sebagai seri MT aktif. Pilih dari daftar seri.', v_unit));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  if v_src in ('SQ', 'RQ') then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type::text <> v_src::text then perform public._fail(format('MT sumber %s wajib merujuk %s yang terdaftar.', v_src, v_src)); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s %s belum disetujui customer — belum dapat diteruskan ke proses material.', q.type, q.no)); end if;
  end if;
  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
    if j.status <> 'Open' then perform public._fail(format('JO %s sudah ditutup.', j.jo_no)); end if;
  end if;

  -- Support: MT.SUP.0001/MM/YY/<SERI> · Repair: MT.0001/MM/YY/<SERI> (satu counter MT)
  v_no := 'MT.' || case when v_kind = 'Support' then 'SUP.' else '' end || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
  -- (5) Customer, (6) Description, (7) P/N / S/N: isian form; bila kosong diambil dari JO / quotation.
  insert into public.material_tickets (no, mt_kind, requirement, requirement_other, source, unit_code, quotation_id, jo_id, priority, ecd, header_customer, header_description, header_pn, header_sn, header_wo, note, requested_by, requested_by_name)
  values (v_no, v_kind, v_req_type, case when v_req_type = 'Others' then left(btrim(p ->> 'requirement_other'), 100) else '' end, v_src, v_unit, q.id, j.id, left(coalesce(nullif(btrim(p ->> 'priority'), ''), 'Normal'), 100), (p ->> 'ecd')::date,
    coalesce(nullif(btrim(p ->> 'customer'), ''), nullif(j.customer_name, ''), q.customer_snapshot ->> 'name', ''),
    coalesce(nullif(btrim(p ->> 'description'), ''), j.part_description, ''),
    coalesce(nullif(btrim(p ->> 'header_pn'), ''), j.pn, ''), coalesce(nullif(btrim(p ->> 'header_sn'), ''), j.sn, ''),
    -- WO customer: isian form; bila kosong dari Customer RO/WO JO, lalu No. WO customer pada SQ/RQ
    left(coalesce(nullif(btrim(p ->> 'header_wo'), ''), nullif(btrim(j.cust_ro), ''), nullif(btrim(q.customer_approval_ref), ''), ''), 200),
    coalesce(p ->> 'note', ''), me.id, public._uname(me))
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null; v_req := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    elsif jsonb_typeof(x -> 'new_pn') = 'object' then
      -- PN diketik pemohon: bila ternyata sudah ada di Master, langsung dipakai; bila belum, diajukan ke Engineering (PENDING).
      v_npn := btrim(coalesce(x -> 'new_pn' ->> 'pn', ''));
      if v_npn = '' or btrim(coalesce(x -> 'new_pn' ->> 'description', '')) = '' then perform public._fail(format('Baris %s: PN baru wajib diisi Part Number dan Description.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' limit 1;
        if v_req is null then
          insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), public._uom_pick(x -> 'new_pn' ->> 'uom', null),
            nullif(x -> 'new_pn' ->> 'category', '')::public.mat_category, btrim(coalesce(x -> 'new_pn' ->> 'manufacturer', '')),
            btrim(coalesce(x -> 'new_pn' ->> 'note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', 'MT ' || v_no);
        end if;
      end if;
    else
      perform public._fail(format('Baris %s: pilih PN dari Master Part Number atau isi PN baru.', n));
    end if;
    if mp.id is not null and not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
    if mp.id is not null then
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks)
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', mp.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), public._uom_pick(x ->> 'uom', r.uom), (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;

-- mt_update: dari 20260101005200_mt_owner_edit_ro_skip_check; UOM dari isian dokumen (bawaan Master PN / dokumen sumber).
create or replace function public.mt_update(p_id uuid, p jsonb, p_items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require(variadic enum_range(null::public.app_role));
  m public.material_tickets; mi public.mt_items; mp public.part_numbers; x jsonb; n integer := 0; keep uuid[] := '{}';
  v_req text; v_qty numeric; v_used boolean; v_changed text[] := '{}';
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage in ('Closed', 'Cancelled', 'Rejected') then perform public._fail(format('MT berstatus %s tidak dapat diedit.', m.stage)); end if;
  if me.role <> 'maintenance_manager' then
    if not m.edit_open then perform public._fail('MT belum dibuka untuk edit oleh Maintenance Manager. Ajukan edit terlebih dahulu.'); end if;
    if m.edit_for is distinct from me.id then perform public._fail('Akses edit MT ini dibuka untuk pengaju edit, bukan untuk Anda.'); end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('MT minimal berisi satu item.'); end if;

  -- header: kunci yang tidak dikirim = tidak berubah. Sumber, jenis, seri, dan nomor MT tetap.
  v_req := coalesce(nullif(btrim(coalesce(p ->> 'requirement', '')), ''), m.requirement);
  if v_req not in ('Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others', 'Procure') then perform public._fail('Requirement tidak valid.'); end if;
  if v_req = 'Others' and btrim(public._jtxt(p, 'requirement_other', m.requirement_other)) = '' then perform public._fail('Requirement Others wajib diisi keterangannya.'); end if;
  update public.material_tickets set requirement = v_req,
    requirement_other = case when v_req = 'Others' then left(public._jtxt(p, 'requirement_other', requirement_other), 100) else '' end,
    header_customer = public._jtxt(p, 'customer', header_customer), header_description = public._jtxt(p, 'description', header_description),
    header_pn = public._jtxt(p, 'header_pn', header_pn), header_sn = public._jtxt(p, 'header_sn', header_sn),
    header_wo = left(btrim(public._jtxt(p, 'header_wo', header_wo)), 200),
    ecd = case when p ? 'ecd' then nullif(btrim(coalesce(p ->> 'ecd', '')), '')::date else ecd end, updated_at = now()
  where id = m.id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mi := null; mp := null;
    v_qty := coalesce((x ->> 'qty')::numeric, 0);
    if v_qty <= 0 then perform public._fail(format('Baris %s: Qty request harus lebih dari 0.', n)); end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master Part Number.', n)); end if;
    end if;
    if coalesce(x ->> 'id', '') <> '' then
      select * into mi from public.mt_items where id = (x ->> 'id')::uuid and mt_id = m.id for update;
      if mi.id is null then perform public._fail(format('Baris %s: item MT tidak ditemukan.', n)); end if;
      keep := keep || mi.id;
      v_used := mi.qty_issued > 0 or exists (select 1 from public.po_items i join public.purchase_orders o on o.id = i.po_id where i.mt_item_id = mi.id and o.status::text <> 'Cancelled')
        or exists (select 1 from public.ro_items r where r.mt_item_id = mi.id);
      if v_qty < mi.qty_issued or v_qty < mi.qty_ordered then
        perform public._fail(format('Baris %s: qty %s tidak boleh kurang dari qty yang sudah dikeluarkan / dipesan (%s).', n, mi.pn, public._q(greatest(mi.qty_issued, mi.qty_ordered))));
      end if;
      if mp.id is not null and mp.id is distinct from mi.part_number_id then
        if v_used then perform public._fail(format('Baris %s: PN %s sudah dikeluarkan atau dipesan dan tidak dapat diganti.', n, mi.pn)); end if;
        if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
        v_changed := v_changed || format('%s → %s', mi.pn, mp.pn);
        update public.mt_items set original_pn = coalesce(nullif(original_pn, ''), pn), part_number_id = mp.id, pn = mp.pn, description = mp.description,
          alt_pn = mp.alt_pn, uom = public._uom_pick(x ->> 'uom', mp.uom), pn_status = 'OK', pn_request_id = null,
          -- PN baru belum dicek Store: Submitted → dicek saat stock check; sesudahnya seluruh qty menjadi kebutuhan pembelian
          qty_available = case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end
        where id = mi.id;
      end if;
      if v_used and coalesce(x ->> 'uom', '') <> '' and public._uom_norm(x ->> 'uom') <> (select uom from public.mt_items where id = mi.id) then
        perform public._fail(format('Baris %s: UOM %s tidak dapat diubah karena item sudah dikeluarkan atau dipesan.', n, mi.pn));
      end if;
      update public.mt_items set uom = case when v_used then uom else public._uom_pick(x ->> 'uom', uom) end, qty_request = v_qty, qty_available = case when qty_available is null then null else least(qty_available, v_qty) end,
        sn = btrim(coalesce(x ->> 'sn', sn)), remarks = coalesce(x ->> 'remarks', remarks), line_no = 100000 + n
      where id = mi.id;
    else
      if mp.id is null then perform public._fail(format('Baris %s: item baru wajib memilih PN dari Master Part Number.', n)); end if;
      if not mp.active then perform public._fail(format('PN %s tidak aktif.', mp.pn)); end if;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, remarks, qty_available)
      values (m.id, 100000 + n, mp.id, mp.pn, mp.description, mp.alt_pn, btrim(coalesce(x ->> 'sn', '')), public._uom_pick(x ->> 'uom', mp.uom), v_qty, coalesce(x ->> 'remarks', ''),
        case when m.stage = 'Submitted' and m.mt_kind <> 'RO' then null else 0 end)
      returning id into mi.id;
      keep := keep || mi.id;
      v_changed := v_changed || format('+ %s', mp.pn);
    end if;
  end loop;
  -- item yang dihapus: hanya bila belum dikeluarkan / dipesan
  for mi in select * from public.mt_items where mt_id = m.id and not (id = any (keep)) loop
    if mi.qty_issued > 0 or mi.qty_ordered > 0 or exists (select 1 from public.po_items where mt_item_id = mi.id) or exists (select 1 from public.ro_items where mt_item_id = mi.id)
      or exists (select 1 from public.pick_list_items where mt_item_id = mi.id) then
      perform public._fail(format('Item %s sudah dikeluarkan atau dipesan dan tidak dapat dihapus.', mi.pn));
    end if;
    delete from public.mt_items where id = mi.id;
    v_changed := v_changed || format('- %s', mi.pn);
  end loop;
  update public.mt_items set line_no = line_no - 100000 where mt_id = m.id and line_no > 100000;
  perform public._audit('Edit', 'mt', m.id, m.no, null, null, nullif(array_to_string(v_changed, ', '), ''), jsonb_build_object('items', n, 'by', me.id, 'role', me.role));
end $$;
