-- 0076 · "Cetak dalam" semua mata uang dokumen (USD, EUR, GBP, IDR, SGD, AUD) dengan kurs Rupiah (permintaan Firman, 16 Des 2026)
-- Kurs dokumen kini dua angka Rupiah:
--   fx_rate       = Rp per 1 mata uang harga (kosong bila harga IDR)
--   print_fx_rate = Rp per 1 mata uang cetak (kosong bila cetak IDR)
-- Konversi cetak: harga × fx_rate ÷ print_fx_rate (IDR = 1). Contoh harga USD dicetak EUR: × Rp/USD ÷ Rp/EUR.
-- Data lama: dokumen harga IDR yang dicetak USD menyimpan Rp/USD di fx_rate → dipindah ke print_fx_rate.
-- Harga USD dicetak IDR tidak berubah (fx_rate = Rp/USD).

alter table public.quotations add column if not exists print_fx_rate numeric(14, 2) check (print_fx_rate > 0);
alter table public.purchase_orders add column if not exists print_fx_rate numeric(14, 2) check (print_fx_rate > 0);
alter table public.repair_orders add column if not exists print_fx_rate numeric(14, 2) check (print_fx_rate > 0);

do $$
declare t text; c record;
begin
  foreach t in array array['quotations', 'purchase_orders', 'repair_orders'] loop
    -- constraint lama: daftar print_currency IDR/USD dan aturan kurs lama
    for c in select conname from pg_constraint
             where conrelid = format('public.%I', t)::regclass and contype = 'c'
               and (pg_get_constraintdef(oid) ~ '\(print_currency = ANY' or conname = t || '_print_currency_chk') loop
      execute format('alter table public.%I drop constraint %I', t, c.conname);
    end loop;
    execute format('update public.%I set print_fx_rate = fx_rate, fx_rate = null where currency = %L and print_currency is not null and print_currency <> currency and print_fx_rate is null', t, 'IDR');
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_print_currency_list_chk');
    execute format('alter table public.%I add constraint %I check (print_currency is null or public._currency_ok(print_currency))', t, t || '_print_currency_list_chk');
    execute format('alter table public.%I drop constraint if exists %I', t, t || '_print_rate_chk');
    execute format('alter table public.%I add constraint %I check (print_currency is null or print_currency = currency or ((currency = %L or fx_rate is not null) and (print_currency = %L or print_fx_rate is not null)))',
      t, t || '_print_rate_chk', 'IDR', 'IDR');
  end loop;
end $$;

-- Mata uang harga berganti → kurs mata uang lama tidak berlaku lagi (kecuali kurs baru dikirim bersamaan).
create or replace function public._currency_rate_reset() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('avims.rate_set', true), '') <> '1' and new.currency is distinct from old.currency and new.fx_rate is not distinct from old.fx_rate then new.fx_rate := null; end if;
  return new;
end $$;
drop trigger if exists quotations_currency_rate_reset on public.quotations;
create trigger quotations_currency_rate_reset before update of currency on public.quotations for each row execute function public._currency_rate_reset();
drop trigger if exists purchase_orders_currency_rate_reset on public.purchase_orders;
create trigger purchase_orders_currency_rate_reset before update of currency on public.purchase_orders for each row execute function public._currency_rate_reset();
drop trigger if exists repair_orders_currency_rate_reset on public.repair_orders;
create trigger repair_orders_currency_rate_reset before update of currency on public.repair_orders for each row execute function public._currency_rate_reset();

