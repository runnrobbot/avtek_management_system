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

/* RO: kotak "Comments or Special Instruction" (A37:D40) diperpanjang sampai baris 41 — area teks Comments — sehingga saat Comments
   memanjang (EO, referensi tambahan; Pak Donny 22 Des) teksnya tetap di dalam garis kotak. Garis bawah pindah dari baris 40 ke 41. */
function roComments(L: any) {
  const styles = { ...L.styles }
  const st = (s: string, add: Record<string, string | undefined>, id: string) => { styles[id] = { ...styles[s], ...add }; return id }
  const cells = L.cells.map((c: any) => {
    if (c.a === 'C40') return { ...c, s: st(c.s, { bb: undefined }, 'ro_c40') }
    if (c.a === 'D40') return { ...c, s: st(c.s, { bb: undefined }, 'ro_d40') }
    if (c.a === 'A41') return { ...c, s: st(c.s, { bl: 'medium', bb: 'medium' }, 'ro_a41') }
    if (c.a === 'B41' || c.a === 'C41') return { ...c, s: st(c.s, { bb: 'medium' }, 'ro_bc41') }
    if (c.a === 'D41') return { ...c, s: st(c.s, { br: 'medium', bb: 'medium' }, 'ro_d41') }
    return c
  })
  return { ...L, cells, styles }
}

/* RO: blok total 5 baris seperti contoh RO.034.11.2026 (Firman 22 Des): Sub Total (37), Discount (38), Total (39), Tax PPn (40),
   Grand Total (41). Baris 41 (kosong di template) dipakai untuk Grand Total dengan gaya Grand Total lama; baris 39–40 mengambil gaya baris Discount. */
function roTotals5(L: any) {
  const by = (a: string) => L.cells.find((c: any) => c.a === a)
  const e38 = by('E38'), i38 = by('I38'), e40 = by('E40'), i40 = by('I40'), e41 = by('E41')
  const cells = L.cells.filter((c: any) => !['F41', 'G41', 'H41'].includes(c.a)).map((c: any) => {
    if (c.a === 'E39') return { ...c, t: 'Total', s: e38.s }
    if (c.a === 'I39') return { ...c, s: i38.s }
    if (c.a === 'E40') return { ...c, t: 'Tax PPn', s: e38.s }
    if (c.a === 'I40') return { ...c, s: i38.s }
    if (c.a === 'E41') return { ...c, cs: e40.cs, t: 'Grand Total', s: e40.s }
    if (c.a === 'I41') return { ...c, s: i40.s }
    return c
  })
  if (!e41) throw new Error('RO layout: E41 tidak ada')
  return { ...L, cells }
}

export const LAYOUTS: Record<string, any> = { ...RAW, SQ: sqLeadRemarks(RAW.SQ), RN: rnFix(RAW.RN), RO: roTotals5(roComments(RAW.RO)) }
