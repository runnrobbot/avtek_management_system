/**
 * Import stok awal dari rekap Store (mis. sheet "INVENTORY STOCK" Pak Donny) → Saldo Awal (OPENING) di Stock Ledger.
 * Format fleksibel: judul kolom dicari di 20 baris teratas setiap sheet dan dicocokkan lewat nama/alias (huruf besar-kecil,
 * spasi, titik, dan tanda kurung diabaikan). Wajib: PART NUMBER dan QTY. Satu baris dapat berisi qty PN (OEM) dan qty
 * PN alternate (QTY ALT.PN); masing-masing menjadi lot pada PN-nya sendiri.
 */
import { categoryOf } from '@/lib/masterSheet'
import { knownUoms, matchUom } from '@/lib/uom'
import type { MatCategory } from '@/lib/types'
import { XF, type SheetSpec, type SheetTable } from '@/lib/xlsx'

export type StockField = 'pn' | 'qty' | 'alt_pn' | 'alt_qty' | 'description' | 'sn' | 'uom' | 'condition' | 'type' | 'expiry' | 'eff' | 'customer' | 'store' | 'rack' | 'batch'
export const STOCK_COLS: { field: StockField; header: string; aliases: string[]; required?: boolean; help: string }[] = [
  { field: 'pn', header: 'PART NUMBER', aliases: ['PN', 'P/N', 'PART NO', 'PART NO.'], required: true, help: 'PN OEM.' },
  { field: 'qty', header: 'QTY. (PN.)', aliases: ['QTY', 'QTY PN', 'QTY OEM', 'QUANTITY', 'JUMLAH'], required: true, help: 'Qty PN OEM.' },
  { field: 'alt_pn', header: 'ALT. PART NUMBER', aliases: ['ALT PN', 'ALT P/N', 'ALTERNATE', 'ALTERNATE PN', 'PN ALT'], help: 'PN alternate.' },
  { field: 'alt_qty', header: 'QTY. (ALT.PN)', aliases: ['QTY ALT', 'QTY ALT PN', 'QTY ALTERNATE', 'QTY PN ALT', 'ALT QTY'], help: 'Qty PN alternate (stok tercatat pada PN alternate).' },
  { field: 'description', header: 'DESCRIPTION', aliases: ['DESC', 'NAMA', 'NAMA BARANG'], help: 'Dipakai bila PN didaftarkan baru ke Master.' },
  { field: 'sn', header: 'SERIAL NUMBER', aliases: ['SN', 'S/N', 'SERIAL NO', 'SERIAL'], help: 'S/N lot.' },
  { field: 'uom', header: 'UOM', aliases: ['UNIT', 'SATUAN'], help: 'Satuan dari daftar UOM (Each, Kit, Liter, Galon, ...; singkatan EA/LTR/GAL diterima). Stok dicatat per PN + UOM; kosong = UOM Master PN.' },
  { field: 'condition', header: 'STATUS', aliases: ['CONDITION', 'KONDISI', 'COND'], help: 'Kondisi lot: NEW, SVC, U/S, OH, NS, FN, …' },
  { field: 'type', header: 'TYPE', aliases: ['MATERIAL CATEGORY', 'CATEGORY', 'KATEGORI'], help: 'EXP / ROT / CON / TOOLS atau nama kategori (untuk PN baru).' },
  { field: 'expiry', header: 'EXP. DATE', aliases: ['EXP DATE', 'EXPIRY', 'EXPIRY DATE', 'EXPIRED DATE', 'KEDALUWARSA', 'SELF LIVE', 'SELF LIFE', 'SHELF LIFE'], help: 'Tanggal kedaluwarsa (tanggal Excel, 2026-12-31, 31/12/2026, atau 31-Dec-26).' },
  { field: 'eff', header: 'EFF.', aliases: ['EFF', 'EFFECTIVITY'], help: 'Effectivity (untuk PN baru).' },
  { field: 'customer', header: 'CUSTOMER', aliases: ['OWNER', 'PEMILIK'], help: 'Pemilik barang; selain AVTEK dilewati.' },
  { field: 'store', header: 'LOCATION STORE', aliases: ['STORE', 'LOKASI', 'LOCATION', 'STORE LOCATION'], help: 'Lokasi store.' },
  { field: 'rack', header: 'LOCATION RACK', aliases: ['RACK', 'RAK'], help: 'Rak.' },
  { field: 'batch', header: 'BATCH / LOT', aliases: ['BATCH', 'LOT', 'BATCH NO', 'LOT NO'], help: 'Batch / lot.' },
]

