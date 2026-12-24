-- 0121 (Firman, 24 Des): komponen RN US dengan PN baru ditahan sampai Engineering mendaftarkan PN-nya
-- (berlaku untuk RN yang diketik manual maupun hasil import Excel).
--   1. Job Order belum dapat diterbitkan selama PN item RN Pending / Rejected (progress & SVC memang mensyaratkan JO, jadi ikut tertahan;
--      pengembalian barang ke customer tidak dihalangi).
--      Komponen yang sudah memiliki JO sebelum migrasi ini tidak terpengaruh.
--   2. PN yang ditolak Engineering: Store mengganti PN item RN (PN Master, atau diajukan ulang sebagai PN baru).

create or replace function public._jo_pn_hold() returns trigger
language plpgsql security definer set search_path = public as $$
declare i public.rn_items;
begin
  if new.us_component_id is not null then
    select x.* into i from public.us_components c join public.rn_items x on x.id = c.rn_item_id where c.id = new.us_component_id and x.pn_status <> 'OK';
  elsif new.rn_id is not null and not exists (select 1 from public.rn_items where rn_id = new.rn_id and inspection_status in ('Accepted', 'N/A') and pn_status = 'OK') then
    select x.* into i from public.rn_items x where x.rn_id = new.rn_id and x.inspection_status in ('Accepted', 'N/A') and x.pn_status <> 'OK' order by x.line_no limit 1;
  end if;
  if i.id is not null then
    perform public._fail(case i.pn_status when 'Pending' then format('PN %s masih menunggu Engineering. Job Order dapat diterbitkan setelah PN terdaftar di Master.', i.pn)
      else format('PN %s ditolak Engineering. Store harus mengganti PN di halaman RN sebelum Job Order diterbitkan.', i.pn) end);
  end if;
  return new;
end $$;
revoke all on function public._jo_pn_hold() from public, anon, authenticated;
drop trigger if exists job_orders_pn_hold on public.job_orders;
create trigger job_orders_pn_hold before insert on public.job_orders for each row execute function public._jo_pn_hold();

-- p: {part_number_id} dari Master, atau {pn, description, uom} untuk PN baru (diajukan ulang ke Engineering).
create or replace function public.rn_item_replace_pn(p_item_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); it public.rn_items; rn public.receiving_notices; v jsonb; mp public.part_numbers; v_pn text; v_desc text; v_req uuid; v_st text;
begin
  select * into it from public.rn_items where id = p_item_id for update;
  if it.id is null then perform public._fail('Item RN tidak ditemukan.'); end if;
  if it.pn_status <> 'Rejected' then perform public._fail('PN hanya dapat diganti bila ditolak Engineering.'); end if;
  select * into rn from public.receiving_notices where id = it.rn_id;
  v := public._rn_pn_resolve(p, 'Item ' || it.line_no, rn.no, me);
  if v ? 'part_number_id' then
    select * into mp from public.part_numbers where id = (v ->> 'part_number_id')::uuid;
    if not mp.active then perform public._fail(format('PN %s berstatus Inactive.', mp.pn)); end if;
    v_pn := mp.pn; v_desc := mp.description; v_st := 'OK';
  else
    v_req := (v ->> 'pn_request_id')::uuid; v_pn := v ->> 'pn'; v_desc := v ->> 'description'; v_st := 'Pending';
    update public.pn_requests set rn_id = coalesce(rn_id, rn.id) where id = v_req;
  end if;
  update public.rn_items set part_number_id = mp.id, pn = v_pn, description = v_desc, pn_request_id = v_req, pn_status = v_st where id = it.id;
  update public.us_components set pn = v_pn, description = v_desc, updated_at = now() where rn_item_id = it.id;
  update public.job_orders j set pn = v_pn, part_description = v_desc from public.us_components c where c.rn_item_id = it.id and j.id = c.jo_id;
  perform public._audit('Ganti PN', 'rn', rn.id, rn.no, it.pn, v_pn, 'Item ' || it.line_no, jsonb_build_object('line', it.line_no, 'pn_status', v_st));
end $$;
revoke all on function public.rn_item_replace_pn(uuid, jsonb) from public, anon;
grant execute on function public.rn_item_replace_pn(uuid, jsonb) to authenticated;
