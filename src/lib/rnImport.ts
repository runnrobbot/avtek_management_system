/**
 * Import satu RN US Component lengkap dari Excel: sheet "RN" (header), "Item", dan "Missing Item".
 * Item dibaca itemImport; file ini membaca header & missing item. Sel kosong = isian form tidak diubah.
 */
import { capOf, companyKey } from '@/lib/masterSheet'
import { dateOf } from '@/lib/stockImport'
import { ITEM_COLS, mapItemHeader, type ItemField } from '@/lib/itemImport'
import type { SheetSpec, SheetTable } from '@/lib/xlsx'

export const RN_ITEM_FIELDS: ItemField[] = ['pn', 'description', 'qty', 'uom', 'sn', 'manufacturer', 'conform', 'decision', 'insp_note', 'store', 'rack', 'condition', 'expiry']
const MISSING_FIELDS: ItemField[] = ['pn', 'description', 'qty']
export const MISSING_MAX = 6

const HEAD = {
  customer: { label: 'CUSTOMER', aliases: ['SUPPLIER / CUST', 'NAMA CUSTOMER', 'CUSTOMER NAME'], help: 'Wajib. Nama perusahaan di Master Customer. Bila belum terdaftar, customer baru disimpan ke Master Customer saat baris ditambahkan.' },
  contact: { label: 'PIC CUSTOMER', aliases: ['PIC', 'NAMA PIC'], help: 'Opsional, hanya untuk customer baru.' },
  code: { label: 'KODE CUSTOMER', aliases: ['KODE'], help: 'Opsional, hanya untuk customer baru.' },
  address: { label: 'ALAMAT CUSTOMER', aliases: ['ALAMAT', 'ADDRESS'], help: 'Opsional, hanya untuk customer baru.' },
  country: { label: 'NEGARA CUSTOMER', aliases: ['NEGARA', 'COUNTRY'], help: 'Opsional, hanya untuk customer baru. Kosong = Indonesia.' },
  phone: { label: 'TELEPON CUSTOMER', aliases: ['TELEPON', 'PHONE'], help: 'Opsional, hanya untuk customer baru.' },
  email: { label: 'EMAIL CUSTOMER', aliases: ['EMAIL'], help: 'Opsional, hanya untuk customer baru.' },
  shop_line: { label: 'JALUR', aliases: ['SHOP LINE'], help: 'Workshop atau Hangar. Kosong = Workshop.' },
  your_ref: { label: 'YOUR REF', aliases: ['(4) YOUR REF', 'WO CUSTOMER'], help: 'Opsional, mis. nomor WO customer.' },
  your_ref_date: { label: 'DATE YOUR REF', aliases: ['(5) DATE', 'TANGGAL YOUR REF'], help: 'Opsional, tidak boleh lewat hari ini. Contoh 31/12/2026.' },
  our_ref: { label: 'OUR REF', aliases: ['(6) OUR REF'], help: 'Kosong = terisi otomatis nomor JO.' },
  doc_po: { label: 'DOKUMEN PO/RO/WO', aliases: ['PO/RO/WO'], help: 'Y bila diterima.' },
  doc_dn: { label: 'DOKUMEN DELIVERY NOTE', aliases: ['DELIVERY NOTE'], help: 'Y bila diterima.' },
  doc_tag: { label: 'DOKUMEN IDENTIFICATION/UNSERVICEABLE TAG', aliases: ['IDENTIFICATION/UNSERVICEABLE TAG', 'UNSERVICEABLE TAG'], help: 'Y bila diterima.' },
  doc_other: { label: 'DOKUMEN OTHER', aliases: ['OTHER'], help: 'Y bila diterima.' },
  others: { label: 'CATATAN OTHERS', aliases: ['OTHERS'], help: 'Opsional, tercetak di iv: Others.' },
  nonconformity: { label: 'NON-CONFORMITY', aliases: ['(11) NON-CONFORMITY'], help: 'Opsional.' },
  suggestion: { label: 'SUGGESTION', aliases: ['(12) SUGGESTION'], help: 'Opsional.' },
} as const
type HeadKey = keyof typeof HEAD
const HEAD_KEYS = Object.keys(HEAD) as HeadKey[]
export const rnHeadLabel = (k: HeadKey) => HEAD[k].label

