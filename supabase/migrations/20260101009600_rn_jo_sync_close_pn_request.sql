-- 0096 (Firman + Pak Donny, 21 Des): RN ↔ JO real-time, RN Closed otomatis, Our Ref = nomor JO, PN baru dari halaman RN.
-- Keputusan Firman:
--   * Koreksi RN: data terbaru RN SELALU menang. Your Ref → us_components.customer_wo dan JO.cust_ro (Customer RO/WO),
--     Description / S/N item → us_components dan JO (part_description / sn), termasuk JO yang sudah terbit
--     (menggantikan aturan 0091 "JO yang sudah terbit tidak diubah" dan "WO yang diubah PPIC tidak ditimpa").
--     Setiap JO yang berubah dicatat di audit JO ('Koreksi', mengikuti koreksi RN).
--   * RN US otomatis Closed setelah semua item Accepted (atau N/A, RN lama) sudah memiliki JO, atau ada JO yang merujuk
--     RN langsung tanpa komponen (mis. JO Hangar). Item Pending / Hold membuat RN tetap Pending Inspection / Hold.
--   * (6) Our Ref RN US terisi otomatis nomor JO yang terbit dari RN (dipisah koma) bila Our Ref kosong atau masih
--     hasil isian otomatis sebelumnya; Our Ref yang diketik manual tidak ditimpa.
--   * PN baru di Buat RN (item US Component dan (9) Missing Item): PN yang belum ada di Master diajukan ke Engineering
--     (menu Pengajuan PN, seperti MT/RQ); RN tetap tersimpan, baris berstatus PN Pending, dan tertaut otomatis ke Master
--     saat Engineering mendaftarkannya.

