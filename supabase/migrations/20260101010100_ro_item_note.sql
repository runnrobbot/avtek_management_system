-- 0101 (Firman, 22 Des): Notes item RO — satu catatan per RO, dicetak sebagai satu baris di dalam tabel item AT-107,
-- tepat di bawah item terakhir, pada kolom Full Description (teks panjang turun baris, tinggi baris menyesuaikan).

alter table public.repair_orders add column if not exists item_note text not null default '';

-- Purchasing (dan Maintenance Manager): isi / ubah Notes item. Dipanggil setelah ro_create dan dari detail RO.
create or replace function public.ro_set_item_note(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); o public.repair_orders; v_note text := left(btrim(coalesce(p_note, '')), 2000);
begin
  select * into o from public.repair_orders where id = p_id for update;
  if o.id is null then perform public._fail('RO tidak ditemukan.'); end if;
  if o.item_note = v_note then return; end if;
  if o.status::text = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan dan tidak dapat diedit.', o.no)); end if;
  update public.repair_orders set item_note = v_note where id = o.id;
  perform public._audit('Update', 'ro', o.id, o.no, null, null, 'Notes item',
    jsonb_build_object('field', 'item_note', 'from', o.item_note, 'to', v_note));
end $$;

revoke all on function public.ro_set_item_note(uuid, text) from public, anon;
grant execute on function public.ro_set_item_note(uuid, text) to authenticated;
