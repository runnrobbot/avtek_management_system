-- 0093 (Firman, 18 Des): Disc PO dapat diisi dengan dua cara: nominal (seperti sebelumnya, kolom other_amount) atau persen.
-- disc_pct terisi = mode persen: other_amount (Disc nominal yang dicetak & dipakai harga modal) dihitung database
-- = Sub Total × disc_pct / 100, dan ikut menyesuaikan saat qty / harga item PO berubah. disc_pct kosong = mode nominal.
-- Rumus Grand Total tetap: (Sub Total − Disc) + Vat + Shipping Cost + Bank fee + Misc Charges / Hazmat Fee.

alter table public.purchase_orders add column if not exists disc_pct numeric(7, 4)
  check (disc_pct is null or (disc_pct >= 0 and disc_pct <= 100));

create or replace function public._po_disc_amount(p_po uuid, p_pct numeric) returns numeric
language sql stable set search_path = public as $$
  select round(coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = p_po), 0) * p_pct / 100, 2)
$$;

create or replace function public._po_disc_hdr() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.disc_pct is not null then new.other_amount := public._po_disc_amount(new.id, new.disc_pct); end if;
  return new;
end $$;
drop trigger if exists purchase_orders_disc_pct on public.purchase_orders;
create trigger purchase_orders_disc_pct before update on public.purchase_orders for each row execute function public._po_disc_hdr();

create or replace function public._po_disc_items() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.purchase_orders o set other_amount = public._po_disc_amount(o.id, o.disc_pct)
  where o.id = coalesce(new.po_id, old.po_id) and o.disc_pct is not null;
  return null;
end $$;
drop trigger if exists po_items_disc_pct on public.po_items;
create trigger po_items_disc_pct after insert or update of qty, unit_price, po_id or delete on public.po_items
  for each row execute function public._po_disc_items();

-- Purchasing: atur cara isi Disc. p_pct terisi = persen; p_pct null = nominal p_amount (null = nominal terakhir tetap).
-- Dipanggil setelah po_create_many / po_update (keduanya tetap mengirim Disc nominal).
create or replace function public.po_set_disc_pct(p_id uuid, p_pct numeric, p_amount numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.purchase_orders;
begin
  select * into o from public.purchase_orders where id = p_id for update;
  if o.id is null then perform public._fail('PO tidak ditemukan.'); end if;
  if o.disc_pct is not distinct from p_pct and (p_pct is not null or p_amount is null or p_amount = o.other_amount) then return; end if;
  if o.status = 'Cancelled' then perform public._fail(format('PO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  if p_pct is not null and (p_pct < 0 or p_pct > 100) then perform public._fail('Disc (%) harus 0–100.'); end if;
  if p_pct is null and p_amount is not null and p_amount < 0 then perform public._fail('Disc tidak boleh negatif.'); end if;
  update public.purchase_orders set disc_pct = p_pct, other_amount = case when p_pct is null then coalesce(p_amount, other_amount) else other_amount end where id = o.id;
  perform public._audit('Update', 'po', o.id, o.no,
    case when o.disc_pct is null then 'Disc nominal' else 'Disc ' || rtrim(rtrim(o.disc_pct::numeric(7, 4)::text, '0'), '.') || '%' end,
    case when p_pct is null then 'Disc nominal' else 'Disc ' || rtrim(rtrim(p_pct::numeric(7, 4)::text, '0'), '.') || '%' end, null,
    jsonb_build_object('disc_pct', p_pct, 'other_amount', (select other_amount from public.purchase_orders where id = o.id)));
end $$;

revoke all on function public.po_set_disc_pct(uuid, numeric, numeric), public._po_disc_amount(uuid, numeric) from public, anon;
grant execute on function public.po_set_disc_pct(uuid, numeric, numeric) to authenticated;