-- doc_set_currency: dari 20260101007500_currency_options.
-- p: { currency? (hanya RO), print_currency, fx_rate (Rp per 1 mata uang harga), print_fx_rate (Rp per 1 mata uang cetak) }
-- fx_rate disimpan bila dikirim (juga tanpa konversi cetak: dipakai harga jual dari harga modal & harga modal PO/RO).
create or replace function public.doc_set_currency(p_doc text, p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me public.profiles; v_no text; v_cur text; v_status text; v_recv numeric; v_old_rate numeric;
  v_pc text := nullif(btrim(coalesce(p ->> 'print_currency', '')), '');
  v_rate numeric := nullif(btrim(coalesce(p ->> 'fx_rate', '')), '')::numeric;
  v_prate numeric := nullif(btrim(coalesce(p ->> 'print_fx_rate', '')), '')::numeric;
begin
  if p_doc = 'quotation' then
    me := public._require('sales');
    select no, currency, status::text, fx_rate into v_no, v_cur, v_status, v_old_rate from public.quotations where id = p_id for update;
    if v_no is null then perform public._fail('Quotation tidak ditemukan.'); end if;
    if v_status <> 'Draft' then perform public._fail(format('Quotation %s berstatus %s. Mata uang cetak hanya dapat diubah saat Draft.', v_no, v_status)); end if;
  elsif p_doc = 'po' then
    me := public._require('purchasing');
    select no, currency, status, fx_rate into v_no, v_cur, v_status, v_old_rate from public.purchase_orders where id = p_id for update;
    if v_no is null then perform public._fail('PO tidak ditemukan.'); end if;
  elsif p_doc = 'ro' then
    me := public._require('purchasing');
    select no, currency, status, fx_rate into v_no, v_cur, v_status, v_old_rate from public.repair_orders where id = p_id for update;
    if v_no is null then perform public._fail('RO tidak ditemukan.'); end if;
    if coalesce(p ->> 'currency', '') <> '' and p ->> 'currency' <> v_cur then
      if not public._currency_ok(p ->> 'currency') then perform public._fail('Mata uang harus USD, EUR, GBP, IDR, SGD, atau AUD.'); end if;
      select coalesce(sum(qty_received), 0) into v_recv from public.ro_items where ro_id = p_id;
      if v_recv > 0 then perform public._fail(format('RO %s sudah ada penerimaan. Mata uang harga tidak dapat diubah.', v_no)); end if;
      v_cur := p ->> 'currency'; v_old_rate := null;
    end if;
  else
    perform public._fail('Jenis dokumen harus quotation, PO, atau RO.');
  end if;
  if v_status = 'Cancelled' then perform public._fail(format('%s sudah dibatalkan.', v_no)); end if;
  if v_pc is not null and not public._currency_ok(v_pc) then perform public._fail('Mata uang cetak harus USD, EUR, GBP, IDR, SGD, atau AUD.'); end if;
  if v_rate is not null and v_rate <= 0 or v_prate is not null and v_prate <= 0 then perform public._fail('Kurs harus lebih dari 0.'); end if;
  -- klien lama: harga IDR dicetak dalam mata uang lain mengirim kurs di fx_rate
  if v_cur = 'IDR' and v_pc is not null and v_pc <> 'IDR' and v_prate is null then v_prate := v_rate; end if;
  if v_cur = 'IDR' then v_rate := null; else v_rate := coalesce(v_rate, v_old_rate); end if;
  if v_pc = v_cur then v_pc := null; end if;
  if v_pc is null or v_pc = 'IDR' then v_prate := null; end if;
  if v_pc is not null then
    if v_cur <> 'IDR' and v_rate is null then perform public._fail(format('Kurs (Rp per 1 %s) wajib diisi dan lebih dari 0.', v_cur)); end if;
    if v_pc <> 'IDR' and v_prate is null then perform public._fail(format('Kurs (Rp per 1 %s) wajib diisi dan lebih dari 0.', v_pc)); end if;
  end if;

  perform set_config('avims.rate_set', '1', true);
  if p_doc = 'quotation' then
    update public.quotations set print_currency = v_pc, fx_rate = v_rate, print_fx_rate = v_prate, updated_at = now() where id = p_id;
  elsif p_doc = 'po' then
    update public.purchase_orders set print_currency = v_pc, fx_rate = v_rate, print_fx_rate = v_prate where id = p_id;
  else
    update public.repair_orders set currency = v_cur, print_currency = v_pc, fx_rate = v_rate, print_fx_rate = v_prate where id = p_id;
  end if;
  perform set_config('avims.rate_set', '', true);
  perform public._audit('Update Currency', p_doc, p_id, v_no, null, coalesce(v_pc, v_cur),
    nullif(concat_ws(', ', case when v_rate is not null then format('1 %s = Rp %s', v_cur, v_rate) end, case when v_prate is not null then format('1 %s = Rp %s', v_pc, v_prate) end), ''),
    jsonb_build_object('currency', v_cur, 'print_currency', v_pc, 'fx_rate', v_rate, 'print_fx_rate', v_prate, 'by', me.id));
end $$;
revoke all on function public.doc_set_currency(text, uuid, jsonb) from public, anon;
grant execute on function public.doc_set_currency(text, uuid, jsonb) to authenticated;

-- _doc_cost: dari 20260101007100_po_form_at069; kurs harga (fx_rate = Rp per 1 mata uang harga) berlaku untuk semua mata uang, bukan hanya USD.
create or replace function public._doc_cost(p_doc text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cur text; v_sub numeric; v_less numeric; v_vat_rate numeric; v_rate numeric; v_fx numeric; v_cfx numeric; v_chg numeric := 0;
  v_freight numeric; v_duty numeric; v_exp numeric; v_ph numeric; v_oc jsonb; v_other numeric; v_net numeric; v_vat numeric; v_total numeric; v_idr numeric;
begin
  if p_doc = 'po' then
    select o.currency, coalesce((select sum(i.qty * i.unit_price) from public.po_items i where i.po_id = o.id), 0), o.other_amount, o.vat_rate, o.fx_rate, o.cost_fx_rate,
      o.freight_cost, o.duty_tax, 0, o.ph_storage_cost, o.other_costs, o.shipping_cost + o.bank_fee + o.misc_charges
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_oc, v_chg
    from public.purchase_orders o where o.id = p_id;
  elsif p_doc = 'ro' then
    select r.currency, coalesce((select sum(i.qty * i.unit_price) from public.ro_items i where i.ro_id = r.id), 0), r.discount, r.vat_rate, r.fx_rate, r.cost_fx_rate,
      r.freight_cost, r.duty_tax, r.exp_freight_cost, r.ph_storage_cost, r.other_costs
    into v_cur, v_sub, v_less, v_vat_rate, v_fx, v_cfx, v_freight, v_duty, v_exp, v_ph, v_oc
    from public.repair_orders r where r.id = p_id;
  end if;
  if v_cur is null then return null; end if;
  v_rate := case when v_cur = 'IDR' then 1 else coalesce(v_cfx, v_fx) end;
  v_other := coalesce((select sum(coalesce((e ->> 'amount')::numeric, 0)) from jsonb_array_elements(coalesce(v_oc, '[]'::jsonb)) e), 0);
  v_sub := round(v_sub, 2); v_net := round(v_sub - coalesce(v_less, 0), 2); v_vat := round(v_net * coalesce(v_vat_rate, 0) / 100, 2);
  v_total := v_net + v_vat + coalesce(v_chg, 0);
  v_idr := case when v_rate is not null then round(v_total * v_rate, 2) + v_freight + v_duty + v_exp + v_ph + v_other end;
  return jsonb_build_object('currency', v_cur, 'sub', v_sub, 'less', coalesce(v_less, 0), 'vat', v_vat, 'charges', coalesce(v_chg, 0), 'total', v_total,
    'rate', v_rate, 'rate_source', case when v_cur = 'IDR' then 'IDR' when v_cfx is not null then 'cost' when v_rate is not null then 'print' end,
    'goods_idr', case when v_rate is not null then round(v_total * v_rate, 2) end,
    'freight', v_freight, 'duty', v_duty, 'exp_freight', v_exp, 'ph_storage', v_ph, 'other_costs', coalesce(v_oc, '[]'::jsonb), 'other', v_other,
    'total_idr', v_idr, 'factor', case when v_idr is not null and v_sub > 0 then v_idr / v_sub end);
end $$;
revoke all on function public._doc_cost(text, uuid) from public, anon, authenticated;
