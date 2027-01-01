import { fdate, acct, round2 } from './fmt'
import { BOLD, type Bound, type Spec } from './GridForm'
import { roTotals } from '@/lib/rules'

/* Print DTO = HANYA field yang ada pada form AT asli. Data internal (shelf life, expiry, kondisi, status inspeksi,
   lampiran, catatan internal PO, dst.) tidak ikut — komponen cetak hanya menerima DTO, bukan baris database.
   DTO dibangun dari transaksi database di src/print/build.ts. */

// ---------- RN · AT-008-R2
export interface RNPrint { no: string; supplier: string; yourRef: string; yourRefDate: string; ourRef: string; date: string; items: { desc: string; pn: string; sn: string; qty: number; uom?: string; conform: boolean }[]; missing: { desc: string; pn: string; qty: string }[]; docs: { po: boolean; dn: boolean; tag: boolean; other: boolean }; /** catatan Others, dicetak di iv: "Others (catatan)" */ otherNote?: string; nonconf: string; suggestion: string; receivedBy: string; receivedSig?: string | null }
export const RN_SPEC: Spec = { key: 'RN', data: ['L2', 'L8:L12', 'A16:P20', 'A23:P25', 'E29:F30', 'J30', 'O29:P30', 'E32', 'D33', 'A38'], items: { first: 16, last: 20, mode: 'pages' }, logo: 'Group 4', textBoxes: ['TextBox 2'],
  images: { recvSig: { from: 'A35', to: 'C37' } },   // tanda tangan digital penerima (Received by); tanggal di samping tanda tangan tidak dicetak (permintaan Firman 15 Des)
  // Kolom Qty disisipkan di dalam area Serial No. (K–N): Serial No. jadi K–L, Qty (qty + satuan) M–N; kolom lain tidak berubah. SN panjang dibungkus/dikecilkan.
  merge: Object.fromEntries([14, 16, 17, 18, 19, 20].map((r) => [`K${r}`, `K${r}:L${r}`])),
  add: { M14: { like: 'K14', to: 'N15', t: 'Qty' }, ...Object.fromEntries([16, 17, 18, 19, 20].map((r) => [`M${r}`, { like: `K${r}`, to: `N${r}` }])) },
  fit: [...[16, 17, 18, 19, 20].flatMap((r) => [`K${r}`, `M${r}`]), 'J30', 'L8', 'L9', 'L11'],
  scale: { K14: 0.85, M22: 0.9, D22: 0.9, E27: 0.9, O27: 0.9, B29: 0.72, J29: 0.72 },
  codeUp: 40 }   // "Form AT-008-R2 (Dec 16,2026)" menempel tepat di bawah garis kotak form (Firman 18 Des)
export function bindRN(p: RNPrint): { bound: Bound; pages: number } {
  // (7) label "Date" menjadi "Date RN" (tanggal RN diterbitkan)
  const c: Record<string, string> = { I12: '7.  Date RN', L2: p.no, L8: p.supplier, L9: p.yourRef === '-' ? '' : p.yourRef, L10: fdate(p.yourRefDate, 'd-mmm-yy'), L11: p.ourRef === '-' ? '' : p.ourRef, L12: fdate(p.date, 'd-mmm-yy'), A38: p.receivedBy, E32: p.nonconf, D33: p.suggestion }
  const yn = (a: string, b: string, v: boolean) => { c[a] = v ? '√' : ''; c[b] = v ? '' : '√' }
  yn('E29', 'F29', p.docs.po); yn('E30', 'F30', p.docs.dn); yn('O29', 'P29', p.docs.tag); yn('O30', 'P30', !!p.docs.other)
  // iv. Others: centang ikut dicetak; catatan Others dicetak di labelnya "Others (catatan)" (Firman 18 Des)
  const note = (p.otherNote ?? '').split('\n').map((x) => x.trim()).filter(Boolean).join('; ')
  c.J30 = note ? `Others (${note})` : 'Other'
  // Missing Item: dua kolom (kiri No/Description/Part Number/Qty, kanan sama) × 3 baris
  const ms = p.missing.length ? p.missing : [{ desc: 'NIL', pn: '', qty: '' }]
  if (!p.missing.length) c.J23 = 'NIL'
  ms.slice(0, 6).forEach((m, i) => { const row = 23 + (i % 3); const left = i < 3; const col = left ? { n: 'A', d: 'B', p: 'D', q: 'F' } : { n: 'I', d: 'J', p: 'M', q: 'P' }; if (p.missing.length) c[col.n + row] = String(i + 1); c[col.d + row] = m.desc; c[col.p + row] = m.pn; c[col.q + row] = m.qty })
  const rows = p.items.map((i, k) => ({ A: String(k + 1), B: i.desc, G: i.pn, K: i.sn, M: [i.qty ?? '', i.uom ?? ''].join(' ').trim(), O: i.conform ? '√' : '', P: i.conform ? '' : '√' }))
  return { bound: { cells: c, items: rows, images: { recvSig: p.receivedSig } }, pages: Math.max(1, Math.ceil(rows.length / 5)) }
}

