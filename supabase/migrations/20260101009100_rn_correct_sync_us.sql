-- 0091 (Firman, 18 Des): Koreksi RN US ikut memperbarui US Component, sehingga form JO (yang mengambil data dari komponen)
-- memakai hasil koreksi terbaru. Sebelumnya koreksi hanya mengubah item RN + lot stok; komponen tetap berisi data lama.
--   * Item RN: Description, S/N, Location, Location Rack → us_components (komponen dari item tersebut).
--   * Header RN: Your Ref → us_components.customer_wo, hanya bila WO customer belum diubah PPIC (masih sama dengan Your Ref lama).
--   * JO yang sudah terbit tidak diubah (dokumen tersendiri; dikoreksi lewat Koreksi JO).
-- Sinkronisasi sekali untuk RN yang sudah dikoreksi sebelum perbaikan ini (S/N dan Description hanya berasal dari RN).
-- doc_correct disalin dari 20260101008600.

create or replace function public.doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality');
  v_tbl text; v_itbl text; v_fk text; v_owner_col text; v_no_col text; v_cols text[]; v_icols text[];
  v_owner uuid; v_no text; h jsonb := coalesce(p -> 'header', '{}'::jsonb); k text; ks text[]; v_before jsonb; v_after jsonb;
  x jsonb; changes jsonb := '[]'::jsonb; v_item_label text; m jsonb; mp public.part_numbers; v_miss jsonb := '[]'::jsonb; n integer := 0;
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

  -- RN: Supplier wajib; (10) Document Received = po/dn/tag/other; (9) Missing Item = PN dari Master + Qty, maks. 6 (sama dengan rn_create)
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
      for m in select * from jsonb_array_elements(h -> 'missing_items') loop
        n := n + 1; mp := null;
        if coalesce(m ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (m ->> 'part_number_id')::uuid; end if;
        if mp.id is null and btrim(coalesce(m ->> 'pn', '')) <> '' then
          select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(m ->> 'pn')) limit 1;
        end if;
        if mp.id is null then perform public._fail(format('Missing item %s: Part Number %s belum terdaftar di Master Part Number.', n, coalesce(nullif(btrim(m ->> 'pn'), ''), '-'))); end if;
        v_miss := v_miss || jsonb_build_object('part_number_id', mp.id, 'qty', m ->> 'qty');
      end loop;
      h := jsonb_set(h, '{missing_items}', public._rn_missing(v_miss));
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
    -- RN US: WO customer komponen mengikuti Your Ref baru, kecuali sudah diubah PPIC (Review)
    if p_doc = 'rn' and 'your_ref' = any (ks) and (v_before -> 'your_ref') is distinct from (v_after -> 'your_ref') then
      update public.us_components set customer_wo = coalesce(v_after ->> 'your_ref', ''), updated_at = now()
      where rn_id = p_id and customer_wo is not distinct from coalesce(v_before ->> 'your_ref', '');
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
    end if;
  end loop;

  if jsonb_array_length(changes) = 0 then perform public._fail('Tidak ada perubahan untuk dikoreksi.'); end if;
  if p_doc = 'rn' then update public.receiving_notices set corrected_at = now() where id = p_id; end if;
  perform public._audit('Koreksi', p_doc, p_id, v_no, null, null, btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', changes));
end $$;
revoke all on function public.doc_correct(text, uuid, jsonb, text) from public, anon;
grant execute on function public.doc_correct(text, uuid, jsonb, text) to authenticated;

update public.us_components c set sn = i.sn, description = i.description, updated_at = now()
from public.rn_items i
where i.id = c.rn_item_id and (c.sn is distinct from i.sn or c.description is distinct from i.description);
