-- 0031: PPIC Workshop & Hangar membaca RN (header & item) untuk menerbitkan JO dari RN.
-- Sebelumnya RN tidak terbaca oleh PPIC sehingga pilihan RN di form JO kosong. Menu RN tetap tidak tampil untuk PPIC.
create or replace function public._data_needed(r public.app_role, p text) returns boolean
language sql immutable as $$
  select case r
    when 'store' then p in ('po', 'ro', 'us', 'jo')                 -- Receiving dari PO/RO, RN & DO US Component
    when 'ppic_workshop' then p in ('quotation', 'stock', 'rn')     -- JO dari RN, ketersediaan pada MT
    when 'ppic_hangar' then p in ('quotation', 'stock', 'rn')
    when 'production' then p in ('jo', 'stock')                     -- MT produksi merujuk JO
    when 'engineering' then p in ('stock')
    when 'purchasing' then p in ('mt', 'rn')                        -- PO dari MT, outstanding dari RN
    when 'quality' then p in ('po', 'us', 'jo')                     -- PDR merujuk PO / US Component / JO
    else false
  end
$$;