/* Tata letak template = "REKAP STORE BIZHUB" (Firman 24 Des): judul, kepala kolom, baris filter, lalu data. SO dan NO hanya catatan Store, tidak diimpor. */
const LAYOUT: { h: string; f?: StockField; w: number; ex: string; help?: string }[] = [
  { h: 'SO', w: 12, ex: 'SO 2026-2', help: 'Catatan Store; tidak diimpor.' }, { h: 'NO', w: 8, ex: '1', help: 'Nomor urut; tidak diimpor.' },
  { h: 'DESCRIPTION', f: 'description', w: 34, ex: 'RING RETAINING' }, { h: 'PART NUMBER', f: 'pn', w: 22, ex: 'A1636-33' }, { h: 'ALT. PART NUMBER', f: 'alt_pn', w: 22, ex: 'MS16625-2225' },
  { h: 'SERIAL NUMBER', f: 'sn', w: 18, ex: '' }, { h: 'QTY.\n(PN.)', f: 'qty', w: 9, ex: '4' }, { h: 'QTY.\n(ALT.PN)', f: 'alt_qty', w: 10, ex: '2' }, { h: 'UOM', f: 'uom', w: 9, ex: 'EA' },
  { h: 'STATUS', f: 'condition', w: 10, ex: 'NEW' }, { h: 'TYPE', f: 'type', w: 9, ex: 'EXP' }, { h: 'EXPIRED\nDATE', f: 'expiry', w: 13, ex: '31/12/2027' }, { h: 'LOCATION', f: 'store', w: 14, ex: 'STORE' }, { h: 'LOCATION RACK', f: 'rack', w: 16, ex: 'A3.3' },
]
const EXTRA: StockField[] = ['eff', 'customer', 'batch']   // tidak ada di rekap; tetap dibaca bila kolomnya ditambahkan
const BLANK_ROWS = 300
/** Template Excel import stok awal. Contoh hanya di sheet Petunjuk (tersusun ke bawah) supaya tidak pernah ikut terposting sebagai stok. */
export function stockTemplate(): SheetSpec[] {
  const col = (f: StockField) => STOCK_COLS.find((c) => c.field === f)!
  const empty = () => LAYOUT.map(() => '')
  return [
    { name: 'STOK AWAL', rows: [[], ['', '', 'REKAP STORE BIZHUB'], LAYOUT.map((c) => c.h), ...Array.from({ length: BLANK_ROWS + 1 }, empty)], freeze: 4, filterRow: 3, widths: LAYOUT.map((c) => c.w),
      style: (r, c) => { const f = LAYOUT[c]?.f
        if (r < 2) return r === 1 && c === 2 ? XF.TITLE : undefined
        if (r <= 3) return f === 'qty' ? XF.HEAD_QTY : f === 'alt_qty' ? XF.HEAD_ALT : XF.HEAD
        return f === 'qty' ? XF.CELL_QTY : f === 'alt_qty' ? XF.CELL_ALT : f && ['description', 'pn', 'alt_pn', 'sn'].includes(f) ? XF.CELL : XF.CELL_MID } },
    { name: 'Petunjuk', rows: [['Import stok awal (Saldo Awal / Stock Opname)'], [], ['Kolom', 'Wajib', 'Keterangan', 'Contoh'],
      ...LAYOUT.map((c) => [c.h.replace('\n', ' '), c.f && col(c.f).required ? 'Ya' : '', c.help ?? col(c.f!).help, c.ex]),
      [], ['Kolom tambahan', '', 'Tidak ada di template; tambahkan di kolom mana pun bila diperlukan.'], ...EXTRA.map((f) => [col(f).header, '', col(f).help, '']),
      [], ['Catatan', '', 'Isi data di sheet STOK AWAL mulai baris 5. Urutan kolom bebas; kolom yang tidak dipakai boleh dikosongkan atau dihapus.'],
      ['', '', 'Bila QTY. (ALT.PN) diisi, ALT. PART NUMBER wajib berisi satu PN. QTY. (PN.) boleh 0 bila hanya PN alternate yang ada stoknya.'],
      ['', '', 'PN yang belum terdaftar di Master Part Number tidak diposting sebelum didaftarkan Engineering / Maintenance Manager.'],
      ['Daftar UOM', '', knownUoms().join(', ')]], headerRow: 2, titleRow: 0, widths: [22, 9, 90, 24] },
  ]
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
/** Isian kosong pada rekap: "-", "0", "N/A". */
const blank = (v: string) => /^(-+|0|n\/?a|nil|\.)?$/i.test(v.trim())
const clean = (v: string) => (blank(v) ? '' : v.trim())
/** PN yang tidak dapat dipakai sebagai stok (rekap lama: "-", "NPN" = no part number, "UNK" = unknown). */
export const junkPn = (v: string) => blank(v) || /^(npn|unk|unknown|no pn|tba)$/i.test(v.trim())
/** Beberapa PN dalam satu sel (baris baru, koma, titik koma). */
export const splitPns = (v: string) => [...new Set(v.split(/\s*[\n,;]\s*/).map((x) => x.trim()).filter((x) => x && !junkPn(x)))]
/** Barang milik AVTEK: kolom CUSTOMER kosong / "-" / memuat "AVTEK". */
export const ownAvtek = (v: string) => blank(v) || /avtek/i.test(v)

export function mapStockHeader(head: string[]) {
  const h = head.map((x) => norm(x ?? '')); const idx = {} as Record<StockField, number>
  for (const c of STOCK_COLS) idx[c.field] = h.indexOf([c.header, c.field, ...c.aliases].map(norm).find((n) => h.includes(n)) ?? '\0')   // nama utama didahulukan (mis. EXP. DATE sebelum kolom SELF LIVE rekap lama)
  return { idx, missing: STOCK_COLS.filter((c) => c.required && idx[c.field] < 0).map((c) => c.header) }
}

/** Sheet pertama yang memuat kolom wajib (judul kolom di 20 baris teratas). */
export function findStockSheet(book: SheetTable[]) {
  for (const s of book) for (let i = 0; i < Math.min(20, s.rows.length); i++) {
    const m = mapStockHeader(s.rows[i] ?? []); if (!m.missing.length) return { sheet: s, row: i, idx: m.idx }
  }
  return null
}

/** Angka rekap: "1", "1,5", "1.000" (ribuan), "-" = 0. null = bukan angka. */
export function qtyOf(v: string): number | null {
  const s = v.trim(); if (blank(s)) return 0
  const t = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s.replace(',', '.')
  const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : null
}

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, agu: 8, agt: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, des: 12 }
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null
}
/** Tanggal rekap → YYYY-MM-DD. Nomor seri tanggal Excel, 2026-12-31, 31/12/2026, 31-12-26, 31-Dec-26, Dec-26 (akhir bulan). '' = kosong, null = tidak dikenal. */
export function dateOf(v: string): string | null {
  const s = v.trim(); if (blank(s)) return ''
  if (/^\d{4,5}(\.\d+)?$/.test(s)) { const n = Math.floor(Number(s)); if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10) }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s); if (m) return iso(+m[1], +m[2], +m[3])
  const yy = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s); if (m) return iso(yy(m[3]), +m[2], +m[1])
  m = /^(\d{1,2})[\s/.-]([a-z]{3})[a-z]*[\s/.,-]+(\d{2}|\d{4})$/i.exec(s); if (m && MON[m[2].toLowerCase()]) return iso(yy(m[3]), MON[m[2].toLowerCase()], +m[1])
  m = /^([a-z]{3})[a-z]*[\s/.-]+(\d{2}|\d{4})$/i.exec(s)
  if (m && MON[m[1].toLowerCase()]) { const y = yy(m[2]), mo = MON[m[1].toLowerCase()]; return iso(y, mo, new Date(Date.UTC(y, mo, 0)).getUTCDate()) }
  return null
}

