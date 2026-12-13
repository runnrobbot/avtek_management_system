-- Tindak lanjut jawaban Pak Donny (12 Desember 2026).
-- (1) Item 8: kondisi lot (New, OH, AR, Rep, U/S, dst.) hanya status barang terkait harga; semua kondisi menambah stok dan boleh
--     dikeluarkan (Pick List / DO). Pembatasan lot U/S/AR dari 20260101006200 dicabut. BER / Scrap / RAI cukup catatan produksi.
-- (2) Item 5: barang milik AVTEK yang diservis ke vendor ikut alur stok: DO ke vendor (referensi RO tanpa US Component) mengurangi stok,
--     RN RO Accepted mengembalikannya ke stok (maks. sebanyak yang keluar lewat DO untuk RO tersebut). Barang yang belum tercatat
--     di stok dimasukkan dulu lewat Saldo Awal (referensi MT). Komponen customer (RO dari US Component) tetap di luar stok.
-- (3) Item 7: MT jenis RO tidak Closed sebelum barang kembali dan diterima lewat RN RO (Accepted). MT yang sudah Closed padahal
--     barang RO belum kembali dibuka lagi (Approved). Penutupan manual MT juga ditolak selama item RO belum kembali.
-- (4) Item 13: RN dibuat sekaligus dengan hasil inspeksi per item (Accept / Hold / Reject) dalam satu transaksi: rn_create_inspected.
-- (5) Item 14 & 20: revisi RQ/SQ memakai nomor yang sama dengan akhiran R1, R2, ...; isi sebelum revisi disimpan sebagai arsip
--     (quotation_revisions) dan tetap dapat dilihat/dicetak. Narasi penutup (closing) di bawah Standard Conditions.
--     RQ/SQ Approved dapat dibatalkan (customer batal) atau ditandai Selesai sehingga tidak di-follow up lagi.
-- (6) Item 15: DO dapat dikaitkan (opsional) ke RQ/SQ yang Approved; DO pertama menandai RQ/SQ tersebut Selesai (terkirim).

-- ================================================================== (1) kondisi lot tidak membatasi stok
drop view if exists public.v_stock_summary;
create view public.v_stock_summary with (security_invoker = true) as
select p.id as part_number_id, p.pn, p.description, p.alt_pn, p.uom, p.category, p.type_code,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and (l.expiry_date is null or l.expiry_date >= current_date)), 0) as qty_available,
  coalesce(sum(l.qty) filter (where l.status = 'Available' and l.expiry_date < current_date), 0) as qty_expired,
  coalesce(sum(l.qty) filter (where l.status = 'Hold'), 0) as qty_hold,
  count(l.id) filter (where l.qty > 0) as lot_count
from public.part_numbers p
left join public.stock_lots l on l.part_number_id = p.id
group by p.id;
revoke all on public.v_stock_summary from anon, public;
grant select on public.v_stock_summary to authenticated;

create or replace function public.stock_available(p_pn uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0) from public.stock_lots
  where part_number_id = p_pn and status = 'Available' and (expiry_date is null or expiry_date >= current_date)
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

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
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
    -- FEFO: expiry terdekat lebih dulu; lot dikunci agar tidak terjadi stok negatif akibat proses bersamaan.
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

drop function if exists public._cond_serviceable(text);

-- ================================================================== (3) MT RO: Closed setelah barang kembali (RN RO)
create or replace function public._mt_ro_auto(p_mt uuid) returns void language plpgsql security definer set search_path = public as $$
declare t public.material_tickets;
begin
  select * into t from public.material_tickets where id = p_mt;
  if t.id is null or t.mt_kind <> 'RO' then return; end if;
  -- terbit / PN baru sudah didaftarkan → Approved otomatis
  if t.stage in ('Submitted', 'Pending Approval') and not t.edit_open and t.approved_at is null
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and i.pn_status <> 'OK') then
    update public.mt_items set qty_available = 0 where mt_id = t.id and qty_available is null;
    update public.material_tickets set stage = 'Approved', approved_at = now(), approved_by_name = 'Otomatis (MT RO)', updated_at = now() where id = t.id;
    perform public._audit('Approve', 'mt', t.id, t.no, t.stage::text, 'Approved', 'Otomatis: MT jenis RO tanpa stock check & approval MM');
  -- seluruh item sudah dibuatkan RO DAN sudah kembali dari vendor (RN RO Accepted) → Closed otomatis
  elsif t.stage = 'Approved' and not t.edit_open and exists (select 1 from public.mt_items i where i.mt_id = t.id)
     and not exists (select 1 from public.mt_items i where i.mt_id = t.id and (i.qty_ordered < i.qty_request or i.qty_received < i.qty_request)) then
    update public.material_tickets set stage = 'Closed', updated_at = now() where id = t.id;
    perform public._audit('Close', 'mt', t.id, t.no, 'Approved', 'Closed', 'Otomatis: seluruh item sudah kembali dari vendor (RN RO)');
  end if;
