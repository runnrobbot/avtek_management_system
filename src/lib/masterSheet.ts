/**
 * Template, ekspor, dan impor Excel untuk Master Part Number, Customer, dan Vendor / Supplier.
 * Satu definisi kolom dipakai untuk ketiganya: file hasil ekspor dapat diubah lalu diimpor kembali.
 */
import type { Customer, MatCategory, PartNumber, Vendor } from '@/lib/types'
import { downloadXlsx } from '@/lib/xlsx'

export interface MasterCol { field: string; header: string; required?: boolean; aliases?: string[]; width?: number; help: string }
export type Rec = Record<string, unknown> & { id: string }
export interface MasterSpec<R extends Rec = Rec> {
  table: 'part_numbers' | 'customers' | 'vendors'
  title: string; file: string; noun: string
  /** Kolom kunci pencocokan dengan data yang sudah terdaftar (huruf besar/kecil dan spasi tepi diabaikan). */
  key: string
  /** Kolom lain yang wajib unik bila diisi. */
  unique?: string[]
  cols: MasterCol[]
  /** Satu baris file → data siap simpan, atau pesan kesalahan. */
  parse: (get: (field: string) => string) => Record<string, unknown> | string
  cells: (r: R) => string[]
}

const CATS: MatCategory[] = ['ROTABLE', 'CONSUMABLE', 'RAW MATERIAL', 'CHEMICAL', 'TOOLS']
const yes = (v: string) => /^(y|ya|yes|1|true|x|v|✓)$/i.test(v.trim())
/** Status kosong = aktif. Hasil null = nilai tidak dikenali. */
const activeOf = (v: string): boolean | null => {
  const s = v.trim().toLowerCase()
  if (!s || /^(active|aktif|y|ya|yes|1|true)$/.test(s)) return true
  if (/^(deactive|inactive|nonaktif|non aktif|non-aktif|tidak aktif|n|no|tidak|0|false)$/.test(s)) return false
  return null
}

export const PN_SPEC: MasterSpec<PartNumber & Rec> = {
  table: 'part_numbers', title: 'Master Part Number', file: 'Master Part Number', noun: 'PN', key: 'pn',
  cols: [
    { field: 'pn', header: 'Part Number', required: true, aliases: ['pn'], width: 24, help: 'Kode PN. Unik; PN yang sama dianggap data yang sudah terdaftar.' },
    { field: 'description', header: 'Description', required: true, width: 36, help: 'Nama / deskripsi part.' },
    { field: 'category', header: 'Material Category', required: true, aliases: ['category', 'kategori'], width: 18, help: `Salah satu: ${CATS.join(', ')}. Type (ROT/CON) diturunkan otomatis.` },
    { field: 'alt_pn', header: 'Alt. Part Number', aliases: ['alt_pn', 'alt pn'], width: 22, help: 'Part number alternatif (opsional).' },
    { field: 'manufacturer', header: 'Manufacturer', width: 20, help: 'Opsional.' },
    { field: 'effectivity', header: 'Effectivity', width: 18, help: 'Opsional.' },
    { field: 'cap_civil', header: 'Cap Civil', width: 11, help: 'Isi Y bila dicentang; kosong = tidak.' },
    { field: 'cap_military', header: 'Cap Military', width: 12, help: 'Isi Y bila dicentang; kosong = tidak.' },
    { field: 'remarks', header: 'Remarks', width: 30, help: 'Opsional.' },
    { field: 'active', header: 'Status', width: 11, help: 'Active atau Inactive. Kosong = Active.' },
  ],
  parse: (g) => {
    if (!g('pn')) return 'Part Number kosong.'
    if (!g('description')) return 'Description kosong.'
    const category = g('category').toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ') as MatCategory
    if (!CATS.includes(category)) return g('category') ? `Material Category "${g('category')}" tidak valid.` : 'Material Category kosong.'
    const active = activeOf(g('active')); if (active === null) return `Status "${g('active')}" tidak dikenal (Active / Inactive).`
    return { pn: g('pn'), description: g('description'), category, alt_pn: g('alt_pn'), manufacturer: g('manufacturer'), effectivity: g('effectivity'), cap_civil: yes(g('cap_civil')), cap_military: yes(g('cap_military')), remarks: g('remarks'), active }
  },
  cells: (p) => [p.pn, p.description, p.category, p.alt_pn, p.manufacturer, p.effectivity, p.cap_civil ? 'Y' : '', p.cap_military ? 'Y' : '', p.remarks, p.active ? 'Active' : 'Inactive'],
}