// ---------- DO · AT-031
export const DO_DOCS = ['Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Tear Down Report', 'Strip report', 'Other'] as const
export interface DOPrint { no: string; toLines: string[]; yourRef: string; yourRefDate: string; ourRef: string; ourRefDate: string; date: string; shippedBy: string; receivedBy: string; /** tanggal terima customer, di "Date :" atas Received by */ receivedDate?: string; note?: string; items: { desc: string; pn: string; sn: string; qty: number; uom: string; remarks: string }[]; docs: Record<string, boolean> }
export const DO_SPEC: Spec = { key: 'DO', data: ['B7:B10', 'F7:F10', 'B13:H24', 'D31:D34', 'G31:G33', 'B39'], items: { first: 13, last: 24, mode: 'pages' }, logo: 'Group 4', textBoxes: ['TextBox 2', 'TextBox 5'], tbAlign: { 'TextBox 2': 'left', 'TextBox 5': 'left' }, tbBorder: { 'TextBox 2': 'left', 'TextBox 5': 'box' }, hr: [6], fit: ['B7'], overlays: { note: { from: 'C25', to: 'H28', font: 14, pad: 0 } },
  // blok tanda tangan: Shipped by (kotak kiri B–D) dan Received by (kotak kanan E–H) rata tengah di kotaknya
  // E39:G39 digabung: "Date : <tanggal diterima customer>" di atas Received by
  merge: { ...Object.fromEntries([40, 46, 47, 48].flatMap((r) => [[`B${r}`, `B${r}:D${r}`], [`E${r}`, `E${r}:H${r}`]])), E39: 'E39:G39' },
  center: [40, 46, 47, 48].flatMap((r) => [`B${r}`, `E${r}`]), scale: { B25: 0.85, E32: 0.85 }, codeUp: 20 }
const yesNo = (v: boolean) => `${v ? '☑' : '☐'} Yes      ${v ? '☐' : '☑'} No`
export function bindDO(p: DOPrint): { bound: Bound; pages: number } {
  const c: Record<string, string> = { B7: '2.      Deliver To : ' + (p.toLines[0] || ''), B8: p.toLines[1] || '', B9: p.toLines[2] || '', B10: p.toLines[3] || '', F7: ': ' + (p.yourRef || '-'), F8: ': ' + (p.yourRefDate ? fdate(p.yourRefDate, 'dd mmmm yyyy') : '-'), F9: ': ' + (p.ourRef || '-'), F10: ': ' + (p.ourRefDate ? fdate(p.ourRefDate, 'dd mmmm yyyy') : '-'), B46: '  ' + p.shippedBy, E46: p.receivedBy, E39: 'Date : ' + (p.receivedDate ? fdate(p.receivedDate, 'dd mmmm yyyy') : ''), B39: '  Date : ' + fdate(p.date, 'dd mmmm yyyy') }
  c.D31 = yesNo(!!p.docs['Certificate of Maintenance']); c.D32 = yesNo(!!p.docs['DGCA FORM 21-18']); c.D33 = yesNo(!!p.docs['FAA 8130-3']); c.D34 = yesNo(!!p.docs['C of C'])
  c.G31 = yesNo(!!p.docs['ATA 106']); c.G32 = yesNo(!!p.docs['Tear Down Report']); c.G33 = yesNo(!!p.docs['Strip report']);
  const rows = p.items.map((i, k) => ({ B: String(k + 1), C: i.desc, D: i.pn, E: i.sn, F: String(i.qty), G: i.uom, H: i.remarks }))
  return { bound: { cells: c, items: rows, text: { 'TextBox 5': ['1.     No:', '        ' + p.no] }, overlays: { note: p.note?.trim() ? p.note.trim().split(/\r?\n/) : [] } }, pages: Math.max(1, Math.ceil(rows.length / 12)) }
}

