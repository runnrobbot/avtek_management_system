-- 0144 (Firman, 30 Des): RQ / SQ — dokumen terkait dan ringkasan progres; RN — pilihan No. RQ / SQ dari Sales, No. SQ tidak wajib, Jalur RN PO.
--   Dokumen dihubungkan lewat NOMOR (bukan id): No. RQ / No. SQ pada RN, atau nomor yang diketik di referensi JO, MT, PO, RO, DO. Tanpa harga dan tanpa nama vendor.
--   receiving_notices.shop_line: Workshop (Produksi) / Hangar. RN lama diisi bila dapat ditentukan dari MT / US Component; selain itu tetap kosong.
--   rn_create_inspected dan _doc_correct: isi terakhir di database (0142) + perubahan di atas. Jalankan setelah 0143. Aman dijalankan ulang.

alter table public.receiving_notices add column if not exists shop_line public.shop_line;

-- Jalur PO dari MT-nya: HGR / Inspection / JO Hangar = Hangar; Production / JO Workshop = Workshop; campuran atau tanpa petunjuk = kosong
create or replace function public._po_shop_line(p_po uuid) returns public.shop_line language sql stable security definer set search_path = public as $$
  select case when bool_or(h) and not bool_or(w) then 'Hangar'::public.shop_line when bool_or(w) and not bool_or(h) then 'Workshop'::public.shop_line end
  from (select x.h, not x.h and (x.source in ('PRODUCTION', 'PPIC_WORKSHOP') or x.shop = 'Workshop') as w
    from (select m.source::text as source, j.shop::text as shop,
        (m.unit_code = 'HGR' or m.mt_kind = 'Inspection' or m.source::text in ('RQ', 'PPIC_HANGAR') or coalesce(j.shop::text, '') = 'Hangar') as h
      from public.po_items i join public.material_tickets m on m.id = i.mt_id left join public.job_orders j on j.id = m.jo_id where i.po_id = p_po) x) y
$$;

create or replace function public.po_shop_line(p_po uuid) returns text language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require('store');
  return public._po_shop_line(p_po)::text;
end $$;

update public.receiving_notices r set shop_line = (select min(c.shop_line) from public.us_components c where c.rn_id = r.id) where r.source = 'US' and r.shop_line is null;
update public.receiving_notices r set shop_line = public._po_shop_line(r.po_id) where r.source = 'PO' and r.shop_line is null;

-- Apakah teks referensi menyebut nomor quotation: huruf besar/kecil dan spasi diabaikan, boleh berakhiran revisi (R1) dan boleh beberapa nomor dipisah koma / titik koma
create or replace function public._quote_hit(p_ref text, p_no text) returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from (select regexp_replace(upper(t), '\s+', '', 'g') as t, regexp_replace(upper(p_no), '\s+', '', 'g') as n
      from regexp_split_to_table(coalesce(p_ref, ''), '[,;&\n]') t) x
    where x.n <> '' and (x.t = x.n or (left(x.t, length(x.n)) = x.n and substr(x.t, length(x.n) + 1) ~ '^R[0-9]+$')))
$$;

-- Pilihan No. RQ / No. SQ di form RN: yang sudah dibuat Sales, selain Rejected / Cancelled; customer yang sama tampil lebih dulu. Tanpa harga.
create or replace function public.quote_options(p_type text, p_q text default '', p_customer uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require('store');
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.same desc, x.created_at desc) from (
    select q.id, q.no, q.status, q.closed_at is not null as closed, q.customer_snapshot ->> 'name' as customer, q.created_at, (p_customer is not null and q.customer_id = p_customer) as same
    from public.quotations q
    where q.type::text = p_type and q.status not in ('Rejected', 'Cancelled')
      and (btrim(coalesce(p_q, '')) = '' or strpos(upper(q.no), upper(btrim(p_q))) > 0 or strpos(upper(q.customer_snapshot ->> 'name'), upper(btrim(p_q))) > 0)
    order by 7 desc, q.created_at desc limit 25) x), '[]'::jsonb);
end $$;

