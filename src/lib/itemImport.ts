/**
 * Import item dokumen (RQ/SQ, MT, DO, Saldo Awal) dari Excel / CSV.
 * Judul kolom dicari di 20 baris teratas setiap sheet dan dicocokkan lewat nama/alias (huruf besar-kecil, spasi, titik,
 * garis miring diabaikan). Wajib: PART NUMBER dan QTY. Setiap baris lalu dicocokkan ke Master Part Number oleh form.
 */
import { categoryOf } from '@/lib/masterSheet'
import { dateOf, qtyOf, splitPns } from '@/lib/stockImport'
import { knownUoms, matchUom } from '@/lib/uom'
import type { MatCategory } from '@/lib/types'
import type { SheetSpec, SheetTable } from '@/lib/xlsx'

export type ItemField = 'pn' | 'description' | 'qty' | 'alt_pn' | 'alt_qty' | 'uom' | 'sn' | 'unit_price' | 'cond' | 'tat' | 'remarks' | 'section' | 'cost_price' | 'markup_pct'
  | 'category' | 'manufacturer' | 'condition' | 'expiry' | 'batch' | 'store' | 'rack' | 'status'

export const ITEM_COLS: Record<ItemField, { header: string; aliases: string[]; help: string; example: string }> = {
  pn: { header: 'PART NUMBER', aliases: ['PN', 'P/N', 'PART NO', 'PARTNUMBER'], help: 'Wajib. Dicocokkan ke Master Part Number (huruf besar-kecil diabaikan).', example: '23081-018' },
  description: { header: 'DESCRIPTION', aliases: ['DESC', 'NAMA BARANG', 'NAMA', 'DESCRIPTION ITEM', 'ITEM'], help: 'PN terdaftar: diambil dari Master. PN belum terdaftar: wajib diisi.', example: 'FILTER ELEMENT' },
  qty: { header: 'QTY', aliases: ['QUANTITY', 'JUMLAH', 'QTY REQUEST', 'QTY.', 'QTY PN', 'QTY OEM'], help: 'Wajib, lebih dari 0.', example: '2' },
  alt_pn: { header: 'ALT. PART NUMBER', aliases: ['ALT PN', 'ALT P/N', 'ALTERNATE', 'ALTERNATE PN', 'PN ALT'], help: 'Opsional; PN alternate, wajib bila QTY (ALT.PN) diisi.', example: '' },
  alt_qty: { header: 'QTY (ALT.PN)', aliases: ['QTY ALT', 'QTY ALTERNATE', 'QTY PN ALT', 'ALT QTY'], help: 'Opsional; qty PN alternate, menjadi baris tersendiri pada PN alternate. QTY boleh 0 bila kolom ini diisi.', example: '' },
  uom: { header: 'UOM', aliases: ['UNIT', 'SATUAN', 'UOM.'], help: 'Kosong = UOM Master PN (PN baru: Each). Singkatan EA, LTR, GAL, KG, FT, M dikenali.', example: 'Each' },
  sn: { header: 'SERIAL NUMBER', aliases: ['SN', 'S/N', 'SERIAL NO', 'SERIAL'], help: 'Opsional.', example: '' },
  unit_price: { header: 'UNIT PRICE', aliases: ['PRICE', 'HARGA', 'HARGA SATUAN', 'UNITPRICE'], help: 'Opsional; angka dalam mata uang dokumen.', example: '1500' },
  cond: { header: 'COND', aliases: ['CONDITION CODE', 'KONDISI JUAL'], help: 'Opsional (SQ), mis. NE, OH, SV.', example: 'NE' },
  tat: { header: 'LEAD TIME', aliases: ['TAT', 'LEADTIME', 'LEAD TIME / TAT'], help: 'Opsional (SQ: Lead Time; RQ: TAT).', example: '2 WEEKS' },
  remarks: { header: 'REMARKS', aliases: ['REMARK', 'NOTE', 'NOTES', 'KETERANGAN', 'CATATAN'], help: 'Opsional.', example: '' },
  section: { header: 'JUDUL KELOMPOK', aliases: ['SECTION', 'GROUP', 'KELOMPOK'], help: 'Opsional; judul header baru, dicetak tebal di atas baris tersebut. Baris di bawahnya yang kolom ini kosong menjadi row header yang sama.', example: '' },
  cost_price: { header: 'HARGA MODAL', aliases: ['COST', 'COST PRICE', 'MODAL'], help: 'Opsional (IDR, internal).', example: '' },
  markup_pct: { header: 'MARKUP %', aliases: ['MARKUP', 'MARGIN', 'MARGIN %'], help: 'Opsional; dipakai bila Unit Price kosong dan Harga Modal diisi.', example: '' },
  category: { header: 'KATEGORI', aliases: ['CATEGORY', 'TYPE', 'MATERIAL CATEGORY'], help: 'Opsional, untuk PN baru (EXP / ROT / CON / TOOLS atau nama kategori).', example: '' },
  manufacturer: { header: 'MANUFACTURER', aliases: ['MANUFACTURE', 'MFR', 'PABRIKAN'], help: 'Opsional.', example: '' },
  condition: { header: 'CONDITION', aliases: ['KONDISI', 'STATUS BARANG'], help: 'Opsional, mis. NEW, SVC, U/S.', example: '' },
  expiry: { header: 'EXP. DATE', aliases: ['EXP DATE', 'EXPIRY', 'EXPIRY DATE', 'EXPIRED DATE', 'EXPIRY_DATE', 'KEDALUWARSA', 'SELF LIVE', 'SELF LIFE', 'SHELF LIFE'], help: 'Opsional (tanggal Excel, 2026-12-31, 31/12/2026, 31-Dec-26).', example: '' },
  batch: { header: 'BATCH / LOT', aliases: ['BATCH', 'LOT', 'BATCH LOT', 'BATCH_LOT', 'BATCH NO', 'LOT NO'], help: 'Opsional.', example: '' },
  store: { header: 'LOCATION STORE', aliases: ['STORE', 'STORE LOCATION', 'STORE_LOCATION', 'LOCATION', 'LOKASI'], help: 'Opsional.', example: '' },
  rack: { header: 'LOCATION RACK', aliases: ['RACK', 'RAK'], help: 'Opsional.', example: '' },
  status: { header: 'STATUS', aliases: ['LOT STATUS'], help: 'Opsional: Available (bawaan) atau Hold. Isian lain (mis. NEW, SVC) dibaca sebagai kondisi barang.', example: '' },
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '')
const keys = (f: ItemField) => { const c = ITEM_COLS[f]; return [c.header, f, ...c.aliases].map(norm) }

