-- RQ & SQ (arahan Pak Donny, Desember 2026)
-- (1) Nomor otomatis seragam dengan form lain: RQ.0001/MM/YY dan SQ.0001/MM/YY (urut per tahun, 4 digit). Nomor lama tidak diubah.
-- (2) Subject / Narasi bebas di atas tabel item (intro), RQ dan SQ. Struktur cetak: Narasi → Item & Harga → Standard Conditions.
-- (3) Approval customer wajib No. WO Customer / kontrak dan tanggalnya; dapat dikoreksi Sales setelah Approved.
-- (4) Laporan biaya per proyek (RQ/SQ) untuk Finance: baris PO/RO ditautkan ke RQ/SQ secara otomatis lewat MT / JO,
--     atau lewat isian SQ No. (PO) / RQ No. (RO). Halaman 'project_cost' (bawaan: Maintenance Manager; dapat dibuka per divisi).

alter table public.quotations add column if not exists intro text not null default '';

-- ------------------------------------------------------------------ (1)(2) simpan quotation
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Quotation minimal berisi satu item.'); end if;
  select * into c from public.customers where id = (p ->> 'customer_id')::uuid;
  if c.id is null then perform public._fail('Customer wajib dipilih dari Master Customer.'); end if;
  if btrim(coalesce(p ->> 'prepared_by_name', '')) = '' then perform public._fail('Prepared By wajib diisi.'); end if;
  if btrim(coalesce(p -> 'issuer' ->> 'name', '')) = '' then perform public._fail('Nama perusahaan (PT) penerbit wajib diisi.'); end if;
  if v_manual is not null and exists (select 1 from public.quotations where no = v_manual and id is distinct from p_id) then
    perform public._fail(format('Nomor %s sudah dipakai quotation lain.', v_manual));
  end if;

  if p_id is null then
    v_type := (p ->> 'type')::public.quotation_type;
    if v_type is null then perform public._fail('Jenis quotation (RQ/SQ) wajib diisi.'); end if;
    if not c.active then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
    if v_type = 'SQ' and btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;
    if v_manual is not null then v_no := v_manual; else
      seq := public._next_no((case v_type when 'RQ' then 'RQ:' else 'SQ:' end) || to_char(current_date, 'YYYY'));
      v_no := v_type::text || '.' || public._pad(seq, 4) || '/' || to_char(current_date, 'MM/YY');
    end if;
    insert into public.quotations (no, type, customer_id, customer_snapshot, civ_mil, subject, shop, created_by)
    values (v_no, v_type, c.id, '{}'::jsonb, c.category, case when v_type = 'SQ' then btrim(p ->> 'subject') else '' end,
      case when v_type = 'RQ' then nullif(p ->> 'shop', '')::public.shop_line end, me.id)
    returning * into q;
  else
    select * into q from public.quotations where id = p_id for update;
    if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if q.status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s dan tidak dapat diubah. Kembalikan ke Draft (revisi) terlebih dahulu.', q.no, q.status)); end if;
    v_type := q.type;
    if not c.active and c.id <> q.customer_id then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
    if v_type = 'SQ' and btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;
    delete from public.quotation_items where quotation_id = q.id;
  end if;

  update public.quotations set
    quote_date = coalesce((p ->> 'quote_date')::date, quote_date),
    customer_id = c.id,
    customer_snapshot = jsonb_build_object('name', c.name, 'code', c.code, 'category', c.category, 'address', c.address, 'country', c.country, 'contact', c.contact, 'phone', c.phone, 'email', c.email),
    civ_mil = c.category,
    subject = case when v_type = 'SQ' then btrim(coalesce(p ->> 'subject', '')) else '' end,
    shop = case when v_type = 'RQ' then coalesce(nullif(p ->> 'shop', '')::public.shop_line, shop) end,
    intro = regexp_replace(regexp_replace(coalesce(p ->> 'intro', ''), '\s+$', ''), '^\s*\n', ''),
    reference = coalesce(p ->> 'reference', ''),
    valid_until = (p ->> 'valid_until')::date,
    attention = coalesce(p ->> 'attention', ''),
    payment_terms = coalesce(p ->> 'payment_terms', ''),
    no = coalesce(v_manual, no),
    prepared_by_name = btrim(p ->> 'prepared_by_name'),
    prepared_by_title = btrim(coalesce(p ->> 'prepared_by_title', '')),
    prepared_signature = nullif(p ->> 'prepared_signature', ''),
    issuer = jsonb_build_object('name', btrim(p -> 'issuer' ->> 'name'), 'address', btrim(coalesce(p -> 'issuer' ->> 'address', '')), 'phone', btrim(coalesce(p -> 'issuer' ->> 'phone', '')), 'email', btrim(coalesce(p -> 'issuer' ->> 'email', ''))),
    conditions = coalesce(array(select jsonb_array_elements_text(p -> 'conditions')), '{}'),
    tax_rate = coalesce((p ->> 'tax_rate')::numeric, 0),
    currency = coalesce(p ->> 'currency', 'IDR'),
    work_package = case when v_type = 'RQ' then public._work_package(p -> 'work_package') else '{}'::jsonb end,
    updated_by = me.id, updated_at = now()
  where id = q.id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master.', n)); end if;
    end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then
      perform public._fail(format('Baris %s: PN dan Description wajib diisi bila PN belum terdaftar di Master.', n));
    end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')));
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $$;

