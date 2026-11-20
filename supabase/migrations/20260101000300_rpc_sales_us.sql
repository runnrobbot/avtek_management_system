-- RPC: administrasi pengguna, Sales (RQ/SQ), pengajuan PN, penerusan quotation, Job Order, US Component.
-- Setiap fungsi: SECURITY DEFINER + _require(role) + validasi status + audit. Baris dikunci (FOR UPDATE) untuk mencegah proses ganda.

create or replace function public._uname(p public.profiles) returns text
language sql immutable as $$ select coalesce(nullif(btrim(p.full_name), ''), p.email) $$;

-- ============================================ ADMIN =============================================================
create or replace function public.admin_set_user(p_user uuid, p_role public.app_role, p_active boolean, p_title text default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); t public.profiles;
begin
  select * into t from public.profiles where id = p_user for update;
  if t.id is null then perform public._fail('Pengguna tidak ditemukan.'); end if;
  if t.id = me.id and (not p_active or p_role is distinct from 'maintenance_manager') then
    perform public._fail('Tidak dapat menonaktifkan atau menurunkan role akun sendiri.');
  end if;
  if p_active and p_role is null then perform public._fail('Pengguna aktif wajib memiliki role.'); end if;
  update public.profiles set role = p_role, active = p_active, title = coalesce(p_title, title), updated_at = now() where id = p_user;
  perform public._audit('Set User Access', 'profile', p_user, t.email,
    coalesce(t.role::text, '-') || case when t.active then ' (aktif)' else ' (nonaktif)' end,
    coalesce(p_role::text, '-') || case when p_active then ' (aktif)' else ' (nonaktif)' end);
end $$;

create or replace function public.profile_update_me(p_full_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then perform public._fail('Belum login.'); end if;
  if btrim(coalesce(p_full_name, '')) = '' then perform public._fail('Nama wajib diisi.'); end if;
  update public.profiles set full_name = btrim(p_full_name), updated_at = now() where id = auth.uid();
end $$;

-- Menetapkan nomor terakhir saat go-live (melanjutkan penomoran manual). Tidak boleh mundur.
create or replace function public.admin_set_counter(p_key text, p_last_no integer)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|PL|DO|RQ|SQ|SO):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $$;

