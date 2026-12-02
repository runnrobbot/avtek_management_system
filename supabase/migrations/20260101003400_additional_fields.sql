-- 0034: isian tambahan (ADD. ISIAN FIELD) sesuai file "ISIAN FIELD SESUAI DENGAN FORM.xlsx".
-- Semua opsional, tidak tercetak pada form AT, dapat dilengkapi setelah dokumen terbit, dan tercatat di audit trail.
--  RN  : Location, Location Rack, Condition, Expired Date (US), Project Name (SS/PO). Manufacture & Reason sudah ada.
--  JO  : Caplist/No Caplist, Manual, Shop, Scope, Mhrs Plan, Mhrs Actual, Progress; isian form A/C Reg., MSN, A/C Hours.
--  MT  : SQ Number (referensi pembelian dari Sales).
--  PDR : Number Pick List.
--  PO  : SQ No., Project Name, Kode Project, PIB/CN, Biaya PH & Storage.  RO: RQ No., PIB/CN, Biaya PH & Storage.

alter table public.rn_items
  add column if not exists location text not null default '',
  add column if not exists location_rack text not null default '',
  add column if not exists project_name text not null default '';
alter table public.job_orders
  add column if not exists ac_reg text not null default '',
  add column if not exists msn text not null default '',
  add column if not exists ac_hours text not null default '',
  add column if not exists capability text not null default '',
  add column if not exists manual_ref text not null default '',
  add column if not exists shop_name text not null default '',
  add column if not exists scope text not null default '',
  add column if not exists mh_plan numeric(10, 2) check (mh_plan is null or mh_plan >= 0),
  add column if not exists mh_actual numeric(10, 2) check (mh_actual is null or mh_actual >= 0),
  add column if not exists progress text not null default '';
alter table public.material_tickets add column if not exists sq_id uuid references public.quotations (id);
alter table public.pdrs add column if not exists pick_list_no text not null default '';
alter table public.purchase_orders
  add column if not exists sq_id uuid references public.quotations (id),
  add column if not exists project_name text not null default '',
  add column if not exists project_code text not null default '',
  add column if not exists pib_cn text not null default '',
  add column if not exists ph_storage_cost numeric(18, 2) not null default 0 check (ph_storage_cost >= 0);
alter table public.repair_orders
  add column if not exists rq_id uuid references public.quotations (id),
  add column if not exists pib_cn text not null default '',
  add column if not exists ph_storage_cost numeric(18, 2) not null default 0 check (ph_storage_cost >= 0);
create index if not exists material_tickets_sq_idx on public.material_tickets (sq_id);
create index if not exists purchase_orders_sq_idx on public.purchase_orders (sq_id);
create index if not exists repair_orders_rq_idx on public.repair_orders (rq_id);

-- nilai teks opsional dari jsonb: kunci tidak dikirim = tidak diubah
create or replace function public._jtxt(p jsonb, k text, cur text) returns text language sql immutable as $$
  select case when p ? k then btrim(coalesce(p ->> k, '')) else cur end
$$;
create or replace function public._jnum(p jsonb, k text, cur numeric) returns numeric language plpgsql immutable as $$
declare v numeric;
begin
  if not (p ? k) then return cur; end if;
  if coalesce(p ->> k, '') = '' then return null; end if;
  v := (p ->> k)::numeric;
  if v < 0 then perform public._fail('Nilai tidak boleh negatif.'); end if;
  return v;
exception when invalid_text_representation then perform public._fail(format('Nilai %s harus berupa angka.', k)); return null;
end $$;
create or replace function public._quotation_ref(p jsonb, k text, cur uuid, t public.quotation_type) returns uuid language plpgsql stable as $$
declare q public.quotations;
begin
  if not (p ? k) then return cur; end if;
  if coalesce(p ->> k, '') = '' then return null; end if;
  select * into q from public.quotations where id = (p ->> k)::uuid;
  if q.id is null or q.type <> t then perform public._fail(format('%s yang dirujuk tidak ditemukan.', t)); end if;
  return q.id;
end $$;

-- RN: isian tambahan per item (Store)
create or replace function public.rn_items_set_extra(p_rn_id uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); rn public.receiving_notices; x jsonb; it public.rn_items; n integer := 0;
begin
  select * into rn from public.receiving_notices where id = p_rn_id;
  if rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if jsonb_typeof(p_lines) <> 'array' then perform public._fail('Isian tambahan tidak valid.'); end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into it from public.rn_items where rn_id = rn.id and (id::text = x ->> 'id' or line_no::text = x ->> 'line_no') limit 1;
    if it.id is null then continue; end if;
    update public.rn_items set
      location = public._jtxt(x, 'location', location), location_rack = public._jtxt(x, 'location_rack', location_rack),
      project_name = public._jtxt(x, 'project_name', project_name), condition = public._jtxt(x, 'condition', condition),
      expiry_date = case when x ? 'expiry_date' then nullif(x ->> 'expiry_date', '')::date else expiry_date end
    where id = it.id;
    n := n + 1;
  end loop;
  if n > 0 then perform public._audit('Update Additional', 'rn', rn.id, rn.no, null, null, null, jsonb_build_object('lines', p_lines)); end if;
end $$;