export interface RnMissing { line: number; pn: string; desc: string; qty: string }
export interface RnBook {
  customer: string; newCustomer: { name: string; contact: string; code: string; address: string; country: string; phone: string; email: string }
  /** hanya berisi isian yang ada nilainya di file */
  head: { shop_line?: 'Workshop' | 'Hangar'; your_ref?: string; your_ref_date?: string; our_ref?: string; nonconformity?: string; suggestion?: string }
  docs: Partial<Record<'po' | 'dn' | 'tag' | 'other', boolean>>; others: string
  missing: RnMissing[]; errors: string[]
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const isMissing = (s: SheetTable) => /missing/i.test(s.name)
/** Sheet yang boleh berisi item (sheet Missing Item juga punya PART NUMBER & QTY). */
export const rnItemSheets = (book: SheetTable[]) => book.filter((s) => !isMissing(s))

export function parseRnBook(book: SheetTable[], today: string): RnBook {
  const v = {} as Record<HeadKey, string>; const errors: string[] = []
  for (const k of HEAD_KEYS) v[k] = ''
  const sheet = book.find((s) => s.name.trim().toUpperCase() === 'RN')
  const names = new Map<string, HeadKey>(HEAD_KEYS.flatMap((k) => [HEAD[k].label, ...HEAD[k].aliases].map((a) => [norm(a), k] as [string, HeadKey])))
  for (const r of sheet?.rows ?? []) { const k = names.get(norm(r[0] ?? '')); const x = (r[1] ?? '').trim(); if (k && x && norm(x) !== 'isian') v[k] = x }

  const head: RnBook['head'] = {}
  const up = (s: string) => s.toUpperCase()   // sama seperti isian teks di form (otomatis huruf kapital)
  if (v.shop_line) { const s = norm(v.shop_line); if (s === 'workshop' || s === 'hangar') head.shop_line = s === 'hangar' ? 'Hangar' : 'Workshop'; else errors.push(`JALUR harus Workshop atau Hangar (${v.shop_line}).`) }
  if (v.your_ref_date) {
    const d = dateOf(v.your_ref_date)
    if (!d) errors.push(`DATE YOUR REF tidak dikenali (${v.your_ref_date}).`); else if (d > today) errors.push(`DATE YOUR REF lewat hari ini (${d}).`); else head.your_ref_date = d
  }
  for (const k of ['your_ref', 'our_ref', 'nonconformity', 'suggestion'] as const) if (v[k]) head[k] = up(v[k])
  const docs: RnBook['docs'] = {}
  for (const k of ['po', 'dn', 'tag', 'other'] as const) {
    const x = v[`doc_${k}`]; if (!x) continue
    const c = capOf(x); if (c === null) errors.push(`${HEAD[`doc_${k}`].label} harus Y atau N (${x}).`); else docs[k] = c
  }

  const missing: RnMissing[] = []; const ms = book.find(isMissing)
  if (ms) {
    const at = ms.rows.slice(0, 20).findIndex((r) => mapItemHeader(r, MISSING_FIELDS).ok)
    const rows = at < 0 ? [] : ms.rows.slice(at + 1); const idx = at < 0 ? null : mapItemHeader(ms.rows[at], MISSING_FIELDS).idx
    rows.forEach((r, i) => {
      const g = (f: ItemField) => (idx && idx[f] >= 0 ? (r[idx[f]] ?? '').trim() : ''); const line = at + i + 2
      if (!g('pn') && !g('qty') && !g('description')) return
      if (!g('pn')) errors.push(`Missing Item baris ${line}: Part Number kosong.`)
      if (!g('qty')) errors.push(`Missing Item baris ${line}: Qty kosong.`)
      missing.push({ line, pn: up(g('pn')), desc: up(g('description')), qty: g('qty') })
    })
    if (missing.length > MISSING_MAX) errors.push(`Missing Item maksimal ${MISSING_MAX} baris (di file ${missing.length}).`)
  }
  return {
    customer: v.customer, newCustomer: { name: up(v.customer), contact: up(v.contact), code: up(v.code), address: up(v.address), country: up(v.country) || 'Indonesia', phone: v.phone, email: v.email },
    head, docs, others: up(v.others), missing, errors,
  }
}

/** Customer di Master dengan nama sama (huruf, tanda baca, dan spasi diabaikan); aktif didahulukan. */
export const matchCustomer = <C extends { name: string; active: boolean }>(all: C[], name: string): C | null => {
  const k = companyKey(name).replace(/ /g, ''); const m = all.filter((c) => companyKey(c.name).replace(/ /g, '') === k)
  return m.find((c) => c.active) ?? m[0] ?? null
}

/** Template tanpa baris contoh: contoh ada di sheet Petunjuk supaya tidak ikut terimpor. */
export function rnTemplate(): SheetSpec[] {
  const ex: Partial<Record<ItemField, string>> = { pn: '23081-018', description: 'FUEL PUMP', qty: '1', uom: 'Each', sn: 'A-1042', manufacturer: 'ARGO-TECH', conform: 'Y', decision: 'ACCEPT', store: 'GUDANG A', rack: 'R-03', condition: 'U/S', expiry: '31/12/2027' }
  return [
    { name: 'RN', rows: [['KOLOM', 'ISIAN', 'KETERANGAN'], ...HEAD_KEYS.map((k) => [HEAD[k].label, '', HEAD[k].help])], headerRow: 0, freeze: 1, widths: [44, 40, 90] },
    { name: 'Item', rows: [RN_ITEM_FIELDS.map((f) => ITEM_COLS[f].header)], headerRow: 0, freeze: 1, widths: RN_ITEM_FIELDS.map((f) => (f === 'description' || f === 'insp_note' ? 34 : f === 'pn' ? 22 : 18)) },
    { name: 'Missing Item', rows: [MISSING_FIELDS.map((f) => ITEM_COLS[f].header)], headerRow: 0, freeze: 1, widths: [22, 36, 12] },
    { name: 'Petunjuk', rows: [['Import Receiving Notice US Component'], [], ['Kolom sheet Item', 'Keterangan', 'Contoh'],
      ...RN_ITEM_FIELDS.map((f) => [ITEM_COLS[f].header, ITEM_COLS[f].help, ex[f] ?? '']), [],
      ['Sheet RN', 'Header RN. Isi kolom ISIAN; keterangan tiap baris ada di sebelahnya. Satu file untuk satu RN.', ''],
      ['Sheet Missing Item', `Opsional, maksimal ${MISSING_MAX} baris. PART NUMBER dan QTY wajib. Kosong = NIL pada cetakan.`, ''],
      ['PN baru', 'PN yang belum ada di Master wajib diisi DESCRIPTION. PN diajukan ke Engineering saat RN disimpan, dan komponennya ditahan (belum dapat dibuatkan Job Order) sampai PN didaftarkan.', ''],
      ['Nomor dan tanggal RN', 'Diisi otomatis oleh sistem saat RN disimpan.', '']], headerRow: 2, titleRow: 0, widths: [26, 110, 18] },
  ]
}
