-- Isian cetak mengikuti data transaksi sebenarnya (bukan isi sampel), sesuai Completion Guide tiap form.
-- DO AT-031: (4) tanggal PO/RO customer, (6) tanggal JO / Sales Order Avtek.
alter table public.delivery_orders
  add column if not exists your_ref_date date,
  add column if not exists our_ref_date date;
-- PO AT-069 & RO: (3) Attn pada Ship To diisi per dokumen. (25) Penanda tangan = Director sesuai template form (dikonfirmasi).
alter table public.purchase_orders
  add column if not exists ship_attn text not null default '',
  add column if not exists signer_name text not null default 'Harjady Halim',
  add column if not exists signer_title text not null default 'Director';
alter table public.repair_orders
  add column if not exists signer_name text not null default 'Harjady Halim',
  add column if not exists signer_title text not null default 'Director';

-- Dokumen yang sudah ada tetap tercetak seperti sebelumnya (penanda tangan pada template form). Dokumen baru diisi per dokumen.
update public.purchase_orders set signer_name = 'Harjady Halim', signer_title = 'Director' where signer_name = '';
update public.repair_orders set signer_name = 'Harjady Halim', signer_title = 'Director' where signer_name = '';

-- Isian cetak DO yang dapat dilengkapi Store setelah DO dibuat (tidak mengubah item/stok).
create or replace function public.do_set_print_fields(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('store'); d public.delivery_orders;
begin
  select * into d from public.delivery_orders where id = p_id for update;
  if d.id is null then perform public._fail('DO tidak ditemukan.'); end if;
  update public.delivery_orders set
    your_ref_date = nullif(btrim(coalesce(p ->> 'your_ref_date', '')), '')::date,
    our_ref_date = nullif(btrim(coalesce(p ->> 'our_ref_date', '')), '')::date,
    received_by_name = btrim(coalesce(p ->> 'received_by_name', received_by_name))
  where id = d.id;
  perform public._audit('Update Print Fields', 'do', d.id, d.no, null, null, null, p || jsonb_build_object('by', me.id));
end $$;

-- Attn & penanda tangan PO/RO (Purchasing; dapat diubah pada status apa pun, isi transaksi tetap terkunci).
create or replace function public.po_ro_set_print_fields(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('purchasing'); v_no text;
begin
  if p_doc = 'po' then
    update public.purchase_orders set ship_attn = btrim(coalesce(p ->> 'ship_attn', '')),
      signer_name = coalesce(nullif(btrim(p ->> 'signer_name'), ''), signer_name), signer_title = coalesce(nullif(btrim(p ->> 'signer_title'), ''), signer_title)
    where id = p_id returning no into v_no;
  elsif p_doc = 'ro' then
    update public.repair_orders set signer_name = coalesce(nullif(btrim(p ->> 'signer_name'), ''), signer_name), signer_title = coalesce(nullif(btrim(p ->> 'signer_title'), ''), signer_title)
    where id = p_id returning no into v_no;
  else perform public._fail('Jenis dokumen harus PO atau RO.');
  end if;
  if v_no is null then perform public._fail('Dokumen tidak ditemukan.'); end if;
  perform public._audit('Update Print Fields', p_doc, p_id, v_no, null, null, null, p || jsonb_build_object('by', me.id));
end $$;

revoke all on function public.do_set_print_fields(uuid, jsonb), public.po_ro_set_print_fields(text, uuid, jsonb) from public, anon;
grant execute on function public.do_set_print_fields(uuid, jsonb), public.po_ro_set_print_fields(text, uuid, jsonb) to authenticated;
