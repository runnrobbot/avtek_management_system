-- Mata uang cetak & kurs per dokumen (RQ, SQ, PO, RO).
-- currency       = mata uang harga yang diketik (tidak berubah maknanya; RO kini juga punya currency, default IDR).
-- print_currency = mata uang pada preview/cetak. Kosong = sama dengan currency.
-- fx_rate        = kurs Rupiah per 1 USD yang dipakai dokumen ini (dikunci di dokumen, tercetak di bawah total).
-- Konversi hanya IDR <-> USD. Dokumen EUR/SGD dicetak apa adanya.
alter table public.quotations
  add column if not exists print_currency text check (print_currency in ('IDR', 'USD')),
  add column if not exists fx_rate numeric(14, 2) check (fx_rate > 0);
alter table public.purchase_orders
  add column if not exists print_currency text check (print_currency in ('IDR', 'USD')),
  add column if not exists fx_rate numeric(14, 2) check (fx_rate > 0);
alter table public.repair_orders
  add column if not exists currency text not null default 'IDR' check (currency in ('IDR', 'USD', 'EUR', 'SGD')),
  add column if not exists print_currency text check (print_currency in ('IDR', 'USD')),
  add column if not exists fx_rate numeric(14, 2) check (fx_rate > 0);

alter table public.quotations add constraint quotations_print_currency_chk
  check (print_currency is null or print_currency = currency or fx_rate is not null);
alter table public.purchase_orders add constraint purchase_orders_print_currency_chk
  check (print_currency is null or print_currency = currency or (fx_rate is not null and currency in ('IDR', 'USD')));
alter table public.repair_orders add constraint repair_orders_print_currency_chk
  check (print_currency is null or print_currency = currency or (fx_rate is not null and currency in ('IDR', 'USD')));

-- p: { currency? (hanya RO), print_currency, fx_rate }
-- RQ/SQ: Sales, hanya saat Draft (angka yang sudah dikirim ke customer tidak berubah).
-- PO/RO: Purchasing, selama dokumen belum dibatalkan. Mata uang harga RO hanya dapat diubah sebelum ada penerimaan.
create or replace function public.doc_set_currency(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles; v_no text; v_cur text; v_status text; v_recv numeric;
  v_pc text := nullif(btrim(coalesce(p ->> 'print_currency', '')), '');
  v_rate numeric := nullif(btrim(coalesce(p ->> 'fx_rate', '')), '')::numeric;
begin
  if p_doc = 'quotation' then
    me := public._require('sales');
    select no, currency, status::text into v_no, v_cur, v_status from public.quotations where id = p_id for update;
    if v_no is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if v_status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s. Mata uang cetak hanya dapat diubah saat Draft.', v_no, v_status)); end if;
  elsif p_doc = 'po' then
    me := public._require('purchasing');
    select no, currency, status into v_no, v_cur, v_status from public.purchase_orders where id = p_id for update;
    if v_no is null then perform public._fail('PO tidak ditemukan.'); end if;
  elsif p_doc = 'ro' then
    me := public._require('purchasing');
    select no, currency, status into v_no, v_cur, v_status from public.repair_orders where id = p_id for update;
    if v_no is null then perform public._fail('RO tidak ditemukan.'); end if;
    if coalesce(p ->> 'currency', '') <> '' and p ->> 'currency' <> v_cur then
      if p ->> 'currency' not in ('IDR', 'USD', 'EUR', 'SGD') then perform public._fail('Mata uang harus IDR, USD, EUR, atau SGD.'); end if;
      select coalesce(sum(qty_received), 0) into v_recv from public.ro_items where ro_id = p_id;
      if v_recv > 0 then perform public._fail(format('RO %s sudah ada penerimaan. Mata uang harga tidak dapat diubah.', v_no)); end if;
      v_cur := p ->> 'currency';
    end if;
  else
    perform public._fail('Jenis dokumen harus quotation, PO, atau RO.');
  end if;
  if v_status = 'Cancelled' then perform public._fail(format('%s sudah dibatalkan.', v_no)); end if;
  if v_pc is not null and v_pc not in ('IDR', 'USD') then perform public._fail('Mata uang cetak harus IDR atau USD.'); end if;
  if v_pc = v_cur then v_pc := null; end if;
  if v_pc is not null then
    if v_cur not in ('IDR', 'USD') then perform public._fail(format('Harga dalam %s tidak dapat dikonversi. Konversi hanya IDR ↔ USD.', v_cur)); end if;
    if v_rate is null or v_rate <= 0 then perform public._fail('Kurs (Rp per 1 USD) wajib diisi dan lebih dari 0.'); end if;
  end if;

  if p_doc = 'quotation' then
    update public.quotations set print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end, updated_at = now() where id = p_id;
  elsif p_doc = 'po' then
    update public.purchase_orders set print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end where id = p_id;
  else
    update public.repair_orders set currency = v_cur, print_currency = v_pc, fx_rate = case when v_pc is null then fx_rate else v_rate end where id = p_id;
  end if;
  perform public._audit('Update Currency', p_doc, p_id, v_no, null, coalesce(v_pc, v_cur), case when v_pc is not null then 'Kurs ' || v_rate end,
    jsonb_build_object('currency', v_cur, 'print_currency', v_pc, 'fx_rate', v_rate, 'by', me.id));
end $$;
revoke all on function public.doc_set_currency(text, uuid, jsonb) from public, anon;
grant execute on function public.doc_set_currency(text, uuid, jsonb) to authenticated;