const partyCols = (who: string): MasterCol[] => [
  { field: 'name', header: 'Nama Perusahaan', required: true, aliases: ['name', 'nama'], width: 34, help: `Nama ${who}. Unik; nama yang sama dianggap data yang sudah terdaftar.` },
  { field: 'contact', header: 'Nama PIC', aliases: ['contact', 'pic'], width: 22, help: 'Contact person (opsional).' },
  { field: 'code', header: 'Kode', aliases: ['code'], width: 12, help: 'Opsional; bila diisi harus unik.' },
  { field: 'address', header: 'Alamat', aliases: ['address'], width: 40, help: 'Boleh beberapa baris dalam satu sel (Alt+Enter).' },
  { field: 'country', header: 'Negara', aliases: ['country'], width: 16, help: 'Opsional, mis. Indonesia.' },
  { field: 'phone', header: 'Telepon', aliases: ['phone', 'telp'], width: 18, help: 'Opsional.' },
  { field: 'email', header: 'Email', width: 28, help: 'Opsional; harus format email yang valid.' },
  { field: 'active', header: 'Status', width: 11, help: 'Active atau Deactive. Kosong = Active.' },
]
const partyParse = (g: (f: string) => string) => {
  if (!g('name')) return 'Nama Perusahaan kosong.'
  if (g('email') && !/^\S+@\S+\.\S+$/.test(g('email'))) return `Email "${g('email')}" tidak valid.`
  const active = activeOf(g('active')); if (active === null) return `Status "${g('active')}" tidak dikenal (Active / Deactive).`
  return { name: g('name'), contact: g('contact'), code: g('code').toUpperCase(), address: g('address'), country: g('country'), phone: g('phone'), email: g('email'), active }
}
const partyCells = (c: Customer | Vendor) => [c.name, c.contact, c.code, c.address, c.country, c.phone, c.email, c.active ? 'Active' : 'Deactive']

export const CUSTOMER_SPEC: MasterSpec<Customer & Rec> = {
  table: 'customers', title: 'Master Customer', file: 'Master Customer', noun: 'customer', key: 'name', unique: ['code'],
  cols: partyCols('customer'), parse: partyParse, cells: partyCells,
}
export const VENDOR_SPEC: MasterSpec<Vendor & Rec> = {
  table: 'vendors', title: 'Master Vendor/Supplier', file: 'Master Vendor-Supplier', noun: 'vendor', key: 'name', unique: ['code'],
  cols: partyCols('vendor/supplier'), parse: partyParse, cells: partyCells,
}

// ---------------------------------------------------------------- template & ekspor

const today = () => new Date().toISOString().slice(0, 10)
const headerOf = (c: MasterCol) => (c.required ? `${c.header}*` : c.header)

export function downloadTemplate(spec: MasterSpec<never>) {
  downloadXlsx(`Template ${spec.file}.xlsx`, [
    { name: 'Data', header: true, rows: [spec.cols.map(headerOf)], widths: spec.cols.map((c) => c.width ?? 18) },
    { name: 'Petunjuk', header: true, widths: [22, 8, 80], rows: [
      ['Kolom', 'Wajib', 'Keterangan'],
      ...spec.cols.map((c) => [c.header, c.required ? 'Ya' : '', c.help]),
      [], ['Cara import', '', ''],
      ['1.', '', 'Isi data mulai baris 2 pada sheet "Data". Jangan ubah judul kolom di baris 1; urutan kolom boleh berbeda.'],
      ['2.', '', 'Simpan sebagai .xlsx, lalu buka menu Import Excel dan pilih file ini. Periksa preview sebelum menekan Impor.'],
      ['3.', '', 'Data yang sudah terdaftar dilewati, kecuali opsi "Perbarui data yang sudah terdaftar" dicentang saat import.'],
      ['4.', '', 'File hasil Export Excel memakai kolom yang sama, jadi dapat diubah lalu diimpor kembali.'],
    ] },
  ])
}

export function exportMaster<R extends Rec>(spec: MasterSpec<R>, rows: R[]) {
  downloadXlsx(`${spec.file} ${today()}.xlsx`, [{ name: 'Data', header: true, rows: [spec.cols.map(headerOf), ...rows.map((r) => spec.cells(r).map((v) => v ?? ''))], widths: spec.cols.map((c) => c.width ?? 18) }])
}

