-- 0149 (Firman, 31 Des): Notes item RQ/SQ dapat diisi UOM, Qty, dan Unit Price. Di cetakan notes tidak lagi digabung antar kolom;
-- notes berharga ikut dijumlahkan ke Sub Total. Notes item PO dan RO tidak berubah.
-- item_note_rows = [{text, qty, uom, unit_price}]; item_notes (0114) tetap berisi teksnya saja, dipakai arsip revisi lama.

alter table public.quotations add column if not exists item_note_rows jsonb not null default '[]';

-- Menerima daftar teks (versi aplikasi lama) maupun daftar objek.
create or replace function public._quote_note_rows(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare e jsonb; v jsonb := '[]'; n integer := 0; v_text text; v_uom text; v_qty numeric; v_price numeric;
begin
  if p is null or jsonb_typeof(p) = 'null' then return v; end if;
  if jsonb_typeof(p) <> 'array' then perform public._fail('Notes item tidak valid.'); end if;
  for e in select x from jsonb_array_elements(p) with ordinality as t(x, k) order by k loop
    if jsonb_typeof(e) = 'object' then
      v_text := left(btrim(coalesce(e ->> 'text', '')), 2000); v_uom := btrim(coalesce(e ->> 'uom', ''));
      v_qty := round(coalesce(nullif(e ->> 'qty', '')::numeric, 0), 3); v_price := round(coalesce(nullif(e ->> 'unit_price', '')::numeric, 0), 2);
    else
      v_text := left(btrim(coalesce(e #>> '{}', '')), 2000); v_uom := ''; v_qty := 0; v_price := 0;
    end if;
    if v_text = '' and v_uom = '' and v_qty = 0 and v_price = 0 then continue; end if;
    n := n + 1;
    if v_text = '' then perform public._fail(format('Notes item %s: teks notes wajib diisi.', n)); end if;
    if v_qty < 0 or v_price < 0 then perform public._fail(format('Notes item %s: Qty dan Unit Price tidak boleh negatif.', n)); end if;
    if v_price > 0 and v_qty = 0 then perform public._fail(format('Notes item %s: Qty wajib diisi bila Unit Price diisi.', n)); end if;
    v := v || jsonb_build_array(jsonb_build_object('text', v_text, 'qty', v_qty, 'uom', v_uom, 'unit_price', v_price));
  end loop;
  if n > 20 then perform public._fail('Notes item maksimal 20 baris.'); end if;
  return v;
end $$;
revoke all on function public._quote_note_rows(jsonb) from public, anon, authenticated;

create or replace function public.quotation_set_item_notes(p_id uuid, p_notes jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('sales'); q public.quotations; r jsonb := public._quote_note_rows(p_notes);
  v text[] := array(select x ->> 'text' from jsonb_array_elements(r) with ordinality as t(x, k) order by k);
begin
  select * into q from public.quotations where id = p_id for update;
  if q.id is null then perform public._fail('Quotation tidak ditemukan.'); end if;
  if q.item_notes = v and q.item_note_rows = r then return; end if;
  if q.status <> 'Draft' then perform public._fail(format('Notes item hanya dapat diubah saat quotation berstatus Draft (saat ini %s).', q.status)); end if;
  update public.quotations set item_notes = v, item_note_rows = r, updated_by = me.id, updated_at = now() where id = q.id;
  perform public._audit('Update', 'quotation', q.id, q.no, null, null, 'Notes item',
    jsonb_build_object('field', 'item_notes', 'from', case when q.item_note_rows = '[]' then to_jsonb(q.item_notes) else q.item_note_rows end, 'to', r));
end $$;
revoke all on function public.quotation_set_item_notes(uuid, jsonb) from public, anon;
grant execute on function public.quotation_set_item_notes(uuid, jsonb) to authenticated;