-- Dokumen terkait + ringkasan progres satu RQ / SQ (kartu di detail quotation dan popup). Store membacanya saat memilih nomor di form RN.
create or replace function public.quote_tracking(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q public.quotations; t boolean; rn uuid[]; rx uuid[]; us uuid[]; jo uuid[]; mt uuid[]; po uuid[]; ro uuid[]; dl uuid[];
begin
  if not (public.can_read_doc('quotation') or coalesce(public.my_role()::text, '') = 'store') then perform public._fail('Akses ditolak.'); end if;
  select * into q from public.quotations where id = p_id;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  t := q.no ~ '[A-Za-z]';   -- nomor yang hanya angka tidak dicari di referensi bebas (mudah kebetulan sama)
  rn := array(select id from public.receiving_notices where public._quote_hit(quote_ref, q.no) or (t and (public._quote_hit(your_ref, q.no) or public._quote_hit(our_ref, q.no))));
  us := array(select id from public.us_components where rn_id = any (rn));
  jo := array(select id from public.job_orders where rn_id = any (rn) or us_component_id = any (us) or id in (select jo_id from public.us_components where id = any (us))
    or (t and (public._quote_hit(cust_ro, q.no) or public._quote_hit(wo, q.no))));
  us := us || array(select id from public.us_components where jo_id = any (jo) and not (id = any (us)));
  mt := array(select id from public.material_tickets where jo_id = any (jo) or (t and public._quote_hit(header_wo, q.no)));
  po := array(select id from public.purchase_orders where id in (select mt_i.po_id from public.po_items mt_i where mt_i.mt_id = any (mt))
    or id in (select po_id from public.receiving_notices where id = any (rn)) or (t and (public._quote_hit(reference, q.no) or public._quote_hit(internal_ref, q.no) or public._quote_hit(external_ref, q.no))));
  -- MT dari baris PO yang diterima lewat RN ini (PO gabungan: MT pekerjaan lain tidak ikut)
  mt := mt || array(select distinct i.mt_id from public.rn_items r join public.po_items i on i.id = r.po_item_id where r.rn_id = any (rn) and i.mt_id is not null and not (i.mt_id = any (mt)));
  ro := array(select id from public.repair_orders where jo_id = any (jo) or us_component_id = any (us) or id in (select ro_id from public.receiving_notices where id = any (rn)) or (t and public._quote_hit(reference, q.no)));
  -- penerimaan lain untuk PO / RO tersebut, kecuali yang dicatat untuk quotation lain
  rx := rn || array(select id from public.receiving_notices where (po_id = any (po) or ro_id = any (ro)) and btrim(quote_ref) = '' and not (id = any (rn)));
  dl := array(select o.id from public.delivery_orders o where o.status <> 'Rejected' and (o.us_component_id = any (us) or o.ro_id = any (ro)
    or exists (select 1 from public.do_items i where i.do_id = o.id and i.us_component_id = any (us)) or (t and (public._quote_hit(o.your_ref, q.no) or public._quote_hit(o.our_ref, q.no)))));
  return jsonb_build_object(
    'quote', jsonb_build_object('id', q.id, 'no', q.no, 'type', q.type, 'rev', q.rev, 'status', q.status, 'date', q.quote_date, 'customer', q.customer_snapshot ->> 'name', 'wo', q.customer_approval_ref, 'closed', q.closed_at is not null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'line_no', i.line_no, 'pn', i.pn, 'description', i.description, 'qty', i.qty, 'uom', i.uom,
        'received', (select coalesce(sum(r.qty), 0) from public.rn_items r where r.rn_id = any (rn) and r.inspection_status <> 'Rejected' and upper(btrim(r.pn)) = upper(btrim(i.pn)))) order by i.line_no)
      from public.quotation_items i where i.quotation_id = q.id), '[]'::jsonb),
    'components', coalesce((select jsonb_agg((to_jsonb(c) - array['created_by', 'release_docs_by', 'release_auth_by', 'project_code'])
        || jsonb_build_object('rn_no', r.no, 'inspection', ri.inspection_status, 'jo_no', j.jo_no, 'jo_date', j.jo_date, 'jo_ecd', j.ecd, 'jo_status', j.status, 'main_work', j.main_work,
          'pic_sales', coalesce(j.pic_sales, ''), 'pic_shop', coalesce(j.pic_shop, ''), 'category', case when pc.id is not null then jsonb_build_object('id', pc.id, 'name', pc.name, 'weights', pc.weights) end,
          'do_no', (select o.no from public.delivery_orders o where o.status <> 'Rejected' and (o.us_component_id = c.id or exists (select 1 from public.do_items i where i.do_id = o.id and i.us_component_id = c.id)) order by o.created_at desc limit 1))
        order by c.received_date, r.no, ri.line_no)
      from public.us_components c join public.receiving_notices r on r.id = c.rn_id join public.rn_items ri on ri.id = c.rn_item_id
      left join public.job_orders j on j.id = c.jo_id left join public.progress_categories pc on pc.id = c.progress_category_id where c.id = any (us)), '[]'::jsonb),
    'docs', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.id, 'no', d.no, 'date', d.dt, 'status', d.status, 'note', d.note) order by d.ord, d.created_at) from (
      select 1 ord, 'rn' kind, id, no, rn_date dt, status, source::text note, created_at from public.receiving_notices where id = any (rx)
      union all select 2, 'jo', id, jo_no, jo_date, status, part_description, created_at from public.job_orders where id = any (jo)
      union all select 3, 'mt', id, no, mt_date, stage::text, mt_kind, created_at from public.material_tickets where id = any (mt)
      union all select 4, 'po', id, no, po_date, status, '', created_at from public.purchase_orders where id = any (po)
      union all select 5, 'ro', id, no, ro_date, status, '', created_at from public.repair_orders where id = any (ro)
      union all select 6, 'pl', id, no, pl_date, status, kind, created_at from public.pick_lists where mt_id = any (mt) or jo_id = any (jo)
      union all select 7, 'pdr', id, no, pdr_date, status, part_name, created_at from public.pdrs where rn_id = any (rx) or jo_id = any (jo) or us_component_id = any (us)
      union all select 8, 'do', id, no, do_date, status, deliver_to, created_at from public.delivery_orders where id = any (dl)) d), '[]'::jsonb));