-- ============================================ SALES: RQ / SQ ====================================================
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Quotation minimal berisi satu item.'); end if;
  select * into c from public.customers where id = (p ->> 'customer_id')::uuid;
  if c.id is null then perform public._fail('Customer wajib dipilih dari Master Customer.'); end if;
  if btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;

  if p_id is null then
    v_type := (p ->> 'type')::public.quotation_type;
    if v_type is null then perform public._fail('Jenis quotation (RQ/SQ) wajib diisi.'); end if;
    if not c.active then perform public._fail(format('Customer %s berstatus Inactive.', c.name)); end if;
    if v_type = 'RQ' and coalesce(p ->> 'shop', '') not in ('Workshop', 'Hangar') then perform public._fail('Jalur pekerjaan (Workshop/Hangar) wajib dipilih untuk RQ.'); end if;
    seq := public._next_no((case v_type when 'RQ' then 'RQ:' else 'SQ:' end) || to_char(current_date, 'YYYY'));
    v_no := case v_type when 'RQ' then 'RQ.' || seq || '/' || to_char(current_date, 'YYYY')
                        else 'SQ.' || public._pad(seq, 3) || '/' || to_char(current_date, 'YYYY') end;
    insert into public.quotations (no, type, customer_id, customer_snapshot, civ_mil, subject, shop, created_by)
    values (v_no, v_type, c.id, '{}'::jsonb, c.category, btrim(p ->> 'subject'),
      case when v_type = 'RQ' then (p ->> 'shop')::public.shop_line end, me.id)
    returning * into q;
  else
    select * into q from public.quotations where id = p_id for update;
    if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if q.status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s dan tidak dapat diubah. Kembalikan ke Draft (revisi) terlebih dahulu.', q.no, q.status)); end if;
    v_type := q.type;
    if not c.active and c.id <> q.customer_id then perform public._fail(format('Customer %s berstatus Inactive.', c.name)); end if;
    delete from public.quotation_items where quotation_id = q.id;
  end if;

  if v_type = 'RQ' and coalesce(p ->> 'shop', '') not in ('Workshop', 'Hangar') then perform public._fail('Jalur pekerjaan (Workshop/Hangar) wajib dipilih untuk RQ.'); end if;

  update public.quotations set
    quote_date = coalesce((p ->> 'quote_date')::date, quote_date),
    customer_id = c.id,
    customer_snapshot = jsonb_build_object('name', c.name, 'code', c.code, 'category', c.category, 'address', c.address, 'contact', c.contact, 'phone', c.phone, 'email', c.email),
    civ_mil = c.category,
    subject = btrim(p ->> 'subject'),
    shop = case when v_type = 'RQ' then (p ->> 'shop')::public.shop_line end,
    reference = coalesce(p ->> 'reference', ''),
    valid_until = (p ->> 'valid_until')::date,
    attention = coalesce(p ->> 'attention', ''),
    payment_terms = coalesce(p ->> 'payment_terms', ''),
    prepared_by_name = public._uname(me),
    conditions = coalesce(array(select jsonb_array_elements_text(p -> 'conditions')), '{}'),
    tax_rate = coalesce((p ->> 'tax_rate')::numeric, 0),
    currency = coalesce(p ->> 'currency', 'IDR'),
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
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, note)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), coalesce(x ->> 'note', ''));
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $$;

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
    if p_approval_date is null then perform public._fail('Tanggal approval customer wajib diisi.'); end if;
    if p_approval_date < q.quote_date then perform public._fail('Tanggal approval tidak boleh sebelum tanggal quotation.'); end if;
  end if;
  update public.quotations set status = p_to, status_note = coalesce(p_note, ''),
    customer_approval_date = case when p_to = 'Approved' then p_approval_date else customer_approval_date end,
    customer_approval_ref = case when p_to = 'Approved' then coalesce(p_approval_ref, '') else customer_approval_ref end,
    updated_by = me.id, updated_at = now()
  where id = q.id;
  -- PN yang belum terdaftar diajukan ke Engineering setelah customer approve.
  if p_to = 'Approved' then
    insert into public.pn_requests (quotation_id, quotation_item_id, pn, description, uom, requested_by, request_note)
    select q.id, i.id, i.pn, i.description, i.uom, me.id, 'Dari ' || q.no
    from public.quotation_items i where i.quotation_id = q.id and i.part_number_id is null
    on conflict (quotation_item_id) do nothing;
  end if;
  perform public._audit('Status Change', 'quotation', q.id, q.no, q.status::text, p_to::text, nullif(p_approval_ref, ''),
    jsonb_build_object('note', p_note, 'approval_date', p_approval_date));
end $$;

-- Sales menautkan baris quotation ke PN yang sudah ada di Master (snapshot teks quotation tetap).
create or replace function public.quotation_link_pn(p_item_id uuid, p_part_number_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); i public.quotation_items; q public.quotations; mp public.part_numbers;
begin
  select * into i from public.quotation_items where id = p_item_id for update;
  if i.id is null then perform public._fail('Item tidak ditemukan.'); end if;
  select * into q from public.quotations where id = i.quotation_id;
  if q.status <> 'Approved' then perform public._fail('Penautan PN dilakukan setelah quotation disetujui customer.'); end if;
  if i.part_number_id is not null then perform public._fail('Item sudah tertaut ke Master PN.'); end if;
  select * into mp from public.part_numbers where id = p_part_number_id and active;
  if mp.id is null then perform public._fail('PN tidak ditemukan atau tidak aktif.'); end if;
  update public.quotation_items set part_number_id = mp.id where id = i.id;
  update public.pn_requests set status = 'Registered', part_number_id = mp.id, resolved_by = me.id, resolved_at = now(),
    response_note = 'Ditautkan Sales ke PN yang sudah terdaftar' where quotation_item_id = i.id and status = 'Open';
  perform public._audit('Link PN', 'quotation', q.id, q.no, null, null, mp.pn, jsonb_build_object('line', i.line_no, 'quoted_pn', i.pn));
end $$;

