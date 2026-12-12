-- Perbaikan teknis keterkaitan RQ/SQ ↔ MT/PO/RO (tanpa mengubah alur bisnis):
-- (1) Biaya per proyek dihitung per BARIS: tautan dari MT/JO/US Component didahulukan; isian SQ No. (PO) / RQ No. (RO)
--     hanya dipakai untuk baris yang tidak punya tautan tersebut. PO gabungan beberapa proyek tidak lagi masuk ke satu SQ saja.
-- (2) SQ No. / RQ No. pada MT, PO, RO hanya boleh merujuk RQ/SQ yang sudah Approved (rujukan lama tetap dibiarkan).
--     Pemilih RQ/SQ dapat dibatasi ke yang Approved (quotation_refs p_approved).
-- (3) "Dokumen lanjutan" di detail quotation memakai tautan yang sama dengan Laporan Biaya per Proyek.
-- (4) Nomor otomatis RQ/SQ: bulan & tahun mengikuti Tanggal quotation; nomor yang sudah dipakai (mis. nomor manual) dilewati.

-- ------------------------------------------------------------------ (2) rujukan hanya ke RQ/SQ Approved
create or replace function public._quotation_ref(p jsonb, k text, cur uuid, t public.quotation_type) returns uuid language plpgsql stable as $$
declare q public.quotations;
begin
  if not (p ? k) then return cur; end if;
  if coalesce(p ->> k, '') = '' then return null; end if;
  select * into q from public.quotations where id = (p ->> k)::uuid;
  if q.id is null or q.type <> t then perform public._fail(format('%s yang dirujuk tidak ditemukan.', t)); end if;
  if q.id is distinct from cur and q.status <> 'Approved' then
    perform public._fail(format('%s berstatus %s. Hanya RQ/SQ yang sudah disetujui customer (Approved) yang dapat dirujuk.', q.no, q.status));
  end if;
  return q.id;
end $$;

drop function if exists public.quotation_refs(public.quotation_type, text, uuid[]);
create or replace function public.quotation_refs(p_type public.quotation_type, p_search text default '', p_ids uuid[] default null, p_approved boolean default false)
returns table (id uuid, no text, customer text, subject text, status text)
language sql stable security definer set search_path = public as $$
  select q.id, q.no, q.customer_snapshot ->> 'name', q.subject, q.status::text
  from public.quotations q
  where public.is_active_user() and q.type = p_type
    and (p_ids is null or q.id = any (p_ids))
    and (not p_approved or q.status = 'Approved')
    and (p_ids is not null or coalesce(p_search, '') = '' or q.no ilike '%' || p_search || '%' or q.subject ilike '%' || p_search || '%'
         or q.customer_approval_ref ilike '%' || p_search || '%' or (q.customer_snapshot ->> 'name') ilike '%' || p_search || '%')
  order by q.created_at desc
  limit 30
$$;
revoke all on function public.quotation_refs(public.quotation_type, text, uuid[], boolean) from public, anon;
grant execute on function public.quotation_refs(public.quotation_type, text, uuid[], boolean) to authenticated;

-- ------------------------------------------------------------------ (1) tautan per baris (internal, tanpa cek akses)
create or replace function public._project_doc_lines()
returns table (quotation_id uuid, doc text, doc_id uuid, doc_no text, doc_date date, status text, vendor text, pn text, description text,
  qty numeric, uom text, currency text, unit_price numeric, amount numeric, via text)
language sql stable security definer set search_path = public as $$
  select x.* from (
    select coalesce(public._quotation_of_mt(i.mt_id), o.sq_id), 'po'::text, o.id, o.no, o.po_date, o.status,
      coalesce(nullif(i.vendor_name, ''), o.vendor_name), i.pn, i.description, i.qty, i.uom, o.currency, i.unit_price, round(i.qty * i.unit_price, 2),
      case when public._quotation_of_mt(i.mt_id) is not null then 'MT ' || m.no else 'SQ No. pada PO' end
    from public.po_items i join public.purchase_orders o on o.id = i.po_id left join public.material_tickets m on m.id = i.mt_id
    union all
    select coalesce(public._quotation_of_mt(coalesce(mi.mt_id, r.mt_id)), j.quotation_id, uc.quotation_id, r.rq_id), 'ro', r.id, r.no, r.ro_date, r.status,
      r.vendor_name, ri.pn, ri.description, ri.qty, ri.uom, r.currency, ri.unit_price, round(ri.qty * ri.unit_price, 2),
      case when public._quotation_of_mt(coalesce(mi.mt_id, r.mt_id)) is not null then 'MT ' || m2.no
           when j.quotation_id is not null then 'JO ' || j.jo_no
           when uc.quotation_id is not null then 'US Component' else 'RQ No. pada RO' end
    from public.ro_items ri join public.repair_orders r on r.id = ri.ro_id
      left join public.mt_items mi on mi.id = ri.mt_item_id
      left join public.material_tickets m2 on m2.id = coalesce(mi.mt_id, r.mt_id)
      left join public.job_orders j on j.id = r.jo_id
      left join public.us_components uc on uc.id = r.us_component_id
  ) x (quotation_id, doc, doc_id, doc_no, doc_date, status, vendor, pn, description, qty, uom, currency, unit_price, amount, via)
  where x.quotation_id is not null
$$;
revoke all on function public._project_doc_lines() from public, anon, authenticated;

create or replace function public.project_cost_lines(p_quotation uuid default null)
returns table (quotation_id uuid, doc text, doc_id uuid, doc_no text, doc_date date, status text, vendor text, pn text, description text,
  qty numeric, uom text, currency text, unit_price numeric, amount numeric, via text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('project_cost') then perform public._fail('Akses ditolak: Laporan Biaya Proyek.'); end if;
  return query
  select l.* from public._project_doc_lines() l
  where l.status <> 'Cancelled' and (p_quotation is null or l.quotation_id = p_quotation)
  order by l.doc_date, l.doc_no;
end $$;

-- ------------------------------------------------------------------ (3) dokumen lanjutan = tautan yang sama dengan laporan
-- MT yang merujuk quotation langsung (kolom referensi) sudah ditampilkan terpisah di halaman detail, jadi tidak diulang di sini.
create or replace function public.quotation_linked_docs(p_id uuid)
returns table (doc text, id uuid, no text, status text, doc_date date)
language sql stable security definer set search_path = public as $$
  select * from (
    select distinct l.doc, l.doc_id, l.doc_no, l.status, l.doc_date from public._project_doc_lines() l where l.quotation_id = p_id
    union all
    select 'mt', m.id, m.no, m.stage::text, m.mt_date
    from public.material_tickets m left join public.job_orders j on j.id = m.jo_id
    where m.quotation_id is distinct from p_id and (m.sq_id = p_id or j.quotation_id = p_id)
  ) x where public.can_read_doc('quotation')
  order by 5 desc, 3 desc
$$;

-- ------------------------------------------------------------------ (4) nomor RQ/SQ mengikuti Tanggal quotation; lewati nomor terpakai
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
  v_date date := coalesce((p ->> 'quote_date')::date, current_date);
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
      loop
        seq := public._next_no((case v_type when 'RQ' then 'RQ:' else 'SQ:' end) || to_char(v_date, 'YYYY'));
        v_no := v_type::text || '.' || public._pad(seq, 4) || '/' || to_char(v_date, 'MM/YY');
        exit when not exists (select 1 from public.quotations where no = v_no);
      end loop;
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