// ---------- JO · AT-009
export interface JOPrint { no: string; issuedBy: string; issuedSig?: string | null; ecd: string; customer: string; custRo: string; amend: string; part: string; pn: string; sn: string; qty: string; acReg: string; msn: string; acHours: string; main: string; add: string; date: string }
// fit: No. JO (JO-HR panjang) & Customer dikecilkan / turun 2–3 baris agar tidak merusak tata letak; issuedSig: tanda tangan digital penerbit
export const JO_SPEC: Spec = { key: 'JO', data: ['L2:L7', 'F5:F8', 'I5:I7', 'F10', 'D12'], logo: 'Picture 1', textBoxes: ['TextBox 2'], fit: ['L2', 'L4', 'F5', 'F6', 'F7', 'I7', 'L7'], images: { issuedSig: { from: 'B14', to: 'E14', dx: 18, h: 42 } },   // di ruang kosong antara Issued by dan nama, satu titik tengah dengan keduanya (padLeft 36 / 2)
  // Issued by / nama / PPIC rata tengah dengan patokan "Date : 18 Dec 2026" di atasnya (Firman 18 Des); nama penerbit menempel ke bawah barisnya
  merge: { B13: 'B13:E13', B14: 'B14:E14', B15: 'B15:E15' }, center: ['B13', 'B14', 'B15'], padLeft: { B13: 36, B14: 36, B15: 36 }, valign: { B14: 'bottom' }, nudge: { B14: 9 },
  scale: { B5: 0.9, B10: 0.9 },
  codeUp: 40 }   // "Form AT-009 R1 (23 Oct 2026)" menempel di bawah garis kotak form, mulai dari pojok kiri (Firman 21 Des)
export const bindJO = (p: JOPrint): { bound: Bound; pages: number } => ({ pages: 1, bound: { items: [], cells: { B14: '  ' + p.issuedBy, L2: p.no, L3: fdate(p.ecd, 'd mmm yyyy'), L4: p.customer, L5: p.sn, L6: p.qty, F5: p.custRo, F6: p.amend, I5: p.part, I6: p.pn, F7: p.acReg, I7: p.msn, L7: p.acHours, F8: p.main, F10: p.add, D12: fdate(p.date, 'd mmm yyyy') }, images: { issuedSig: p.issuedSig } } })

// ---------- PO · AT-069 (format sheet PO pada "ISIAN FIELD SESUAI DENGAN FORM.xlsx"; dirender oleh src/print/PoDoc.tsx)
/** (28) Tick box dokumen yang wajib disertakan vendor saat pengiriman (urutan sesuai form). */
export const PO_DOCS = ['Certificate of Conformance', 'DAC Form 21-18 Rev.1 (10/05)', 'FAA Form 8130 / JAR Form 1', 'Certificate of Origin', 'Packing Slip'] as const
/** Nilai awal PO baru (sama dengan default kolom di migration 20260101007100_po_form_at069.sql). */
export const PO_DEFAULTS = {
  bill_lines: ['PT AVTEK TRANSUTAMA', 'Jl. Kemukus No 32 Blok A18', 'Jakarta 11110', 'Phone : +62216900088', 'Tax Nbr. 0017776089037000'],
  ship_lines: ['PT AVTEK TRANSUTAMA', 'Pergudangan Bizhub, Blok GJ3-5-6', 'Jl Raya Serpong, Gunung Sindur', 'Bogor, Jawa Barat, Indonesia - 16340', 'Phone : +622175675007', 'exim@avtektransutama.com'],
  external_ref: 'PLEASE RELEASE THE ORDER SHIP COMPLETE. Kindly Notify once shipping paperwork and Tracking available',
  delivery_docs: ['Certificate of Conformance', 'FAA Form 8130 / JAR Form 1', 'Packing Slip'] as string[],
}
export interface POPrint {
  /** Notes item (0104): baris kosong lalu tiap notes satu baris tebal, Full Description s.d. Lead Time */ itemNotes?: string[]
  no: string; date: string; ref: string; vendorLines: string[]; billLines: string[]; shipLines: string[]; attn: string
  buyer: string; shipVia: string; method: string; terms: string; fob: string; cur: string
  items: { desc: string; remarks?: string; pn: string; qty: number; uom: string; cond: string; lead: string; price: number }[]
  /** (21) Comments or Special Instruction: Internal REF lalu baris komentar. */ internalRef: string; commentLines: string[]; externalRef: string
  disc: number; discPct?: number | null; vatRate: number; shipping: number; bank: number; misc: number; docs: string[]; signerName: string; signerTitle: string
}

