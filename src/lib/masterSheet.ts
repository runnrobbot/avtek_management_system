/**
 * Template, ekspor, dan impor Excel untuk Master Part Number, Customer, dan Vendor/Supplier.
 * Kolom dan tata letak mengikuti file template master (judul baris 1, judul kolom baris 2 mulai kolom B, data mulai baris 4).
 * Definisi yang sama dipakai untuk ekspor dan impor, jadi file hasil ekspor dapat diubah lalu diimpor kembali.
 */
import { MAT_CATEGORIES, type MatCategory } from '@/lib/types'
import { today } from '@/lib/format'
import { downloadXlsx } from '@/lib/xlsx'
import { knownUoms, matchUom, UOM_DEFAULTS } from '@/lib/uom'
import { dateOf } from '@/lib/stockImport'

export type Rec = Record<string, unknown> & { id: string }
export interface MasterCol {
  field: string; header: string; help: string; width?: number
  required?: boolean
  /** Hanya untuk ekspor (mis. NO., TYPE); diabaikan saat impor. */
  readonly?: boolean
  /** Nama kolom lain yang juga dikenali saat impor (mis. file CSV lama). */
  aliases?: string[]
  value: (r: Rec, i: number) => string
}
export interface MasterSpec {
  table: 'part_numbers' | 'customers' | 'vendors' | 'quote_numbers'
  /** Filter tetap (mis. jenis SQ/RQ): data terdaftar dibaca dengan filter ini dan ikut disimpan pada data baru hasil impor. */
  scope?: Record<string, string>
  title: string; file: string
  /** Teks judul pada baris 1 template (boleh kosong). */
  sheetTitle: string
  /** Kolom kunci pencocokan dengan data yang sudah terdaftar (huruf besar/kecil dan spasi tepi diabaikan). */
  key: string
  /** Cara mencocokkan kolom kunci dengan data lain (bawaan: huruf besar, tanpa spasi awal/akhir). */
  keyNorm?: (v: unknown) => string
  /** Kolom lain yang wajib unik bila diisi. */
  unique?: string[]
  cols: MasterCol[]
  /** Satu baris file → data siap simpan, atau pesan kesalahan. */
  parse: (get: (field: string) => string) => Record<string, unknown> | string
}

/** Isian centang: Y/Ya/Yes/V/X/✓/√/1/TRUE (termasuk checkbox Excel) = dicentang; N/No/Tidak/0/FALSE/- = tidak; kosong = tidak. null = tidak dikenal. */
export const capOf = (v: string): boolean | null => {
  const s = v.trim()
  if (/^(y|ya|yes|v|x|ok|1|true|benar|✓|✔|√|☑)$/i.test(s)) return true
  if (!s || /^(n|no|tidak|0|false|salah|-|✗|✘|☐)$/i.test(s)) return false
  return null
}
/** Material Category dari nama lengkap atau kode TYPE rekap Store (EXP, ROT, CON, TOOLS). null = tidak dikenal. */
const CAT_CODE: Record<string, MatCategory> = { EXP: 'EXPENDABLE', ROT: 'ROTABLE', CON: 'CONSUMABLE', TOOL: 'TOOLS', TOOLS: 'TOOLS', CHEM: 'CHEMICAL' }
export const categoryOf = (v: string): MatCategory | null => {
  const s = v.trim().toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  return MAT_CATEGORIES.includes(s as MatCategory) ? (s as MatCategory) : CAT_CODE[s] ?? null
}
const CAP_HELP = 'Isi Y (atau V, X, ✓, √, 1, TRUE, checkbox Excel) bila dicentang; N untuk menghapus centang. Kosong = tidak dicentang (data baru) atau tidak diubah (perbarui).'
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const f = (field: string) => (r: Rec) => str(r[field])
const flag = (field: string) => (r: Rec) => (r[field] ? 'Y' : '')
const OPTIONAL = 'Opsional.'

