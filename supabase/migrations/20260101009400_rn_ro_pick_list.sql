-- 0094 (Firman, 19 Des): Pick List lanjutan setelah RN RO — mengenolkan stok sementara.
-- Alur barang customer yang dikirim ke vendor lewat RO: stok sementara dimasukkan (Saldo Awal) agar DO ke vendor dapat terbit
-- (DO RO mengurangi stok), lalu RN RO Accepted memasukkannya lagi ke stok. Pick List lanjutan mengeluarkan kembali barang itu
-- sehingga stok sementara kembali 0.
-- Keputusan Firman: tersedia untuk semua RN RO dan opsional (Store memilih; barang milik AVTEK cukup tidak dibuatkan Pick List);
-- hanya mengambil lot yang dimasukkan RN tersebut, qty maks. = sisa lot itu (lot lain tidak tersentuh).
-- Pick List ini tidak merujuk MT (mt_id kosong) agar tidak dihitung sebagai pengeluaran MT / SQ dan tidak memakai cadangan RQ/SQ,
-- dan tidak dapat dibuatkan Material Return.

alter table public.pick_lists alter column mt_id drop not null;
alter table public.pick_lists add column if not exists rn_id uuid references public.receiving_notices (id);
alter table public.pick_list_items alter column mt_item_id drop not null;
alter table public.pick_list_items add column if not exists rn_item_id uuid references public.rn_items (id);
create index if not exists pick_lists_rn_idx on public.pick_lists (rn_id);
do $$ begin
  alter table public.pick_lists add constraint pick_lists_ref_chk check (mt_id is not null or (rn_id is not null and kind = 'ISSUE'));
exception when duplicate_object then null; end $$;

-- Material Return tidak berlaku untuk Pick List lanjutan RN RO
create or replace function public._pl_return_not_rn() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'RETURN' and exists (select 1 from public.pick_lists where id = new.ref_issue_id and rn_id is not null) then
    perform public._fail('Pick List lanjutan RN RO (stok sementara) tidak dapat dibuatkan Material Return.');
  end if;
  return new;
end $$;
drop trigger if exists pick_lists_return_not_rn on public.pick_lists;
create trigger pick_lists_return_not_rn before insert on public.pick_lists for each row execute function public._pl_return_not_rn();

-- Sisa stok per item RN RO yang masih ada di lot hasil RN tersebut (Available).
create or replace function public.rn_temp_stock(p_rn uuid)
returns table (rn_item_id uuid, line_no integer, part_number_id uuid, pn text, description text, sn text, uom text, qty_in_stock numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_read_doc('rn') then perform public._fail('Akses ditolak.'); end if;
  return query
    select it.id, it.line_no, it.part_number_id, it.pn, it.description, it.sn, min(l.uom), coalesce(sum(l.qty), 0)
    from public.rn_items it join public.receiving_notices r on r.id = it.rn_id
    join public.stock_lots l on l.rn_item_id = it.id and l.status = 'Available' and l.qty > 0
    where r.id = p_rn and r.source = 'RO'
    group by it.id, it.line_no, it.part_number_id, it.pn, it.description, it.sn
    order by it.line_no;
end $$;

create or replace function public.pl_issue_rn(p_rn_id uuid, p jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  rn public.receiving_notices; ro public.repair_orders; it public.rn_items; x jsonb; l record; v_id uuid; v_no text; v_line uuid;
  n integer := 0; q numeric; left_q numeric; take numeric; v_avail numeric; v_uom text; v_jo uuid;
  cats text[] := coalesce(array(select jsonb_array_elements_text(p -> 'categories')), '{}');
begin
  perform set_config('avims.borrow_reason', btrim(coalesce(p ->> 'borrow_reason', '')), true);
  select * into rn from public.receiving_notices where id = p_rn_id for update;
  if rn.id is null then perform public._fail('RN tidak ditemukan.'); end if;
  if rn.source <> 'RO' then perform public._fail('Pick List lanjutan hanya untuk RN dari RO.'); end if;
  select * into ro from public.repair_orders where id = rn.ro_id;
  if btrim(coalesce(p ->> 'name', '')) = '' then perform public._fail('NAME (pengambil material) wajib diisi.'); end if;
  if exists (select 1 from unnest(cats) c where c not in ('TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART')) then perform public._fail('Kategori Pick List tidak valid.'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  if (select count(distinct e ->> 'rn_item_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then perform public._fail('Item duplikat pada Pick List.'); end if;
  -- JO dari MT RO asal (informasi cetak), bila ada
  select t.jo_id into v_jo from public.ro_items ri join public.mt_items mi on mi.id = ri.mt_item_id join public.material_tickets t on t.id = mi.mt_id
  where ri.ro_id = ro.id and t.jo_id is not null limit 1;

  v_no := 'PL.' || public._pad(public._next_no('PL:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.pick_lists (no, kind, mt_id, rn_id, jo_id, name, wo, take_at, categories, received_by_name, on_duty_name, status, note, created_by)
  values (v_no, 'ISSUE', null, rn.id, v_jo, btrim(p ->> 'name'), coalesce(p ->> 'wo', ''), coalesce(nullif(p ->> 'take_at', ''), to_char(now(), 'HH24:MI')),
    cats, btrim(p ->> 'name'), public._uname(me), 'Issued', coalesce(nullif(btrim(p ->> 'note'), ''), 'Stok sementara RO ' || coalesce(ro.no, '') || ' / ' || rn.no), me.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_lines) loop
    q := coalesce((x ->> 'qty')::numeric, 0);
    if q = 0 then continue; end if;
    n := n + 1;
    select * into it from public.rn_items where id = (x ->> 'rn_item_id')::uuid and rn_id = rn.id;
    if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
    if q < 0 then perform public._fail(format('Qty %s harus lebih dari 0.', it.pn)); end if;
    select coalesce(sum(qty), 0), min(uom) into v_avail, v_uom from public.stock_lots where rn_item_id = it.id and status = 'Available' and qty > 0;
    if q > v_avail then perform public._fail(format('Qty %s (%s) melebihi sisa stok dari %s (%s).', it.pn, public._q(q), rn.no, public._q(v_avail))); end if;
    insert into public.pick_list_items (pick_list_id, line_no, mt_item_id, rn_item_id, part_number_id, pn, description, qty, uom, remarks)
    values (v_id, n, null, it.id, it.part_number_id, it.pn, it.description, q, v_uom, coalesce(nullif(btrim(x ->> 'remarks'), ''), 'RO ' || coalesce(ro.no, '') || ' / ' || rn.no))
    returning id into v_line;
    left_q := q;
    for l in select id, qty from public.stock_lots where rn_item_id = it.id and status = 'Available' and qty > 0 order by created_at for update loop
      exit when left_q <= 0;
      take := least(l.qty, left_q);
      perform public._lot_move(l.id, 'ISSUE', -take, 'Available', 'pl', v_id, v_no, v_line, v_jo, null, 'Pick List lanjutan RN RO (stok sementara)');
      left_q := left_q - take;
    end loop;
  end loop;
  if n = 0 then perform public._fail('Minimal satu item dengan qty > 0.'); end if;
  perform public._audit('Issue', 'pl', v_id, v_no, null, 'Issued', rn.no, jsonb_build_object('items', n, 'rn', rn.no, 'ro', ro.no));
  return v_id;
end $$;

revoke all on function public.pl_issue_rn(uuid, jsonb, jsonb), public.rn_temp_stock(uuid) from public, anon;
grant execute on function public.pl_issue_rn(uuid, jsonb, jsonb), public.rn_temp_stock(uuid) to authenticated;
