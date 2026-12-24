-- 0124 (Firman, 24 Des): Koreksi DO lengkap dalam satu pop-up, seperti Edit PO: semua isian AT-031 termasuk PN, Qty, UOM, tambah dan hapus item.
--   Header, Description, S/N, dan Remarks tetap memakai aturan doc_correct (pembuat DO atau MM, alasan wajib, audit trail).
--   PN, Qty, UOM, tambah / hapus item: hanya DO ke vendor (RO) yang masih Pending Approval. Sesudah Approved barangnya sudah dicatat TEMPORARY STOCK;
--   DO US Component selalu mengikuti komponennya.
-- p_items = null (item tidak berubah susunannya) atau SELURUH item DO: id (kosong = item baru), pn, qty, uom, dan untuk item baru description, sn, remarks.
create or replace function public.do_correct(p_id uuid, p jsonb, p_items jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store'); d public.delivery_orders; i public.do_items; mp public.part_numbers; x jsonb; n integer := 0;
  v_keep uuid[]; v_uom text; v_pn text; changes jsonb := '[]'::jsonb; v_text boolean;
begin
  select * into d from public.delivery_orders where id = p_id for update;
  if d.id is null then perform public._fail('DO tidak ditemukan.'); end if;
  if d.shipped_by is distinct from me.id and me.role <> 'maintenance_manager' then perform public._fail(format('Koreksi %s hanya dapat dilakukan oleh pembuat dokumen.', d.no)); end if;
  if btrim(coalesce(p_reason, '')) = '' then perform public._fail('Alasan koreksi wajib diisi.'); end if;
  if d.status = 'Rejected' then perform public._fail('DO yang ditolak tidak dapat dikoreksi.'); end if;

  v_text := coalesce(p -> 'header', '{}'::jsonb) <> '{}'::jsonb or jsonb_array_length(coalesce(p -> 'items', '[]'::jsonb)) > 0;
  if v_text then perform public.doc_correct('do', p_id, p, p_reason); end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'null' then
    if d.ro_id is null then perform public._fail('Item DO US Component mengikuti komponennya dan tidak dapat diganti.'); end if;
    if d.status <> 'Pending Approval' then perform public._fail('PN, Qty, UOM, dan jumlah item tidak dapat diubah setelah DO disetujui.'); end if;
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('DO minimal berisi satu item.'); end if;
    v_keep := array(select (e ->> 'id')::uuid from jsonb_array_elements(p_items) e where coalesce(e ->> 'id', '') <> '');
    if exists (select 1 from unnest(v_keep) k group by k having count(*) > 1)
       or exists (select 1 from unnest(v_keep) k where not exists (select 1 from public.do_items q where q.id = k and q.do_id = d.id)) then
      perform public._fail('Item tidak ditemukan pada dokumen ini.');
    end if;
    for i in select * from public.do_items where do_id = d.id and not (id = any (v_keep)) order by line_no loop
      changes := changes || jsonb_build_array(jsonb_build_object('item', i.line_no || '. ' || i.pn, 'field', 'item', 'from', i.pn || ' x ' || trim_scale(i.qty) || ' ' || i.uom, 'to', null));
      delete from public.do_items where id = i.id;
    end loop;
    update public.do_items set line_no = -line_no where do_id = d.id;   -- nomor baris disusun ulang tanpa bentrok
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; v_pn := btrim(coalesce(x ->> 'pn', ''));
      if v_pn = '' then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(v_pn) limit 1;
      v_pn := coalesce(mp.pn, v_pn);
      if coalesce(x ->> 'id', '') = '' then
        if btrim(coalesce(x ->> 'description', '')) = '' and mp.id is null then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
        insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
        values (d.id, n, mp.id, v_pn, coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
          (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', '')) returning * into i;
        changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || i.pn, 'field', 'item', 'from', null, 'to', i.pn || ' x ' || trim_scale(i.qty) || ' ' || i.uom));
        continue;
      end if;
      select * into i from public.do_items where id = (x ->> 'id')::uuid;
      v_uom := case when upper(btrim(coalesce(x ->> 'uom', ''))) = upper(i.uom) then i.uom else public._uom_pick(x ->> 'uom', mp.uom) end;
      if i.pn is distinct from v_pn then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'pn', 'from', i.pn, 'to', v_pn)); end if;
      if i.qty <> (x ->> 'qty')::numeric then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'qty', 'from', trim_scale(i.qty), 'to', trim_scale((x ->> 'qty')::numeric))); end if;
      if i.uom is distinct from v_uom then changes := changes || jsonb_build_array(jsonb_build_object('item', n || '. ' || v_pn, 'field', 'uom', 'from', i.uom, 'to', v_uom)); end if;
      update public.do_items set line_no = n, pn = v_pn, qty = (x ->> 'qty')::numeric, uom = v_uom,
        part_number_id = case when i.pn = v_pn then part_number_id else mp.id end where id = i.id;
    end loop;
  end if;

  if jsonb_array_length(changes) > 0 then
    perform public._audit('Koreksi', 'do', d.id, d.no, null, null, btrim(p_reason), jsonb_build_object('reason', btrim(p_reason), 'changes', changes));
  elsif not v_text then
    perform public._fail('Tidak ada perubahan untuk dikoreksi.');
  end if;
end $$;
revoke all on function public.do_correct(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.do_correct(uuid, jsonb, jsonb, text) to authenticated;