-- ===================================================================== (1) status RN Closed
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.receiving_notices'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%Pending Inspection%' loop
    execute format('alter table public.receiving_notices drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.receiving_notices add constraint receiving_notices_status_check
  check (status in ('Pending Inspection', 'Hold', 'Completed', 'Recorded', 'Closed'));
alter table public.receiving_notices add column if not exists our_ref_jo text;   -- Our Ref terakhir yang diisi otomatis dari JO

-- semua JO dari RN sudah terbit?
create or replace function public._rn_jo_done(p_rn uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.job_orders j where j.rn_id = p_rn and j.us_component_id is null)
    or (exists (select 1 from public.rn_items i where i.rn_id = p_rn and i.inspection_status in ('Accepted', 'N/A'))
        and not exists (select 1 from public.rn_items i join public.us_components c on c.rn_item_id = i.id
                        where i.rn_id = p_rn and i.inspection_status in ('Accepted', 'N/A') and c.jo_id is null))
$$;
revoke all on function public._rn_jo_done(uuid) from public, anon, authenticated;

-- _rn_refresh: dari 20260101003600; + RN US Closed bila semua JO sudah terbit
create or replace function public._rn_refresh(p_rn uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rn public.receiving_notices; v text;
begin
  select * into rn from public.receiving_notices where id = p_rn;
  if rn.id is null then return; end if;
  v := case
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Pending') then 'Pending Inspection'
      when exists (select 1 from public.rn_items where rn_id = p_rn and inspection_status = 'Hold') then 'Hold'
      else 'Completed' end;
  if v = 'Completed' and rn.source = 'US' and public._rn_jo_done(p_rn) then v := 'Closed'; end if;
  update public.receiving_notices set status = v where id = p_rn and status is distinct from v;
end $$;
revoke all on function public._rn_refresh(uuid) from public, anon, authenticated;

-- (6) Our Ref RN US = nomor JO yang terbit dari RN
create or replace function public._rn_our_ref_sync(p_rn uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rn public.receiving_notices; v_list text; v_date date;
begin
  select * into rn from public.receiving_notices where id = p_rn and source = 'US';
  if rn.id is null then return; end if;
  select string_agg(s.jo_no, ', ' order by s.jo_date, s.jo_no), min(s.jo_date) into v_list, v_date from (
    select distinct j.jo_no, j.jo_date from public.job_orders j
    where j.rn_id = p_rn or j.us_component_id in (select c.id from public.us_components c where c.rn_id = p_rn)) s;
  if v_list is null then return; end if;
  if btrim(rn.our_ref) = '' or rn.our_ref = coalesce(rn.our_ref_jo, '') then
    update public.receiving_notices set our_ref = v_list, our_ref_jo = v_list, our_ref_date = coalesce(our_ref_date, v_date)
    where id = p_rn and (our_ref is distinct from v_list or our_ref_jo is distinct from v_list);
  end if;
end $$;
revoke all on function public._rn_our_ref_sync(uuid) from public, anon, authenticated;

create or replace function public._rn_after_jo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- job_orders.rn_id / us_components.rn_id
  if new.rn_id is not null then
    perform public._rn_our_ref_sync(new.rn_id);
    perform public._rn_refresh(new.rn_id);
  end if;
  return null;
end $$;
revoke all on function public._rn_after_jo() from public, anon, authenticated;
drop trigger if exists job_orders_rn_sync on public.job_orders;
create trigger job_orders_rn_sync after insert or update of rn_id, us_component_id on public.job_orders
  for each row execute function public._rn_after_jo();
drop trigger if exists us_components_rn_sync on public.us_components;
create trigger us_components_rn_sync after update of jo_id on public.us_components
  for each row when (new.jo_id is distinct from old.jo_id) execute function public._rn_after_jo();

-- ===================================================================== (2) JO mengikuti koreksi RN
-- Satu isian JO diganti nilai RN terbaru + audit JO 'Koreksi' (hanya bila berubah).
create or replace function public._jo_follow_rn(p_jo uuid, p_field text, p_value text, p_rn_no text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare j public.job_orders; v_old text;
begin
  if p_field not in ('cust_ro', 'part_description', 'sn', 'pn') then perform public._fail('Isian JO tidak dikenal.'); end if;
  select * into j from public.job_orders where id = p_jo for update;
  if j.id is null then return; end if;
  v_old := to_jsonb(j) ->> p_field;
  if v_old is not distinct from coalesce(p_value, '') then return; end if;
  execute format('update public.job_orders set %I = $2 where id = $1', p_field) using p_jo, coalesce(p_value, '');
  perform public._audit('Koreksi', 'jo', j.id, j.jo_no, null, null, 'Mengikuti ' || p_rn_no,
    jsonb_build_object('reason', 'Mengikuti ' || p_rn_no || coalesce(': ' || nullif(btrim(p_reason), ''), ''),
      'changes', jsonb_build_array(jsonb_build_object('field', p_field, 'from', v_old, 'to', coalesce(p_value, '')))));
end $$;
revoke all on function public._jo_follow_rn(uuid, text, text, text, text) from public, anon, authenticated;

-- ===================================================================== (3) PN baru dari halaman RN → Pengajuan PN Engineering
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.pn_requests'::regclass and contype = 'c'
    and (pg_get_constraintdef(oid) like '%''mt''%' or conname = 'pn_requests_source_ref') loop
    execute format('alter table public.pn_requests drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.pn_requests add constraint pn_requests_source_check check (source in ('quotation', 'mt', 'rn'));
alter table public.pn_requests add constraint pn_requests_source_ref check (source <> 'quotation' or quotation_id is not null) not valid;
alter table public.pn_requests add column if not exists rn_id uuid references public.receiving_notices (id);
alter table public.rn_items add column if not exists pn_request_id uuid references public.pn_requests (id);
alter table public.rn_items add column if not exists pn_status text not null default 'OK' check (pn_status in ('OK', 'Pending', 'Rejected'));

-- PN dari Master (persis, aktif didahulukan) atau pengajuan terbuka / baru ke Engineering.
-- Hasil: {part_number_id} atau {pn_request_id, pn, description}.
create or replace function public._rn_pn_resolve(x jsonb, p_label text, p_ref text, me public.profiles)
returns jsonb language plpgsql security definer set search_path = public as $$
declare mp public.part_numbers; v_pn text := upper(btrim(coalesce(x ->> 'pn', ''))); v_desc text := btrim(coalesce(x ->> 'description', x ->> 'desc', '')); v_req uuid; rq public.pn_requests;
begin
  if coalesce(x ->> 'part_number_id', '') <> '' then
    select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail(format('%s: Part Number tidak ditemukan di Master Part Number.', p_label)); end if;
    return jsonb_build_object('part_number_id', mp.id);
  end if;
  if coalesce(x ->> 'pn_request_id', '') <> '' then
    select * into rq from public.pn_requests where id = (x ->> 'pn_request_id')::uuid;
    if rq.id is not null and rq.status = 'Registered' then return jsonb_build_object('part_number_id', rq.part_number_id); end if;
    if rq.id is not null then return jsonb_build_object('pn_request_id', rq.id, 'pn', rq.pn, 'description', rq.description); end if;
  end if;
  if v_pn = '' then perform public._fail(format('%s: Part Number wajib diisi.', p_label)); end if;
  select * into mp from public.part_numbers where upper(btrim(pn)) = v_pn order by active desc limit 1;
  if mp.id is not null then return jsonb_build_object('part_number_id', mp.id); end if;
  select * into rq from public.pn_requests where upper(btrim(pn)) = v_pn and status = 'Open' order by requested_at limit 1;
  if rq.id is not null then return jsonb_build_object('pn_request_id', rq.id, 'pn', rq.pn, 'description', rq.description); end if;
  if v_desc = '' then perform public._fail(format('%s: PN %s belum ada di Master; isi Description untuk mengajukannya ke Engineering.', p_label, v_pn)); end if;
  insert into public.pn_requests (source, pn, description, uom, category, manufacturer, request_note, requested_by, requested_by_name)
  values ('rn', v_pn, v_desc, public._uom_pick(x ->> 'uom', null), nullif(x ->> 'category', '')::public.mat_category,
    btrim(coalesce(x ->> 'manufacturer', '')), btrim('Dari ' || p_ref || ' ' || coalesce(x ->> 'pn_note', '')), me.id, public._uname(me))
  returning id into v_req;
  perform public._audit('Create', 'pn_request', v_req, v_pn, null, 'Open', p_ref);
  return jsonb_build_object('pn_request_id', v_req, 'pn', v_pn, 'description', v_desc);
end $$;
revoke all on function public._rn_pn_resolve(jsonb, text, text, public.profiles) from public, anon, authenticated;

-- (9) Missing Item: PN Master atau PN baru (Pending Engineering); maks. 6 baris; Qty wajib.
create or replace function public._rn_missing_resolve(p jsonb, p_ref text, me public.profiles)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; r jsonb; mp public.part_numbers; n integer := 0; res jsonb := '[]'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return '[]'::jsonb; end if;
  if jsonb_array_length(p) > 6 then perform public._fail('Missing Item maksimal 6 baris.'); end if;
  for x in select * from jsonb_array_elements(p) loop
    n := n + 1;
    if btrim(coalesce(x ->> 'qty', '')) = '' then perform public._fail(format('Missing item %s: Qty wajib diisi.', n)); end if;
    r := public._rn_pn_resolve(x, 'Missing item ' || n, p_ref, me);
    if r ? 'part_number_id' then
      select * into mp from public.part_numbers where id = (r ->> 'part_number_id')::uuid;
      res := res || jsonb_build_object('part_number_id', mp.id, 'pn', mp.pn, 'desc', mp.description, 'qty', btrim(x ->> 'qty'));
    else
      res := res || jsonb_build_object('pn_request_id', r ->> 'pn_request_id', 'pn', r ->> 'pn', 'desc', r ->> 'description', 'qty', btrim(x ->> 'qty'));
    end if;
  end loop;
  return res;
end $$;
revoke all on function public._rn_missing_resolve(jsonb, text, public.profiles) from public, anon, authenticated;

-- Validasi Missing Item tanpa efek samping: Qty wajib; PN di Master / pengajuan terbuka, atau Description untuk PN baru.
create or replace function public._rn_missing_check(p jsonb) returns void
language plpgsql stable security definer set search_path = public as $$
declare x jsonb; n integer := 0; v_pn text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return; end if;
  if jsonb_array_length(p) > 6 then perform public._fail('Missing Item maksimal 6 baris.'); end if;
  for x in select * from jsonb_array_elements(p) loop
    n := n + 1; v_pn := upper(btrim(coalesce(x ->> 'pn', '')));
    if btrim(coalesce(x ->> 'qty', '')) = '' then perform public._fail(format('Missing item %s: Qty wajib diisi.', n)); end if;
    continue when coalesce(x ->> 'part_number_id', '') <> '' or coalesce(x ->> 'pn_request_id', '') <> '';
    if v_pn = '' then perform public._fail(format('Missing item %s: Part Number wajib diisi.', n)); end if;
    if not exists (select 1 from public.part_numbers where upper(btrim(pn)) = v_pn)
       and not exists (select 1 from public.pn_requests where upper(btrim(pn)) = v_pn and status = 'Open')
       and btrim(coalesce(x ->> 'description', x ->> 'desc', '')) = '' then
      perform public._fail(format('Missing item %s: PN %s belum ada di Master; isi Description untuk mengajukannya ke Engineering.', n, v_pn));
    end if;
  end loop;
end $$;
revoke all on function public._rn_missing_check(jsonb) from public, anon, authenticated;

-- Engineering memproses pengajuan: item RN, US Component, JO, dan Missing Item yang menunggu ikut diperbarui.
create or replace function public._pn_request_to_rn() returns trigger language plpgsql security definer set search_path = public as $$
declare mp public.part_numbers; j record;
begin
  if new.status = old.status then return new; end if;
  if new.status = 'Registered' then
    select * into mp from public.part_numbers where id = new.part_number_id;
    update public.us_components c set pn = mp.pn, description = mp.description, updated_at = now()
    from public.rn_items i where i.id = c.rn_item_id and i.pn_request_id = new.id and i.pn_status <> 'OK';
    for j in select jo.id, i.rn_id from public.job_orders jo join public.us_components c on c.id = jo.us_component_id
             join public.rn_items i on i.id = c.rn_item_id where i.pn_request_id = new.id and i.pn_status <> 'OK' loop
      update public.job_orders set pn = mp.pn, part_description = mp.description where id = j.id;
    end loop;
    update public.rn_items set part_number_id = mp.id, pn = mp.pn, description = mp.description, pn_status = 'OK'
    where pn_request_id = new.id and pn_status <> 'OK';
    update public.receiving_notices r set missing_items = (
      select jsonb_agg(case when e ->> 'pn_request_id' = new.id::text
        then jsonb_build_object('part_number_id', mp.id, 'pn', mp.pn, 'desc', mp.description, 'qty', e ->> 'qty') else e end order by o)
      from jsonb_array_elements(r.missing_items) with ordinality t(e, o))
    where r.missing_items @> jsonb_build_array(jsonb_build_object('pn_request_id', new.id::text));
  elsif new.status = 'Rejected' then
    update public.rn_items set pn_status = 'Rejected' where pn_request_id = new.id and pn_status = 'Pending';
  end if;
  return new;
end $$;
drop trigger if exists pn_requests_to_rn on public.pn_requests;
create trigger pn_requests_to_rn after update on public.pn_requests for each row execute function public._pn_request_to_rn();
revoke all on function public._pn_request_to_rn() from public, anon, authenticated;

-- rn_create: dari 20260101007400; + PN baru item US / Missing Item diajukan ke Engineering (Pending).
create or replace function public.rn_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  v_src public.rn_source := (p ->> 'source')::public.rn_source;
  o public.purchase_orders; r public.repair_orders; cu public.customers; x jsonb; pi public.po_items; ri public.ro_items;
  mp public.part_numbers; n integer := 0; v_id uuid; v_no text; v_item uuid; outst numeric; tot numeric; v_supplier text; docs jsonb; v_docs text[];
  v_res jsonb; v_req uuid; v_pn text; v_desc text; v_uom text;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  if jsonb_typeof(coalesce(p -> 'missing_items', '[]'::jsonb)) = 'array' and jsonb_array_length(coalesce(p -> 'missing_items', '[]'::jsonb)) > 6 then
    perform public._fail('Missing Item maksimal 6 baris.');
  end if;
  perform public._rn_missing_check(p -> 'missing_items');   -- validasi Missing Item lebih dulu (tanpa membuat pengajuan)
  docs := coalesce(p -> 'docs_received', '{}'::jsonb);
  if v_src = 'PO' then
    select * into o from public.purchase_orders where id = (p ->> 'po_id')::uuid for update;
    if o.id is null then perform public._fail('PO terkait wajib dipilih.'); end if;
    if o.status in ('Cancelled', 'Received') then perform public._fail(format('PO %s berstatus %s.', o.no, o.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), o.vendor_name);
    -- total per baris PO dihitung dulu (beberapa baris RN dapat merujuk baris PO yang sama)
    for x in select jsonb_build_object('po_item_id', e ->> 'po_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'po_item_id' loop
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid and po_id = o.id for update;
      if pi.id is null then perform public._fail('Item tidak ada pada PO terpilih.'); end if;
      select pi.qty - coalesce(sum(qty), 0) into outst from public.rn_items where po_item_id = pi.id and inspection_status <> 'Rejected';
      tot := (x ->> 'qty')::numeric;
      if tot > outst then perform public._fail(format('Total qty %s untuk %s melebihi outstanding PO (%s) setelah memperhitungkan penerimaan sebelumnya dan barang yang masih diinspeksi/Hold.', public._q(tot), pi.pn, public._q(outst))); end if;
    end loop;
  elsif v_src = 'RO' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid for update;
    if r.id is null then perform public._fail('RO terkait wajib dipilih.'); end if;
    if r.status in ('Cancelled', 'Received') then perform public._fail(format('RO %s berstatus %s.', r.no, r.status)); end if;
    v_supplier := coalesce(nullif(btrim(p ->> 'supplier'), ''), r.vendor_name);
    for x in select jsonb_build_object('ro_item_id', e ->> 'ro_item_id', 'qty', sum((e ->> 'qty')::numeric))
             from jsonb_array_elements(p_items) e group by e ->> 'ro_item_id' loop
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid and ro_id = r.id for update;
      if ri.id is null then perform public._fail('Item tidak ada pada RO terpilih.'); end if;
      select ri.qty - coalesce(sum(qty), 0) into outst from public.rn_items where ro_item_id = ri.id and inspection_status <> 'Rejected';
      if (x ->> 'qty')::numeric > outst then perform public._fail(format('Qty %s melebihi sisa RO (%s).', ri.pn, public._q(outst))); end if;
    end loop;
  else
    select * into cu from public.customers where id = (p ->> 'customer_id')::uuid;
    if cu.id is null then perform public._fail('Customer pemilik komponen wajib dipilih dari Master Customer.'); end if;
    v_supplier := cu.name;
    v_docs := array_remove(array[
      case when (docs ->> 'po')::boolean then 'PO/RO/WO' end, case when (docs ->> 'dn')::boolean then 'Delivery Note' end,
      case when (docs ->> 'tag')::boolean then 'Unserviceable Tag' end, case when (docs ->> 'other')::boolean then 'Other' end], null);
  end if;

  v_no := case v_src when 'US'
    then 'RN.' || public._pad(public._next_no('RN-US:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/US'
    when 'RO' then 'RN.' || public._pad(public._next_no('RN-RO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/RO'
    else 'RN.' || public._pad(public._next_no('RN-SS:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY') || '/SS' end;
  insert into public.receiving_notices (no, source, po_id, ro_id, customer_id, supplier, your_ref, your_ref_date, our_ref, our_ref_date, missing_items,
    docs_received, nonconformity, suggestion, status, received_by, received_by_name)
  values (v_no, v_src, o.id, r.id, cu.id, v_supplier, coalesce(p ->> 'your_ref', ''), (p ->> 'your_ref_date')::date,
    coalesce(p ->> 'our_ref', coalesce(o.no, r.no, '')), coalesce((p ->> 'our_ref_date')::date, o.po_date, r.ro_date),
    public._rn_missing_resolve(p -> 'missing_items', v_no, me),
    jsonb_build_object('po', coalesce((docs ->> 'po')::boolean, false), 'dn', coalesce((docs ->> 'dn')::boolean, false),
      'tag', coalesce((docs ->> 'tag')::boolean, false), 'other', coalesce((docs ->> 'other')::boolean, false)),
    coalesce(p ->> 'nonconformity', ''), coalesce(p ->> 'suggestion', ''), 'Pending Inspection',
    me.id, public._uname(me))
  returning id into v_id;
  update public.pn_requests set rn_id = v_id where source = 'rn' and rn_id is null and request_note like 'Dari ' || v_no || '%';

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; pi := null; ri := null;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_src = 'PO' then
      select * into pi from public.po_items where id = (x ->> 'po_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, po_item_id, batch_lot, condition, shelf_life, expiry_date)
      values (v_id, n, pi.part_number_id, pi.pn, pi.description, coalesce(x ->> 'sn', ''), (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', pi.uom), coalesce((x ->> 'conform')::boolean, true),
        pi.id, coalesce(x ->> 'batch_lot', ''), coalesce(nullif(x ->> 'condition', ''), pi.condition), coalesce(x ->> 'shelf_life', ''), (x ->> 'expiry_date')::date);
    elsif v_src = 'RO' then
      select * into ri from public.ro_items where id = (x ->> 'ro_item_id')::uuid;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, ro_item_id)
      values (v_id, n, ri.part_number_id, ri.pn, ri.description, coalesce(nullif(x ->> 'sn', ''), ri.sn), (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', ri.uom), coalesce((x ->> 'conform')::boolean, true), ri.id);
    else
      -- PN dari Master, atau PN baru yang diajukan ke Engineering (baris PN Pending, tertaut otomatis setelah didaftarkan)
      mp := null; v_req := null;
      v_res := public._rn_pn_resolve(x, 'Baris ' || n, v_no, me);
      if v_res ? 'part_number_id' then
        select * into mp from public.part_numbers where id = (v_res ->> 'part_number_id')::uuid;
        if not mp.active then perform public._fail(format('Baris %s: PN %s berstatus Inactive.', n, mp.pn)); end if;
        v_pn := mp.pn; v_desc := mp.description; v_uom := public._uom_pick(x ->> 'uom', mp.uom);
      else
        v_req := (v_res ->> 'pn_request_id')::uuid; v_pn := v_res ->> 'pn'; v_desc := v_res ->> 'description'; v_uom := public._uom_pick(x ->> 'uom', null);
        update public.pn_requests set rn_id = coalesce(rn_id, v_id) where id = v_req;
      end if;
      insert into public.rn_items (rn_id, line_no, part_number_id, pn, description, sn, qty, uom, conform, inspection_status, pn_request_id, pn_status)
      values (v_id, n, mp.id, v_pn, v_desc, coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, v_uom, coalesce((x ->> 'conform')::boolean, true), 'Pending', v_req, case when v_req is null then 'OK' else 'Pending' end)
      returning id into v_item;
      -- US Component dicatat di monitoring tersendiri; TIDAK menambah stok Inventory Material.
      insert into public.us_components (rn_id, rn_item_id, customer_id, customer_name, civ_mil, description, pn, sn, manufacturer, reason, docs_attached,
        shop_line, customer_wo, project_code, created_by)
      values (v_id, v_item, cu.id, cu.name, cu.category, v_desc, v_pn, coalesce(x ->> 'sn', ''), coalesce(x ->> 'manufacturer', ''),
        coalesce(x ->> 'reason', ''), v_docs, coalesce((p ->> 'shop_line')::public.shop_line, 'Workshop'), coalesce(p ->> 'your_ref', ''), coalesce(p ->> 'project_code', ''), me.id);
    end if;
  end loop;
  perform public._audit('Create', 'rn', v_id, v_no, null, 'Pending Inspection',
    coalesce(o.no, r.no, cu.name), jsonb_build_object('source', v_src, 'items', n));
  return v_id;
end $$;
revoke all on function public.rn_create(jsonb, jsonb) from public, anon;
grant execute on function public.rn_create(jsonb, jsonb) to authenticated;

-- ===================================================================== (4) doc_correct: dari 20260101009100
-- RN: Missing Item boleh PN baru (Pending Engineering); Your Ref / Description / S/N selalu diteruskan ke US Component dan JO.
create or replace function public.doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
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
      v_cols := array['supplier', 'your_ref', 'your_ref_date', 'our_ref', 'our_ref_date', 'missing_items', 'docs_received', 'nonconformity', 'suggestion', 'others_note'];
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
        if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
          perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
        end if;
      end loop;
    end if;
  end if;

  -- RN: Supplier wajib; (10) Document Received = po/dn/tag/other; (9) Missing Item = PN Master atau PN baru (Pending Engineering) + Qty, maks. 6
  if p_doc = 'rn' then
    if h ? 'supplier' and btrim(coalesce(h ->> 'supplier', '')) = '' then perform public._fail('Supplier wajib diisi.'); end if;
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
end $$;
revoke all on function public.doc_correct(text, uuid, jsonb, text) from public, anon;
grant execute on function public.doc_correct(text, uuid, jsonb, text) to authenticated;

-- ===================================================================== (5) sinkronisasi sekali data lama
-- JO / US Component dari RN yang sudah dikoreksi: ikut data RN terbaru (Your Ref, Description, S/N).
update public.us_components c set customer_wo = coalesce(r.your_ref, ''), updated_at = now()
from public.receiving_notices r
where r.id = c.rn_id and c.customer_wo is distinct from coalesce(r.your_ref, '')
  and exists (select 1 from public.audit_log a, jsonb_array_elements(coalesce(a.details -> 'changes', '[]'::jsonb)) ch
              where a.doc_type = 'rn' and a.doc_id = r.id and a.action = 'Koreksi' and ch ->> 'field' = 'your_ref' and not ch ? 'item');
update public.job_orders jo set cust_ro = coalesce(r.your_ref, '')
from public.receiving_notices r
where r.id = jo.rn_id and jo.cust_ro is distinct from coalesce(r.your_ref, '')
  and exists (select 1 from public.audit_log a, jsonb_array_elements(coalesce(a.details -> 'changes', '[]'::jsonb)) ch
              where a.doc_type = 'rn' and a.doc_id = r.id and a.action = 'Koreksi' and ch ->> 'field' = 'your_ref' and not ch ? 'item');
update public.job_orders jo set
  sn = case when exists (select 1 from public.audit_log a, jsonb_array_elements(coalesce(a.details -> 'changes', '[]'::jsonb)) ch
                         where a.doc_type = 'rn' and a.doc_id = i.rn_id and a.action = 'Koreksi' and ch ->> 'field' = 'sn' and ch ->> 'item' = i.line_no || '. ' || i.pn)
            then i.sn else jo.sn end,
  part_description = case when exists (select 1 from public.audit_log a, jsonb_array_elements(coalesce(a.details -> 'changes', '[]'::jsonb)) ch
                         where a.doc_type = 'rn' and a.doc_id = i.rn_id and a.action = 'Koreksi' and ch ->> 'field' = 'description' and ch ->> 'item' = i.line_no || '. ' || i.pn)
            then i.description else jo.part_description end
from public.us_components c join public.rn_items i on i.id = c.rn_item_id
where c.id = jo.us_component_id and (jo.sn is distinct from i.sn or jo.part_description is distinct from i.description);
-- Our Ref RN US yang masih kosong diisi nomor JO; RN US yang semua JO-nya sudah terbit menjadi Closed.
select public._rn_our_ref_sync(id) from public.receiving_notices where source = 'US' and btrim(our_ref) = '';
update public.receiving_notices set status = 'Closed'
where source = 'US' and status in ('Completed', 'Recorded')
  and not exists (select 1 from public.rn_items i where i.rn_id = receiving_notices.id and i.inspection_status in ('Pending', 'Hold'))
  and public._rn_jo_done(id);
