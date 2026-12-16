/* Konversi mata uang cetak (IDR <-> USD) memakai kurs yang tersimpan di dokumen (Rp per 1 USD).
   Harga disimpan dalam mata uang harga dokumen; konversi hanya dipakai untuk preview/cetak dan informasi di layar. */

export const CONVERTIBLE = ['IDR', 'USD'] as const
/** Pilihan mata uang harga dokumen (RQ/SQ, PO, RO); sama dengan public._currency_ok. */
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'IDR', 'SGD', 'AUD'] as const
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export interface PrintCurrency { cur: string; factor: number; converted: boolean; rate: number | null }

/** Mata uang yang dipakai saat cetak dan faktor pengali harga. */
export function printCurrency(currency: string, printCur: string | null | undefined, rate: number | null | undefined): PrintCurrency {
  const target = printCur || currency
  if (target === currency || !rate || rate <= 0) return { cur: currency, factor: 1, converted: false, rate: rate ?? null }
  if (currency === 'IDR' && target === 'USD') return { cur: 'USD', factor: 1 / rate, converted: true, rate }
  if (currency === 'USD' && target === 'IDR') return { cur: 'IDR', factor: rate, converted: true, rate }
  return { cur: currency, factor: 1, converted: false, rate }
}
/** Harga satuan setelah konversi, dibulatkan 2 desimal (jumlah & total dihitung dari angka ini agar konsisten di cetakan). */
export const convert = (n: number, pc: PrintCurrency) => (pc.converted ? round2(n * pc.factor) : n)

const fmtRate = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 })
/** Baris keterangan kurs yang ikut tercetak. */
export const rateLine = (pc: PrintCurrency) => (pc.converted && pc.rate ? `Exchange rate: 1 USD = IDR ${fmtRate(pc.rate)}` : '')
