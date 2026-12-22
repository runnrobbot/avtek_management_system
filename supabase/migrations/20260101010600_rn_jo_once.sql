-- 0106 (Firman, 22 Des): RN US yang sudah diterbitkan JO tidak dapat di-issue JO lagi (sebelumnya hanya peringatan di form).
--   * RN "sudah penuh" = ada JO yang merujuk RN langsung tanpa komponen (mis. JO Hangar), ATAU semua item Accepted / N/A
--     yang punya US Component sudah memiliki JO. RN penuh tidak muncul lagi di pilihan RN form Terbitkan JO.
--   * Komponen yang sudah memiliki JO tetap ditolak jo_create (sejak awal); kini JO tanpa komponen ke RN penuh juga ditolak
--     (trigger, berlaku untuk semua jalur pembuatan JO).

create or replace function public._rn_jo_full(p_rn uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.job_orders j where j.rn_id = p_rn and j.us_component_id is null)
    or (exists (select 1 from public.rn_items i join public.us_components c on c.rn_item_id = i.id
                where i.rn_id = p_rn and i.inspection_status in ('Accepted', 'N/A'))
        and not exists (select 1 from public.rn_items i join public.us_components c on c.rn_item_id = i.id
                        where i.rn_id = p_rn and i.inspection_status in ('Accepted', 'N/A') and c.jo_id is null))
$$;
revoke all on function public._rn_jo_full(uuid) from public, anon;
grant execute on function public._rn_jo_full(uuid) to authenticated;

create or replace function public._jo_rn_once() returns trigger language plpgsql security definer set search_path = public as $$
declare v_no text;
begin
  if new.rn_id is not null and new.us_component_id is null and public._rn_jo_full(new.rn_id) then
    select no into v_no from public.receiving_notices where id = new.rn_id;
    perform public._fail(format('RN %s sudah diterbitkan JO dan tidak dapat di-issue JO lagi.', v_no));
  end if;
  return new;
end $$;
revoke all on function public._jo_rn_once() from public, anon, authenticated;
drop trigger if exists job_orders_rn_once on public.job_orders;
create trigger job_orders_rn_once before insert on public.job_orders for each row execute function public._jo_rn_once();

-- Pilihan RN di form Terbitkan JO: RN US beserta penanda sudah penuh.
create or replace view public.v_rn_us_jo with (security_invoker = true) as
select rn.id, rn.no, rn.rn_date, rn.supplier, rn.customer_id, rn.your_ref, rn.your_ref_date, rn.created_at, public._rn_jo_full(rn.id) as jo_full
from public.receiving_notices rn
where rn.source = 'US';
revoke all on public.v_rn_us_jo from anon, public;
grant select on public.v_rn_us_jo to authenticated;