export type StockRowStatus = 'ok' | 'skip' | 'error'
export interface StockRow {
  line: number; status: StockRowStatus; note?: string
  pn: string; qty: number; alt: string; altQty: number; description: string; sn: string; uom: string; condition: string
  category: MatCategory | null; type: string; expiry: string; eff: string; customer: string; store: string; rack: string; batch: string
}
/** Satu lot saldo awal (PN OEM atau PN alternate). */
export interface StockLotLine { line: number; pn: string; qty: number; uom: string; sn: string; batch_lot: string; condition: string; expiry_date: string; store_location: string; rack: string; alt: boolean }

/** Baris file → status per baris (belum mengecek Master). */
export function planStock(rows: string[][], headRow: number, idx: Record<StockField, number>): StockRow[] {
  const out: StockRow[] = []; const seen = new Map<string, number>()
  rows.forEach((r, i) => {
    if (i <= headRow || r.every((c) => !(c ?? '').trim())) return
    const g = (f: StockField) => (idx[f] >= 0 ? (r[idx[f]] ?? '').trim() : '')
    const qty = qtyOf(g('qty')); const altQty = qtyOf(g('alt_qty')); const exp = dateOf(g('expiry'))
    const row: StockRow = {
      line: i + 1, status: 'ok', pn: g('pn'), qty: qty ?? 0, alt: clean(g('alt_pn')), altQty: altQty ?? 0, description: clean(g('description')), sn: clean(g('sn')),
      uom: matchUom(knownUoms(), clean(g('uom'))) ?? clean(g('uom')), condition: clean(g('condition')).toUpperCase(), category: categoryOf(clean(g('type'))), type: clean(g('type')),
      expiry: exp ?? '', eff: clean(g('eff')), customer: clean(g('customer')), store: clean(g('store')), rack: clean(g('rack')), batch: clean(g('batch')),
    }
    const set = (status: StockRowStatus, note: string) => out.push({ ...row, status, note })
    if (junkPn(row.pn)) return set('skip', `Part Number "${row.pn || '-'}" tidak valid.`)
    if (!ownAvtek(row.customer)) return set('skip', `Milik customer ${row.customer}; belum diimpor (menunggu keputusan Pak Donny).`)
    if (qty === null) return set('error', `QTY "${g('qty')}" bukan angka.`)
    if (altQty === null) return set('error', `QTY ALT "${g('alt_qty')}" bukan angka.`)
    if (exp === null) return set('error', `EXPIRED DATE "${g('expiry')}" bukan tanggal.`)
    if (row.uom && !matchUom(knownUoms(), row.uom)) return set('error', `UOM "${row.uom}" tidak ada di daftar UOM (${knownUoms().join(', ')}).`)
    if (!row.qty && !row.altQty) return set('skip', 'Qty 0.')
    if (row.altQty > 0 && splitPns(row.alt).length !== 1) return set('error', row.alt ? 'QTY ALT diisi tetapi ALT. PART NUMBER berisi lebih dari satu PN; pisahkan per baris.' : 'QTY ALT diisi tetapi ALT. PART NUMBER kosong.')
    const key = [row.pn.toUpperCase(), row.alt.toUpperCase(), row.sn.toUpperCase(), row.uom, row.qty, row.altQty, row.expiry, row.condition, row.store.toUpperCase(), row.rack.toUpperCase(), row.batch.toUpperCase()].join('|')
    if (seen.has(key)) return set('skip', `Sama persis dengan baris ${seen.get(key)}.`)
    seen.set(key, row.line); out.push(row)
  })
  return out
}

