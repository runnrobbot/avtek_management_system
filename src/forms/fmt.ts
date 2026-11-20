// Format angka/tanggal mengikuti number format pada workbook AT asli.
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const parts = (d?: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null }
/** d-mmm-yy (RN, PO) · dd/mmm/yy (RQ) · d mmm yyyy (JO) · dd mmmm yyyy (DO) · d mmmm yyyy (SQ) */
export function fdate(d: string | undefined, f: 'd-mmm-yy' | 'dd/mmm/yy' | 'd mmm yyyy' | 'dd mmmm yyyy' | 'd mmmm yyyy' = 'd-mmm-yy'): string {
  const p = parts(d); if (!p) return ''
  const yy = String(p.y).slice(2), dd2 = String(p.d).padStart(2, '0')
  switch (f) { case 'd-mmm-yy': return `${p.d}-${MON3[p.m - 1]}-${yy}`; case 'dd/mmm/yy': return `${dd2}/${MON3[p.m - 1]}/${yy}`; case 'd mmm yyyy': return `${p.d} ${MON3[p.m - 1]} ${p.y}`; case 'd mmmm yyyy': return `${p.d} ${MON[p.m - 1]} ${p.y}`; default: return `${dd2} ${MON[p.m - 1]} ${p.y}` }
}
export const num = (n: number, dec = 0) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
/** Format akuntansi: simbol mata uang rata kiri, angka rata kanan ("IDR      1,850,000.00"). Dikodekan sebagai "IDR\u0001angka" lalu dirender oleh GridForm. */
export const acct = (cur: string, n: number, dec = 0) => `${cur}\u0001${num(n, dec)}`
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