-- JO: isian form tambahan & ADD. ISIAN FIELD (PPIC)
create or replace function public.jo_set_extra(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if coalesce(p ->> 'capability', j.capability) not in ('', 'Caplist', 'No Caplist') then perform public._fail('Caplist / No Caplist tidak valid.'); end if;
  update public.job_orders set
    ac_reg = public._jtxt(p, 'ac_reg', ac_reg), msn = public._jtxt(p, 'msn', msn), ac_hours = public._jtxt(p, 'ac_hours', ac_hours),
    capability = public._jtxt(p, 'capability', capability), manual_ref = public._jtxt(p, 'manual_ref', manual_ref),
    shop_name = public._jtxt(p, 'shop_name', shop_name), scope = public._jtxt(p, 'scope', scope),
    mh_plan = public._jnum(p, 'mh_plan', mh_plan), mh_actual = public._jnum(p, 'mh_actual', mh_actual), progress = public._jtxt(p, 'progress', progress)
  where id = j.id;
  perform public._audit('Update Additional', 'jo', j.id, j.jo_no, j.status, j.status, null, p);
end $$;

-- MT: referensi SQ (pemohon MT atau Maintenance Manager, selama MT belum selesai)
create or replace function public.mt_set_extra(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production', 'store', 'maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if me.role <> 'maintenance_manager' and m.requested_by <> me.id then perform public._fail('Hanya pemohon MT atau Maintenance Manager yang dapat mengubah isian tambahan.'); end if;
  if m.stage in ('Closed', 'Cancelled') then perform public._fail(format('MT berstatus %s.', m.stage)); end if;
  update public.material_tickets set sq_id = public._quotation_ref(p, 'sq_id', sq_id, 'SQ') where id = m.id;
  perform public._audit('Update Additional', 'mt', m.id, m.no, m.stage::text, m.stage::text, null, p);
end $$;

-- PDR: nomor Pick List (Store)
create or replace function public.pdr_set_extra(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); d public.pdrs;
begin
  select * into d from public.pdrs where id = p_id for update;
  if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
  update public.pdrs set pick_list_no = public._jtxt(p, 'pick_list_no', pick_list_no) where id = d.id;
  perform public._audit('Update Additional', 'pdr', d.id, d.no, null, null, null, p);
end $$;

-- PO / RO: referensi SQ/RQ, project, PIB/CN, biaya PH & storage (Purchasing)
create or replace function public.po_ro_set_extra(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); v_no text;
begin
  if p_doc = 'po' then
    update public.purchase_orders set sq_id = public._quotation_ref(p, 'sq_id', sq_id, 'SQ'),
      project_name = public._jtxt(p, 'project_name', project_name), project_code = public._jtxt(p, 'project_code', project_code),
      pib_cn = public._jtxt(p, 'pib_cn', pib_cn), ph_storage_cost = coalesce(public._jnum(p, 'ph_storage_cost', ph_storage_cost), 0)
    where id = p_id returning no into v_no;
  elsif p_doc = 'ro' then
    update public.repair_orders set rq_id = public._quotation_ref(p, 'rq_id', rq_id, 'RQ'),
      pib_cn = public._jtxt(p, 'pib_cn', pib_cn), ph_storage_cost = coalesce(public._jnum(p, 'ph_storage_cost', ph_storage_cost), 0)
    where id = p_id returning no into v_no;
  else perform public._fail('Dokumen harus PO atau RO.'); end if;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  perform public._audit('Update Additional', p_doc, p_id, v_no, null, null, null, p);
end $$;

revoke all on function public.rn_items_set_extra(uuid, jsonb), public.jo_set_extra(uuid, jsonb), public.mt_set_extra(uuid, jsonb),
  public.pdr_set_extra(uuid, jsonb), public.po_ro_set_extra(text, uuid, jsonb) from public, anon;
grant execute on function public.rn_items_set_extra(uuid, jsonb), public.jo_set_extra(uuid, jsonb), public.mt_set_extra(uuid, jsonb),
  public.pdr_set_extra(uuid, jsonb), public.po_ro_set_extra(text, uuid, jsonb) to authenticated;

-- Referensi RQ/SQ untuk divisi lain (Purchasing, Store, Produksi, PPIC): hanya nomor, customer, perihal, status - tanpa harga.
create or replace function public.quotation_refs(p_type public.quotation_type, p_search text default '', p_ids uuid[] default null)
returns table (id uuid, no text, customer text, subject text, status text)
language sql stable security definer set search_path = public as $$
  select q.id, q.no, q.customer_snapshot ->> 'name', q.subject, q.status::text
  from public.quotations q
  where public.is_active_user() and q.type = p_type
    and (p_ids is null or q.id = any (p_ids))
    and (p_ids is not null or coalesce(p_search, '') = '' or q.no ilike '%' || p_search || '%' or q.subject ilike '%' || p_search || '%' or (q.customer_snapshot ->> 'name') ilike '%' || p_search || '%')
  order by q.created_at desc
  limit 30
$$;
revoke all on function public.quotation_refs(public.quotation_type, text, uuid[]) from public, anon;
grant execute on function public.quotation_refs(public.quotation_type, text, uuid[]) to authenticated;
-- Dokumen yang merujuk RQ/SQ lewat isian tambahan (PO/MT dari SQ, RO dari RQ): nomor, status, tanggal - tanpa harga.
create or replace function public.quotation_linked_docs(p_id uuid)
returns table (doc text, id uuid, no text, status text, doc_date date)
language sql stable security definer set search_path = public as $$
  select * from (
    select 'po'::text, o.id, o.no, o.status, o.po_date from public.purchase_orders o where o.sq_id = p_id
    union all select 'ro', r.id, r.no, r.status, r.ro_date from public.repair_orders r where r.rq_id = p_id
    union all select 'mt', m.id, m.no, m.stage::text, m.mt_date from public.material_tickets m where m.sq_id = p_id
  ) x where public.can_read_doc('quotation')
  order by 5 desc
$$;
revoke all on function public.quotation_linked_docs(uuid) from public, anon;
grant execute on function public.quotation_linked_docs(uuid) to authenticated;