// ---------- RO · AT-TBA
export interface ROPrint { signerName: string; signerTitle: string; no: string; date: string; ref: string; vendorLines: string[]; billLines: string[]; shipLines: string[]; buyer: string; shipVia: string; method: string; terms: string; fob: string; cur?: string; items: { desc: string; pn: string; sn: string; qty: number; uom: string; remarks: string; price: number; /** rincian paket (0100): harga ikut item utama di atasnya */ detail?: boolean }[]; commentLines: string[]; discount: number; discPct?: number | null; vatRate: number; /** Notes item (0103): tiap notes satu baris di bawah item terakhir, Full Description s.d. Remaks */ itemNotes?: string[] }
/* Total RO memakai roTotals (lib/rules, sama dengan layar): Sub Total → Discount (x%) → Total (= Sub Total − Discount) → Tax PPn x% → Grand Total
   (urutan contoh RO.034.11.2026, Firman 22 Des; layoutPatch roTotals5). Harga paket: item rincian tanpa nomor, harga item utama digabung setinggi paket. */
export const RO_SPEC: Spec = { key: 'RO', data: ['I4:I6', 'B14:B19', 'D14:D19', 'H14:H19', 'A22:I22', 'A27:I36', 'A38:A40', 'I37:I41'], items: { first: 27, last: 36, mode: 'grow', styleRow: 27 }, head: [24, 25], logo: 'Picture 2', overlays: { comments: { from: 'A38', to: 'D41', font: 11, grow: true } }, itemSpan: ['H', 'I'],
  // Pak Donny (22 Des): nama vendor panjang memakai kolom B–C dan dibungkus bila masih panjang, tidak menimpa Bill To (tidak saling menimpa); Comments memanjang sesuai isi (EO, referensi tambahan)
  merge: Object.fromEntries([14, 15, 16, 17, 18, 19].map((r) => [`B${r}`, `B${r}:C${r}`])), fit: [14, 15, 16, 17, 18, 19].map((r) => `B${r}`),
  scale: { A21: 0.88, C24: 0.86, D24: 0.86 } }
const pctTxt = (n: number) => String(Number(n)).replace('.', ',')
export function bindRO(p: ROPrint): { bound: Bound; pages: number } {
  const t = roTotals(p.items.map((i) => ({ qty: i.qty, unit_price: i.price })), p.vatRate, p.discount); const cur = p.cur || 'IDR'
  const c: Record<string, string> = { B48: p.signerName, B49: p.signerTitle, H4: 'RO #', I4: p.no, I5: fdate(p.date, 'd-mmm-yy'), I6: p.ref, A22: p.buyer, B22: p.shipVia, C22: p.method, G22: p.terms, I22: p.fob, I37: acct(cur, t.sub, 2), I38: acct(cur, t.discount, 2), I39: acct(cur, round2(t.sub - t.discount), 2), I40: acct(cur, t.ppn, 2), I41: acct(cur, t.grand, 2),
    E38: p.discPct !== null && p.discPct !== undefined ? `Discount ${pctTxt(p.discPct)}%` : 'Discount', E40: `Tax PPn ${pctTxt(p.vatRate)}%` }
  p.vendorLines.slice(0, 6).forEach((l, i) => { c['B' + (14 + i)] = l }); p.billLines.slice(0, 6).forEach((l, i) => { c['D' + (14 + i)] = l }); p.shipLines.slice(0, 6).forEach((l, i) => { c['H' + (14 + i)] = l })
  // paket = item utama + rincian berurutan di bawahnya; nomor Item No. hanya untuk item bukan-rincian
  let no = 0, lead = -1
  const rows = p.items.map((i, k) => {
    if (!i.detail || lead < 0) { lead = k; no++ }
    const L = p.items[lead]; const pkg = p.items[k + 1]?.detail || i.detail ? String(lead) : ''
    const b = (s: string) => (pkg && k === lead && s ? BOLD + s : s)
    return { A: i.detail && k !== lead ? '' : String(no), B: b(i.desc), C: b(i.pn), D: b(i.sn), E: b(String(i.qty)), F: b(i.uom), G: b(i.remarks),
      H: acct(cur, L.price, 2), I: acct(cur, round2(L.qty * L.price), 2), _pkg: pkg }
  })
  // Notes item (Firman 22 Des): setelah satu baris kosong di bawah item terakhir, tiap notes satu baris tebal, digabung Full Description s.d. Remaks; tinggi baris mengikuti teks
  const blank = { A: '', B: '', C: '', D: '', E: '', F: '', G: '', H: '', I: '', _pkg: '' }
  const notes = (p.itemNotes ?? []).map((s) => s.trim()).filter(Boolean)
  if (notes.length) rows.push(blank, ...notes.map((s) => ({ ...blank, B: BOLD + s, _wide: 'B:G' })))
  return { bound: { cells: c, items: rows, overlays: { comments: p.commentLines } }, pages: 1 }
}

