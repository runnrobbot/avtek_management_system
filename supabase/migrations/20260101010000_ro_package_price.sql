-- 0100 (Firman / Pak Donny, 22 Des): RO dengan harga paket (contoh RO.034.11.2026 PT. SIDIK).
-- Harga dicantumkan pada satu item utama; item di bawahnya ditandai "rincian paket": harganya selalu 0, tidak diberi
-- nomor Item No., dan di cetakan AT-107 kolom Unit Price / Total Price item utama digabung setinggi paket.
-- Rincian paket mengikuti item bukan-rincian terdekat di atasnya (urut line_no), sehingga item pertama RO tidak dapat menjadi rincian.

alter table public.ro_items add column if not exists package_detail boolean not null default false;

create or replace function public._ro_item_package() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.package_detail then new.unit_price := 0; end if;
  return new;
end $$;
drop trigger if exists ro_items_package on public.ro_items;
create trigger ro_items_package before insert or update of package_detail, unit_price on public.ro_items
  for each row execute function public._ro_item_package();

-- Purchasing (dan Maintenance Manager): tetapkan item rincian paket pada RO. p_detail = id item rincian (item lain = bukan rincian).
-- Dipanggil setelah ro_create dan dari detail RO. Harga item yang dijadikan rincian menjadi 0.
create or replace function public.ro_set_package(p_id uuid, p_detail uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.repair_orders; v_first uuid; v_before text; v_after text;
begin
  select * into o from public.repair_orders where id = p_id for update;
  if o.id is null then perform public._fail('RO tidak ditemukan.'); end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  p_detail := coalesce(p_detail, '{}');
  if exists (select 1 from unnest(p_detail) d where not exists (select 1 from public.ro_items i where i.id = d and i.ro_id = o.id)) then
    perform public._fail('Item tidak ditemukan pada RO ini.');
  end if;
  select id into v_first from public.ro_items where ro_id = o.id order by line_no limit 1;
  if v_first = any (p_detail) then perform public._fail('Item pertama RO tidak dapat menjadi rincian paket (rincian mengikuti harga item di atasnya).'); end if;
  select coalesce(string_agg(line_no::text, ', ' order by line_no), '-') into v_before from public.ro_items where ro_id = o.id and package_detail;
  update public.ro_items set package_detail = (id = any (p_detail)) where ro_id = o.id and package_detail is distinct from (id = any (p_detail));
  if not found then return; end if;
  select coalesce(string_agg(line_no::text, ', ' order by line_no), '-') into v_after from public.ro_items where ro_id = o.id and package_detail;
  perform public._audit('Update', 'ro', o.id, o.no, 'Rincian paket: ' || v_before, 'Rincian paket: ' || v_after, null,
    jsonb_build_object('package_detail', to_jsonb(p_detail)));
end $$;

revoke all on function public.ro_set_package(uuid, uuid[]) from public, anon;
grant execute on function public.ro_set_package(uuid, uuid[]) to authenticated;