export const PN_SPEC: MasterSpec = {
  table: 'part_numbers', title: 'Master Part Number', file: 'MASTER PART NUMBER', sheetTitle: '', key: 'pn',
  cols: [
    { field: 'no', header: 'NO.', readonly: true, width: 6, help: 'Nomor urut; tidak disimpan.', value: (_, i) => String(i + 1) },
    { field: 'description', header: 'DESCRIPTION', required: true, width: 36, help: 'Nama / deskripsi part.', value: f('description') },
    { field: 'pn', header: 'PART NUMBER', required: true, aliases: ['pn'], width: 22, help: 'Kode PN. Unik; PN yang sama dianggap data yang sudah terdaftar.', value: f('pn') },
    { field: 'alt_pn', header: 'ALT. PART NUMBER', aliases: ['alt_pn'], width: 20, help: 'Part number alternatif (opsional).', value: f('alt_pn') },
    { field: 'category', header: 'MATERIAL CATEGORY', required: true, aliases: ['category', 'kategori'], width: 20, help: `Salah satu: ${MAT_CATEGORIES.join(', ')}; kode TYPE EXP / ROT / CON / TOOLS juga diterima.`, value: f('category') },
    { field: 'type_code', header: 'TYPE', readonly: true, width: 8, help: 'Diturunkan otomatis dari Material Category (EXP/ROT/CON/TOOLS); tidak perlu diisi.', value: f('type_code') },
    { field: 'uom', header: 'UOM', aliases: ['unit', 'satuan'], width: 8, help: `Salah satu daftar UOM: ${UOM_DEFAULTS.join(', ')} (atau UOM tambahan dari Maintenance Manager); singkatan EA, LTR, GAL, KG, FT, M juga diterima. Kosong = Each (data baru) atau tidak diubah (perbarui).`, value: f('uom') },
    { field: 'manufacturer', header: 'MANUFACTURE', aliases: ['manufacturer'], width: 20, help: OPTIONAL, value: f('manufacturer') },
    { field: 'effectivity', header: 'EFFECTIVITY', width: 18, help: OPTIONAL, value: f('effectivity') },
    { field: 'cap_civil', header: 'CAP CIVIL', aliases: ['cap_civil'], width: 11, help: CAP_HELP, value: flag('cap_civil') },
    { field: 'cap_military', header: 'CAP MILITARY', aliases: ['cap_military'], width: 13, help: CAP_HELP, value: flag('cap_military') },
    { field: 'remarks', header: 'REMARKS', width: 24, help: OPTIONAL, value: f('remarks') },
    { field: 'min_stock', header: 'MIN STOCK', aliases: ['min_stock', 'stok_minimum', 'minimum'], width: 11, help: 'Stok minimum (angka ≥ 0, opsional). Stok tersedia ≤ minimum tampil kuning, habis tampil merah.', value: f('min_stock') },
  ],
  parse: (g) => {
    if (!g('pn')) return 'Part Number kosong.'
    // "-" / "N/A" pada file Excel = kosong
    const minRaw = g('min_stock').replace(/,/g, '.').trim(); const min = /^(|-+|n\/?a)$/i.test(minRaw) ? undefined : Number(minRaw)
    if (min !== undefined && !(min >= 0)) return `MIN STOCK "${g('min_stock')}" harus angka ≥ 0.`
    if (!g('description')) return 'Description kosong.'
    const category = categoryOf(g('category'))
    if (!category) return g('category') ? `Material Category "${g('category')}" tidak valid.` : 'Material Category kosong.'
    const uom = g('uom') ? matchUom(knownUoms(), g('uom')) : undefined
    if (uom === null) return `UOM "${g('uom')}" tidak ada di daftar UOM (${knownUoms().join(', ')}).`
    const civil = capOf(g('cap_civil')); const military = capOf(g('cap_military'))
    if (civil === null) return `${'CAP CIVIL'} "${g('cap_civil')}" tidak dikenal; isi Y (dicentang) atau N (tidak dicentang).`
    if (military === null) return `${'CAP MILITARY'} "${g('cap_military')}" tidak dikenal; isi Y (dicentang) atau N (tidak dicentang).`
    return { pn: g('pn'), description: g('description'), category, alt_pn: g('alt_pn'), manufacturer: g('manufacturer'), effectivity: g('effectivity'), cap_civil: civil, cap_military: military, remarks: g('remarks'), ...(uom ? { uom } : {}), ...(min !== undefined ? { min_stock: min } : {}) }
  },
}

