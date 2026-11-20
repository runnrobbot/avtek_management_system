-- 1) Pick List (AT-074 / Pick Slip) untuk Store dan Production sesuai "TUGAS 5 UNIT TERKAIT":
--    Store: distribusi material; Production: pengambilan material untuk produksi.
--    Keduanya dapat menerbitkan Pick List dan membuat Return; verifikasi Return tetap oleh Store.
--    PPIC tidak lagi memiliki akses Pick List (PPIC Hangar memakai MT & DO). Maintenance Manager tetap dapat melihat.
-- 2) Quotation (RQ/SQ): nomor dapat diisi manual, data perusahaan penerbit (PT) dapat diisi, Prepared By diisi manual,
--    tanda tangan digital (Sales & customer), dan customer baru dapat dibuat langsung dari form quotation.

create or replace function public.can_read_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select case doc_type
    when 'part_number' then public.is_active_user()
    when 'customer' then public.is_active_user()
    when 'pn_request' then public.is_active_user()
    when 'quotation' then public.has_role('sales', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'store', 'engineering')
    when 'mt' then public.is_active_user()
    when 'po' then public.has_role('purchasing', 'store', 'maintenance_manager')
    when 'ro' then public.has_role('purchasing', 'store', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'rn' then public.has_role('store', 'purchasing', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering')
    when 'pl' then public.has_role('store', 'production', 'maintenance_manager')
    when 'do' then public.has_role('store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager')
    when 'jo' then public.is_active_user()
    when 'us' then public.is_active_user()
    when 'stock' then public.is_active_user()
    when 'ledger' then public.has_role('store', 'purchasing', 'maintenance_manager', 'engineering')
    when 'so' then public.has_role('store', 'maintenance_manager')
    when 'profile' then public.has_role('maintenance_manager')
    else false
  end
$$;
create or replace function public.pl_issue(p_mt_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store', 'production');
  m public.material_tickets; x jsonb; mi public.mt_items; l record; v_id uuid; v_no text; v_line uuid; n integer := 0; q numeric; left_q numeric; take numeric;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  select * into m from public.material_tickets where id = p_mt_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail(format('Material hanya dapat dikeluarkan dari MT yang sudah disetujui (saat ini %s).', m.stage)); end if;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'mt_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;

  v_no := 'PL-' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', m.id, m.jo_id, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), coalesce(nullif(btrim(p ->> 'on_duty'), ''), case when me.role = 'store' then public._uname(me) else '' end), 'Issued', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into mi from public.mt_items where id = (x ->> 'mt_item_id')::uuid and mt_id = m.id for update;
    if mi.id is null then perform public._fail('Item MT tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty %s harus lebih dari 0.', mi.pn)); end if;
    if q > mi.qty_request - mi.qty_issued then perform public._fail(format('Qty %s (%s) melebihi saldo MT (%s).', mi.pn, public._q(q), public._q(mi.qty_request - mi.qty_issued))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, mi.id, mi.part_number_id, mi.pn, mi.description, q, mi.uom, coalesce(nullif(x ->> 'remarks', ''), 'MT ' || m.no))
    returning id into v_line;
    -- FEFO: lot dengan expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
    left_q := q;
    for l in select id, qty from public.stock_lots
             where part_number_id = mi.part_number_id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
             order by expiry_date nulls last, created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, m.jo_id, m.id, 'Material Issue');
      left_q := left_q - take;
    end loop;
    if left_q > 0 then perform public._fail(format('Stok eligible %s tidak cukup: diminta %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mi.pn, public._q(q), public._q(q - left_q))); end if;
    update public.mt_items set qty_issued = qty_issued + q where id = mi.id;
  end loop;

  if not exists (select 1 from public.mt_items where mt_id = m.id and qty_issued < qty_request) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
    perform public._audit('Auto Close', 'mt', m.id, m.no, 'Approved', 'Closed', v_no);
    if m.jo_id is not null then
      update public.us_components set status = 'WIP', stage_note = 'Material lengkap (' || m.no || ')', updated_at = now()
      where jo_id = m.jo_id and status = 'Awaiting Parts';
    end if;
  end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', m.no, jsonb_build_object('items', n));
  return v_id;
end $$;
create or replace function public.pl_return_create(p_issue_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('production', 'store');
  iss public.pick_lists; x jsonb; it public.pick_list_items; v_id uuid; v_no text; n integer := 0; q numeric; maxq numeric;
begin
  select * into iss from public.pick_lists where id = p_issue_id for update;
  if iss.id is null or iss.kind <> 'ISSUE' then perform public._fail('Pick List asal (Issue) tidak ditemukan.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item return dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'ref_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Return.'); end if;
  v_no := 'PL-' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '-R';
  insert into public.pick_lists (no, kind, mt_id, jo_id, ref_issue_id, name, wo, return_at, categories, received_by_name, status, note, created_by)
  values (v_no, 'RETURN', iss.mt_id, iss.jo_id, iss.id, coalesce(nullif(btrim(p ->> 'name'), ''), public._uname(me)), iss.wo,
    coalesce(nullif(p ->> 'return_at', ''), to_char(now(), 'HH24:MI')), iss.categories, '', 'Pending Verification', coalesce(p ->> 'note', ''), me.id)
  returning id into v_id;
  for x in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; q := coalesce((x ->> 'qty')::numeric, 0);
    select * into it from public.pick_list_items where id = (x ->> 'ref_item_id')::uuid and pick_list_id = iss.id for update;
    if it.id is null then perform public._fail('Item Pick List asal tidak ditemukan.'); end if;
    if q <= 0 then perform public._fail(format('Qty return %s harus lebih dari 0.', it.pn)); end if;
    select it.qty - coalesce(sum(r.qty), 0) into maxq from public.pick_list_items r where r.ref_item_id = it.id;
    if q > maxq then perform public._fail(format('Qty return %s (%s) melebihi yang dapat dikembalikan (%s).', it.pn, public._q(q), public._q(maxq))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, ref_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, it.mt_item_id, it.id, it.part_number_id, it.pn, it.description, q, it.uom, coalesce(nullif(x ->> 'remarks', ''), 'Kelebihan material'));
  end loop;
  perform public._audit('Create Return', 'pl', v_id, v_no, null, 'Pending Verification', iss.no, jsonb_build_object('items', n));
  return v_id;
end $$;
alter table public.quotations
  add column if not exists issuer jsonb not null default jsonb_build_object('name', 'PT. Avtek Transutama', 'address', 'Jl. Kemukus No. 32 Blok A-18 Jakarta 11110', 'phone', '+6221 6930088; 6900088', 'email', 'sales@avtektransutama.com'),
  add column if not exists prepared_by_title text not null default '',
  add column if not exists prepared_signature text,
  add column if not exists customer_signer_name text not null default '',
  add column if not exists customer_signature text;
-- tanda tangan disimpan sebagai PNG data URL (maks. ~300 KB)
alter table public.quotations add constraint quotations_prepared_sig_chk check (prepared_signature is null or (prepared_signature like 'data:image/png;base64,%' and length(prepared_signature) < 400000));
alter table public.quotations add constraint quotations_customer_sig_chk check (customer_signature is null or (customer_signature like 'data:image/png;base64,%' and length(customer_signature) < 400000));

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
  if btrim(coalesce(p ->> 'subject', '')) = '' then perform public._fail('Perihal wajib diisi.'); end if;
  if btrim(coalesce(p ->> 'prepared_by_name', '')) = '' then perform public._fail('Prepared By wajib diisi.'); end if;
  if btrim(coalesce(p -> 'issuer' ->> 'name', '')) = '' then perform public._fail('Nama perusahaan (PT) penerbit wajib diisi.'); end if;
  if v_manual is not null and exists (select 1 from public.quotations where no = v_manual and id is distinct from p_id) then
    perform public._fail(format('Nomor %s sudah dipakai quotation lain.', v_manual));
  end if;

  if p_id is null then
    v_type := (p ->> 'type')::public.quotation_type;
    if v_type is null then perform public._fail('Jenis quotation (RQ/SQ) wajib diisi.'); end if;
    if not c.active then perform public._fail(format('Customer %s berstatus Inactive.', c.name)); end if;
    if v_type = 'RQ' and coalesce(p ->> 'shop', '') not in ('Workshop', 'Hangar') then perform public._fail('Jalur pekerjaan (Workshop/Hangar) wajib dipilih untuk RQ.'); end if;
    if v_manual is not null then v_no := v_manual; else
    seq := public._next_no((case v_type when 'RQ' then 'RQ:' else 'SQ:' end) || to_char(current_date, 'YYYY'));
    v_no := case v_type when 'RQ' then 'RQ.' || seq || '/' || to_char(current_date, 'YYYY')
                        else 'SQ.' || public._pad(seq, 3) || '/' || to_char(current_date, 'YYYY') end;
    end if;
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
    no = coalesce(v_manual, no),
    prepared_by_name = btrim(p ->> 'prepared_by_name'),
    prepared_by_title = btrim(coalesce(p ->> 'prepared_by_title', '')),
    prepared_signature = nullif(p ->> 'prepared_signature', ''),
    issuer = jsonb_build_object('name', btrim(p -> 'issuer' ->> 'name'), 'address', btrim(coalesce(p -> 'issuer' ->> 'address', '')), 'phone', btrim(coalesce(p -> 'issuer' ->> 'phone', '')), 'email', btrim(coalesce(p -> 'issuer' ->> 'email', ''))),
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
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), coalesce(x ->> 'note', ''));
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $$;
-- Tanda tangan digital customer (pada saat / setelah approval dicatat).
create or replace function public.quotation_customer_sign(p_id uuid, p_name text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.status not in ('Submitted', 'Approved') then perform public._fail(format('Tanda tangan customer hanya untuk quotation Submitted/Approved (saat ini %s).', q.status)); end if;
  if btrim(coalesce(p_name, '')) = '' then perform public._fail('Nama penanda tangan customer wajib diisi.'); end if;
  update public.quotations set customer_signer_name = btrim(p_name), customer_signature = nullif(p_signature, ''), updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Customer Sign', 'quotation', q.id, q.no, q.status::text, q.status::text, btrim(p_name));
end $$;

-- Customer baru langsung dari form quotation (Sales), otomatis tersimpan di Master Customer.
-- Bila nama yang sama (tanpa membedakan huruf besar/kecil) sudah ada, customer itu yang dipakai.
create or replace function public.customer_quick_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'maintenance_manager'); v_id uuid; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  if v_name = '' then perform public._fail('Nama customer wajib diisi.'); end if;
  if coalesce(p ->> 'category', '') not in ('Civil', 'Military') then perform public._fail('Kategori customer (Civil/Military) wajib dipilih.'); end if;
  select id into v_id from public.customers where lower(btrim(name)) = lower(v_name) limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.customers (code, name, category, address, contact, phone, email, created_by)
  values (upper(btrim(coalesce(p ->> 'code', ''))), v_name, (p ->> 'category')::public.civ_mil, btrim(coalesce(p ->> 'address', '')),
    btrim(coalesce(p ->> 'contact', '')), btrim(coalesce(p ->> 'phone', '')), btrim(coalesce(p ->> 'email', '')), me.id)
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.quotation_customer_sign(uuid, text, text), public.customer_quick_create(jsonb) to authenticated;
