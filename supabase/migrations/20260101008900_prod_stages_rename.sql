-- Tahap produksi mengikuti tabel progress Pak Donny via Firman (18 Des 2026):
--   1. Preliminary Inspection · 2. Disassembly · 3. Cleaning · 4. Inspection · 5. NDT Inspection · 6. Repair · 7. Painting · 8. Assembly · 9. Testing
-- Data lama: 'Incoming Inspection' → 'Preliminary Inspection'; 'Inspection (after Repair)' dan 'Fault Isolation' dihapus (keputusan Firman).
-- Progress komponen tetap rata-rata 9 tahap (bobot per jenis komponen belum dipakai).

create or replace function public._prod_stages() returns text[]
language sql immutable as $$
  select array['Preliminary Inspection', 'Disassembly', 'Cleaning', 'Inspection', 'NDT Inspection', 'Repair', 'Painting', 'Assembly', 'Testing']
$$;

create or replace function public._prod_stages_migrate(p jsonb) returns jsonb
language sql immutable as $$
  select (p - 'Incoming Inspection' - 'Inspection (after Repair)' - 'Fault Isolation')
    || case when p ? 'Incoming Inspection' and not p ? 'Preliminary Inspection'
         then jsonb_build_object('Preliminary Inspection', p -> 'Incoming Inspection') else '{}'::jsonb end
$$;

update public.us_components set production_stages = public._prod_stages_migrate(production_stages)
where production_stages ?| array['Incoming Inspection', 'Inspection (after Repair)', 'Fault Isolation'];
update public.us_legacy set production_stages = public._prod_stages_migrate(production_stages)
where production_stages ?| array['Incoming Inspection', 'Inspection (after Repair)', 'Fault Isolation'];

drop function public._prod_stages_migrate(jsonb);
