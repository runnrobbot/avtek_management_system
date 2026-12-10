-- DO: (Note) pada form AT-031 dan Shipped by dapat diisi manual (bawaan: nama user pembuat DO).
alter table public.delivery_orders add column if not exists note text not null default '';

create or replace function public.do_set_print_fields(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); d public.delivery_orders;
begin
  select * into d from public.delivery_orders where id = p_id for update;
  if d.id is null then perform public._fail('DO tidak ditemukan.'); end if;
  update public.delivery_orders set
    your_ref_date = case when p ? 'your_ref_date' then nullif(btrim(coalesce(p ->> 'your_ref_date', '')), '')::date else your_ref_date end,
    our_ref_date = case when p ? 'our_ref_date' then nullif(btrim(coalesce(p ->> 'our_ref_date', '')), '')::date else our_ref_date end,
    received_by_name = public._jtxt(p, 'received_by_name', received_by_name),
    -- Shipped by kosong = tetap nama user pembuat DO
    shipped_by_name = coalesce(nullif(public._jtxt(p, 'shipped_by_name', shipped_by_name), ''), shipped_by_name),
    note = public._jtxt(p, 'note', note)
  where id = d.id;
  perform public._audit('Update Print Fields', 'do', d.id, d.no, null, null, null, p || jsonb_build_object('by', me.id));
end $$;
