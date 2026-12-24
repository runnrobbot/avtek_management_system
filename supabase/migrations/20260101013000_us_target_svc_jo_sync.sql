-- 0130 (Firman, 24 Des): pengganti isian Review / scope yang sudah dihapus.
--   1. Target SVC komponen diisi lewat Update progress (us_set_target_svc).
--   2. Cap / No Cap, Manual book, dan Shop komponen mengikuti isian JO setiap kali isian itu diubah di JO.
--      Cap Civil / Cap Military / Caplist = Capable; No Cap / No Caplist = No Cap; kosong = Review.
--   3. Komponen lama yang isiannya masih kosong dilengkapi dari JO; yang sudah terisi tidak ditimpa.
-- Jalankan setelah 0129, sebelum redeploy.
create or replace function public.us_set_target_svc(p_id uuid, p_target date)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar', 'production'); c public.us_components;
begin
  select * into c from public.us_components where id = p_id for update;
  if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
  if c.status = 'Delivered' then perform public._fail('Komponen sudah dikirim.'); end if;
  if c.target_svc is not distinct from p_target then return; end if;
  update public.us_components set target_svc = p_target, updated_at = now() where id = c.id;
  perform public._audit('Target SVC', 'us', c.id, c.pn || ' / ' || c.sn, c.target_svc::text, p_target::text, null, jsonb_build_object('target_svc', p_target));
end $$;
revoke all on function public.us_set_target_svc(uuid, date) from public, anon;
grant execute on function public.us_set_target_svc(uuid, date) to authenticated;

create or replace function public._jo_cap_to_us(p_cap text) returns text language sql immutable set search_path = public as $$
  select case when p_cap in ('Cap Civil', 'Cap Military', 'Caplist') then 'Capable' when p_cap in ('No Cap', 'No Caplist') then 'No Cap' else 'Review' end
$$;
revoke all on function public._jo_cap_to_us(text) from public, anon, authenticated;

create or replace function public._jo_extra_to_us() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.us_components set
    capability = case when new.capability is distinct from old.capability then public._jo_cap_to_us(new.capability) else capability end,
    manual_ref = case when new.manual_ref is distinct from old.manual_ref then new.manual_ref else manual_ref end,
    shop = case when new.shop_name is distinct from old.shop_name then new.shop_name else shop end,
    updated_at = now()
  where jo_id = new.id;
  return null;
end $$;
revoke all on function public._jo_extra_to_us() from public, anon, authenticated;
drop trigger if exists job_orders_extra_to_us on public.job_orders;
create trigger job_orders_extra_to_us after update of capability, manual_ref, shop_name on public.job_orders for each row
  when (new.capability is distinct from old.capability or new.manual_ref is distinct from old.manual_ref or new.shop_name is distinct from old.shop_name)
  execute function public._jo_extra_to_us();

update public.us_components c set
  capability = case when c.capability = 'Review' then public._jo_cap_to_us(j.capability) else c.capability end,
  manual_ref = coalesce(nullif(c.manual_ref, ''), j.manual_ref), shop = coalesce(nullif(c.shop, ''), j.shop_name)
from public.job_orders j
where j.id = c.jo_id and ((c.capability = 'Review' and public._jo_cap_to_us(j.capability) <> 'Review') or (c.manual_ref = '' and j.manual_ref <> '') or (c.shop = '' and j.shop_name <> ''));