end $$;

revoke all on function public._po_shop_line(uuid), public._quote_hit(text, text), public.po_shop_line(uuid), public.quote_options(text, text, uuid), public.quote_tracking(uuid) from public, anon;
revoke all on function public._po_shop_line(uuid), public._quote_hit(text, text) from authenticated;
grant execute on function public.po_shop_line(uuid), public.quote_options(text, text, uuid), public.quote_tracking(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.rn_create_inspected(p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; x jsonb; i integer := 0; it public.rn_items; d text; v_quote text := btrim(coalesce(p ->> 'quote_ref', ''));
  v_line public.shop_line := nullif(p ->> 'shop_line', '')::public.shop_line;
begin
  perform public._require('store');
  if p ->> 'source' = 'US' and v_quote = '' then perform public._fail('No. RQ wajib diisi untuk RN US Component.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1; d := coalesce(x ->> 'decision', '');
    if d not in ('Accepted', 'Hold', 'Rejected') then perform public._fail(format('Baris %s: pilih hasil inspeksi Accept, Hold, atau Reject.', i)); end if;
  end loop;
  v_id := public.rn_create(p, p_items);
  if v_quote <> '' then update public.receiving_notices set quote_ref = v_quote where id = v_id; end if;
  -- Jalur: pilihan Store; RN PO tanpa pilihan mengikuti MT pada PO, RN US bawaan Workshop
  update public.receiving_notices r set shop_line = case r.source when 'PO' then coalesce(v_line, public._po_shop_line(r.po_id)) when 'US' then coalesce(v_line, 'Workshop') end where r.id = v_id;
  i := 0;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1;
    select * into it from public.rn_items where rn_id = v_id and line_no = i;
    if it.ro_item_id is not null and btrim(coalesce(x ->> 'condition', '')) <> '' then
      update public.rn_items set condition = upper(btrim(x ->> 'condition')) where id = it.id;
    end if;
    perform public.rn_inspect(it.id, (x ->> 'decision')::public.inspection_status, btrim(coalesce(x ->> 'inspection_note', '')),
      btrim(coalesce(x ->> 'location', '')), btrim(coalesce(x ->> 'location_rack', '')));
  end loop;
  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public._doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.profiles := public._require('sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality');
  v_tbl text; v_itbl text; v_fk text; v_owner_col text; v_no_col text; v_cols text[]; v_icols text[];
  v_owner uuid; v_no text; h jsonb := coalesce(p -> 'header', '{}'::jsonb); k text; ks text[]; v_before jsonb; v_after jsonb;
  x jsonb; changes jsonb := '[]'::jsonb; v_item_label text; j record;
begin
  case p_doc
    when 'ro' then v_tbl := 'repair_orders'; v_itbl := 'ro_items'; v_fk := 'ro_id'; v_owner_col := 'created_by'; v_no_col := 'no';
      v_cols := array['reference', 'vendor_lines', 'bill_lines', 'ship_lines', 'buyer', 'ship_via', 'method', 'terms', 'fob', 'scope', 'comments', 'discount', 'vat_rate'];
      v_icols := array['description', 'sn', 'remarks', 'unit_price'];
    when 'rn' then v_tbl := 'receiving_notices'; v_itbl := 'rn_items'; v_fk := 'rn_id'; v_owner_col := 'received_by'; v_no_col := 'no';
      v_cols := array['supplier', 'quote_ref', 'shop_line', 'your_ref', 'your_ref_date', 'our_ref', 'our_ref_date', 'missing_items', 'docs_received', 'nonconformity', 'suggestion', 'others_note'];
      v_icols := array['description', 'sn', 'conform', 'batch_lot', 'condition', 'shelf_life', 'expiry_date', 'location', 'location_rack'];
    when 'do' then v_tbl := 'delivery_orders'; v_itbl := 'do_items'; v_fk := 'do_id'; v_owner_col := 'shipped_by'; v_no_col := 'no';
      v_cols := array['deliver_to', 'your_ref', 'your_ref_date', 'our_ref', 'our_ref_date', 'comment', 'note', 'received_by_name', 'received_date', 'shipped_by_name', 'docs_shipped'];
      v_icols := array['description', 'sn', 'remarks'];
    when 'pl' then v_tbl := 'pick_lists'; v_itbl := 'pick_list_items'; v_fk := 'pick_list_id'; v_owner_col := 'created_by'; v_no_col := 'no';
      v_cols := array['name', 'wo', 'take_at', 'return_at', 'received_by_name', 'on_duty_name', 'note'];
      v_icols := array['remarks'];
    when 'jo' then v_tbl := 'job_orders'; v_itbl := null; v_fk := null; v_owner_col := 'created_by'; v_no_col := 'jo_no';
      v_cols := array['cust_ro', 'amendment', 'part_description', 'pn', 'sn', 'qty_text', 'main_work', 'additional_work', 'wo', 'location_code'];
      v_icols := array[]::text[];
    else perform public._fail('Dokumen tidak dapat dikoreksi.');
  end case;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan koreksi wajib diisi.'); end if;

  execute format('select %I, %I from public.%I where id = $1 for update', v_owner_col, v_no_col, v_tbl) into v_owner, v_no using p_id;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  if v_owner is distinct from me.id and me.role <> 'maintenance_manager' then
    perform public._fail(format('Koreksi %s hanya dapat dilakukan oleh pembuat dokumen.', v_no));
  end if;

  -- DO: Address Destination wajib; Shipped by kosong = tetap nama sebelumnya; daftar dokumen (13) dari form AT-031
  if p_doc = 'do' then
    if h ? 'deliver_to' and btrim(coalesce(h ->> 'deliver_to', '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
    if h ? 'shipped_by_name' and btrim(coalesce(h ->> 'shipped_by_name', '')) = '' then h := h - 'shipped_by_name'; end if;
    if h ? 'docs_shipped' then
      if jsonb_typeof(h -> 'docs_shipped') <> 'object' then perform public._fail('Isian dokumen pengiriman tidak valid.'); end if;
      for k in select jsonb_object_keys(h -> 'docs_shipped') loop
        if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Tear Down Report', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
          perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
        end if;
      end loop;
    end if;
  end if;

  -- RN: Supplier wajib; (10) Document Received = po/dn/tag/other; (9) Missing Item = PN Master atau PN baru (Pending Engineering) + Qty, maks. 6
  if p_doc = 'rn' then
    if h ? 'supplier' and btrim(coalesce(h ->> 'supplier', '')) = '' then perform public._fail('Supplier wajib diisi.'); end if;
    if h ? 'quote_ref' then
      if btrim(coalesce(h ->> 'quote_ref', '')) = '' then
        if exists (select 1 from public.receiving_notices where id = p_id and source = 'US') then perform public._fail('No. RQ wajib diisi untuk RN US Component.'); end if;
      end if;
      h := jsonb_set(h, '{quote_ref}', to_jsonb(btrim(coalesce(h ->> 'quote_ref', ''))));
    end if;
    if h ? 'shop_line' then
      if not exists (select 1 from public.receiving_notices where id = p_id and source = 'PO') then perform public._fail('Jalur hanya dapat dikoreksi pada RN berdasarkan PO.'); end if;
      if coalesce(h ->> 'shop_line', '') not in ('Workshop', 'Hangar') then perform public._fail('Jalur wajib Produksi (Workshop) atau Hangar.'); end if;
    end if;
    if h ? 'docs_received' then
      if jsonb_typeof(h -> 'docs_received') <> 'object' then perform public._fail('Isian Document Received tidak valid.'); end if;
      for k in select jsonb_object_keys(h -> 'docs_received') loop
        if k not in ('po', 'dn', 'tag', 'other') then perform public._fail(format('Document Received tidak dikenal: %s', k)); end if;
      end loop;
      h := jsonb_set(h, '{docs_received}', jsonb_build_object(
        'po', coalesce((h -> 'docs_received' ->> 'po')::boolean, false), 'dn', coalesce((h -> 'docs_received' ->> 'dn')::boolean, false),
        'tag', coalesce((h -> 'docs_received' ->> 'tag')::boolean, false), 'other', coalesce((h -> 'docs_received' ->> 'other')::boolean, false)));
    end if;
    if h ? 'missing_items' then
      if jsonb_typeof(h -> 'missing_items') <> 'array' then perform public._fail('Isian Missing Item tidak valid.'); end if;
      h := jsonb_set(h, '{missing_items}', public._rn_missing_resolve(h -> 'missing_items', v_no, me));
      update public.pn_requests set rn_id = p_id where source = 'rn' and rn_id is null and request_note like 'Dari ' || v_no || '%';
    end if;
  end if;

  -- header
  ks := array(select jsonb_object_keys(h));
  foreach k in array ks loop
    if not (k = any (v_cols)) then perform public._fail(format('Isian %s tidak dapat dikoreksi di sini.', k)); end if;
  end loop;
  if array_length(ks, 1) > 0 then
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_tbl) into v_before using p_id;
    execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2) r) where t.id = $1',
      v_tbl, array_to_string(array(select format('%I', c) from unnest(ks) c), ', '), array_to_string(array(select format('r.%I', c) from unnest(ks) c), ', '), v_tbl)
      using p_id, h;
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_tbl) into v_after using p_id;
    -- RN US: Your Ref terbaru → WO customer komponen dan Customer RO/WO JO (data RN terbaru selalu menang, 0096)
    if p_doc = 'rn' and 'your_ref' = any (ks) and (v_before -> 'your_ref') is distinct from (v_after -> 'your_ref') then
      update public.us_components set customer_wo = coalesce(v_after ->> 'your_ref', ''), updated_at = now()
      where rn_id = p_id and customer_wo is distinct from coalesce(v_after ->> 'your_ref', '');
      for j in select jo.id from public.job_orders jo
               where jo.rn_id = p_id or jo.us_component_id in (select c.id from public.us_components c where c.rn_id = p_id) loop
        perform public._jo_follow_rn(j.id, 'cust_ro', coalesce(v_after ->> 'your_ref', ''), v_no, p_reason);
      end loop;
    end if;
    foreach k in array ks loop
      if (v_before -> k) is distinct from (v_after -> k) then
        changes := changes || jsonb_build_array(jsonb_build_object('field', k, 'from', v_before -> k, 'to', v_after -> k));
      end if;
    end loop;
  end if;

  -- item
  for x in select * from jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) loop
    if v_itbl is null then perform public._fail('Dokumen ini tidak memiliki item.'); end if;
    ks := array(select jsonb_object_keys(x - 'id'));
    foreach k in array ks loop
      if not (k = any (v_icols)) then perform public._fail(format('Isian item %s tidak dapat dikoreksi di sini.', k)); end if;
    end loop;
    if p_doc = 'rn' and x ? 'conform' and jsonb_typeof(x -> 'conform') <> 'boolean' then perform public._fail('Isian Conform tidak valid.'); end if;
    execute format('select to_jsonb(t) from public.%I t where id = $1 and %I = $2', v_itbl, v_fk) into v_before using (x ->> 'id')::uuid, p_id;
    if v_before is null then perform public._fail('Item tidak ditemukan pada dokumen ini.'); end if;
    continue when coalesce(array_length(ks, 1), 0) = 0;
    execute format('update public.%I t set (%s) = (select %s from jsonb_populate_record(null::public.%I, $2) r) where t.id = $1',
      v_itbl, array_to_string(array(select format('%I', c) from unnest(ks) c), ', '), array_to_string(array(select format('r.%I', c) from unnest(ks) c), ', '), v_itbl)
      using (x ->> 'id')::uuid, x - 'id';
    execute format('select to_jsonb(t) from public.%I t where id = $1', v_itbl) into v_after using (x ->> 'id')::uuid;
    v_item_label := coalesce(v_after ->> 'line_no', '') || '. ' || coalesce(v_after ->> 'pn', '');
    foreach k in array ks loop
      if (v_before -> k) is distinct from (v_after -> k) then
        changes := changes || jsonb_build_array(jsonb_build_object('item', v_item_label, 'field', k, 'from', v_before -> k, 'to', v_after -> k));
      end if;
    end loop;
    -- RN: identitas barang ikut dikoreksi pada lot stok yang berasal dari item ini
    if p_doc = 'rn' and ks && array['sn', 'batch_lot', 'condition', 'expiry_date'] then
      update public.stock_lots set sn = (v_after ->> 'sn'), batch_lot = (v_after ->> 'batch_lot'),
        condition = coalesce(nullif(v_after ->> 'condition', ''), condition), expiry_date = (v_after ->> 'expiry_date')::date, updated_at = now()
      where rn_item_id = (x ->> 'id')::uuid;
    end if;
    -- RN US: komponen dari item ini ikut diperbarui (dipakai form JO, monitoring, dan DO)
    if p_doc = 'rn' and ks && array['description', 'sn', 'location', 'location_rack'] then
      update public.us_components set
        description = case when 'description' = any (ks) then coalesce(v_after ->> 'description', '') else description end,
        sn = case when 'sn' = any (ks) then coalesce(v_after ->> 'sn', '') else sn end,
        location = case when 'location' = any (ks) and (v_before -> 'location') is distinct from (v_after -> 'location') then coalesce(v_after ->> 'location', '') else location end,
        location_rack = case when 'location_rack' = any (ks) and (v_before -> 'location_rack') is distinct from (v_after -> 'location_rack') then coalesce(v_after ->> 'location_rack', '') else location_rack end,
        updated_at = now()
      where rn_item_id = (x ->> 'id')::uuid;
      -- JO yang sudah terbit dari komponen ini mengikuti Description / S/N terbaru (0096)
      for j in select jo.id from public.job_orders jo join public.us_components c on c.id = jo.us_component_id where c.rn_item_id = (x ->> 'id')::uuid loop
        if 'description' = any (ks) and (v_before -> 'description') is distinct from (v_after -> 'description') then
          perform public._jo_follow_rn(j.id, 'part_description', coalesce(v_after ->> 'description', ''), v_no, p_reason);
        end if;
        if 'sn' = any (ks) and (v_before -> 'sn') is distinct from (v_after -> 'sn') then
          perform public._jo_follow_rn(j.id, 'sn', coalesce(v_after ->> 'sn', ''), v_no, p_reason);
        end if;
      end loop;
    end if;
  end loop;

  if jsonb_array_length(changes) = 0 then perform public._fail('Tidak ada perubahan untuk dikoreksi.'); end if;
  if p_doc = 'rn' then update public.receiving_notices set corrected_at = now() where id = p_id; end if;
  perform public._audit('Koreksi', p_doc, p_id, v_no, null, null, btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', changes));
end $function$;