-- ------------------------------------------------------------------ (3) approval customer: WO wajib
create or replace function public.quotation_transition(p_id uuid, p_to public.quotation_status, p_note text default '',
  p_approval_date date default null, p_approval_ref text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations; ok boolean;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  ok := (q.status = 'Draft' and p_to in ('Submitted', 'Cancelled'))
     or (q.status = 'Submitted' and p_to in ('Draft', 'Approved', 'Rejected', 'Cancelled'));
  if not ok then perform public._fail(format('Perubahan status %s → %s tidak diizinkan.', q.status, p_to)); end if;
  if p_to in ('Rejected', 'Cancelled', 'Draft') and btrim(coalesce(p_note, '')) = '' then
    perform public._fail('Catatan/alasan wajib diisi untuk perubahan status ini.');
  end if;
  if p_to = 'Approved' then
    if btrim(coalesce(p_approval_ref, '')) = '' then perform public._fail('No. WO Customer / kontrak wajib diisi saat customer menyetujui.'); end if;
    if p_approval_date is null then perform public._fail('Tanggal WO / approval customer wajib diisi.'); end if;
    if p_approval_date < q.quote_date then perform public._fail('Tanggal approval tidak boleh sebelum tanggal quotation.'); end if;
  end if;
  update public.quotations set status = p_to, status_note = coalesce(p_note, ''),
    customer_approval_date = case when p_to = 'Approved' then p_approval_date else customer_approval_date end,
    customer_approval_ref = case when p_to = 'Approved' then btrim(p_approval_ref) else customer_approval_ref end,
    updated_by = me.id, updated_at = now()
  where id = q.id;
  -- PN yang belum terdaftar diajukan ke Engineering setelah customer approve.
  if p_to = 'Approved' then
    insert into public.pn_requests (quotation_id, quotation_item_id, pn, description, uom, requested_by, request_note)
    select q.id, i.id, i.pn, i.description, i.uom, me.id, 'Dari ' || q.no
    from public.quotation_items i where i.quotation_id = q.id and i.part_number_id is null
    on conflict (quotation_item_id) do nothing;
  end if;
  perform public._audit('Status Change', 'quotation', q.id, q.no, q.status::text, p_to::text, nullif(btrim(coalesce(p_approval_ref, '')), ''),
    jsonb_build_object('note', p_note, 'approval_date', p_approval_date));
end $$;

-- Koreksi / lengkapi No. WO Customer & tanggalnya setelah Approved (mis. WO menyusul setelah persetujuan email).
create or replace function public.quotation_set_customer_wo(p_id uuid, p_ref text, p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.status <> 'Approved' then perform public._fail('No. WO Customer hanya untuk quotation yang sudah disetujui customer.'); end if;
  if btrim(coalesce(p_ref, '')) = '' then perform public._fail('No. WO Customer / kontrak wajib diisi.'); end if;
  if p_date is null then perform public._fail('Tanggal WO / approval customer wajib diisi.'); end if;
  if p_date < q.quote_date then perform public._fail('Tanggal approval tidak boleh sebelum tanggal quotation.'); end if;
  update public.quotations set customer_approval_ref = btrim(p_ref), customer_approval_date = p_date, updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Update Customer WO', 'quotation', q.id, q.no, q.status::text, q.status::text, btrim(p_ref),
    jsonb_build_object('from', jsonb_build_object('ref', q.customer_approval_ref, 'date', q.customer_approval_date), 'to', jsonb_build_object('ref', btrim(p_ref), 'date', p_date)));
end $$;
revoke all on function public.quotation_set_customer_wo(uuid, text, date) from public, anon;
grant execute on function public.quotation_set_customer_wo(uuid, text, date) to authenticated;

-- ------------------------------------------------------------------ (4) biaya per proyek (Finance)
create or replace function public._access_pages() returns text[]
language sql immutable as $$
  select array['part_number', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr', 'project_cost']
$$;
-- (_default_access: halaman baru 'project_cost' bawaan hanya Maintenance Manager; divisi lain dibuka lewat Pengguna & Role)

-- RQ/SQ asal sebuah MT: referensi MT (sumber RQ/SQ) → isian SQ No. pada MT → RQ/SQ dari JO yang dirujuk MT.
create or replace function public._quotation_of_mt(p_mt uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(m.quotation_id, m.sq_id, j.quotation_id)
  from public.material_tickets m left join public.job_orders j on j.id = m.jo_id where m.id = p_mt
$$;
revoke all on function public._quotation_of_mt(uuid) from public, anon, authenticated;

-- Baris pengeluaran PO/RO per RQ/SQ. Nilai = Qty × Unit Price (sebelum Vat/PPN, Other/Discount, dan biaya Exim).
create or replace function public.project_cost_lines(p_quotation uuid default null)
returns table (quotation_id uuid, doc text, doc_id uuid, doc_no text, doc_date date, status text, vendor text, pn text, description text,
  qty numeric, uom text, currency text, unit_price numeric, amount numeric, via text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('project_cost') then perform public._fail('Akses ditolak: Laporan Biaya Proyek.'); end if;
  return query
  select x.* from (
    select coalesce(o.sq_id, public._quotation_of_mt(i.mt_id)) as qid, 'po'::text, o.id, o.no, o.po_date, o.status,
      coalesce(nullif(i.vendor_name, ''), o.vendor_name), i.pn, i.description, i.qty, i.uom, o.currency, i.unit_price, round(i.qty * i.unit_price, 2),
      case when o.sq_id is not null then 'SQ No. pada PO' else 'MT ' || coalesce(m.no, '') end
    from public.po_items i join public.purchase_orders o on o.id = i.po_id left join public.material_tickets m on m.id = i.mt_id
    where o.status <> 'Cancelled'
    union all
    select coalesce(r.rq_id, public._quotation_of_mt(coalesce(mi.mt_id, r.mt_id)), j.quotation_id, uc.quotation_id), 'ro', r.id, r.no, r.ro_date, r.status,
      r.vendor_name, ri.pn, ri.description, ri.qty, ri.uom, r.currency, ri.unit_price, round(ri.qty * ri.unit_price, 2),
      case when r.rq_id is not null then 'RQ No. pada RO' when coalesce(mi.mt_id, r.mt_id) is not null then 'MT ' || coalesce(m2.no, '')
           when j.id is not null then 'JO ' || j.jo_no else 'US Component' end
    from public.ro_items ri join public.repair_orders r on r.id = ri.ro_id
      left join public.mt_items mi on mi.id = ri.mt_item_id
      left join public.material_tickets m2 on m2.id = coalesce(mi.mt_id, r.mt_id)
      left join public.job_orders j on j.id = r.jo_id
      left join public.us_components uc on uc.id = r.us_component_id
    where r.status <> 'Cancelled'
  ) x (quotation_id, doc, doc_id, doc_no, doc_date, status, vendor, pn, description, qty, uom, currency, unit_price, amount, via)
  where x.quotation_id is not null and (p_quotation is null or x.quotation_id = p_quotation)
  order by x.doc_date, x.doc_no;
end $$;

-- Ringkasan per RQ/SQ yang disetujui customer: nilai jual (Sub Total quotation) dan pengeluaran PO/RO per mata uang.
create or replace function public.project_cost_report(p_search text default '', p_from date default null, p_to date default null)
returns table (quotation_id uuid, no text, type text, customer text, wo_ref text, approval_date date, currency text, sell_subtotal numeric,
  po_count integer, ro_count integer, cost jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('project_cost') then perform public._fail('Akses ditolak: Laporan Biaya Proyek.'); end if;
  return query
  with l as (select * from public.project_cost_lines(null))
  select q.id, q.no, q.type::text, q.customer_snapshot ->> 'name', q.customer_approval_ref, q.customer_approval_date, q.currency,
    coalesce((select round(sum(i.qty * i.unit_price), 2) from public.quotation_items i where i.quotation_id = q.id), 0),
    (select count(distinct l.doc_id)::int from l where l.quotation_id = q.id and l.doc = 'po'),
    (select count(distinct l.doc_id)::int from l where l.quotation_id = q.id and l.doc = 'ro'),
    coalesce((select jsonb_object_agg(c.currency, c.total) from (select l.currency, sum(l.amount) total from l where l.quotation_id = q.id group by l.currency) c), '{}'::jsonb)
  from public.quotations q
  where q.status = 'Approved'
    and (p_from is null or q.customer_approval_date >= p_from) and (p_to is null or q.customer_approval_date <= p_to)
    and (coalesce(btrim(p_search), '') = '' or q.no ilike '%' || btrim(p_search) || '%' or q.customer_approval_ref ilike '%' || btrim(p_search) || '%'
         or (q.customer_snapshot ->> 'name') ilike '%' || btrim(p_search) || '%')
  order by q.customer_approval_date desc nulls last, q.no desc;
end $$;
revoke all on function public.project_cost_lines(uuid), public.project_cost_report(text, date, date) from public, anon;
grant execute on function public.project_cost_lines(uuid), public.project_cost_report(text, date, date) to authenticated;
