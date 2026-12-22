-- 0111 (Firman, 22 Des):
--   1. MT sumber Production dapat berjenis Inspection; seri otomatis HGR dan terkunci (aturan seri Inspection yang sudah ada).
--   2. Halaman Register Nomor SQ / RQ (0098) dihapus karena modul Sales sudah ada. Akses ke datanya ditutup;
--      tabel quote_numbers / quote_number_uses TIDAK dihapus supaya nomor yang sempat diisi tidak hilang.

-- ------------------------------------------------------------------ (1) mt_create: disalin dari 20260101009700, hanya jenis MT per sumber yang berubah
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
  -- Jenis MT per sumber: Production → Repair / Support / RO / Inspection (0111) · Store → Support · Project SQ → Sales · Project RQ → Inspection
  if not ((v_src = 'PRODUCTION' and v_kind in ('Repair', 'Support', 'RO', 'Inspection')) or (v_src = 'FLOATING' and v_kind = 'Support')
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

-- ------------------------------------------------------------------ (2) Register Nomor SQ / RQ ditutup
delete from public.role_access where page = 'qnum';
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr', 'project_cost']
$$;
revoke all on public.quote_numbers, public.quote_number_uses from authenticated;