/** Indeks kolom per field (-1 = tidak ada). Wajib PART NUMBER dan QTY. */
export function mapItemHeader(head: string[], fields: readonly ItemField[]) {
  const h = head.map((x) => norm(x ?? '')); const idx = {} as Record<ItemField, number>
  for (const f of fields) idx[f] = h.indexOf(keys(f).find((n) => h.includes(n)) ?? '\0')   // nama utama didahulukan
  return { idx, ok: idx.pn >= 0 && idx.qty >= 0 }
}

/** Sheet & baris judul pertama yang memuat PART NUMBER dan QTY (20 baris teratas). */
export function findItemSheet(book: SheetTable[], fields: readonly ItemField[]) {
  for (const s of book) for (let i = 0; i < Math.min(20, s.rows.length); i++) {
    const m = mapItemHeader(s.rows[i] ?? [], fields); if (m.ok) return { sheet: s, row: i, idx: m.idx }
  }
  return null
}

/** Angka harga: 1500 · 1.500.000 · 1,500,000.50 · 1.500,50 · 12,5. null = bukan angka. */
export function priceOf(v: string): number | null {
  let s = v.trim().replace(/\s/g, '').replace(/^(rp|idr|usd|eur|gbp|sgd|aud|\$|€|£)\.?/i, '')
  if (!s || /^-+$/.test(s)) return 0
  const dot = s.lastIndexOf('.'), com = s.lastIndexOf(',')
  if (dot >= 0 && com >= 0) s = dot > com ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.')
  else if (com >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.')
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '')
  const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : null
}

export interface ItemRow {
  line: number; pn: string; qty: number; description: string; uom: string; sn: string; unit_price: number | null; cond: string; tat: string; remarks: string
  section: string; cost_price: number | null; markup_pct: number | null; category: MatCategory | ''; manufacturer: string; condition: string; expiry: string
  batch: string; store: string; rack: string; status: 'Available' | 'Hold'; /** Baris qty PN alternate (QTY ALT.PN). */ alt?: boolean; error?: string; warn?: string
}