interface PartyLabels { code: string; name: string; address: string; contact: string; who: string }
const partyCols = (l: PartyLabels): MasterCol[] => [
  { field: 'code', header: l.code, aliases: ['code', 'kode'], width: 12, help: 'Opsional; bila diisi harus unik.', value: f('code') },
  { field: 'name', header: l.name, required: true, aliases: ['name', 'nama', 'nama_perusahaan', 'company_name'], width: 34, help: `Nama ${l.who}. Unik; nama yang sama dianggap data yang sudah terdaftar.`, value: f('name') },
  { field: 'address', header: l.address, aliases: ['address', 'alamat', 'company_address'], width: 40, help: 'Boleh beberapa baris dalam satu sel (Alt+Enter).', value: f('address') },
  { field: 'country', header: 'COUNTRY', aliases: ['country', 'negara'], width: 16, help: 'Opsional, mis. Indonesia.', value: f('country') },
  { field: 'city', header: 'CITY', aliases: ['city', 'kota'], width: 18, help: OPTIONAL, value: f('city') },
  { field: 'province', header: 'PROVINCE / STATE', aliases: ['province', 'provinsi', 'state'], width: 18, help: OPTIONAL, value: f('province') },
  { field: 'phone', header: 'PHONE', aliases: ['phone', 'telepon', 'telp'], width: 20, help: OPTIONAL, value: f('phone') },
  { field: 'email', header: 'EMAIL', width: 28, help: 'Opsional; harus format email yang valid.', value: f('email') },
  { field: 'contact', header: l.contact, aliases: ['contact', 'pic', 'nama_pic', 'pic_name', 'contact_person'], width: 24, help: 'Contact person (opsional).', value: f('contact') },
]
const partyParse = (g: (f: string) => string) => {
  if (!g('name')) return 'Nama perusahaan kosong.'
  const email = g('email')
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return `Email "${email}" tidak valid.`
  return { code: g('code').toUpperCase(), name: g('name'), address: g('address'), country: g('country'), city: g('city'), province: g('province'), phone: g('phone'), email, contact: g('contact') }
}

export const CUSTOMER_SPEC: MasterSpec = {
  table: 'customers', title: 'Master Customer', file: 'MASTER CUSTOMER', sheetTitle: 'MASTER CUSTOMER', key: 'name', keyNorm: (v) => companyKey(str(v)), unique: ['code'],
  cols: partyCols({ code: 'CODE', name: 'COMPANY NAME', address: 'ADDRESS', contact: 'PIC NAME', who: 'customer' }), parse: partyParse,
}
export const VENDOR_SPEC: MasterSpec = {
  table: 'vendors', title: 'Master Vendor/Supplier', file: 'MASTER VENDOR-SUPPLIER', sheetTitle: 'MASTER VENDOR / SUPPLIER', key: 'name', keyNorm: (v) => companyKey(str(v)), unique: ['code'],
  cols: partyCols({ code: 'VENDOR CODE', name: 'VENDOR NAME', address: 'COMPANY ADDRESS', contact: 'CONTACT PERSON', who: 'vendor/supplier' }), parse: partyParse,
}

/** Register Nomor SQ / RQ (0098): satu spesifikasi per jenis; nomor unik per jenis. Nomor format eksternal / proyek militer boleh apa adanya. */
export const quoteNumberSpec = (type: 'SQ' | 'RQ'): MasterSpec => ({
  table: 'quote_numbers', scope: { type }, title: `Register Nomor ${type}`, file: `REGISTER NOMOR ${type}`, sheetTitle: `REGISTER NOMOR ${type}`, key: 'no',
  cols: [
    { field: 'no', header: `NOMOR ${type}`, required: true, aliases: ['no', 'nomor', 'number', `${type} no`, `no ${type}`], width: 24, help: `Nomor ${type} apa adanya (mis. ${type}.0001/12/26 atau nomor eksternal / proyek militer). Unik; nomor yang sama dianggap sudah terdaftar.`, value: f('no') },
    { field: 'doc_date', header: 'TANGGAL', aliases: ['date', 'tgl', 'tanggal'], width: 14, help: 'Opsional. Format 2026-12-31, 31/12/2026, 31-Dec-26, atau tanggal Excel.', value: f('doc_date') },
    { field: 'customer', header: 'CUSTOMER', aliases: ['customer', 'nama customer'], width: 30, help: OPTIONAL, value: f('customer') },
    { field: 'description', header: 'DESCRIPTION', aliases: ['description', 'uraian', 'keterangan pekerjaan', 'project'], width: 40, help: 'Uraian pekerjaan / proyek (opsional).', value: f('description') },
    { field: 'customer_wo', header: 'WO / PO CUSTOMER', aliases: ['wo', 'po customer', 'wo customer', 'reff', 'reference'], width: 24, help: 'Nomor WO / PO / kontrak customer (opsional).', value: f('customer_wo') },
    { field: 'note', header: 'NOTE', aliases: ['note', 'catatan', 'remarks'], width: 30, help: OPTIONAL, value: f('note') },
  ],
  parse: (g) => {
    if (!g('no')) return `Nomor ${type} kosong.`
    const d = dateOf(g('doc_date'))
    if (d === null) return `TANGGAL "${g('doc_date')}" tidak dikenal.`
    return { no: g('no'), doc_date: d || null, customer: g('customer'), description: g('description'), customer_wo: g('customer_wo'), note: g('note') }
  },
})