// ---------------------------------------------------------------- impor: rencana per baris (untuk preview)

export type PlanStatus = 'new' | 'update' | 'same' | 'exists' | 'error'
export interface PlanRow { line: number; status: PlanStatus; data: Record<string, unknown> | null; raw: Record<string, string>; id?: string; note?: string }

const norm = (s: string) => s.toLowerCase().replace(/\*/g, '').replace(/[^a-z0-9]/g, '')
export const keyOf = (v: unknown) => String(v ?? '').trim().toUpperCase()

/** Cocokkan judul kolom file dengan definisi; hasil: field → indeks kolom, serta kolom wajib yang tidak ada. */
export function mapHeader(spec: MasterSpec<never>, head: string[]) {
  const h = head.map(norm); const idx: Record<string, number> = {}
  for (const c of spec.cols) idx[c.field] = h.findIndex((x) => x && [c.header, c.field, ...(c.aliases ?? [])].some((n) => norm(n) === x))
  return { idx, missing: spec.cols.filter((c) => c.required && idx[c.field] < 0).map((c) => c.header) }
}

const differs = (a: unknown, b: unknown) => (typeof b === 'boolean' ? Boolean(a) !== b : String(a ?? '').trim() !== String(b ?? '').trim())

/** Tabel file + data terdaftar → status tiap baris. update = perbarui data yang sudah terdaftar. */
export function planImport<R extends Rec>(spec: MasterSpec<R>, table: string[][], existing: R[], update: boolean): { rows: PlanRow[]; missing: string[] } {
  const { idx, missing } = mapHeader(spec as MasterSpec<never>, table[0] ?? [])
  if (missing.length) return { rows: [], missing }
  const byKey = new Map(existing.map((r) => [keyOf(r[spec.key]), r]))
  const uniq = new Map((spec.unique ?? []).map((u) => [u, new Map(existing.filter((r) => keyOf(r[u])).map((r) => [keyOf(r[u]), r]))]))
  const seen = new Map<string, number>(); const seenU = new Map((spec.unique ?? []).map((u) => [u, new Map<string, number>()]))
  const rows: PlanRow[] = []
  table.slice(1).forEach((r, i) => {
    const line = i + 2
    if (r.every((c) => !c.trim())) return
    const raw = Object.fromEntries(spec.cols.map((c) => [c.field, idx[c.field] >= 0 ? (r[idx[c.field]] ?? '').trim() : '']))
    const data = spec.parse((f) => raw[f] ?? '')
    if (typeof data === 'string') return rows.push({ line, status: 'error', data: null, raw, note: data })
    const k = keyOf(data[spec.key]); const label = spec.cols.find((c) => c.field === spec.key)!.header
    if (seen.has(k)) return rows.push({ line, status: 'error', data, raw, note: `${label} sama dengan baris ${seen.get(k)}.` })
    seen.set(k, line)
    const old = byKey.get(k)
    for (const u of spec.unique ?? []) {
      const v = keyOf(data[u]); if (!v) continue
      const h = spec.cols.find((c) => c.field === u)?.header ?? u
      if (seenU.get(u)!.has(v)) return rows.push({ line, status: 'error', data, raw, note: `${h} ${v} sama dengan baris ${seenU.get(u)!.get(v)}.` })
      seenU.get(u)!.set(v, line)
      const owner = uniq.get(u)!.get(v)
      if (owner && owner.id !== old?.id) return rows.push({ line, status: 'error', data, raw, note: `${h} ${v} sudah dipakai ${String(owner[spec.key])}.` })
    }
    if (!old) return rows.push({ line, status: 'new', data, raw })
    const changed = Object.keys(data).filter((f) => f !== spec.key && differs(old[f], data[f]))
    if (!update) return rows.push({ line, status: 'exists', data, raw, id: old.id, note: 'Sudah terdaftar; dilewati.' })
    if (!changed.length) return rows.push({ line, status: 'same', data, raw, id: old.id, note: 'Sama dengan data terdaftar.' })
    const names = changed.map((f) => spec.cols.find((c) => c.field === f)?.header ?? f)
    rows.push({ line, status: 'update', data, raw, id: old.id, note: `Berubah: ${names.join(', ')}` })
  })
  return { rows, missing: [] }
}