// ---------- Standard Conditions, WORK PACKAGE, judul kelompok item (RQ & SQ)
export interface WorkPackage { description?: string; aircraft_model?: string; registration?: string; serial_number?: string; aircraft_owner?: string }
export const WORK_PACKAGE_FIELDS: { key: keyof WorkPackage; label: string }[] = [
  { key: 'description', label: 'Description' }, { key: 'aircraft_model', label: 'Aircraft Model' }, { key: 'registration', label: 'Registration' },
  { key: 'serial_number', label: 'Serial Number' }, { key: 'aircraft_owner', label: 'Aircraft Owner' },
]
/** Blok WORK PACKAGE (contoh RQ.459): judul + baris berisi; kosong bila tidak ada isian. */
export const workPackageLines = (w?: WorkPackage) => {
  const rows = WORK_PACKAGE_FIELDS.filter((f) => w?.[f.key]?.trim()).map((f) => `${BOLD}${f.label} : ${w![f.key]!.trim()}`)
  return rows.length ? [BOLD + 'WORK PACKAGE', ...rows] : []
}
/* Catatan dicetak seperti diketik. Judul (huruf kapital semua, mis. "NOTE :", "TERM OF PAYMENT :") dicetak tebal.
   Baris bernomor (1. / a) / -), judul, dan kalimat pengantar yang diakhiri ":" tidak diberi tanda; baris lain diberi "- "
   seperti template lama (contoh "- Franco : Jakarta"). */
export function formatConditions(lines: string[]): string[] {
  return lines.filter((x, i, a) => x.trim() || (i > 0 && i < a.length - 1)).map((raw) => {
    const t = raw.replace(/\s+$/, ''); const s = t.trim()
    if (!s) return ''
    const numbered = /^(\d+[.)]|[a-zA-Z][.)]|[-•*])\s?/.test(s) && !/^[a-zA-Z][.)]\S/.test(s)
    const heading = !numbered && /[A-Z]/.test(s) && !/[a-z]/.test(s) && s.replace(/[^A-Z]/g, '').length >= 3
    if (heading) return BOLD + s
    return numbered || s.endsWith(':') ? t : '- ' + s
  })
}
/** Baris item tabel RQ/SQ: judul kelompok (tebal, tanpa nomor/harga) disisipkan di atas item; nomor hanya untuk item.
    Harga paket (0147, sama dengan RO 0100): paket = item utama + rincian berurutan di bawahnya. Rincian tanpa nomor; Unit Price (H) dan
    Total (I) item utama digabung setinggi paket lewat `_pkg`; baris item utama dicetak tebal. */
function itemRows<T extends { section?: string; detail?: boolean }>(items: T[], cell: (i: T) => Record<string, string>, price: (i: T) => { H: string; I: string }): Record<string, string>[] {
  const out: Record<string, string>[] = []; let no = 0, lead = -1
  items.forEach((i, k) => {
    const sub = !!i.detail && lead >= 0
    if (!sub) { lead = k; no++ }
    const pkg: Record<string, string> = sub || items[k + 1]?.detail ? { _pkg: String(lead) } : {}
    const p = price(items[lead])
    if (i.section?.trim()) out.push({ C: BOLD + i.section.trim(), ...(sub ? { ...p, ...pkg } : {}) })
    const c = cell(i)
    if (pkg._pkg && !sub) for (const [a, v] of Object.entries(c)) if (v) c[a] = BOLD + v
    out.push({ B: sub ? '' : String(no), ...c, ...p, ...pkg })
  })
  return out
}
const lastHeader = (base: string, items: { note?: string }[], hasBase: boolean) => (items.some((i) => i.note?.trim()) ? (hasBase ? `${base.trim()} / Remarks` : 'Remarks') : base)

// ---------- RQ · Request Quotation (template sheet RQ.431)
export interface PrintIssuer { name: string; address: string; phone: string; email: string }
export interface RQPrint { no: string; date: string; issuer: PrintIssuer; customerLines: string[]; attention: string; reference: string; validUntil: string; paymentTerms: string; preparedBy: string; preparedTitle: string; preparedSig?: string | null; customerName?: string; customerSig?: string | null; cur: string; items: { desc: string; pn: string; qty: number; uom: string; unitPrice: number; tat: string; note?: string; section?: string; detail?: boolean }[]; conditions: string[]; taxRate: number; workPackage?: WorkPackage
  /** Subject / narasi bebas di atas tabel item (kosong = kalimat bawaan template). */ intro?: string
  /** No. WO Customer / kontrak dan tanggalnya, tercetak di bawah "Approved by Customer". */ customerWo?: string; customerWoDate?: string
  /** Narasi penutup, tercetak di bawah Standard Conditions seperti diketik. */ closing?: string
  /** Notes item (0114, 0149): tiap notes satu baris di bawah item terakhir; Qty, UOM, harga opsional. */ itemNotes?: QuoteNotePrint[] }