// ---------------------------------------------------------------- template & ekspor

/** Tata letak template: kolom A kosong, judul di baris 1, judul kolom di baris 2, baris 3 kosong, data mulai baris 4. */
function dataSheet(spec: MasterSpec, body: string[][]) {
  return { name: 'Data', headerRow: 1, titleRow: 0, freeze: 3, widths: [3, ...spec.cols.map((c) => c.width ?? 18)],
    rows: [['', spec.sheetTitle], ['', ...spec.cols.map((c) => c.header)], [], ...body.map((r) => ['', ...r])] }
}

export function downloadTemplate(spec: MasterSpec) {
  downloadXlsx(`Template ${spec.file}.xlsx`, [
    dataSheet(spec, []),
    { name: 'Petunjuk', headerRow: 0, freeze: 1, widths: [22, 8, 80], rows: [
      ['Kolom', 'Wajib', 'Keterangan'],
      ...spec.cols.map((c) => [c.header, c.required ? 'Ya' : '', c.help]),
      [], ['Cara import', '', ''],
      ['1.', '', 'Isi data mulai baris 4 pada sheet "Data". Jangan ubah judul kolom di baris 2.'],
      ['2.', '', 'Simpan sebagai .xlsx, lalu buka menu Import Excel dan pilih file ini. Periksa preview sebelum menekan Impor.'],
      ['3.', '', 'Data yang sudah terdaftar dilewati, kecuali opsi "Perbarui data yang sudah terdaftar" dicentang saat import. Saat memperbarui, sel kosong tidak mengubah data yang sudah ada.'],
      ['4.', '', 'File hasil Export Excel memakai kolom yang sama, jadi dapat diubah lalu diimpor kembali.'],
    ] },
  ])
}

export function exportMaster(spec: MasterSpec, rows: Rec[]) {
  downloadXlsx(`${spec.file} ${today()}.xlsx`, [dataSheet(spec, rows.map((r, i) => spec.cols.map((c) => c.value(r, i))))])
}

// ---------------------------------------------------------------- impor: rencana per baris (untuk preview)

export type PlanStatus = 'new' | 'update' | 'same' | 'exists' | 'error'
export interface PlanRow { line: number; status: PlanStatus; data: Record<string, unknown> | null; raw: Record<string, string>; id?: string; note?: string }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export const keyOf = (v: unknown) => str(v).trim().toUpperCase()
/** Kunci nama perusahaan, sama dengan public._company_key di database: tanda baca & spasi ganda diabaikan
 *  ("PT. ABC", "PT ABC", "pt.  abc" dianggap sama). */
export const companyKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
const headerOf = (spec: MasterSpec, field: string) => spec.cols.find((c) => c.field === field)?.header ?? field

/** Cocokkan judul kolom satu baris dengan definisi; hasil: field → indeks kolom, serta kolom wajib yang tidak ada. */
export function mapHeader(spec: MasterSpec, head: string[]) {
  const h = head.map((x) => norm(x ?? '')); const idx: Record<string, number> = {}
  for (const c of spec.cols) if (!c.readonly) idx[c.field] = h.findIndex((x) => x && [c.header, c.field, ...(c.aliases ?? [])].some((n) => norm(n) === x))
  return { idx, missing: spec.cols.filter((c) => c.required && idx[c.field] < 0).map((c) => c.header) }
}

