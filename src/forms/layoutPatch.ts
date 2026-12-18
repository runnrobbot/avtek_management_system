import { LAYOUTS as RAW } from './layouts'

/* Penyesuaian layout hasil generator (layouts.ts tidak diedit manual).
   SQ: kolom terakhir tabel item (J, "Lead Time") dipecah menjadi J = Lead Time dan K = Remarks, bersebelahan.
   Hanya lebar J lama yang dibagi (J+K = J lama); kolom lain tidak berubah. Sel di luar tabel item (kotak QUOTATION,
   Sub Total/VAT/Total, tanda tangan) yang menempati J diperlebar sampai K sehingga tampilannya tetap sama. */
const SQ_ITEM_ROWS = [23, 27]   // baris Excel: header kolom (23) s.d. baris item template (24–27)
const SQ_LEAD_W = 60
function sqLeadRemarks(L: any) {
  const J = 8, r1 = L.area.r1; const styles = { ...L.styles }
  const inner = (s: string) => { const id = s + '_lt'; styles[id] = { ...styles[s], br: 'thin' }; return id }
  const cells: any[] = []
  for (const c of L.cells) {
    if (!(c.c <= J && c.c + c.cs - 1 >= J)) { cells.push(c); continue }
    const row = c.r + r1
    if (row < SQ_ITEM_ROWS[0] || row > SQ_ITEM_ROWS[1] || c.c !== J || c.cs !== 1 || c.rs !== 1) { cells.push({ ...c, cs: c.cs + 1 }); continue }
    cells.push({ ...c, s: inner(c.s) }, { ...c, a: 'K' + row, c: J + 1, t: row === SQ_ITEM_ROWS[0] ? 'Remarks' : null })
  }
  const cols = [...L.cols]; cols.splice(J, 1, SQ_LEAD_W, Math.round((L.cols[J] - SQ_LEAD_W) * 100) / 100)
  return { ...L, area: { ...L.area, c2: L.area.c2 + 1, ref: 'B1:K' + L.area.r2 }, cols, cells, styles }
}

/* RN: salah ketik template "Identifiaction/Unserviceable Tag" (J29) → "Identification/Unserviceable Tag" (Firman 19 Des). */
const rnFix = (L: any) => ({ ...L, cells: L.cells.map((c: any) => (c.a === 'J29' && c.t === 'Identifiaction/Unserviceable Tag' ? { ...c, t: 'Identification/Unserviceable Tag' } : c)) })

export const LAYOUTS: Record<string, any> = { ...RAW, SQ: sqLeadRemarks(RAW.SQ), RN: rnFix(RAW.RN) }