export interface QuoteNotePrint { text: string; qty: number; uom: string; unitPrice: number }
/** Notes item RQ/SQ (Firman 31 Des, 0149): satu baris kosong, lalu tiap notes satu baris tanpa penggabungan kolom: teks tebal di Description,
    Qty / UOM / harga di kolomnya masing-masing (kosong bila tidak diisi). */
const noteRows = (notes: QuoteNotePrint[] | undefined, qtyCol: string, uomCol: string, price: (i: QuoteNotePrint) => { H: string; I: string }): Record<string, string>[] => {
  const n = (notes ?? []).filter((x) => x.text.trim())
  return n.length ? [{}, ...n.map((x) => ({ C: BOLD + x.text.trim(), ...(x.qty > 0 ? { [qtyCol]: String(x.qty) } : {}), ...(x.uom.trim() ? { [uomCol]: x.uom.trim() } : {}), ...(x.unitPrice > 0 ? price(x) : {}) }))] : []
}
/** Narasi bebas: dicetak seperti diketik; judul berhuruf kapital semua dicetak tebal. */
export const introLines = (s?: string) => {
  const ls = (s ?? '').replace(/\s+$/, '').split(/\r?\n/).map((x) => x.replace(/\s+$/, ''))
  return ls.length === 1 && !ls[0] ? [] : ls.map((x) => (/[A-Z]/.test(x) && !/[a-z]/.test(x) && x.replace(/[^A-Z]/g, '').length >= 3 ? BOLD + x : x))
}
/** Subject / narasi di atas tabel item (RQ/SQ): semua baris dicetak tebal, termasuk yang diketik manual (Firman 31 Des). */
const subjectLines = (s?: string) => introLines(s).map((x) => (!x || x.startsWith(BOLD) ? x : BOLD + x))
/** Standard Conditions + narasi penutup (dipisah satu baris kosong). */
const condLines = (p: { conditions: string[]; closing?: string }) => { const cl = introLines(p.closing); return [...formatConditions(p.conditions), ...(cl.length ? ['', ...cl] : [])] }
const woLines = (p: { customerWo?: string; customerWoDate?: string }, fmt: Parameters<typeof fdate>[1]) =>
  p.customerWo?.trim() ? [`WO No. : ${p.customerWo.trim()}`, ...(p.customerWoDate ? [`Date : ${fdate(p.customerWoDate, fmt)}`] : [])] : []
export const rqTotals = (p: { items: { qty: number; unitPrice: number }[]; taxRate: number }) => { const sub = round2(p.items.reduce((n, i) => n + i.qty * i.unitPrice, 0)); const tax = round2(sub * p.taxRate / 100); return { sub, tax, grand: round2(sub + tax) } }
export const RQ_SPEC: Spec = { key: 'RQ', data: ['C13:C18', 'J14:J19', 'B24:J51', 'B56:B60', 'I55:I57', 'C62'], itemSpan: ['H', 'I'], items: { first: 24, last: 51, mode: 'grow', styleRow: 31 }, head: [22, 22], logo: 'Picture 1', overlays: { workpkg: { from: 'C19', to: 'H20', font: 11, grow: true }, intro: { from: 'B21', to: 'J21', font: 13, grow: true }, conditions: { from: 'B56', to: 'G60', font: 11, grow: true }, custwo: { from: 'H70', to: 'I70', font: 13, grow: true, align: 'center' } }, images: { preparedSig: { from: 'B64', to: 'C68' }, customerSig: { from: 'H64', to: 'I68' } },
  // "Date :" (B62, kolom No. yang sempit) dan tanggal (C62) saling menimpa → satu teks di B62:D62
  merge: { B62: 'B62:D62' } }
