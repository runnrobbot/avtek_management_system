-- 0137 (Pak Donny lewat Firman, 30 Des): Type tiap kategori, foto PN, No. RQ / SQ di RN US, revisi RN dengan persetujuan MM.
--   (1) Type per kategori: RAW MATERIAL = RAW dan CHEMICAL = CHEM (sebelumnya kosong); kategori lain tetap.
--   (2) Master PN: foto PN (photo_path); file di bucket documents, folder part_number/<id>/. Diunggah Engineering / MM.
--   (3) RN US Component: No. RQ / SQ wajib saat RN dibuat, tidak dicetak. RN lama tidak diubah.
--   (4) Koreksi RN menjadi Revisi RN: Store mengajukan isi perubahan, berlaku setelah disetujui Maintenance Manager.
--       Maintenance Manager tetap dapat mengoreksi RN langsung. Dokumen lain (RO, DO, PL, JO) tidak berubah.
-- Jalankan setelah 0136. Aman dijalankan ulang.

-- ===================================================================== (1) Type per kategori
-- Kolom turunan diganti kolom biasa yang selalu diisi trigger, supaya view stok yang memakainya tidak perlu dibuat ulang.
alter table public.part_numbers alter column type_code drop expression if exists;
create or replace function public._pn_type_code() returns trigger language plpgsql set search_path = public as $$
begin
  new.type_code := case new.category::text when 'ROTABLE' then 'ROT' when 'CONSUMABLE' then 'CON' when 'EXPENDABLE' then 'EXP'
    when 'RAW MATERIAL' then 'RAW' when 'CHEMICAL' then 'CHEM' when 'TOOLS' then 'TOOLS' end;
  return new;
end $$;
revoke all on function public._pn_type_code() from public, anon, authenticated;
drop trigger if exists part_numbers_type on public.part_numbers;
create trigger part_numbers_type before insert or update on public.part_numbers for each row execute function public._pn_type_code();
alter table public.part_numbers disable trigger user;
update public.part_numbers set type_code = case category::text when 'RAW MATERIAL' then 'RAW' else 'CHEM' end
where category::text in ('RAW MATERIAL', 'CHEMICAL') and type_code is null;
alter table public.part_numbers enable trigger user;

-- ===================================================================== (2) foto PN
alter table public.part_numbers add column if not exists photo_path text not null default '';
alter table public.part_numbers drop constraint if exists part_numbers_photo_check;
alter table public.part_numbers add constraint part_numbers_photo_check check (photo_path = '' or photo_path like 'part_number/' || id::text || '/%');

-- ===================================================================== (3) No. RQ / SQ pada RN US
alter table public.receiving_notices add column if not exists quote_ref text not null default '';

