-- Penomoran JO Workshop per jenis (keputusan via Firman, 18 Des 2026):
--   Civil Caplist JO.0001/DD/MM/YY · Militer Caplist/No Cap JO.M0001/DD/MM/YY · Civil No Cap JO.N0001/DD/MM/YY · Internal JO.I0001/DD/MM/YY
--   Nomor urut terpisah per jenis dan kembali ke 0001 setiap tahun (counter JOW-CS / JOW-MC / JOW-CN / JOW-INT : YYYY).
--   JO Hangar tidak berubah (JO-HR.0001/<LOKASI>/<REG>/MM/YY). Nomor JO lama tidak diubah.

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
  if v_shop = 'Hangar' and v_type not in ('HS', 'HM') then perform public._fail('Jenis JO Hangar wajib dipilih: Cap Civil atau Cap Military.'); end if;
  if v_shop = 'Hangar' and v_loc !~ '^[A-Z0-9]{3}$' then perform public._fail('Kode lokasi JO Hangar wajib 3 karakter (mis. CGK).'); end if;
  if v_shop = 'Hangar' and v_reg !~ '^[A-Z0-9-]{1,20}$' then perform public._fail('Register pesawat JO Hangar wajib diisi (mis. PK-ABC atau HR3604360).'); end if;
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
  -- Workshop: JO.<M|N|I kosong untuk Civil Caplist>0001/DD/MM/YY, counter per jenis per tahun · Hangar: JO-HR.0001/<LOKASI>/<REG>/MM/YY
  if v_shop = 'Hangar' then
    v_no := 'JO-HR.' || public._pad(public._next_no('JO-HR:' || to_char(v_date, 'YYYY')), 4) || '/' || v_loc || '/' || v_reg || '/' || to_char(v_date, 'MM/YY');
  else
    v_no := 'JO.' || case v_type when 'MC' then 'M' when 'CN' then 'N' when 'INT' then 'I' else '' end
      || public._pad(public._next_no('JOW-' || v_type || ':' || to_char(v_date, 'YYYY')), 4) || '/' || to_char(v_date, 'DD/MM/YY');
  end if;
  if btrim(coalesce(v_cust, '')) = '' then perform public._fail('Customer JO tidak dapat ditentukan.'); end if;

  insert into public.job_orders (jo_no, jo_date, ecd, quotation_id, forward_id, us_component_id, customer_id, customer_name, cust_ro, amendment,
    part_description, pn, sn, qty_text, main_work, additional_work, civ_mil, shop, wo, created_by, jo_type, rn_id, location_code, ac_reg)
  values (v_no, v_date, nullif(p ->> 'ecd', '')::date, q.id, f.id, c.id, coalesce(q.customer_id, c.customer_id, cu.id), v_cust,
    coalesce(nullif(p ->> 'cust_ro', ''), nullif(c.customer_wo, ''), q.reference, ''), coalesce(nullif(p ->> 'amendment', ''), 'NIL'),
    coalesce(c.description, it.description, btrim(p ->> 'part_description'), ''), coalesce(c.pn, it.pn, btrim(p ->> 'pn'), ''), coalesce(c.sn, btrim(p ->> 'sn'), ''),
    coalesce(nullif(p ->> 'qty_text', ''), case when c.id is not null then '1 EA' when it.id is not null then trim(to_char(it.qty, 'FM999999990.###')) || ' ' || it.uom else '' end),
    btrim(p ->> 'main_work'), coalesce(nullif(p ->> 'additional_work', ''), 'NIL'),
    case v_type when 'MC' then 'Military'::public.civ_mil when 'HM' then 'Military'::public.civ_mil when 'HS' then 'Civil'::public.civ_mil when 'CS' then 'Civil'::public.civ_mil when 'CN' then 'Civil'::public.civ_mil else coalesce(q.civ_mil, c.civ_mil, cu.category) end,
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

-- MM dapat melanjutkan nomor dari pencatatan manual per jenis JO Workshop
create or replace function public.admin_set_counter(p_key text, p_last_no integer)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); cur integer;
begin
  if p_key !~ '^(MT|PO|RO|RN-SS|RN-US|RN-RO|PL|DO|RQ|SQ|SO|PDR|JO|JO-HR|JOW-CS|JOW-MC|JOW-CN|JOW-INT):[0-9]{4}$' then perform public._fail('Kunci counter tidak valid (contoh: PO:2026).'); end if;
  select last_no into cur from public.doc_counters where key = p_key for update;
  if p_last_no < coalesce(cur, 0) then perform public._fail(format('Nomor tidak boleh mundur (saat ini %s).', cur)); end if;
  insert into public.doc_counters (key, last_no) values (p_key, p_last_no)
  on conflict (key) do update set last_no = excluded.last_no, updated_at = now();
  perform public._audit('Set Counter', 'profile', null, p_key, coalesce(cur, 0)::text, p_last_no::text);
end $$;