/** Baris data di bawah judul → item. QTY (ALT.PN) > 0 menambah satu baris pada PN alternate. Baris tanpa PN & qty dilewati; error = baris ditolak (ditampilkan di preview). */
export function planItems(rows: string[][], headRow: number, idx: Record<ItemField, number>, pnOptional = false): ItemRow[] {
  const out: ItemRow[] = []; const uoms = knownUoms()
  rows.slice(headRow + 1).forEach((r, k) => {
    const g = (f: ItemField) => (idx[f] !== undefined && idx[f] >= 0 ? (r[idx[f]] ?? '').trim() : '')
    if (!g('pn') && !g('qty') && !g('alt_qty') && !g('description')) return
    const errs: string[] = []; const warns: string[] = []
    const qty = qtyOf(g('qty')), altQty = qtyOf(g('alt_qty')); const onlyAlt = qty === 0 && !!altQty
    if (!g('pn') && !pnOptional) errs.push('Part Number kosong')
    if (!g('pn') && pnOptional && !g('description')) errs.push('Description wajib diisi bila PN dikosongkan')
    if (altQty === null) errs.push(`Qty ALT.PN tidak valid (${g('alt_qty')})`)
    if (!onlyAlt && (qty === null || !(qty > 0))) errs.push(`Qty tidak valid (${g('qty') || 'kosong'})`)
    const u = g('uom'); const uom = u ? matchUom(uoms, u) ?? u : ''
    if (u && !matchUom(uoms, u)) warns.push(`UOM "${u}" tidak ada di daftar UOM (tetap dipakai seperti diketik)`)
    const num = (f: ItemField) => { const v = g(f); if (!v) return null; const n = priceOf(v); if (n === null) errs.push(`${ITEM_COLS[f].header} bukan angka (${v})`); return n }
    const exp = g('expiry') ? dateOf(g('expiry')) : ''
    if (exp === null) errs.push(`EXP. DATE tidak dikenali (${g('expiry')})`)
    const cat = g('category') ? categoryOf(g('category')) : null
    if (g('category') && !cat) warns.push(`Kategori "${g('category')}" tidak dikenali (dikosongkan)`)
    const st = g('status').toLowerCase()
    const row: ItemRow = {
      line: headRow + k + 2, pn: g('pn'), qty: qty ?? 0, description: g('description'), uom, sn: g('sn'),
      unit_price: num('unit_price'), cond: g('cond').toUpperCase(), tat: g('tat'), remarks: g('remarks'), section: g('section'), cost_price: num('cost_price'), markup_pct: num('markup_pct'),
      category: cat ?? '', manufacturer: g('manufacturer'), condition: g('condition') || (st && !/^(hold|available|-)$/.test(st) ? g('status').toUpperCase() : ''), expiry: exp ?? '', batch: g('batch'), store: g('store'), rack: g('rack'),
      status: st === 'hold' ? 'Hold' : 'Available',
      ...(errs.length ? { error: errs.join('; ') } : {}), ...(warns.length ? { warn: warns.join('; ') } : {}),
    }
    if (!onlyAlt) out.push(row)
    if (altQty) {
      const alts = splitPns(g('alt_pn')); const bad = alts.length === 1 ? '' : alts.length ? 'ALT. PART NUMBER berisi lebih dari satu PN; pisahkan per baris' : 'QTY (ALT.PN) diisi tetapi ALT. PART NUMBER kosong'
      const error = [bad, onlyAlt ? row.error : ''].filter(Boolean).join('; ') || row.error
      out.push({ ...row, pn: alts.join(', '), qty: altQty, alt: true, warn: [`PN alternate dari ${row.pn || '-'}.`, row.warn].filter(Boolean).join(' '), error })
    }
  })
  return out
}

/** Template Excel untuk kolom form tertentu: baris 1 judul kolom, baris 2 contoh, sheet kedua petunjuk. */
export function itemTemplate(fields: readonly ItemField[], title: string, pnOptional = false): SheetSpec[] {
  return [
    { name: 'Item', rows: [fields.map((f) => ITEM_COLS[f].header), fields.map((f) => ITEM_COLS[f].example)], headerRow: 0, freeze: 1, widths: fields.map((f) => (f === 'description' || f === 'remarks' ? 36 : f === 'pn' ? 22 : 16)) },
    { name: 'Petunjuk', rows: [[`Import item ${title}`], [], ['Kolom', 'Keterangan'], ...fields.map((f) => [ITEM_COLS[f].header, f === 'pn' && pnOptional ? 'Opsional; boleh dikosongkan bila DESCRIPTION terisi. Dicocokkan ke Master Part Number.' : f === 'description' && fields.includes('section') ? 'Opsional; PN terdaftar memakai Description dari Master.' : ITEM_COLS[f].help]),
      [], ['Catatan', 'Hapus baris contoh sebelum mengimpor. Judul kolom boleh berada di 20 baris teratas; urutan kolom bebas; kolom yang tidak dikenal diabaikan.']],
      headerRow: 2, titleRow: 0, widths: [22, 90] },
  ]
}
