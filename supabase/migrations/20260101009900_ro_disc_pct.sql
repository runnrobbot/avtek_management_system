-- 0099 (Firman, 22 Des): Discount RO dapat diisi seperti Disc PO (0093): nominal atau persen dari Sub Total.
-- disc_pct terisi = mode persen: discount (nominal yang dicetak & dipakai harga modal) dihitung database
-- = Sub Total × disc_pct / 100 dan ikut menyesuaikan saat qty / harga item RO berubah. disc_pct kosong = mode nominal.
-- Rumus Grand Total RO tetap: (Sub Total − Discount) + PPN.

alter table public.repair_orders add column if not exists disc_pct numeric(7, 4)
  check (disc_pct is null or (disc_pct >= 0 and disc_pct <= 100));

create or replace function public._ro_disc_amount(p_ro uuid, p_pct numeric) returns numeric
language sql stable set search_path = public as $$
  select round(coalesce((select sum(i.qty * i.unit_price) from public.ro_items i where i.ro_id = p_ro), 0) * p_pct / 100, 2)
$$;

create or replace function public._ro_disc_hdr() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.disc_pct is not null then new.discount := public._ro_disc_amount(new.id, new.disc_pct); end if;
  return new;
end $$;
drop trigger if exists repair_orders_disc_pct on public.repair_orders;
create trigger repair_orders_disc_pct before update on public.repair_orders for each row execute function public._ro_disc_hdr();

create or replace function public._ro_disc_items() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.repair_orders o set discount = public._ro_disc_amount(o.id, o.disc_pct)
  where o.id = coalesce(new.ro_id, old.ro_id) and o.disc_pct is not null;
  return null;
end $$;
drop trigger if exists ro_items_disc_pct on public.ro_items;
create trigger ro_items_disc_pct after insert or update of qty, unit_price, ro_id or delete on public.ro_items
  for each row execute function public._ro_disc_items();

-- Purchasing (dan Maintenance Manager): atur cara isi Discount RO. p_pct terisi = persen; p_pct null = nominal p_amount
-- (null = nominal terakhir tetap). Dipanggil setelah ro_create (yang tetap mengirim Discount nominal) dan dari detail RO.
create or replace function public.ro_set_disc_pct(p_id uuid, p_pct numeric, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.repair_orders;
begin
  select * into o from public.repair_orders where id = p_id for update;
  if o.id is null then perform public._fail('RO tidak ditemukan.'); end if;
  if o.disc_pct is not distinct from p_pct and (p_pct is not null or p_amount is null or p_amount = o.discount) then return; end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  if p_pct is not null and (p_pct < 0 or p_pct > 100) then perform public._fail('Discount (%) harus 0–100.'); end if;
  if p_pct is null and p_amount is not null and p_amount < 0 then perform public._fail('Discount tidak boleh negatif.'); end if;
  update public.repair_orders set disc_pct = p_pct, discount = case when p_pct is null then coalesce(p_amount, discount) else discount end where id = o.id;
  perform public._audit('Update', 'ro', o.id, o.no,
    case when o.disc_pct is null then 'Discount nominal' else 'Discount ' || rtrim(rtrim(o.disc_pct::numeric(7, 4)::text, '0'), '.') || '%' end,
    case when p_pct is null then 'Discount nominal' else 'Discount ' || rtrim(rtrim(p_pct::numeric(7, 4)::text, '0'), '.') || '%' end, null,
    jsonb_build_object('disc_pct', p_pct, 'discount', (select discount from public.repair_orders where id = o.id)));
end $$;

revoke all on function public.ro_set_disc_pct(uuid, numeric, numeric), public._ro_disc_amount(uuid, numeric) from public, anon;
grant execute on function public.ro_set_disc_pct(uuid, numeric, numeric) to authenticated;