create or replace function public.pn_request_resolve(p_id uuid, p_action text, p_part_number_id uuid default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering'); r public.pn_requests; mp public.part_numbers; q public.quotations;
begin
  select * into r from public.pn_requests where id = p_id for update;
  if r.id is null then perform public._fail('Pengajuan PN tidak ditemukan.'); end if;
  if r.status <> 'Open' then perform public._fail(format('Pengajuan sudah diproses (%s).', r.status)); end if;
  select * into q from public.quotations where id = r.quotation_id;
  if p_action = 'register' then
    select * into mp from public.part_numbers where id = p_part_number_id and active;
    if mp.id is null then perform public._fail('Pilih PN aktif dari Master Part Number.'); end if;
    update public.pn_requests set status = 'Registered', part_number_id = mp.id, response_note = coalesce(p_note, ''), resolved_by = me.id, resolved_at = now() where id = r.id;
    update public.quotation_items set part_number_id = mp.id where id = r.quotation_item_id and part_number_id is null;
    perform public._audit('Resolve PN Request', 'pn_request', r.id, r.pn, 'Open', 'Registered', q.no, jsonb_build_object('part_number', mp.pn));
  elsif p_action = 'reject' then
    if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
    update public.pn_requests set status = 'Rejected', response_note = p_note, resolved_by = me.id, resolved_at = now() where id = r.id;
    perform public._audit('Resolve PN Request', 'pn_request', r.id, r.pn, 'Open', 'Rejected', q.no, jsonb_build_object('note', p_note));
  else
    perform public._fail('Aksi tidak dikenal.');
  end if;
end $$;

-- RQ yang disetujui customer diteruskan ke PPIC sesuai jalur. Tidak otomatis menjadi JO.
create or replace function public.quotation_forward(p_id uuid, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations; missing text; v_id uuid; tgt public.app_role;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.type <> 'RQ' then perform public._fail('Penerusan ke PPIC hanya untuk RQ. Kebutuhan material SQ diteruskan melalui Material Ticket.'); end if;
  if q.status <> 'Approved' then perform public._fail('Quotation belum disetujui customer — masih dalam proses Sales.'); end if;
  select string_agg(pn, ', ' order by line_no) into missing from public.quotation_items where quotation_id = q.id and part_number_id is null;
  if missing is not null then perform public._fail(format('PN berikut belum terdaftar di Master dan masih menunggu Engineering: %s', missing)); end if;
  if exists (select 1 from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted')) then
    perform public._fail('Quotation ini sudah diteruskan dan sedang/sudah diproses PPIC.');
  end if;
  tgt := case q.shop when 'Hangar' then 'ppic_hangar' else 'ppic_workshop' end;
  insert into public.quotation_forwards (quotation_id, target_role, note, forwarded_by) values (q.id, tgt, coalesce(p_note, ''), me.id) returning id into v_id;
  perform public._audit('Forward to PPIC', 'quotation', q.id, q.no, null, 'Forwarded', tgt::text, jsonb_build_object('note', p_note));
  return v_id;
end $$;

create or replace function public.forward_return(p_forward_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); f public.quotation_forwards; q public.quotations;
begin
  select * into f from public.quotation_forwards where id = p_forward_id for update;
  if f.id is null then perform public._fail('Penerusan tidak ditemukan.'); end if;
  if f.target_role <> me.role then perform public._fail('Penerusan ini ditujukan ke PPIC jalur lain.'); end if;
  if f.status <> 'Pending' then perform public._fail(format('Penerusan sudah %s.', f.status)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan pengembalian wajib diisi.'); end if;
  update public.quotation_forwards set status = 'Returned', response_note = p_note, responded_by = me.id, responded_at = now() where id = f.id;
  select * into q from public.quotations where id = f.quotation_id;
  perform public._audit('Return Forward', 'quotation', q.id, q.no, 'Forwarded', 'Returned to Sales', me.role::text, jsonb_build_object('note', p_note));
end $$;

-- ============================================ JOB ORDER (AT-009) ================================================
create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; v_id uuid; v_no text;
begin
  v_no := btrim(coalesce(p ->> 'jo_no', ''));
  if v_no = '' then perform public._fail('Nomor JO wajib diisi.'); end if;
  if exists (select 1 from public.job_orders where upper(btrim(jo_no)) = upper(v_no)) then perform public._fail(format('Nomor JO %s sudah dipakai.', v_no)); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if (p ->> 'ecd') is null then perform public._fail('ECD wajib diisi.'); end if;
  select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
  if q.id is null or q.type <> 'RQ' then perform public._fail('JO wajib merujuk RQ yang terdaftar.'); end if;
  if q.status <> 'Approved' then perform public._fail('RQ belum disetujui customer.'); end if;
  select * into f from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted') order by forwarded_at desc limit 1 for update;
  if f.id is null then perform public._fail('RQ belum diteruskan Sales ke PPIC.'); end if;
  if f.target_role <> me.role then perform public._fail('RQ ini diteruskan ke PPIC jalur lain.'); end if;

  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.jo_id is not null then perform public._fail('Komponen sudah memiliki JO.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  end if;
  select * into it from public.quotation_items where quotation_id = q.id order by line_no limit 1;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by)
  values (v_no, coalesce((p ->> 'jo_date')::date, current_date), (p ->> 'ecd')::date, q.id, f.id, c.id, q.customer_id, q.customer_snapshot ->> 'name',
    coalesce(nullif(p ->> 'cust_ro', ''), c.customer_wo, q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, ''), coalesce(c.pn, it.pn, ''), coalesce(c.sn, ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' else trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'), q.civ_mil,
    case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end::public.shop_line, coalesce(p ->> 'wo', ''), me.id)
  returning id into v_id;

  if f.status = 'Pending' then
    update public.quotation_forwards set status = 'Accepted', responded_by = me.id, responded_at = now(), response_note = 'JO ' || v_no where id = f.id;
  end if;
  if c.id is not null then
    update public.us_components set jo_id = v_id, quotation_id = q.id, scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', q.no, jsonb_build_object('us_component', c.id));
  return v_id;
end $$;

create or replace function public.jo_close(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if j.status <> 'Open' then perform public._fail('JO sudah ditutup.'); end if;
  if exists (select 1 from public.material_tickets where jo_id = j.id and stage in ('Submitted', 'Pending Approval', 'Approved')) then
    perform public._fail('Masih ada Material Ticket aktif untuk JO ini.');
  end if;
  if exists (select 1 from public.us_components where jo_id = j.id and status not in ('Completed', 'Delivered')) then
    perform public._fail('Komponen pada JO ini belum selesai proses.');
  end if;
  update public.job_orders set status = 'Closed' where id = j.id;
  perform public._audit('Close', 'jo', j.id, j.jo_no, 'Open', 'Closed', null, jsonb_build_object('note', p_note, 'by_role', me.role));
end $$;

-- ============================================ US COMPONENT ======================================================
create or replace function public.us_review(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering', 'ppic_workshop', 'ppic_hangar'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  if coalesce(p ->> 'capability', c.capability) not in ('Review', 'Capable', 'No Cap') then perform public._fail('Capability tidak valid.'); end if;
  if coalesce((p ->> 'mh_plan')::numeric, 0) < 0 then perform public._fail('Man-hour plan tidak valid.'); end if;
  update public.us_components set
    capability = coalesce(p ->> 'capability', capability), manual_ref = coalesce(p ->> 'manual_ref', manual_ref),
    scope = coalesce(p ->> 'scope', scope), shop = coalesce(p ->> 'shop', shop),
    shop_line = coalesce((p ->> 'shop_line')::public.shop_line, shop_line), mh_plan = coalesce((p ->> 'mh_plan')::numeric, mh_plan),
    target_svc = coalesce((p ->> 'target_svc')::date, target_svc), project_code = coalesce(p ->> 'project_code', project_code),
    customer_wo = coalesce(p ->> 'customer_wo', customer_wo), updated_at = now()
  where id = c.id;
  perform public._audit('Review', 'us', c.id, c.pn || ' / ' || c.sn, c.capability, coalesce(p ->> 'capability', c.capability), null, p);
end $$;

create or replace function public.us_update_progress(p_id uuid, p_status public.us_status, p_mh_actual numeric default null,
  p_stages jsonb default null, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components; k text;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status in ('Delivered', 'Completed', 'At Vendor') then perform public._fail(format('Progress tidak dapat diubah pada status %s.', c.status)); end if;
  if p_status not in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage') then perform public._fail('Status progress tidak valid.'); end if;
  if p_status <> 'At Workshop' and c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if p_mh_actual is not null and p_mh_actual < 0 then perform public._fail('Man-hour aktual tidak valid.'); end if;
  if p_stages is not null then
    for k in select jsonb_object_keys(p_stages) loop
      if k not in ('Incoming Inspection', 'Disassembly', 'Cleaning', 'Inspection', 'Repair', 'Inspection (after Repair)', 'Assembly', 'Testing', 'Fault Isolation') then
        perform public._fail(format('Tahap produksi tidak dikenal: %s', k));
      end if;
    end loop;
  end if;
  update public.us_components set status = p_status, mh_actual = coalesce(p_mh_actual, mh_actual),
    production_stages = coalesce(p_stages, production_stages), stage_note = coalesce(nullif(p_note, ''), stage_note), updated_at = now()
  where id = c.id;
  perform public._audit('Update Progress', 'us', c.id, c.pn || ' / ' || c.sn, c.status::text, p_status::text, null,
    jsonb_build_object('mh_actual', p_mh_actual, 'note', p_note));
end $$;

-- Penilaian akhir. SVC bukan otorisasi release: tahapan verifikasi dokumen & otorisasi direset setiap penilaian ulang.
create or replace function public.us_set_svc(p_id uuid, p_result public.svc_result, p_note text default '', p_svc_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering', 'ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.jo_id is null then perform public._fail('Komponen belum memiliki Job Order.'); end if;
  if c.status in ('Delivered', 'At Vendor', 'At Store') then perform public._fail(format('Serviceability tidak dapat dinilai pada status %s.', c.status)); end if;
  if p_result = 'Not Assessed' then perform public._fail('Pilih hasil SVC, U/S, atau RAI.'); end if;
  if p_result <> 'SVC' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk hasil U/S atau RAI.'); end if;
  update public.us_components set svc = p_result, svc_date = coalesce(p_svc_date, current_date), svc_note = coalesce(p_note, ''),
    status = 'Completed', release_docs_by = null, release_docs_at = null, release_auth_by = null, release_auth_at = null,
    stage_note = case p_result when 'SVC' then 'SVC — menunggu verifikasi dokumen release' else p_result::text || ' — menunggu keputusan tindak lanjut' end,
    updated_at = now()
  where id = c.id;
  perform public._audit('Set Serviceability', 'us', c.id, c.pn || ' / ' || c.sn, c.svc::text, p_result::text, null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.us_verify_release_docs(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('engineering'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.svc <> 'SVC' or c.status <> 'Completed' then perform public._fail('Verifikasi dokumen release hanya untuk komponen SVC yang selesai proses.'); end if;
  if c.release_docs_at is not null then perform public._fail('Dokumen release sudah diverifikasi.'); end if;
  update public.us_components set release_docs_by = me.id, release_docs_at = now(), stage_note = 'Dokumen release terverifikasi — menunggu otorisasi release', updated_at = now() where id = c.id;
  perform public._audit('Verify Release Docs', 'us', c.id, c.pn || ' / ' || c.sn, 'Belum', 'Terverifikasi', null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.us_authorize_release(p_id uuid, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.svc <> 'SVC' then perform public._fail('Otorisasi release hanya untuk komponen SVC.'); end if;
  if c.release_docs_at is null then perform public._fail('Dokumen release harus diverifikasi Engineering terlebih dahulu.'); end if;
  if c.release_auth_at is not null then perform public._fail('Release sudah diotorisasi.'); end if;
  update public.us_components set release_auth_by = me.id, release_auth_at = now(), stage_note = 'Release diotorisasi — siap Delivery Order', updated_at = now() where id = c.id;
  perform public._audit('Authorize Release', 'us', c.id, c.pn || ' / ' || c.sn, 'Belum', 'Diotorisasi', null, jsonb_build_object('note', p_note));
end $$;
