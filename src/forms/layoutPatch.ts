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

/* SQ: blok hitam pekat di kanan dan bawah kotak total (warna isi sel template) dihapus (Firman 24 Des). */
const sqNoBlack = (L: any) => ({ ...L, styles: Object.fromEntries(Object.entries<any>(L.styles).map(([k, s]) => [k, s.fill === '#000000' ? { ...s, fill: undefined } : s])) })

/* RQ: kolom TAT / Remarks (J) pada baris item diberi garis per baris seperti kolom lain; di template satu kotak panjang tanpa garis (Firman 31 Des). */
function rqTatRows(L: any) {
  const styles = { ...L.styles }
  const cells = L.cells.map((c: any) => {
    const row = c.r + L.area.r1; if (c.a !== 'J' + row || row < 24 || row > 53) return c
    const id = c.s + '_row'; styles[id] = { ...styles[c.s], bl: 'thin', bt: 'thin', bb: 'thin' }
    return { ...c, s: id }
  })
  return { ...L, cells, styles }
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

/* JO: mengikuti contoh AT-009 R1 pada "8 FORM SYSTEM (1).xlsx" (Firman 24 Des): baris 7 = 10. A/C Reg, 11. MSN, 12. A/C Hrs;
   13. Main Request (baris 8-9) dan 14. Additional Request (baris 10-11) masing-masing satu kotak. Jumlah & tinggi baris tetap.
   Label kolom kiri melebar sampai D ("4. Customer Order No."), nilai di F; lebar D dikurangi untuk F. */
const JO_SHIFT = 17
function joR1(L: any) {
  const r1 = L.area.r1, c1 = L.area.c1; const styles = { ...L.styles }
  const by = (a: string) => L.cells.find((c: any) => c.a === a)
  const cols = [...L.cols]; cols[2] -= JO_SHIFT; cols[4] += JO_SHIFT
  const put = (a: string, like: string, t: string | null, cs = 1, rs = 1, add?: Record<string, unknown>) => {
    const src = by(like); let s = src.s
    if (add) { s = `jo_${a}`; styles[s] = { ...styles[src.s], ...add } }
    return { ...src, a, c: a.charCodeAt(0) - 64 - c1, r: Number(a.slice(1)) - r1, cs, rs, t, s }
  }
  const left = (row: number, label: string) => [put(`B${row}`, 'B5', label, 3), put(`E${row}`, 'C5', ':'), put(`F${row}`, 'D5', null)]
  const box = { v: 'top', pt: 11 }
  const req = (row: number, label: string) => [put(`B${row}`, 'B7', label, 3, 2, box), put(`E${row}`, 'E7', ':', 1, 2, box), put(`F${row}`, 'F7', null, 7, 2, box)]
  const cells = L.cells.filter((c: any) => { const row = c.r + r1; return row < 5 || row > 11 || (row < 7 && c.a >= 'G') })
  cells.push(...left(5, '  4. Customer Order No.'), ...left(6, '  5. Amend No.'), ...left(7, '  10. A/C Reg'),
    put('G7', 'G6', '11. MSN'), put('H7', 'H6', ':'), put('I7', 'I6', null), put('J7', 'J6', '12. A/C Hrs'), put('K7', 'K6', ': '), put('L7', 'L6', null),
    ...req(8, '  13. Main Request'), ...req(10, '  14. Additional Request'))
  return { ...L, cols, cells, styles }
}

/* DO: "f. Tear Down Report" disisipkan di 13. Document Shipped (Firman 24 Des). Strip report menjadi g, dan h = titik-titik
   (01(C) MAA01-01-2019 dihapus agar sama persis dengan contoh "8 FORM SYSTEM (1).xlsx"). Tinggi form tidak berubah. */
function doTearDown(L: any) {
  const by = (a: string) => L.cells.find((c: any) => c.a === a)
  const at = (a: string, from: string, t?: string) => { const row = Number(a.slice(1)); const src = by(from); return { ...src, a, r: row - L.area.r1, t: t ?? src.t } }
  const moved = [at('E32', 'E32', 'f.  Tear Down Report'), at('E33', 'E32', 'g.  Strip report'), at('E34', 'E34', 'h.  …....... …..........................................................')]
  const drop = ['E32', 'E33', 'E34']
  return { ...L, cells: [...L.cells.filter((c: any) => !drop.includes(c.a)), ...moved] }
}

export const LAYOUTS: Record<string, any> = { ...RAW, DO: doTearDown(RAW.DO), JO: joR1(RAW.JO), RQ: rqTatRows(RAW.RQ), SQ: sqNoBlack(sqLeadRemarks(RAW.SQ)), RN: rnFix(RAW.RN), RO: roTotals5(roComments(RAW.RO)) }