/** Lot saldo awal dari baris yang valid: qty PN → lot PN OEM, qty ALT → lot PN alternate. */
export const stockLots = (rows: StockRow[]): StockLotLine[] => rows.filter((r) => r.status === 'ok').flatMap((r) => {
  const base = { line: r.line, uom: r.uom, sn: r.sn, batch_lot: r.batch, condition: r.condition, expiry_date: r.expiry, store_location: r.store, rack: r.rack }
  return [...(r.qty > 0 ? [{ ...base, pn: r.pn, qty: r.qty, alt: false }] : []), ...(r.altQty > 0 ? [{ ...base, pn: splitPns(r.alt)[0], qty: r.altQty, alt: true }] : [])]
})

/** Kunci PN di Master (huruf besar, tanpa spasi tepi). */
export const pnKey = (v: string) => v.trim().toUpperCase()

/** PN yang belum terdaftar → data Master baru (PN alternate memakai deskripsi/kategori baris OEM dan Alt. PN = PN OEM). */
export function newMasterPns(rows: StockRow[], known: Set<string>) {
  const out = new Map<string, { pn: string; description: string; category: MatCategory | null; uom: string; alt_pn: string; effectivity: string; lines: number[] }>()
  const add = (pn: string, r: StockRow, alt: string) => {
    const k = pnKey(pn); if (known.has(k)) return
    const cur = out.get(k)
    if (cur) { cur.lines.push(r.line); if (!cur.category) cur.category = r.category; if (!cur.description) cur.description = r.description; return }
    out.set(k, { pn: pn.trim(), description: r.description, category: r.category, uom: r.uom || 'Each', alt_pn: alt, effectivity: r.eff, lines: [r.line] })
  }
  for (const r of rows.filter((x) => x.status === 'ok')) {
    if (r.qty > 0) add(r.pn, r, splitPns(r.alt).join('\n'))
    if (r.altQty > 0) add(splitPns(r.alt)[0], r, r.pn.trim())
  }
  return [...out.values()]
}

/** PN OEM terdaftar yang Alt. PN-nya di Master belum memuat PN alternate pada file. */
export function missingAltLinks(rows: StockRow[], master: Map<string, { id: string; pn: string; alt_pn: string }>) {
  const out = new Map<string, { id: string; pn: string; alt_pn: string; add: string[] }>()
  for (const r of rows.filter((x) => x.status === 'ok')) {
    const m = master.get(pnKey(r.pn)); if (!m) continue
    const have = new Set(splitPns(m.alt_pn).map(pnKey))
    for (const a of splitPns(r.alt)) {
      if (have.has(pnKey(a)) || pnKey(a) === pnKey(m.pn)) continue
      const cur = out.get(m.id) ?? { ...m, add: [] as string[] }; out.set(m.id, cur)
      if (!cur.add.some((x) => pnKey(x) === pnKey(a))) cur.add.push(a)
    }
  }
  return [...out.values()].map((x) => ({ id: x.id, pn: x.pn, alt_pn: [...splitPns(x.alt_pn), ...x.add].join('\n'), add: x.add }))
}
