-- 0077: Cetak MT (AT-011R1) — Qty Issued = qty tersedia hasil stock check (min(stok, request)),
-- Qty Balance = sisa sesudah dipotong (stok bebas saat stock check − Qty Issued; dihitung saat cetak). Simpan snapshot stok per baris.
-- Mutasi stok fisik tetap di Pick List / DO (tidak berubah); stock check hanya menjanjikan stok (stok bebas berkurang).
alter table public.mt_items add column if not exists qty_stock numeric(14,3);
comment on column public.mt_items.qty_stock is 'Stok bebas PN+UOM untuk baris ini saat stock check (setelah dikurangi baris sebelumnya di MT yang sama).';

create or replace function public.mt_stock_check(p_id uuid, p_lines jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); m public.material_tickets; i record; v numeric; sys numeric; v_q uuid; k text;
  used jsonb := '{}'::jsonb;
begin
  select * into m from public.material_tickets where id = p_id for update;
  if m.id is null then perform public._fail('MT tidak ditemukan.'); end if;
  if m.stage <> 'Submitted' then perform public._fail(format('Stock check hanya untuk MT berstatus Submitted (saat ini %s).', m.stage)); end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Pending') then
    perform public._fail(format('MT %s masih berisi PN baru yang menunggu verifikasi Engineering (PENDING).', m.no));
  end if;
  if exists (select 1 from public.mt_items where mt_id = m.id and pn_status = 'Rejected') then
    perform public._fail(format('MT %s berisi PN baru yang ditolak Engineering. Pemohon perlu membatalkan dan membuat MT baru.', m.no));
  end if;
  v_q := public._quotation_of_mt(m.id);
  perform public._lock_pns(array(select distinct part_number_id from public.mt_items where mt_id = m.id and part_number_id is not null));
  for i in select * from public.mt_items where mt_id = m.id order by line_no for update loop
    k := i.part_number_id::text || '|' || public._uom_norm(i.uom);
    sys := public._stock_free(i.part_number_id, i.uom, v_q, m.id) - coalesce((used ->> k)::numeric, 0);
    v := null;
    select (e ->> 'qty_available')::numeric into v from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e where (e ->> 'item_id')::uuid = i.id;
    v := coalesce(v, least(i.qty_request, greatest(sys, 0)));
    if v < 0 or v > i.qty_request then perform public._fail(format('%s: qty tersedia harus antara 0 dan qty request.', i.pn)); end if;
    if v > greatest(sys, 0) then
      perform public._fail(format('%s: qty tersedia (%s) melebihi stok bebas sistem (%s). Stok lainnya sudah dicadangkan untuk RQ/SQ lain atau dijanjikan ke MT lain; muat ulang stock check.', i.pn || ' (' || i.uom || ')', public._q(v), public._q(greatest(sys, 0))));
    end if;
    used := used || jsonb_build_object(k, coalesce((used ->> k)::numeric, 0) + v);
    update public.mt_items set qty_available = v, qty_stock = greatest(sys, 0) where id = i.id;
  end loop;
  update public.material_tickets set stage = 'Pending Approval', checked_by = me.id, checked_at = now(), updated_at = now() where id = m.id;
  perform public._audit('Stock Check', 'mt', m.id, m.no, 'Submitted', 'Pending Approval', 'Maintenance Manager');
end $$;