/** Baris judul kolom = baris pertama (dari 10 baris teratas) yang memuat semua kolom wajib. */
export function findHeader(spec: MasterSpec, table: string[][]) {
  for (let i = 0; i < Math.min(10, table.length); i++) { const m = mapHeader(spec, table[i] ?? []); if (!m.missing.length) return { row: i, ...m } }
  return { row: -1, ...mapHeader(spec, table[0] ?? []) }
}

const differs = (a: unknown, b: unknown) => (typeof b === 'boolean' ? Boolean(a) !== b : str(a).trim() !== str(b).trim())

/** Tabel file + data terdaftar → status tiap baris. update = perbarui data yang sudah terdaftar. Kolom yang tidak ada di file tidak diubah. */
export function planImport(spec: MasterSpec, table: string[][], existing: Rec[], update: boolean): { rows: PlanRow[]; missing: string[] } {
  const { row: head, idx, missing } = findHeader(spec, table)
  if (head < 0) return { rows: [], missing }
  const present = spec.cols.filter((c) => !c.readonly && idx[c.field] >= 0).map((c) => c.field)
  const kOf = spec.keyNorm ?? keyOf
  const byKey = new Map(existing.map((r) => [kOf(r[spec.key]), r]))
  const uniq = new Map((spec.unique ?? []).map((u) => [u, new Map(existing.filter((r) => keyOf(r[u])).map((r) => [keyOf(r[u]), r]))]))
  const seen = new Map<string, number>(); const seenU = new Map((spec.unique ?? []).map((u) => [u, new Map<string, number>()]))
  const rows: PlanRow[] = []
  table.forEach((r, i) => {
    if (i <= head || r.every((c) => !(c ?? '').trim())) return
    const line = i + 1
    const raw = Object.fromEntries(present.map((fl) => [fl, (r[idx[fl]] ?? '').trim()]))
    const parsed = spec.parse((fl) => raw[fl] ?? '')
    if (typeof parsed === 'string') return rows.push({ line, status: 'error', data: null, raw, note: parsed })
    const data = Object.fromEntries(Object.entries(parsed).filter(([fl]) => present.includes(fl)))
    const k = kOf(data[spec.key])
    if (seen.has(k)) return rows.push({ line, status: 'error', data, raw, note: `${headerOf(spec, spec.key)} sama dengan baris ${seen.get(k)}.` })
    seen.set(k, line)
    const old = byKey.get(k)
    for (const u of spec.unique ?? []) {
      const v = keyOf(data[u]); if (!v) continue
      if (seenU.get(u)!.has(v)) return rows.push({ line, status: 'error', data, raw, note: `${headerOf(spec, u)} ${v} sama dengan baris ${seenU.get(u)!.get(v)}.` })
      seenU.get(u)!.set(v, line)
      const owner = uniq.get(u)!.get(v)
      if (owner && owner.id !== old?.id) return rows.push({ line, status: 'error', data, raw, note: `${headerOf(spec, u)} ${v} sudah dipakai ${str(owner[spec.key])}.` })
    }
    if (!old) return rows.push({ line, status: 'new', data, raw })
    const as = str(old[spec.key]) !== str(data[spec.key]) ? ` sebagai ${str(old[spec.key])}` : ''
    if (!update) return rows.push({ line, status: 'exists', data, raw, id: old.id, note: `Sudah terdaftar${as}; dilewati.` })
    // perbarui: sel kosong tidak mengubah data lama; yang dikirim hanya kolom yang berubah
    const changed = Object.keys(data).filter((fl) => fl !== spec.key && raw[fl] !== '' && differs(old[fl], data[fl]))
    if (!changed.length) return rows.push({ line, status: 'same', data, raw, id: old.id, note: 'Sama dengan data terdaftar.' })
    rows.push({ line, status: 'update', data: Object.fromEntries(changed.map((fl) => [fl, data[fl]])), raw, id: old.id, note: `Berubah: ${changed.map((fl) => headerOf(spec, fl)).join(', ')}` })
  })
  return { rows, missing: [] }
}

/** Kolom yang ditampilkan di preview impor. */
export const importCols = (spec: MasterSpec) => spec.cols.filter((c) => !c.readonly)