-- rn_create_inspected: dari 0134 + No. RQ / SQ wajib untuk RN US
create or replace function public.rn_create_inspected(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; x jsonb; i integer := 0; it public.rn_items; d text; v_quote text := btrim(coalesce(p ->> 'quote_ref', ''));
begin
  perform public._require('store');
  if p ->> 'source' = 'US' and v_quote = '' then perform public._fail('No. RQ / SQ wajib diisi untuk RN US Component.'); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1; d := coalesce(x ->> 'decision', '');
    if d not in ('Accepted', 'Hold', 'Rejected') then perform public._fail(format('Baris %s: pilih hasil inspeksi Accept, Hold, atau Reject.', i)); end if;
    if coalesce(p ->> 'source', '') <> 'US' and d <> 'Accepted' and btrim(coalesce(x ->> 'inspection_note', '')) = '' then perform public._fail(format('Baris %s: catatan wajib untuk Hold / Reject.', i)); end if;
  end loop;
  v_id := public.rn_create(p, p_items);
  if v_quote <> '' then update public.receiving_notices set quote_ref = v_quote where id = v_id; end if;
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
end $$;

-- ===================================================================== (4) revisi RN
create table if not exists public.rn_revisions (
  id uuid primary key default gen_random_uuid(),
  rn_id uuid not null references public.receiving_notices (id),
  payload jsonb not null,
  changes jsonb not null default '[]'::jsonb,
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  requested_by uuid not null references public.profiles (id),
  requested_by_name text not null default '',
  requested_at timestamptz not null default now(),
  decided_by_name text not null default '',
  decided_at timestamptz,
  decision_note text not null default ''
);
create unique index if not exists rn_revisions_pending_uq on public.rn_revisions (rn_id) where status = 'Pending';
create index if not exists rn_revisions_rn_idx on public.rn_revisions (rn_id, requested_at desc);
alter table public.rn_revisions enable row level security;
revoke all on public.rn_revisions from public, anon, authenticated;
grant select on public.rn_revisions to authenticated;
drop policy if exists rn_revisions_read on public.rn_revisions;
create policy rn_revisions_read on public.rn_revisions for select to authenticated using (public.can_read_doc('rn'));

-- _doc_correct: isi doc_correct dari 0096 dan 0122 + No. RQ / SQ. Fungsi internal; pintu masuknya doc_correct dan revisi RN.
create or replace function public._doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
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
      v_cols := array['supplier', 'quote_ref', 'your_ref', 'your_ref_date', 'our_ref', 'our_ref_date', 'missing_items', 'docs_received', 'nonconformity', 'suggestion', 'others_note'];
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
      if btrim(coalesce(h ->> 'quote_ref', '')) = '' and exists (select 1 from public.receiving_notices where id = p_id and source = 'US') then
        perform public._fail('No. RQ / SQ wajib diisi untuk RN US Component.');
      end if;
      h := jsonb_set(h, '{quote_ref}', to_jsonb(btrim(coalesce(h ->> 'quote_ref', ''))));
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
end $$;
revoke all on function public._doc_correct(text, uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.doc_correct(p_doc text, p_id uuid, p jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_doc = 'rn' and public.my_role() is distinct from 'maintenance_manager' then
    perform public._fail('Perubahan RN harus diajukan sebagai revisi dan disetujui Maintenance Manager.');
  end if;
  perform public._doc_correct(p_doc, p_id, p, p_reason);
end $$;
revoke all on function public.doc_correct(text, uuid, jsonb, text) from public, anon;
grant execute on function public.doc_correct(text, uuid, jsonb, text) to authenticated;

-- Pengajuan: isi dicoba dulu lalu dibatalkan, sehingga kesalahan isian langsung tampil ke Store dan daftar perubahan sama dengan hasil akhirnya.
create or replace function public.rn_revision_request(p_id uuid, p jsonb, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); r public.receiving_notices; v_changes jsonb; v_id uuid;
begin
  select * into r from public.receiving_notices where id = p_id for update;
  if r.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if r.received_by is distinct from me.id and me.role <> 'maintenance_manager' then perform public._fail('Revisi RN hanya dapat diajukan oleh pembuat RN.'); end if;
  if exists (select 1 from public.rn_revisions where rn_id = r.id and status = 'Pending') then
    perform public._fail('RN ini masih memiliki revisi yang menunggu persetujuan Maintenance Manager.');
  end if;
  begin
    perform public._doc_correct('rn', r.id, p, p_reason);
    select details -> 'changes' into v_changes from public.audit_log where doc_type = 'rn' and doc_id = r.id and action = 'Koreksi' order by id desc limit 1;
    raise exception 'batal' using errcode = 'RNREV';
  exception when sqlstate 'RNREV' then null;
  end;
  insert into public.rn_revisions (rn_id, payload, changes, reason, requested_by, requested_by_name)
  values (r.id, p, coalesce(v_changes, '[]'::jsonb), btrim(p_reason), me.id, public._uname(me)) returning id into v_id;
  perform public._audit('Ajukan Revisi', 'rn', r.id, r.no, null, 'Pending', btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', v_changes));
  return v_id;
end $$;

create or replace function public.rn_revision_decide(p_id uuid, p_decision text, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); v public.rn_revisions; r public.receiving_notices; v_note text := btrim(coalesce(p_note, ''));
begin
  if p_decision is null or p_decision not in ('Approved', 'Rejected') then perform public._fail('Keputusan tidak valid.'); end if;
  select * into v from public.rn_revisions where id = p_id for update;
  if v.id is null then perform public._fail('Revisi RN tidak ditemukan.'); end if;
  if v.status <> 'Pending' then perform public._fail(format('Revisi RN sudah %s.', v.status)); end if;
  if p_decision = 'Rejected' and v_note = '' then perform public._fail('Alasan penolakan wajib diisi.'); end if;
  select * into r from public.receiving_notices where id = v.rn_id;
  if p_decision = 'Approved' then
    perform public._doc_correct('rn', v.rn_id, v.payload, v.reason || ' (diajukan ' || v.requested_by_name || ', disetujui ' || public._uname(me) || ')');
    -- PN baru di Missing Item tetap tercatat atas nama pengaju revisi
    update public.pn_requests set requested_by = v.requested_by, requested_by_name = v.requested_by_name
    where rn_id = v.rn_id and source = 'rn' and requested_by = me.id and requested_at = now();
  end if;
  update public.rn_revisions set status = p_decision, decided_by_name = public._uname(me), decided_at = now(), decision_note = v_note where id = v.id;
  perform public._audit(case when p_decision = 'Approved' then 'Setujui Revisi' else 'Tolak Revisi' end, 'rn', r.id, r.no, 'Pending', p_decision, nullif(v_note, ''), jsonb_build_object('revision', v.id));
end $$;

create or replace function public.rn_revision_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); v public.rn_revisions; r public.receiving_notices;
begin
  select * into v from public.rn_revisions where id = p_id for update;
  if v.id is null then perform public._fail('Revisi RN tidak ditemukan.'); end if;
  if v.requested_by <> me.id then perform public._fail('Hanya pengaju yang dapat membatalkan revisi.'); end if;
  if v.status <> 'Pending' then perform public._fail(format('Revisi RN sudah %s.', v.status)); end if;
  update public.rn_revisions set status = 'Cancelled', decided_at = now() where id = v.id;
  select * into r from public.receiving_notices where id = v.rn_id;
  perform public._audit('Batal Revisi', 'rn', r.id, r.no, 'Pending', 'Cancelled');
end $$;
revoke all on function public.rn_revision_request(uuid, jsonb, text), public.rn_revision_decide(uuid, text, text), public.rn_revision_cancel(uuid) from public, anon;
grant execute on function public.rn_revision_request(uuid, jsonb, text), public.rn_revision_decide(uuid, text, text), public.rn_revision_cancel(uuid) to authenticated;