end $$;
revoke all on function public._mt_ro_auto(uuid) from public, anon, authenticated;

drop trigger if exists mt_ro_skip_check on public.mt_items;
create constraint trigger mt_ro_skip_check after insert or update of pn_status, qty_ordered, qty_request, qty_received on public.mt_items
  deferrable initially deferred for each row execute function public._mt_ro_skip_check();

create or replace function public.mt_close(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store', 'maintenance_manager'); m public.material_tickets;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Approved' then perform public._fail('Hanya MT Approved yang dapat ditutup.'); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan penutupan wajib diisi.'); end if;
  if exists (select 1 from public.po_items pi join public.purchase_orders po on po.id = pi.po_id
             where pi.mt_id = m.id and po.status in ('Issued', 'Partially Received') and pi.qty_received < pi.qty) then
    perform public._fail('Masih ada item PO dari MT ini yang belum diterima.');
  end if;
  if exists (select 1 from public.ro_items ri join public.repair_orders r on r.id = ri.ro_id join public.mt_items mi on mi.id = ri.mt_item_id
             where mi.mt_id = m.id and r.status in ('Issued', 'Partially Received') and ri.qty_received < ri.qty) then
    perform public._fail('Masih ada item RO dari MT ini yang belum kembali dari vendor (RN RO).');
  end if;
  update public.material_tickets set stage = 'Closed', updated_at = now() where id = m.id;
  perform public._audit('Close', 'mt', m.id, m.no, 'Approved', 'Closed', null, jsonb_build_object('note', p_note, 'by_role', me.role));
end $$;

-- data lama: qty kembali dari vendor per item MT RO, lalu buka lagi MT RO yang Closed padahal RO-nya belum kembali
update public.mt_items mi set qty_received = least(mi.qty_request, s.q)
from (select ri.mt_item_id, sum(x.qty) as q from public.rn_items x join public.ro_items ri on ri.id = x.ro_item_id
      where x.inspection_status = 'Accepted' and ri.mt_item_id is not null group by ri.mt_item_id) s
where s.mt_item_id = mi.id and mi.qty_received < least(mi.qty_request, s.q);
update public.material_tickets t set stage = 'Approved', updated_at = now()
where t.mt_kind = 'RO' and t.stage = 'Closed'
  and exists (select 1 from public.ro_items ri join public.repair_orders r on r.id = ri.ro_id join public.mt_items mi on mi.id = ri.mt_item_id
              where mi.mt_id = t.id and r.status in ('Issued', 'Partially Received') and ri.qty_received < ri.qty);

-- ================================================================== (2)(3) inspeksi RN: RO milik AVTEK kembali ke stok
create or replace function public.rn_inspect(p_item_id uuid, p_decision public.inspection_status, p_note text default '',
  p_store text default '', p_rack text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  it public.rn_items; rn public.receiving_notices; pi public.po_items; ri public.ro_items; ro public.repair_orders; mi public.mt_items;
  lot uuid; prev public.inspection_status; v_out numeric; v_in numeric;
begin
  select * into it from public.rn_items where id = p_item_id for update;
  if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
  select * into rn from public.receiving_notices where id = it.rn_id for update;
  if p_decision not in ('Accepted', 'Hold', 'Rejected') then perform public._fail('Keputusan inspeksi tidak valid.'); end if;
  prev := it.inspection_status;
  if not (prev = 'Pending' or (prev = 'Hold' and p_decision <> 'Hold')) then
    perform public._fail(format('Item %s sudah diproses (%s) — tidak dapat diinspeksi ulang.', it.pn, prev));
  end if;
  if p_decision <> 'Accepted' and btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib untuk keputusan Hold / Rejected.'); end if;
  if p_decision = 'Accepted' and rn.source <> 'US' and it.expiry_date is not null and it.expiry_date < current_date then
    perform public._fail(format('Item %s sudah kedaluwarsa (%s) dan tidak dapat diterima sebagai stok tersedia.', it.pn, it.expiry_date));
  end if;

  if rn.source = 'US' then
    -- barang/pesawat customer: hasil inspeksi Store dicatat pada US Component; TIDAK menambah stok AVTEK
    update public.us_components set
      stage_note = case p_decision when 'Accepted' then 'Lolos inspeksi penerimaan (' || rn.no || ')'
        when 'Hold' then 'Hold inspeksi penerimaan: ' || btrim(p_note) else 'Ditolak inspeksi penerimaan: ' || btrim(p_note) end,
      location = coalesce(nullif(p_store, ''), location), location_rack = coalesce(nullif(p_rack, ''), location_rack), updated_at = now()
    where rn_item_id = it.id;
  elsif rn.source = 'PO' then
    select * into pi from public.po_items where id = it.po_item_id for update;
    select id into lot from public.stock_lots where rn_item_id = it.id;        -- lot Hold dari keputusan sebelumnya
    if p_decision = 'Accepted' then
      if lot is null then
        lot := public._lot_new(it.part_number_id, 'Available', 'RN', rn.no, it.sn, it.batch_lot, it.condition, it.expiry_date, p_store, p_rack, it.id);
        perform public._lot_move(lot, 'RECEIPT', it.qty, 'Available', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, 'Accepted setelah Material Inspection');
      else
        update public.stock_lots set store_location = coalesce(nullif(p_store, ''), store_location), rack = coalesce(nullif(p_rack, ''), rack) where id = lot;
        perform public._lot_move(lot, 'HOLD_RELEASE', 0, 'Available', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, coalesce(nullif(p_note, ''), 'Hold dilepas: Accepted'));
      end if;
      update public.po_items set qty_received = qty_received + it.qty where id = pi.id;
      if pi.mt_item_id is not null then update public.mt_items set qty_received = qty_received + it.qty where id = pi.mt_item_id; end if;
    elsif p_decision = 'Hold' then
      lot := public._lot_new(it.part_number_id, 'Hold', 'RN', rn.no, it.sn, it.batch_lot, it.condition, it.expiry_date, p_store, coalesce(nullif(p_rack, ''), 'HOLD'), it.id);
      perform public._lot_move(lot, 'RECEIPT_HOLD', it.qty, 'Hold', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, p_note);
    elsif lot is not null then   -- Hold → Rejected: barang keluar dari lot Hold
      perform public._lot_move(lot, 'REJECT', -it.qty, 'Rejected', 'rn', rn.id, rn.no, it.id, null, pi.mt_id, p_note);
    end if;
    update public.purchase_orders set status = case
        when not exists (select 1 from public.po_items where po_id = pi.po_id and qty_received < qty) then 'Received'
        when exists (select 1 from public.po_items where po_id = pi.po_id and qty_received > 0) then 'Partially Received'
        else 'Issued' end
    where id = pi.po_id;
  else
    select * into ri from public.ro_items where id = it.ro_item_id for update;
    select * into ro from public.repair_orders where id = ri.ro_id;
    if p_decision = 'Accepted' then
      update public.ro_items set qty_received = qty_received + it.qty where id = ri.id;
      if ri.mt_item_id is not null then
        update public.mt_items set qty_received = least(qty_request, qty_received + it.qty) where id = ri.mt_item_id returning * into mi;
      end if;
      -- Barang milik AVTEK (RO tanpa US Component) kembali ke stok, maks. sebanyak yang keluar dari stok lewat DO untuk RO ini.
      if ro.us_component_id is null and it.part_number_id is not null then
        v_out := coalesce((select -sum(g.qty) from public.stock_ledger g join public.delivery_orders d on d.id = g.doc_id
                           where g.doc_type = 'do' and g.movement = 'DELIVERY' and d.ro_id = ro.id and g.part_number_id = it.part_number_id), 0)
               - coalesce((select sum(g.qty) from public.stock_ledger g join public.rn_items x on x.id = g.doc_line_id join public.ro_items y on y.id = x.ro_item_id
                           where g.doc_type = 'rn' and g.movement = 'RECEIPT' and y.ro_id = ro.id and g.part_number_id = it.part_number_id), 0);
        v_in := least(it.qty, greatest(v_out, 0));
        if v_in > 0 then
          lot := public._lot_new(it.part_number_id, 'Available', 'RN', rn.no, it.sn, it.batch_lot, coalesce(nullif(it.condition, ''), 'NEW'), it.expiry_date, p_store, p_rack, it.id);
          perform public._lot_move(lot, 'RECEIPT', v_in, 'Available', 'rn', rn.id, rn.no, it.id, null, mi.mt_id, 'Kembali dari vendor (' || ro.no || ')');
        end if;
      end if;
      update public.repair_orders set status = case
          when not exists (select 1 from public.ro_items where ro_id = ri.ro_id and qty_received < qty) then 'Received' else 'Partially Received' end
      where id = ri.ro_id;
      update public.us_components set status = 'WIP', stage_note = 'Kembali dari vendor (' || rn.no || ') — proses lanjutan', updated_at = now()
      where id = ro.us_component_id and status = 'At Vendor'
        and (select status from public.repair_orders where id = ri.ro_id) = 'Received';
    end if;
  end if;

  update public.rn_items set inspection_status = p_decision, inspection_note = coalesce(p_note, ''), inspected_by = me.id, inspected_at = now(),
    hold_decided = (prev = 'Hold') where id = it.id;
  perform public._rn_refresh(rn.id);
  perform public._audit('Inspection', 'rn', rn.id, rn.no, prev::text, p_decision::text, it.pn, jsonb_build_object('line', it.line_no, 'qty', it.qty, 'note', p_note));
end $$;

-- ================================================================== (4) RN + hasil inspeksi dalam satu transaksi
-- p_items sama dengan rn_create, ditambah per item: decision (Accepted / Hold / Rejected, wajib), inspection_note (wajib untuk Hold/Rejected),
-- location, location_rack (lokasi lot), dan condition (RN RO).
create or replace function public.rn_create_inspected(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; x jsonb; i integer := 0; it public.rn_items; d text;
begin
  perform public._require('store');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('RN minimal berisi satu item.'); end if;
  for x in select * from jsonb_array_elements(p_items) loop
    i := i + 1; d := coalesce(x ->> 'decision', '');
    if d not in ('Accepted', 'Hold', 'Rejected') then perform public._fail(format('Baris %s: pilih hasil inspeksi Accept, Hold, atau Reject.', i)); end if;
    if d <> 'Accepted' and btrim(coalesce(x ->> 'inspection_note', '')) = '' then perform public._fail(format('Baris %s: catatan wajib untuk Hold / Reject.', i)); end if;
  end loop;
  v_id := public.rn_create(p, p_items);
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
revoke all on function public.rn_create_inspected(jsonb, jsonb) from public, anon;
grant execute on function public.rn_create_inspected(jsonb, jsonb) to authenticated;

-- ================================================================== (5) RQ/SQ: revisi R1/R2, narasi penutup, batal & selesai
alter table public.quotations
  add column if not exists rev integer not null default 0 check (rev >= 0),
  add column if not exists closing text not null default '',
  add column if not exists closed_at timestamptz,
  add column if not exists closed_note text not null default '',
  add column if not exists closed_by_name text not null default '';

-- Arsip isi quotation sebelum direvisi (header = baris quotations, items = baris quotation_items saat itu).
create table if not exists public.quotation_revisions (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations (id) on delete cascade,
  rev integer not null,
  header jsonb not null,
  items jsonb not null default '[]'::jsonb,
  note text not null default '',
  created_by uuid references public.profiles (id),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  unique (quotation_id, rev)
);
alter table public.quotation_revisions enable row level security;
drop policy if exists quotation_revisions_read on public.quotation_revisions;
create policy quotation_revisions_read on public.quotation_revisions for select to authenticated using (public.can_read_doc('quotation'));
revoke all on public.quotation_revisions from anon, public;
grant select on public.quotation_revisions to authenticated;

create or replace function public.quotation_transition(p_id uuid, p_to public.quotation_status, p_note text default '',
  p_approval_date date default null, p_approval_ref text default '')
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations; ok boolean;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  ok := (q.status = 'Draft' and p_to in ('Submitted', 'Cancelled'))
     or (q.status = 'Submitted' and p_to in ('Draft', 'Approved', 'Rejected', 'Cancelled'))
     or (q.status = 'Rejected' and p_to = 'Draft')
     or (q.status = 'Approved' and p_to = 'Cancelled');
  if not ok then perform public._fail(format('Perubahan status %s → %s tidak diizinkan.', q.status, p_to)); end if;
  if p_to in ('Rejected', 'Cancelled', 'Draft') and btrim(coalesce(p_note, '')) = '' then
    perform public._fail('Catatan/alasan wajib diisi untuk perubahan status ini.');
  end if;
  if p_to = 'Cancelled' and q.closed_at is not null then
    perform public._fail(format('%s sudah Selesai (%s) dan tidak dapat dibatalkan.', q.no, q.closed_note));
  end if;
  if p_to = 'Approved' then
    if btrim(coalesce(p_approval_ref, '')) = '' then perform public._fail('No. WO Customer / kontrak wajib diisi saat customer menyetujui.'); end if;
    if p_approval_date is null then perform public._fail('Tanggal WO / approval customer wajib diisi.'); end if;
    if p_approval_date < q.quote_date then perform public._fail('Tanggal approval tidak boleh sebelum tanggal quotation.'); end if;
  end if;
  -- Revisi: isi yang sudah dikirim diarsipkan, nomor tetap dengan akhiran R1, R2, ...
  if p_to = 'Draft' then
    insert into public.quotation_revisions (quotation_id, rev, header, items, note, created_by, created_by_name)
    values (q.id, q.rev, to_jsonb(q),
      coalesce((select jsonb_agg(to_jsonb(i) order by i.line_no) from public.quotation_items i where i.quotation_id = q.id), '[]'::jsonb),
      btrim(p_note), me.id, public._uname(me));
  end if;
  update public.quotations set status = p_to, status_note = coalesce(p_note, ''),
    rev = case when p_to = 'Draft' then q.rev + 1 else rev end,
    customer_approval_date = case when p_to = 'Approved' then p_approval_date else customer_approval_date end,
    customer_approval_ref = case when p_to = 'Approved' then btrim(p_approval_ref) else customer_approval_ref end,
    updated_by = me.id, updated_at = now()
  where id = q.id;
  -- PN yang belum terdaftar diajukan ke Engineering setelah customer approve.
  if p_to = 'Approved' then
    insert into public.pn_requests (quotation_id, quotation_item_id, pn, description, uom, requested_by, request_note)
    select q.id, i.id, i.pn, i.description, i.uom, me.id, 'Dari ' || q.no
    from public.quotation_items i where i.quotation_id = q.id and i.part_number_id is null
    on conflict (quotation_item_id) do nothing;
  end if;
  perform public._audit(case when p_to = 'Draft' then 'Revision' else 'Status Change' end, 'quotation', q.id, q.no, q.status::text, p_to::text,
    case when p_to = 'Draft' then q.no || ' R' || (q.rev + 1) else nullif(btrim(coalesce(p_approval_ref, '')), '') end,
    jsonb_build_object('note', p_note, 'approval_date', p_approval_date));
end $$;

-- Selesai: quotation Approved yang sudah tuntas (barang/jasa terkirim) tidak di-follow up lagi. Status tetap Approved.
create or replace function public.quotation_close(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.status <> 'Approved' then perform public._fail('Hanya quotation Approved yang dapat ditandai Selesai.'); end if;
  if q.closed_at is not null then perform public._fail(format('%s sudah Selesai.', q.no)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Catatan wajib diisi.'); end if;
  update public.quotations set closed_at = now(), closed_note = btrim(p_note), closed_by_name = public._uname(me), updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Close', 'quotation', q.id, q.no, 'Approved', 'Selesai', null, jsonb_build_object('note', p_note));
end $$;

create or replace function public.quotation_reopen(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations;
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.closed_at is null then perform public._fail(format('%s belum Selesai.', q.no)); end if;
  if btrim(coalesce(p_note, '')) = '' then perform public._fail('Alasan wajib diisi.'); end if;
  update public.quotations set closed_at = null, closed_note = '', closed_by_name = '', updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Reopen', 'quotation', q.id, q.no, 'Selesai', 'Approved', null, jsonb_build_object('note', p_note));
end $$;
revoke all on function public.quotation_close(uuid, text), public.quotation_reopen(uuid, text) from public, anon;
grant execute on function public.quotation_close(uuid, text), public.quotation_reopen(uuid, text) to authenticated;

-- quotation_save (dari 20260101006000) + narasi penutup (closing)
create or replace function public.quotation_save(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('sales');
  q public.quotations; c public.customers; x jsonb; mp public.part_numbers; n integer := 0;
  v_type public.quotation_type; v_no text; v_id uuid; seq integer; v_manual text := nullif(btrim(coalesce(p ->> 'no', '')), '');
  v_date date := coalesce((p ->> 'quote_date')::date, current_date);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then perform public._fail('Quotation minimal berisi satu item.'); end if;
  select * into c from public.customers where id = (p ->> 'customer_id')::uuid;
  if c.id is null then perform public._fail('Customer wajib dipilih dari Master Customer.'); end if;
  if btrim(coalesce(p ->> 'prepared_by_name', '')) = '' then perform public._fail('Prepared By wajib diisi.'); end if;
  if btrim(coalesce(p -> 'issuer' ->> 'name', '')) = '' then perform public._fail('Nama perusahaan (PT) penerbit wajib diisi.'); end if;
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
    issuer = jsonb_build_object('name', btrim(p -> 'issuer' ->> 'name'), 'address', btrim(coalesce(p -> 'issuer' ->> 'address', '')), 'phone', btrim(coalesce(p -> 'issuer' ->> 'phone', '')), 'email', btrim(coalesce(p -> 'issuer' ->> 'email', ''))),
    conditions = coalesce(array(select jsonb_array_elements_text(p -> 'conditions')), '{}'),
    tax_rate = coalesce((p ->> 'tax_rate')::numeric, 0),
    currency = coalesce(p ->> 'currency', 'IDR'),
    work_package = case when v_type = 'RQ' then public._work_package(p -> 'work_package') else '{}'::jsonb end,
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
    insert into public.quotation_items (quotation_id, line_no, part_number_id, pn, description, qty, uom, unit_price, tat, cond, note, section)
    values (q.id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')),
      (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce((x ->> 'unit_price')::numeric, 0),
      coalesce(x ->> 'tat', ''), upper(btrim(coalesce(x ->> 'cond', ''))), btrim(coalesce(x ->> 'note', '')), btrim(coalesce(x ->> 'section', '')));
  end loop;

  perform public._audit(case when p_id is null then 'Create' else 'Update Draft' end, 'quotation', q.id, q.no,
    case when p_id is null then null else 'Draft' end, 'Draft', c.name, jsonb_build_object('items', n));
  return q.id;
end $$;

-- ================================================================== (6) DO: referensi RQ/SQ opsional; RO milik AVTEK mengurangi stok
alter table public.delivery_orders add column if not exists quotation_id uuid references public.quotations (id);
create index if not exists delivery_orders_quotation_idx on public.delivery_orders (quotation_id);

create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; r public.repair_orders; j public.job_orders; q public.quotations; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean;
begin
  -- DO ke vendor (RO): tujuan, Reff Internal, dan item dari RO bila tidak diisi
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
  end if;
  -- DO US Component ke customer: komponen harus selesai dan SVC
  if coalesce(p ->> 'us_component_id', '') <> '' then
    if r.id is not null then perform public._fail('Pilih salah satu referensi: RO atau US Component.'); end if;
    select * into c from public.us_components where id = (p ->> 'us_component_id')::uuid for update;
    if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
    if c.status <> 'Completed' then perform public._fail(format('Komponen belum selesai proses (status %s).', c.status)); end if;
    if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then 'Serviceability belum dinilai.' else format('Komponen %s tidak dapat dikirim sebagai serviceable.', c.svc) end); end if;
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;
  -- RQ/SQ (opsional): dipilih langsung, atau otomatis dari US Component yang dikerjakan untuk RQ/SQ tersebut
  if coalesce(p ->> 'quotation_id', '') <> '' then
    if r.id is not null then perform public._fail('DO ke vendor (Repair Order) tidak dikaitkan ke RQ/SQ.'); end if;
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s berstatus %s. DO hanya dapat dikaitkan ke RQ/SQ yang sudah disetujui customer (Approved).', q.no, q.status)); end if;
  elsif c.quotation_id is not null then
    select * into q from public.quotations where id = c.quotation_id and status = 'Approved';
  end if;
  -- Mengurangi stok: DO barang stok AVTEK, termasuk barang AVTEK yang dikirim ke vendor (RO tanpa US Component).
  v_out := c.id is null and (r.id is null or r.us_component_id is null);
  if r.id is not null and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
      'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
  end if;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end, nullif(c.customer_name, ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;
  if v_out and (jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0) then
    perform public._fail('DO minimal berisi satu item.');
  end if;
  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id, quotation_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to), coalesce(nullif(p ->> 'your_ref', ''), c.customer_wo, ''), coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, q.id)
  returning id into v_id;
  if jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) > 0 then
    for x in select * from jsonb_array_elements(p_items) loop
      n := n + 1; mp := null;
      if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
      if v_out and mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
        select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
      end if;
      if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
      if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
      if v_out and mp.id is null then
        if r.id is not null then
          perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO ke vendor untuk barang milik AVTEK mengurangi stok, jadi PN wajib terdaftar dan ada stoknya.', n, btrim(x ->> 'pn')));
        end if;
        perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO barang stok mengurangi stok, jadi PN wajib terdaftar dan ada stoknya. Pengiriman komponen customer / ke vendor pilih referensi US Component atau Repair Order.', n, btrim(x ->> 'pn')));
      end if;
      insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(mp.description, btrim(x ->> 'description')), coalesce(x ->> 'sn', ''),
        (x ->> 'qty')::numeric, coalesce(mp.uom, nullif(upper(btrim(x ->> 'uom')), ''), 'EA'), coalesce(x ->> 'remarks', ''))
      returning * into di;
      if v_out then
        -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
        left_q := di.qty;
        for l in select id, qty from public.stock_lots
                 where part_number_id = mp.id and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
                 order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
          exit when left_q <= 0;
          take := least(l.qty, left_q);
          perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null,
            case when r.id is not null then 'Dikirim ke vendor (' || r.no || ')' else 'Delivery Order' end);
          left_q := left_q - take;
        end loop;
        if left_q > 0 then
          if r.id is not null then
            perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
          end if;
          perform public._fail(format('Stok eligible %s tidak cukup untuk DO: dikirim %s, tersedia %s (Hold / Rejected / Expired tidak dihitung).', mp.pn, public._q(di.qty), public._q(di.qty - left_q)));
        end if;
      end if;
    end loop;
  elsif c.id is not null then
    insert into public.do_items (do_id, line_no, pn, description, sn, qty, uom, remarks) values (v_id, 1, c.pn, c.description, c.sn, 1, 'EA', '');
    n := 1;
  end if;
  if c.id is not null then
    update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
  end if;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  -- RQ/SQ terkirim → Selesai (tidak di-follow up lagi)
  if q.id is not null and q.closed_at is null then
    update public.quotations set closed_at = now(), closed_note = 'Terkirim dengan ' || v_no, closed_by_name = public._uname(me), updated_at = now() where id = q.id;
    perform public._audit('Close', 'quotation', q.id, q.no, 'Approved', 'Selesai', v_no);
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(c.pn || ' / ' || c.sn, r.no, q.no, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_component', c.id, 'quotation', q.no, 'stock_out', v_out));
  return v_id;
end $$;

-- Dokumen lanjutan di detail RQ/SQ: + DO yang merujuk quotation
create or replace function public.quotation_linked_docs(p_id uuid)
returns table (doc text, id uuid, no text, status text, doc_date date)
language sql stable security definer set search_path = public as $$
  select * from (
    select distinct l.doc, l.doc_id, l.doc_no, l.status, l.doc_date from public._project_doc_lines() l where l.quotation_id = p_id
    union all
    select 'mt', m.id, m.no, m.stage::text, m.mt_date
    from public.material_tickets m left join public.job_orders j on j.id = m.jo_id
    where m.quotation_id is distinct from p_id and (m.sq_id = p_id or j.quotation_id = p_id)
    union all
    select 'do', d.id, d.no, 'Shipped', d.do_date from public.delivery_orders d where d.quotation_id = p_id
  ) x where public.can_read_doc('quotation')
  order by 5 desc, 3 desc
$$;
