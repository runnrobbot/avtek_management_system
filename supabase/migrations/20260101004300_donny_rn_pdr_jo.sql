-- 0043: Revisi Pak Donny (RN, PDR, JO Workshop & Hangar).
--  RN  : tanda tangan digital per pengguna (Received by = pengguna yang login), kolom Others (tidak dicetak).
--  PDR : sumber hanya RN atau JO; data terisi otomatis dan tetap dapat diubah, termasuk Part Number.
--  JO  : penomoran Workshop JO.0001/MM/YY (tanpa kode jenis), Hangar JO-HR.0001/<LOKASI>/<REG>/MM/YY (Caplist / No Caplist);
--        jalur Workshop/Hangar dipilih di form; ECD opsional dan dapat diubah, termasuk tanggal selesai aktual saat JO ditutup.

-- ---------- Tanda tangan digital per pengguna
alter table public.profiles add column if not exists signature text;
create or replace function public.profile_set_signature(p_signature text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then perform public._fail('Belum login.'); end if;
  if p_signature is not null and p_signature !~ '^data:image/(png|jpeg|svg\+xml);base64,' then perform public._fail('Format tanda tangan tidak valid.'); end if;
  update public.profiles set signature = p_signature where id = auth.uid();
end $$;
revoke all on function public.profile_set_signature(text) from public, anon;
grant execute on function public.profile_set_signature(text) to authenticated;

-- ---------- RN: tanda tangan penerima (salinan saat RN dibuat) & Others (tidak dicetak)
alter table public.receiving_notices add column if not exists received_by_signature text;
alter table public.receiving_notices add column if not exists others_note text not null default '';
create or replace function public._rn_stamp_signature() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.received_by_signature is null then select signature into new.received_by_signature from public.profiles where id = new.received_by; end if;
  return new;
end $$;
drop trigger if exists rn_stamp_signature on public.receiving_notices;
create trigger rn_stamp_signature before insert on public.receiving_notices for each row execute function public._rn_stamp_signature();

create or replace function public.rn_set_extra(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); r public.receiving_notices;
begin
  select * into r from public.receiving_notices where id = p_id for update;
  if r.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if p ? 'others_note' then
    update public.receiving_notices set others_note = btrim(coalesce(p ->> 'others_note', '')) where id = r.id;
    perform public._audit('Update', 'rn', r.id, r.no, null, null, 'Others', jsonb_build_object('others_note', p ->> 'others_note'));
  end if;
end $$;
revoke all on function public.rn_set_extra(uuid, jsonb) from public, anon;
grant execute on function public.rn_set_extra(uuid, jsonb) to authenticated;

-- ---------- PDR: sumber RN atau JO, PN dapat diubah
create or replace function public.pdr_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  d public.pdrs; ri public.rn_items; rn public.receiving_notices; mp public.part_numbers; j public.job_orders; o public.purchase_orders;
  v_id uuid; v_no text; v_pn text; v_pn_id uuid; v_name text; v_jo text; v_po_id uuid;
  rec numeric := nullif(btrim(coalesce(p ->> 'total_received', '')), '')::numeric;
  rej numeric := nullif(btrim(coalesce(p ->> 'total_rejected', '')), '')::numeric;
begin
  if p_id is not null then
    select * into d from public.pdrs where id = p_id for update;
    if d.id is null then perform public._fail('PDR tidak ditemukan.'); end if;
    if d.status <> 'Open' then perform public._fail(format('PDR %s berstatus %s dan tidak dapat diubah.', d.no, d.status)); end if;
    if d.qa_date is not null then perform public._fail('PDR sudah ditandatangani Quality & Safety (blok 24) dan tidak dapat diubah.'); end if;
  end if;
  if btrim(coalesce(p ->> 'description', '')) = '' then perform public._fail('(14) Description of Discrepancy wajib diisi.'); end if;
  if rec is not null and rej is not null and rej > rec then perform public._fail('(11) Total Rejected tidak boleh melebihi (10) Total Received.'); end if;

  -- Sumber PDR: Receiving Notice (temuan di store) atau Job Order (temuan saat produksi).
  if coalesce(p ->> 'jo_id', '') <> '' then
    select * into j from public.job_orders where id = (p ->> 'jo_id')::uuid;
    if j.id is null then perform public._fail('(1) Job Order tidak ditemukan.'); end if;
    v_jo := j.jo_no;
  else v_jo := btrim(coalesce(p ->> 'jo_no', ''));
  end if;
  -- Part Number: dari item RN, dari JO, (PDR lama) dari Master Part Number atau NPN.
  if coalesce(p ->> 'rn_item_id', '') <> '' then
    select * into ri from public.rn_items where id = (p ->> 'rn_item_id')::uuid;
    if ri.id is null then perform public._fail('Item Receiving Notice tidak ditemukan.'); end if;
    select * into rn from public.receiving_notices where id = ri.rn_id;
    v_pn := ri.pn; v_pn_id := ri.part_number_id; v_name := ri.description; v_po_id := rn.po_id;
  elsif coalesce(p ->> 'part_number_id', '') <> '' then
    select * into mp from public.part_numbers where id = (p ->> 'part_number_id')::uuid;
    if mp.id is null then perform public._fail('(4) Part Number tidak ditemukan di Master Part Number.'); end if;
    v_pn := mp.pn; v_pn_id := mp.id; v_name := mp.description;
  elsif coalesce((p ->> 'npn')::boolean, false) then
    v_pn := 'NPN'; v_pn_id := null;
  elsif j.id is not null then
    -- PN dari item RN komponen JO; bila tidak ada, dicocokkan ke Master PN lewat teks PN JO
    select r.part_number_id into v_pn_id from public.us_components c join public.rn_items r on r.id = c.rn_item_id where c.id = j.us_component_id;
    if v_pn_id is null then select id into v_pn_id from public.part_numbers where upper(btrim(pn)) = upper(btrim(j.pn)) limit 1; end if;
    v_pn := coalesce(nullif(btrim(j.pn), ''), 'NPN'); v_name := j.part_description;
  else
    perform public._fail('Pilih sumber PDR: item Receiving Notice atau Job Order.');
  end if;
  -- (4) Part Number tetap dapat diubah di form; tautan Master PN mengikuti PN yang diisi
  if nullif(btrim(p ->> 'pn'), '') is not null and upper(btrim(p ->> 'pn')) <> upper(coalesce(v_pn, '')) then
    v_pn := upper(btrim(p ->> 'pn'));
    select id into v_pn_id from public.part_numbers where upper(btrim(pn)) = v_pn limit 1;
  end if;
  v_name := coalesce(nullif(btrim(p ->> 'part_name'), ''), v_name);
  if coalesce(btrim(v_name), '') = '' then perform public._fail('(3) Part Name wajib diisi.'); end if;

  if v_po_id is null and coalesce(p ->> 'po_id', '') <> '' then v_po_id := (p ->> 'po_id')::uuid; end if;
  if v_po_id is not null then select * into o from public.purchase_orders where id = v_po_id; end if;

  if p_id is null then
    v_no := 'PDR.' || public._pad(public._next_no('PDR:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
    insert into public.pdrs (no, part_name, pn, description, created_by) values (v_no, v_name, v_pn, btrim(p ->> 'description'), me.id) returning * into d;
  end if;
  update public.pdrs set
    pdr_date = coalesce((p ->> 'pdr_date')::date, pdr_date),
    rn_id = ri.rn_id, rn_item_id = ri.id, po_id = o.id, jo_id = j.id,
    us_component_id = coalesce(nullif(p ->> 'us_component_id', '')::uuid, (select c.id from public.us_components c where c.rn_item_id = ri.id), j.us_component_id),
    part_number_id = v_pn_id,
    jo_no = coalesce(v_jo, ''), wo_no = btrim(coalesce(p ->> 'wo_no', '')),
    part_name = btrim(v_name), pn = v_pn, sn = btrim(coalesce(p ->> 'sn', '')),
    part_req_no = btrim(coalesce(p ->> 'part_req_no', '')), supplier = btrim(coalesce(p ->> 'supplier', '')),
    buyer_code = btrim(coalesce(p ->> 'buyer_code', '')), po_no = coalesce(nullif(btrim(p ->> 'po_no'), ''), o.no, ''),
    total_received = rec, total_rejected = rej,
    inspection_stamp = btrim(coalesce(p ->> 'inspection_stamp', '')), area = btrim(coalesce(p ->> 'area', '')),
    description = btrim(p ->> 'description'),
    rec_retest = coalesce((p ->> 'rec_retest')::boolean, false), rec_rts = coalesce((p ->> 'rec_rts')::boolean, false),
    rec_scrap = coalesce((p ->> 'rec_scrap')::boolean, false), rec_cust_disp = coalesce((p ->> 'rec_cust_disp')::boolean, false),
    rec_completed = coalesce((p ->> 'rec_completed')::boolean, false), routing_to = btrim(coalesce(p ->> 'routing_to', '')),
    test_result = coalesce(p ->> 'test_result', ''), disposition = coalesce(p ->> 'disposition', ''), corrective_action = coalesce(p ->> 'corrective_action', ''),
    updated_by = me.id, updated_at = now()
  where id = d.id;
  perform public._audit(case when p_id is null then 'Create' else 'Update' end, 'pdr', d.id, d.no, case when p_id is null then null else 'Open' end, 'Open',
    coalesce(nullif(v_pn, ''), v_name), jsonb_build_object('rn_item', ri.id));
  return d.id;
exception when unique_violation then
  perform public._fail('Item Receiving Notice ini sudah memiliki PDR aktif.');
end $$;

-- ---------- JO: kolom & jenis Hangar, ECD opsional
alter table public.job_orders alter column ecd drop not null;
alter table public.job_orders add column if not exists location_code text not null default '';
alter table public.job_orders drop constraint if exists job_orders_jo_type_check;
alter table public.job_orders add constraint job_orders_jo_type_check check (jo_type in ('CS', 'MC', 'CN', 'INT', 'HC', 'HN'));
create or replace function public._jo_type_label(t text) returns text language sql immutable as $$
  select case t when 'CS' then 'JO.Civil Caplist' when 'MC' then 'JO.Militer Caplist/No Cap' when 'CN' then 'JO.Civil No Cap' when 'INT' then 'JO.Int'
    when 'HC' then 'JO Hangar Caplist' when 'HN' then 'JO Hangar No Caplist' end
$$;

create or replace function public.jo_create(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('ppic_workshop', 'ppic_hangar');
  q public.quotations; f public.quotation_forwards; c public.us_components; it public.quotation_items; cu public.customers; rn public.receiving_notices;
  v_id uuid; v_no text; v_cust text; v_type text := upper(btrim(coalesce(p ->> 'jo_type', ''))); v_date date := coalesce(nullif(p ->> 'jo_date', '')::date, current_date);
  -- Jalur dipilih di form JO (hanya di sistem, tidak dicetak); bawaan mengikuti role
  v_shop text := coalesce(nullif(btrim(p ->> 'shop'), ''), case me.role when 'ppic_hangar' then 'Hangar' else 'Workshop' end);
  v_loc text := upper(btrim(coalesce(p ->> 'location_code', ''))); v_reg text := upper(btrim(coalesce(p ->> 'ac_reg', '')));
begin
  if v_shop not in ('Workshop', 'Hangar') then perform public._fail('Jalur JO wajib Workshop atau Hangar.'); end if;
  if v_shop = 'Workshop' and v_type not in ('CS', 'MC', 'CN', 'INT') then perform public._fail('Jenis JO wajib dipilih (Civil Caplist, Militer Caplist/No Cap, Civil No Cap, atau Internal).'); end if;
  if v_shop = 'Hangar' and v_type not in ('HC', 'HN') then perform public._fail('Jenis JO Hangar wajib dipilih: Caplist atau No Caplist.'); end if;
  if v_shop = 'Hangar' and v_loc !~ '^[A-Z0-9-]{1,12}$' then perform public._fail('Kode lokasi JO Hangar wajib diisi (huruf/angka, maks. 12).'); end if;
  if v_shop = 'Hangar' and v_reg !~ '^[A-Z0-9-]{1,12}$' then perform public._fail('Register pesawat JO Hangar wajib diisi (mis. PK-ABC).'); end if;
  if btrim(coalesce(p ->> 'main_work', '')) = '' then perform public._fail('Main work wajib diisi.'); end if;
  if cardinality(regexp_split_to_array(btrim(p ->> 'main_work'), '\s+')) > 1000 then perform public._fail('Main work maksimal 1000 kata.'); end if;
  -- ECD opsional saat JO dibuat; dapat diisi/diubah kemudian (jo_set_ecd) dan saat JO ditutup
  -- RQ opsional
  if coalesce(p ->> 'quotation_id', '') <> '' then
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null or q.type <> 'RQ' then perform public._fail('RQ yang dirujuk tidak ditemukan.'); end if;
    if q.status in ('Rejected', 'Cancelled') then perform public._fail(format('RQ %s berstatus %s.', q.no, q.status)); end if;
    select * into f from public.quotation_forwards where quotation_id = q.id and status in ('Pending', 'Accepted') order by forwarded_at desc limit 1 for update;
    if f.id is not null and f.target_role <> me.role then perform public._fail('RQ ini diteruskan ke PPIC jalur lain.'); end if;
    select * into it from public.quotation_items where quotation_id = q.id order by line_no limit 1;
  end if;
  if coalesce(p ->> 'us_component_id', '') <> '' then
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('US Component tidak ditemukan.'); end if;
    if c.jo_id is not null then perform public._fail('Komponen sudah memiliki JO.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  end if;
  -- RN referensi: dari komponen, atau dipilih langsung (RN US saat pesawat/komponen masuk). Wajib untuk JO Hangar.
  select * into rn from public.receiving_notices where id = coalesce(c.rn_id, nullif(p ->> 'rn_id', '')::uuid);
  if coalesce(p ->> 'rn_id', '') <> '' and rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if rn.id is not null and rn.source <> 'US' then perform public._fail(format('RN %s bukan penerimaan barang customer (US).', rn.no)); end if;
  -- JO hanya setelah inspeksi Store / Material Inspector: item RN (komponen) harus Accepted. RN US lama (N/A) tetap berlaku.
  if c.id is not null and not exists (select 1 from public.rn_items where id = c.rn_item_id and inspection_status in ('Accepted', 'N/A')) then
    perform public._fail(format('Komponen %s belum lolos inspeksi penerimaan Store (item RN harus Accepted).', c.pn));
  end if;
  if c.id is null and rn.id is not null and not exists (select 1 from public.rn_items where rn_id = rn.id and inspection_status in ('Accepted', 'N/A')) then
    perform public._fail(format('RN %s belum lolos inspeksi penerimaan Store (minimal satu item Accepted).', rn.no));
  end if;
  -- JO Workshop juga wajib RN (dikonfirmasi), kecuali JO Internal yang tidak berasal dari barang customer.
  -- semua jenis JO, termasuk JO Internal (INT), wajib merujuk RN (dikonfirmasi)
  if rn.id is null then perform public._fail('JO wajib merujuk RN (RN US saat barang/pesawat customer diterima).'); end if;
  if q.id is null and c.id is null and rn.customer_id is not null then select * into cu from public.customers where id = rn.customer_id; end if;
  -- customer: RQ → US Component → pilihan langsung dari Master Customer
  if q.id is null and c.id is null and cu.id is null then
    select * into cu from public.customers where id = nullif(p ->> 'customer_id', '')::uuid;
    if cu.id is null then perform public._fail('Customer wajib dipilih dari Master Customer bila JO tanpa RQ dan tanpa US Component.'); end if;
    if not cu.active then perform public._fail(format('Customer %s berstatus Deactive.', cu.name)); end if;
  end if;
  v_cust := coalesce(q.customer_snapshot ->> 'name', c.customer_name, cu.name);
  -- Workshop: JO.0001/MM/YY (satu counter untuk semua jenis) · Hangar: JO-HR.0001/<LOKASI>/<REG>/MM/YY
  if v_shop = 'Hangar' then
    v_no := 'JO-HR.' || public._pad(public._next_no('JO-HR:' || to_char(v_date, 'YYYY')), 4) || '/' || v_loc || '/' || v_reg || '/' || to_char(v_date, 'MM/YY');
  else
    v_no := 'JO.' || public._pad(public._next_no('JO:' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'MM/YY');
  end if;
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id, location_code, ac_reg)
  values (v_no, v_date, nullif(p ->> 'ecd', '')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(q.civ_mil, c.civ_mil, cu.category) end,
    v_shop::public.shop_line, coalesce(p ->> 'wo', ''), me.id, v_type, rn.id, case when v_shop = 'Hangar' then v_loc else '' end, v_reg)
  returning id into v_id;
  if f.id is not null and f.status = 'Pending' then
    update public.quotation_forwards set status = 'Accepted', responded_by = me.id, responded_at = now(), response_note = 'JO ' || v_no where id = f.id;
  end if;
  if c.id is not null then
    update public.us_components set jo_id = v_id, quotation_id = coalesce(q.id, quotation_id), scope = coalesce(nullif(scope, ''), btrim(p ->> 'main_work')),
      status = case when status in ('At Store', 'At Workshop') then 'WIP'::public.us_status else status end,
      stage_note = 'JO ' || v_no || ' diterbitkan', updated_at = now()
    where id = c.id;
  end if;
  perform public._audit('Create', 'jo', v_id, v_no, null, 'Open', coalesce(q.no, 'Tanpa RQ'), jsonb_build_object('us_component', c.id, 'type', public._jo_type_label(v_type), 'rn', rn.no));
  return v_id;
end $$;

-- ECD dapat diubah langsung (termasuk setelah JO ditutup, untuk tanggal selesai aktual)
create or replace function public.jo_set_ecd(p_id uuid, p_ecd date)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  update public.job_orders set ecd = p_ecd where id = j.id;
  perform public._audit('Update', 'jo', j.id, j.jo_no, null, null, 'ECD', jsonb_build_object('from', j.ecd, 'to', p_ecd));
end $$;
revoke all on function public.jo_set_ecd(uuid, date) from public, anon;
grant execute on function public.jo_set_ecd(uuid, date) to authenticated;

-- Tutup JO dengan tanggal selesai aktual (mengisi ECD)
drop function if exists public.jo_close(uuid, text);
create or replace function public.jo_close(p_id uuid, p_note text default '', p_date date default null)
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
  update public.job_orders set status = 'Closed', ecd = coalesce(p_date, ecd) where id = j.id;
  perform public._audit('Close', 'jo', j.id, j.jo_no, 'Open', 'Closed', null, jsonb_build_object('note', p_note, 'by_role', me.role, 'actual_close', p_date));
end $$;
revoke all on function public.jo_close(uuid, text, date) from public, anon;
grant execute on function public.jo_close(uuid, text, date) to authenticated;

-- Counter yang dapat dilanjutkan Maintenance Manager: JO Workshop (JO) dan JO Hangar (JO-HR) menggantikan counter per jenis
create or replace function public.admin_set_counter(p_key text, p_last_no integer)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|RN-RO|PL|DO|RQ|SQ|SO|PDR|JO|JO-HR):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $$;
