-- 0038: Master Part Number - Cap Civil dan Cap Military (centang), permintaan Pak Donny.
--  * JO: saat PN komponen dan jenis JO (sipil/militer) diketahui, Capability terisi otomatis Cap Civil / Cap Military;
--    bila PN belum ditandai, PPIC mengisi manual. Pilihan Capability JO: Cap Civil, Cap Military, No Cap.
--  * UOM dan Specification tidak lagi diisi di Master PN (kolom tetap ada; UOM bawaan EA).
alter table public.part_numbers
  add column if not exists cap_civil boolean not null default false,
  add column if not exists cap_military boolean not null default false;

create or replace function public.jo_set_extra(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('ppic_workshop', 'ppic_hangar'); j public.job_orders;
begin
  select * into j from public.job_orders where id = p_id for update;
  if j.id is null then perform public._fail('JO tidak ditemukan.'); end if;
  if coalesce(p ->> 'capability', j.capability) not in ('', 'Cap Civil', 'Cap Military', 'No Cap', 'Caplist', 'No Caplist') then perform public._fail('Capability tidak valid (Cap Civil, Cap Military, atau No Cap).'); end if;
  update public.job_orders set
    ac_reg = public._jtxt(p, 'ac_reg', ac_reg), msn = public._jtxt(p, 'msn', msn), ac_hours = public._jtxt(p, 'ac_hours', ac_hours),
    capability = public._jtxt(p, 'capability', capability), manual_ref = public._jtxt(p, 'manual_ref', manual_ref),
    shop_name = public._jtxt(p, 'shop_name', shop_name), scope = public._jtxt(p, 'scope', scope),
    mh_plan = public._jnum(p, 'mh_plan', mh_plan), mh_actual = public._jnum(p, 'mh_actual', mh_actual), progress = public._jtxt(p, 'progress', progress)
  where id = j.id;
  perform public._audit('Update Additional', 'jo', j.id, j.jo_no, j.status, j.status, null, p);
end $$;
