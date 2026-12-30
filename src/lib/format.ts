const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

export function fmtDate(d?: string | null): string {
  if (!d) return '-'
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d)
  if (!m) return d
  return `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}`
}
export function fmtDateTime(d?: string | null): string {
  if (!d) return '-'
  const x = new Date(d)
  if (Number.isNaN(+x)) return d
  return `${fmtDate(x.toISOString().slice(0, 10))} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`
}
export const fmtQty = (n: number | null | undefined) => (n === null || n === undefined ? '-' : Number(n).toLocaleString('id-ID', { maximumFractionDigits: 3 }))
export const fmtMoney = (n: number, cur = 'IDR') => `${cur} ${Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
/** Harga satuan (PO sampai 4 desimal). */
export const fmtPrice = (n: number, cur = 'IDR') => `${cur} ${Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 4 })}`
export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
/** Tanggal satu bulan setelah d (31 Jan → 28 / 29 Feb), sama dengan `+ interval '1 month'` di database. */
export const plusMonth = (d: string) => { const [y, m, x] = d.split('-').map(Number); const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(x, last))).toISOString().slice(0, 10) }
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`)
export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')
/** Isian form JO (Amend No., MSN, Additional Request): kosong atau "NIL" lama → NILL. */
export const orNill = (v: string | null | undefined) => { const s = v?.trim() ?? ''; return !s || s.toUpperCase() === 'NIL' ? 'NILL' : s }
/** 10. A/C Reg dan 12. A/C Hrs form JO: kosong atau NIL / NILL lama → UNK. */
export const orUnk = (v: string | null | undefined) => { const s = orNill(v); return s.toUpperCase() === 'NILL' ? 'UNK' : s }
