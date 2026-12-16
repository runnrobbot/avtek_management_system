-- 0080: perbaikan 0076. Saat Edit RQ/SQ (atau PO/RO) yang dicetak dalam mata uang lain lalu mata uang harga diganti,
-- trigger _currency_rate_reset mengosongkan fx_rate (kurs mata uang lama) sehingga quotations_print_rate_chk menolak simpan
-- ("Isian belum sesuai aturan"). Kini pilihan cetak ikut dikosongkan bila kursnya tidak lagi lengkap; form langsung
-- menyimpan ulang mata uang cetak + kurs baru lewat doc_set_currency setelah simpan.
create or replace function public._currency_rate_reset() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('avims.rate_set', true), '') <> '1' and new.currency is distinct from old.currency and new.fx_rate is not distinct from old.fx_rate then
    new.fx_rate := null;
    -- cetak dalam mata uang lain memerlukan kurs mata uang harga (kecuali harga IDR)
    if new.print_currency is not null and new.print_currency <> new.currency and new.currency <> 'IDR' then
      new.print_currency := null;
    end if;
  end if;
  return new;
end $$;