/** Perkiraan lebar teks KAPITAL (em) untuk Tahoma / Trebuchet MS, dengan sedikit cadangan. */
const capsEm = (s: string, bold: boolean) => [...s.toUpperCase()].reduce((n, ch) => n + (/[WM@%]/.test(ch) ? 0.92 : /[IJ.,:;'()\-/ ]/.test(ch) ? 0.4 : /\d/.test(ch) ? 0.56 : 0.66), 0) * (bold ? 1.1 : 1)
const wrapCaps = (s: string, max: number, px: number, bold: boolean): string[] => {
  const w = (t: string) => capsEm(t, bold) * px; const out: string[] = []; let cur = ''
  for (let word of s.split(/\s+/).filter(Boolean)) {
    if (cur && w(`${cur} ${word}`) > max) { out.push(cur); cur = '' }
    while (w(word) > max) { let k = word.length - 1; while (k > 1 && w(word.slice(0, k)) > max) k--; out.push(word.slice(0, k)); word = word.slice(k) }   // kata tanpa spasi yang melebihi lebar
    cur = cur ? `${cur} ${word}` : word
  }
  return cur ? [...out, cur] : out
}
/** Blok customer RQ / SQ (kolom C, baris first sampai last): teks turun baris sebelum kotak QUOTATION di kanannya (max px).
    Bila barisnya tidak cukup, hurufnya dikecilkan sampai muat. Baris attn = baris Attn. */
function customerCells(lines: string[], attn: string, o: { first: number; last: number; attnRow: number; max: number; px: number }): { cells: Record<string, string>; scale: Record<string, number> } {
  const rows = o.last - o.first + 1; const fit = (k: number) => lines.flatMap((l, i) => wrapCaps(l, o.max, o.px * k, i === 0))
  let k = 1; while (k > 0.4 && fit(k).length > rows) k -= 0.05
  // nama bisa memakan lebih dari satu baris: tetap tebal di baris lanjutannya
  const nameRows = lines.length ? wrapCaps(lines[0], o.max, o.px * k, true).length : 0
  const cells: Record<string, string> = {}; const scale: Record<string, number> = {}
  fit(k).slice(0, rows).forEach((l, i) => { cells[`C${o.first + i}`] = (i > 0 && i < nameRows ? BOLD : '') + l; if (k < 1) scale[`C${o.first + i}`] = k })
  cells[`C${o.attnRow}`] = attn; const aw = capsEm(attn, true) * o.px; if (aw > o.max) scale[`C${o.attnRow}`] = Math.max(0.5, o.max / aw)
  return { cells, scale }
}
export function bindRQ(p: RQPrint): { bound: Bound; pages: number } {
  const t = rqTotals({ items: [...p.items, ...(p.itemNotes ?? [])], taxRate: p.taxRate }); const dec = p.cur === 'IDR' ? 0 : 2
  const c: Record<string, string> = { J14: p.no, J15: fdate(p.date, 'dd/mmm/yy'), J16: p.reference, J17: fdate(p.validUntil, 'dd/mmm/yy'), J18: p.paymentTerms, J19: p.preparedBy, B62: 'Date : ' + fdate(p.date, 'd-mmm-yy'), C62: '', H56: `Vat ( ${p.taxRate} % )`, I55: acct(p.cur, t.sub, dec), I56: acct(p.cur, t.tax, dec), I57: acct(p.cur, t.grand, dec), B69: p.preparedBy, B70: p.preparedTitle, ...issuerCells(p.issuer), ...(p.customerName ? { H69: `     ( ${p.customerName} )` } : {}) }
  const cust = customerCells(p.customerLines, p.attention ? 'Attn. : ' + p.attention : '', { first: 13, last: 17, attnRow: 18, max: 580, px: 14.7 }); Object.assign(c, cust.cells)
  c.J22 = lastHeader('TAT', p.items, p.items.some((i) => i.tat?.trim()))
  const intro = subjectLines(p.intro); if (intro.length) c.B21 = ''
  const price = (i: { qty: number; unitPrice: number }) => ({ H: acct(p.cur, i.unitPrice, dec), I: acct(p.cur, round2(i.qty * i.unitPrice), dec) })
  const rows = itemRows(p.items, (i) => ({ C: i.desc, E: i.pn, F: String(i.qty), G: i.uom, J: [i.tat, i.note?.trim()].filter(Boolean).join('\n') }),
    price)
  rows.push(...noteRows(p.itemNotes, 'F', 'G', price))
  return { bound: { cells: c, scale: cust.scale, items: rows, overlays: { workpkg: workPackageLines(p.workPackage), intro, conditions: condLines(p), custwo: woLines(p, 'd-mmm-yy') }, images: { preparedSig: p.preparedSig, customerSig: p.customerSig } }, pages: 1 }
}
/** Blok PT kiri atas (B6:B9) sama posisinya pada RQ.431 dan SQ.151. */
const issuerCells = (i: PrintIssuer): Record<string, string> => ({ B6: i.name, B7: i.address, B8: i.phone ? `Telp: ${i.phone}` : '', B9: i.email ? `Email : ${i.email}` : '' })

// ---------- SQ · Sales Quotation (template sheet SQ.151 pada 2-SQ.151 - 160.xlsx)
/* Rumus mengikuti sel workbook: Total Price = Qty × Unit Price (I25); Sub Total = Σ (I28); VAT = Sub Total × rate (I29 = I28×11%);
   Total = Sub Total + VAT (I30). Lead Time memakai kolom tat; Cond memakai quotation_items.cond. */
export interface SQPrint extends Omit<RQPrint, 'items'> { items: { desc: string; pn: string; qty: number; uom: string; cond: string; unitPrice: number; lead: string; note?: string; section?: string; detail?: boolean }[] }
// Tabel item SQ: Lead Time (J) dan Remarks (K) kolom terpisah bersebelahan (layout dipecah di layoutPatch.ts); fit = header dikecilkan bila tidak muat
export const SQ_SPEC: Spec = { key: 'SQ', fit: ['J23'], scale: { K23: 0.75 }, data: ['C14:C20', 'J15:J20', 'B24:K27', 'B29:B32', 'I28:I30', 'C42'], itemSpan: ['H', 'I'], items: { first: 24, last: 27, mode: 'grow', styleRow: 25 }, head: [23, 23], logo: 'Picture 3', overlays: { intro: { from: 'B22', to: 'K22', font: 13, grow: true }, conditions: { from: 'B29', to: 'G32', font: 10, grow: true }, custwo: { from: 'I44', to: 'K45', font: 13, align: 'center' } }, images: { preparedSig: { from: 'C37', to: 'C41' }, customerSig: { from: 'I37', to: 'K41' } } }
export function bindSQ(p: SQPrint): { bound: Bound; pages: number } {
  const t = rqTotals({ items: [...p.items, ...(p.itemNotes ?? [])], taxRate: p.taxRate }); const dec = p.cur === 'IDR' ? 0 : 2
  const c: Record<string, string> = { J15: p.no, J16: fdate(p.date, 'd mmmm yyyy'), J17: p.reference, J18: fdate(p.validUntil, 'd mmmm yyyy'), J19: p.paymentTerms, J20: p.preparedBy, H29: `VAT (${p.taxRate}%)`, I28: acct(p.cur, t.sub, dec), I29: acct(p.cur, t.tax, dec), I30: acct(p.cur, t.grand, dec), C42: p.preparedBy, C43: p.preparedTitle, ...issuerCells(p.issuer), ...(p.customerName ? { I42: `( ${p.customerName} )` } : {}) }
  const cust = customerCells(p.customerLines, p.attention ? 'Attn : ' + p.attention : '', { first: 14, last: 19, attnRow: 20, max: 560, px: 14.7 }); Object.assign(c, cust.cells)
  c.J23 = 'Lead Time'; c.K23 = 'Remarks'
  const intro = subjectLines(p.intro); if (intro.length) c.B22 = ''
  const price = (i: { qty: number; unitPrice: number }) => ({ H: acct(p.cur, i.unitPrice, dec), I: acct(p.cur, round2(i.qty * i.unitPrice), dec) })
  const rows = itemRows(p.items, (i) => ({ C: i.desc, D: i.pn, E: String(i.qty), F: i.uom, G: i.cond, J: i.lead ?? '', K: i.note?.trim() ?? '' }),
    price)
  rows.push(...noteRows(p.itemNotes, 'E', 'F', price))
  return { bound: { cells: c, scale: cust.scale, items: rows, overlays: { intro, conditions: condLines(p), custwo: woLines(p, 'd mmmm yyyy') }, images: { preparedSig: p.preparedSig, customerSig: p.customerSig } }, pages: 1 }
}

// ---------- MT · AT-011 dan Pick List · AT-074 (tanpa workbook; mengikuti halaman PDF form)
export interface MTPrint { date: string; no: string; requirement: string; jo: string; /** WO customer (0097): tercetak di samping JO, "4. JO / WO : jo / wo". */ wo: string; customer: string; description: string; pn: string; sn: string; ecd: string; items: { desc: string; pn: string; alt: string; sn: string; qty: number; uom: string; issued: number | null; bal: number | null; remarks: string }[]; requestedBy: string; storeKeeper?: string; approvedBy?: string
  requestedSig?: string | null; storeSig?: string | null; approvedSig?: string | null }
/** Kotak kategori Pick List (AT-074): pilihan di sistem = kotak tercetak. */
export const PL_CATEGORIES = ['TOOLS', 'CHEMICAL', 'PAINT', 'COMPONENT', 'LOCAL PART', 'SPARE PART']
export interface PLPrint { /** (15) Pick List No. */ no: string; name: string; jo: string; date: string; wo: string; takeAt: string; returnAt: string; cats: string[]; items: { desc: string; pn: string; qty: number; remarks: string }[]; receivedBy: string; onDuty: string }
