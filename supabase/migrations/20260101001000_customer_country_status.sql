-- Master Customer: field Negara ditambahkan; Kategori (Civil/Military) tidak lagi diisi pada Master Customer.
-- Kolom category & civ_mil dokumen dibuat opsional (data lama tetap tersimpan). Status Active/Deactive dikelola Maintenance Manager;
-- customer Deactive tidak dapat dipilih pada form lain (RQ/SQ, RN, dst.).
alter table public.customers alter column category drop not null;
alter table public.customers add column if not exists country text not null default '';
alter table public.quotations alter column civ_mil drop not null;
alter table public.job_orders alter column civ_mil drop not null;
alter table public.us_components alter column civ_mil drop not null;
create or replace function public._normalize_customer() returns trigger language plpgsql as $$
begin
  new.name := btrim(new.name); new.code := upper(btrim(new.code)); new.email := btrim(new.email);
  new.contact := btrim(new.contact); new.country := btrim(new.country); new.address := btrim(new.address);
  return new;
end $$;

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
    if not c.active then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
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
    if not c.active and c.id <> q.customer_id then perform public._fail(format('Customer %s berstatus Deactive.', c.name)); end if;
    delete from public.quotation_items where quotation_id = q.id;
  end if;

  if v_type = 'RQ' and coalesce(p ->> 'shop', '') not in ('Workshop', 'Hangar') then perform public._fail('Jalur pekerjaan (Workshop/Hangar) wajib dipilih untuk RQ.'); end if;

  update public.quotations set
    quote_date = coalesce((p ->> 'quote_date')::date, quote_date),
    customer_id = c.id,
    customer_snapshot = jsonb_build_object('name', c.name, 'code', c.code, 'category', c.category, 'address', c.address, 'country', c.country, 'contact', c.contact, 'phone', c.phone, 'email', c.email),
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

create or replace function public.customer_quick_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales', 'maintenance_manager'); c public.customers; v_id uuid; v_name text := btrim(coalesce(p ->> 'name', ''));
begin
  if v_name = '' then perform public._fail('Nama perusahaan wajib diisi.'); end if;
  select * into c from public.customers where lower(btrim(name)) = lower(v_name) limit 1;
  if c.id is not null then
    if not c.active then perform public._fail(format('Customer %s sudah terdaftar dengan status Deactive. Hubungi Maintenance Manager untuk mengaktifkan.', c.name)); end if;
    return c.id;
  end if;
  insert into public.customers (code, name, address, contact, country, phone, email, created_by)
  values (upper(btrim(coalesce(p ->> 'code', ''))), v_name, btrim(coalesce(p ->> 'address', '')), btrim(coalesce(p ->> 'contact', '')),
    btrim(coalesce(p ->> 'country', '')), btrim(coalesce(p ->> 'phone', '')), btrim(coalesce(p ->> 'email', '')), me.id)
  returning id into v_id;
  return v_id;
end $$;
