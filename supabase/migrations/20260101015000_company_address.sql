-- 0150 (Firman, 31 Des): blok perusahaan pada RQ/SQ (nama, alamat, telepon, email) tidak lagi diisi di form. Isinya diambil dari
-- halaman Administrasi > Company Address, yang hanya dapat dibuka dan diubah Maintenance Manager.
-- Quotation yang sudah dikirim dan arsip revisi tetap memakai data saat itu; quotation Draft mengikuti perubahan.

create table if not exists public.company_profile (
  id boolean primary key default true check (id),   -- selalu satu baris
  name text not null check (btrim(name) <> ''),
  address text not null default '', phone text not null default '', email text not null default '',
  updated_by_name text not null default '', updated_at timestamptz not null default now()
);
alter table public.company_profile enable row level security;
revoke all on public.company_profile from public, anon, authenticated;
grant select on public.company_profile to authenticated;
drop policy if exists company_profile_read on public.company_profile;
-- form RQ/SQ menampilkan isinya, jadi Sales perlu membacanya
create policy company_profile_read on public.company_profile for select to authenticated using (public.my_role() is not null and public.can_read_doc('quotation'));
insert into public.company_profile (name, address, phone, email)
values ('PT. Avtek Transutama', 'Jl. Kemukus No. 32 Blok A-18 Jakarta 11110', '+6221 6930088; 6900088', 'sales@avtektransutama.com')
on conflict (id) do nothing;

create or replace function public._company_issuer() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', name, 'address', address, 'phone', phone, 'email', email) from public.company_profile
$$;
revoke all on function public._company_issuer() from public, anon, authenticated;

create or replace function public.company_profile_update(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); a jsonb := public._company_issuer(); b jsonb;
begin
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('Company Name wajib diisi.'); end if;
  if btrim(coalesce(p ->> 'address', '')) = '' then perform public._fail('Company Address wajib diisi.'); end if;
  update public.company_profile set name = btrim(p ->> 'name'), address = regexp_replace(btrim(p ->> 'address'), '\s+', ' ', 'g'),
    phone = btrim(coalesce(p ->> 'phone', '')), email = btrim(coalesce(p ->> 'email', '')), updated_by_name = public._uname(me), updated_at = now();
  b := public._company_issuer();
  if a = b then return; end if;
  update public.quotations set issuer = b where status = 'Draft' and issuer is distinct from b;
  perform public._audit('Update', 'company', null, 'Company Address', null, null, b ->> 'name', jsonb_build_object('from', a, 'to', b));
end $$;
revoke all on function public.company_profile_update(jsonb) from public, anon;
grant execute on function public.company_profile_update(jsonb) to authenticated;

-- Sama dengan 0148; perubahan: issuer diambil dari company_profile, bukan dari form.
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
  v_npn text; v_req uuid; v_pending integer := 0; v_detail boolean;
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
    n := n + 1; mp := null; v_req := null;
    if coalesce(x ->> 'part_number_id', '') <> '' then
      select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
      if mp.id is null then perform public._fail(format('Baris %s: PN tidak ditemukan di Master.', n)); end if;
    else
      -- PN diketik Sales: bila ternyata sudah ada di Master langsung dipakai; bila belum, diajukan ke Engineering (PENDING),
      -- sama seperti PN baru di Material Ticket. Pengajuan terbuka untuk PN yang sama dipakai bersama.
      v_npn := btrim(coalesce(x ->> 'pn', ''));
      if v_npn = '' and v_type = 'RQ' then
        if btrim(coalesce(x ->> 'description', '')) = '' then perform public._fail(format('Baris %s: Description wajib diisi bila PN dikosongkan.', n)); end if;
      elsif v_npn = '' or btrim(coalesce(x ->> 'description', '')) = '' then
        perform public._fail(format('Baris %s: PN dan Description wajib diisi bila PN belum terdaftar di Master.', n));
      end if;
      if v_npn <> '' then
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_npn) order by active desc limit 1;
      if mp.id is null then
        select id into v_req from public.pn_requests where upper(btrim(pn)) = upper(v_npn) and status = 'Open' order by requested_at limit 1;
        if v_req is null then
          insert into public.pn_requests (source, quotation_id, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
          values ('quotation', q.id, v_npn, btrim(x ->> 'description'), public._uom_pick(x ->> 'uom', null),
            nullif(x ->> 'category', '')::public.mat_category, btrim(coalesce(x ->> 'manufacturer', '')),
            btrim('Dari ' || q.no || ' ' || coalesce(x ->> 'pn_note', '')), me.id, public._uname(me))
          returning id into v_req;
          perform public._audit('Create', 'pn_request', v_req, v_npn, null, 'Open', q.no);
        end if;
        v_pending := v_pending + 1;
      end if;
      end if;
    end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    v_detail := coalesce((x ->> 'package_detail')::boolean, false);
    if v_detail and n = 1 then perform public._fail('Item pertama tidak dapat menjadi rincian paket (rincian mengikuti harga item di atasnya).'); end if;
    if coalesce((x ->> 'unit_price')::numeric, 0) < 0 then perform public._fail(format('Baris %s: Harga tidak valid.', n)); end if;
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section, cost_price, markup_pct, pn_request_id, pn_status, package_detail)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn'), ''), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')),
      nullif(x ->> 'cost_price', '')::numeric, nullif(x ->> 'markup_pct', '')::numeric, v_req, case when v_req is null then 'OK' else 'Pending' end, v_detail);
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n, 'pending_pn', v_pending));
  return q.id;
end $function$;
