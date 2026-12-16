/* Konversi mata uang cetak memakai kurs Rupiah yang tersimpan di dokumen:
   fx_rate = Rp per 1 mata uang harga, print_fx_rate = Rp per 1 mata uang cetak (IDR = 1).
   Harga disimpan dalam mata uang harga dokumen; konversi hanya dipakai untuk preview/cetak dan informasi di layar. */

/** Pilihan mata uang harga & cetak dokumen (RQ/SQ, PO, RO); sama dengan public._currency_ok. */
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'IDR', 'SGD', 'AUD'] as const
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export interface PrintCurrency {
  cur: string; factor: number; converted: boolean
  /** kurs yang dipakai: Rp per 1 mata uang (hanya mata uang selain IDR) */
  rates: { cur: string; rate: number }[]
}

/** Kurs Rupiah yang dibutuhkan untuk mencetak `currency` dalam `target` (kosong bila tidak ada konversi). */
export const ratesNeeded = (currency: string, target: string) => (target === currency ? [] : [currency, target].filter((c) => c !== 'IDR'))

/** Mata uang yang dipakai saat cetak dan faktor pengali harga. printRate kosong + harga IDR = data lama (kurs disimpan di rate). */
export function printCurrency(currency: string, printCur: string | null | undefined, rate: number | null | undefined, printRate?: number | null): PrintCurrency {
  const target = printCur || currency
  const r = Number(rate) || 0
  const pr = Number(printRate) || (currency === 'IDR' ? r : 0)
  if (target === currency) return { cur: currency, factor: 1, converted: false, rates: [] }
  const from = currency === 'IDR' ? 1 : r; const to = target === 'IDR' ? 1 : pr
  if (!(from > 0) || !(to > 0)) return { cur: currency, factor: 1, converted: false, rates: [] }
  return { cur: target, factor: from / to, converted: true, rates: [...(currency !== 'IDR' ? [{ cur: currency, rate: r }] : []), ...(target !== 'IDR' ? [{ cur: target, rate: pr }] : [])] }
}
/** Harga satuan setelah konversi, dibulatkan 2 desimal (jumlah & total dihitung dari angka ini agar konsisten di cetakan). */
export const convert = (n: number, pc: PrintCurrency) => (pc.converted ? round2(n * pc.factor) : n)

export const fmtRate = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 })
/** Teks kurs, mis. "1 USD = IDR 16.250; 1 EUR = IDR 17.600". */
export const rateText = (pc: PrintCurrency) => pc.rates.map((x) => `1 ${x.cur} = IDR ${fmtRate(x.rate)}`).join('; ')
/** Baris keterangan kurs yang ikut tercetak. */
export const rateLine = (pc: PrintCurrency) => (pc.converted && pc.rates.length ? `Exchange rate: ${rateText(pc)}` : '')
