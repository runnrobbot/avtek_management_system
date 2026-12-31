-- 0152 (Firman, 31 Des): PN pada item SQ boleh diketik bebas seperti RQ (0151). Daftar Master PN tetap menjadi pilihan; PN yang belum
-- terdaftar tidak diajukan ke Engineering dan tidak menahan pengiriman / approval. Di SQ, PN tetap wajib terisi (tidak boleh kosong).

-- Sama dengan 0151; perubahan: SQ mengikuti aturan RQ, pembuatan pengajuan PN dari quotation dihapus.
CREATE OR REPLACE FUNCTION public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
  v_date date := coalesce((p ->> 'quote_date')::date, current_date);
  v_npn text; v_detail boolean;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Quotation minimal berisi satu item.'); end if;
  select * into c from public.customers where id = (p ->> 'customer_id')::uuid;
  if c.id is null then perform public._fail('Customer wajib dipilih dari Master Customer.'); end if;
  if btrim(coalesce(p ->> 'prepared_by_name', '')) = '' then perform public._fail('Prepared By wajib diisi.'); end if;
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
    closing = regexp_replace(regexp_replace(coalesce(p ->> 'closing', ''), '\s+$', ''), '^\s*\n', ''),
    reference = coalesce(p ->> 'reference', ''),
    valid_until = (p ->> 'valid_until')::date,
    attention = coalesce(p ->> 'attention', ''),
    payment_terms = coalesce(p ->> 'payment_terms', ''),
    no = coalesce(v_manual, no),
    prepared_by_name = btrim(p ->> 'prepared_by_name'),
    prepared_by_title = btrim(coalesce(p ->> 'prepared_by_title', '')),
    prepared_signature = nullif(p ->> 'prepared_signature', ''),
    issuer = public._company_issuer(),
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
    else
      -- PN diketik Sales (RQ 0151, SQ 0152): bila ada di Master langsung tertaut, bila tidak dipakai sesuai ketikan. Tidak pernah diajukan ke Engineering.
      v_npn := btrim(coalesce(x ->> 'pn', ''));
      if v_type = 'SQ' and v_npn = '' then perform public._fail(format('Baris %s: Part Number wajib diisi.', n)); end if;
      if btrim(coalesce(x ->> 'description', '')) = '' then perform public._fail(format('Baris %s: Description wajib diisi bila PN tidak dipilih dari Master.', n)); end if;
      if v_npn <> '' then
        select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) order by active desc limit 1;
      end if;
    end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    v_detail := coalesce((x ->> 'package_detail')::boolean, false);
    if v_detail and n = 1 then perform public._fail('Item pertama tidak dapat menjadi rincian paket (rincian mengikuti harga item di atasnya).'); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section, cost_price, markup_pct, package_detail)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn'), ''), coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')),
      nullif(x ->> 'cost_price', '')::numeric, nullif(x ->> 'markup_pct', '')::numeric, v_detail);
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $function$;

-- Sama dengan 0151; perubahan: pemeriksaan PN terdaftar dihapus.
CREATE OR REPLACE FUNCTION public.quotation_transition(p_id uuid, p_to quotation_status, p_note text DEFAULT ''::text, p_approval_date date DEFAULT NULL::date, p_approval_ref text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me public.profiles := public._require('sales'); q public.quotations; ok boolean;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  ok := (q.status = 'Draft' and p_to in ('Submitted', 'Cancelled'))
     or (q.status = 'Submitted' and p_to in ('Draft', 'Approved', 'Rejected', 'Cancelled'))
     or (q.status = 'Rejected' and p_to = 'Draft')
     or (q.status = 'Approved' and p_to = 'Cancelled');
  if not ok then perform public._fail(format('Perubahan status %s → %s tidak diizinkan.', q.status, p_to)); end if;
  if p_to in ('Rejected', 'Cancelled', 'Draft') and btrim(coalesce(p_note, '')) = '' then
    perform public._fail('Catatan/alasan wajib diisi untuk perubahan status ini.');
  end if;
  if p_to = 'Cancelled' and q.closed_at is not null then
    perform public._fail(format('%s sudah Selesai (%s) dan tidak dapat dibatalkan.', q.no, q.closed_note));
  end if;
  -- PN baru wajib sudah didaftarkan Engineering sebelum quotation dikirim ke customer / disetujui.
  if p_to = 'Approved' then
    if btrim(coalesce(p_approval_ref, '')) = '' then perform public._fail('No. WO Customer / kontrak wajib diisi saat customer menyetujui.'); end if;
    if p_approval_date is null then perform public._fail('Tanggal WO / approval customer wajib diisi.'); end if;
    if p_approval_date < q.quote_date then perform public._fail('Tanggal approval tidak boleh sebelum tanggal quotation.'); end if;
  end if;
  -- Revisi: isi yang sudah dikirim diarsipkan, nomor tetap dengan akhiran R1, R2, ...
  if p_to = 'Draft' then
    insert into public.quotation_revisions (quotation_id, rev, header, items, note, created_by, created_by_name)
    values (q.id, q.rev, to_jsonb(q),
      coalesce((select jsonb_agg(to_jsonb(i) order by i.line_no) from public.quotation_items i where i.quotation_id = q.id), '[]'::jsonb),
      btrim(p_note), me.id, public._uname(me));
  end if;
  update public.quotations set status = p_to, status_note = coalesce(p_note, ''),
    rev = case when p_to = 'Draft' then q.rev + 1 else rev end,
    customer_approval_date = case when p_to = 'Approved' then p_approval_date else customer_approval_date end,
    customer_approval_ref = case when p_to = 'Approved' then btrim(p_approval_ref) else customer_approval_ref end,
    updated_by = me.id, updated_at = now()
  where id = q.id;
  perform public._audit(case when p_to = 'Draft' then 'Revision' else 'Status Change' end, 'quotation', q.id, q.no, q.status::text, p_to::text,
    case when p_to = 'Draft' then q.no || ' R' || (q.rev + 1) else nullif(btrim(coalesce(p_approval_ref, '')), '') end,
    jsonb_build_object('note', p_note, 'approval_date', p_approval_date));
end $function$;

-- Baris RQ / SQ yang masih terhubung ke pengajuan PN lama dilepas. Tanpa ini, saat Engineering memproses pengajuannya, PN dan Description
-- pada quotation yang sudah dikirim ke customer ikut berubah. Pengajuannya sendiri tetap ada di daftar Engineering.
update public.quotation_items set pn_request_id = null, pn_status = 'OK' where pn_request_id is not null or pn_status <> 'OK';
