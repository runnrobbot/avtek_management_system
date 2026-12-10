-- 0042: Format MT baru (Form AT-011R2, revisi Pak Donny).
--  (3) Requirement: Procure / Repair / Support / Other (menggantikan Priority pada cetakan; Priority tetap dicatat di sistem).
--  (5) Customer, (6) Description, (7) P/N / S/N satu baris, (8) ECD. Kolom Supplier pada item dihapus dari form.
alter table public.material_tickets add column if not exists requirement text check (requirement in ('Procure', 'Repair', 'Support', 'Other'));
alter table public.material_tickets add column if not exists header_customer text not null default '';
alter table public.material_tickets add column if not exists header_description text not null default '';
-- MT lama: Customer & Description diambil dari JO, atau customer quotation bila tanpa JO.
update public.material_tickets m set header_customer = coalesce(nullif(j.customer_name, ''), ''), header_description = coalesce(j.part_description, '')
  from public.job_orders j where j.id = m.jo_id and m.header_customer = '' and m.header_description = '';
update public.material_tickets m set header_customer = coalesce(q.customer_snapshot ->> 'name', '')
  from public.quotations q where q.id = m.quotation_id and m.header_customer = '';

create or replace function public.mt_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store');
  v_src public.mt_source := (p ->> 'source')::public.mt_source;
  v_kind text := nullif(btrim(coalesce(p ->> 'mt_kind', '')), '');
  v_req_type text := nullif(btrim(coalesce(p ->> 'requirement', '')), '');
  q public.quotations; j public.job_orders; x jsonb; mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_unit text; v_req uuid; v_npn text; v_pending integer := 0;
begin
  if not (
    me.role = 'maintenance_manager' or
    (v_src in ('SQ', 'RQ', 'PPIC_WORKSHOP') and me.role = 'ppic_workshop') or (v_src in ('SQ', 'RQ', 'PPIC_HANGAR') and me.role = 'ppic_hangar') or
    (v_src = 'PRODUCTION' and me.role = 'production') or (v_src in ('FLOATING', 'SQ') and me.role = 'store')
  ) then perform public._fail(format('Role %s tidak dapat menerbitkan MT sumber %s.', me.role, v_src)); end if;
  if v_kind is null then perform public._fail('Jenis MT wajib dipilih: Stock atau Repair.'); end if;
  if v_kind not in ('Stock', 'Repair') then perform public._fail('Jenis MT wajib Stock atau Repair.'); end if;
  if v_req_type is null or v_req_type not in ('Procure', 'Repair', 'Support', 'Other') then perform public._fail('Requirement wajib dipilih: Procure, Repair, Support, atau Other.'); end if;
  v_unit := upper(btrim(coalesce(p ->> 'unit_code', '')));
  if v_unit !~ '^[A-Z]{2,5}$' then perform public._fail('Kode unit MT wajib 2-5 huruf (contoh STR, PRD, BRK).'); end if;
  if v_unit = 'SUP' then perform public._fail('Seri SUP tidak dipakai lagi. Untuk MT stok pilih Jenis MT Stock (nomor MT.SUP.…), lalu pilih seri unitnya.'); end if;
  -- Bila Maintenance Manager sudah mengatur daftar seri MT, kode wajib salah satu seri aktif.
  if exists (select 1 from public.number_series where doc_type = 'mt') and not exists (select 1 from public.number_series where doc_type = 'mt' and code = v_unit and active) then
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

  -- Stock: MT.SUP.0001/MM/YY/<SERI> · Repair: MT.0001/MM/YY/<SERI> (satu counter MT)
  v_no := 'MT.' || case when v_kind = 'Stock' then 'SUP.' else '' end || public._pad(public._next_no('MT:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/' || v_unit;
  -- (5) Customer, (6) Description, (7) P/N / S/N: isian form; bila kosong diambil dari JO / quotation.
  insert into public.material_tickets (no, mt_kind, requirement, source, unit_code, quotation_id, jo_id, priority, ecd, header_customer, header_description, header_pn, header_sn, note, requested_by, requested_by_name)
  values (v_no, v_kind, v_req_type, v_src, v_unit, q.id, j.id, coalesce(nullif(p ->> 'priority', ''), 'Normal'), (p ->> 'ecd')::date,
    coalesce(nullif(btrim(p ->> 'customer'), ''), nullif(j.customer_name, ''), q.customer_snapshot ->> 'name', ''),
    coalesce(nullif(btrim(p ->> 'description'), ''), j.part_description, ''),
    coalesce(nullif(btrim(p ->> 'header_pn'), ''), j.pn, ''), coalesce(nullif(btrim(p ->> 'header_sn'), ''), j.sn, ''),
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
          values ('mt', v_npn, btrim(x -> 'new_pn' ->> 'description'), coalesce(nullif(upper(btrim(x -> 'new_pn' ->> 'uom')), ''), 'EA'),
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
      values (v_id, n, mp.id, mp.pn, mp.description, mp.alt_pn, coalesce(x ->> 'sn', ''), mp.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''));
    else
      v_pending := v_pending + 1;
      insert into public.mt_items (mt_id, line_no, part_number_id, pn, description, alt_pn, sn, uom, qty_request, supplier, remarks, pn_request_id, pn_status)
      select v_id, n, null, r.pn, r.description, '', coalesce(x ->> 'sn', ''), r.uom, (x ->> 'qty')::numeric,
        coalesce(x ->> 'supplier', ''), coalesce(x ->> 'remarks', ''), r.id, 'Pending'
      from public.pn_requests r where r.id = v_req;
    end if;
  end loop;
  perform public._audit('Create', 'mt', v_id, v_no, null, 'Submitted', coalesce(q.no, j.jo_no), jsonb_build_object('source', v_src, 'items', n, 'pending_pn', v_pending));
  return v_id;
end $$;
