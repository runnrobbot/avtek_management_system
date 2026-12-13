/**
 * Import register pekerjaan lama dari rekap INCOMING US (komponen customer yang sudah dikerjakan sebelum sistem dipakai).
 * Monitoring saja: nomor RN / MT / Job disimpan sebagai teks. Judul kolom dicari di 20 baris teratas setiap sheet;
 * wajib Part Number, Number Receiving Notice, dan Job Number. Man Hours dua kolom (Pln. / Act.) di bawah satu judul.
 */
import { dateOf, qtyOf } from '@/lib/stockImport'
import type { SheetTable } from '@/lib/xlsx'

export type LegacyField = 'date_input' | 'estimate_svc' | 'rn_no' | 'customer' | 'description' | 'pn' | 'sn' | 'manufacturer' | 'reason' | 'docs_attached' | 'mt_no'
  | 'manual_ref' | 'capability' | 'job_no' | 'shop' | 'scope' | 'status' | 'mh_plan' | 'mh_actual' | 'svc_date' | 'remarks' | 'customer_wo'
export const LEGACY_COLS: { field: LegacyField; header: string; aliases: string[]; required?: boolean; kind?: 'date' | 'num' }[] = [
  { field: 'date_input', header: 'Date Input', aliases: ['Tanggal Input', 'Tanggal Masuk'], kind: 'date' },
  { field: 'estimate_svc', header: 'Estimate (SVC)', aliases: ['Estimate SVC', 'Estimate', 'Target SVC'], kind: 'date' },
  { field: 'rn_no', header: 'Number Receiving Notice', aliases: ['Receiving Notice', 'RN', 'No RN', 'RN No', 'No. RN'], required: true },
  { field: 'customer', header: 'Customer', aliases: [] },
  { field: 'description', header: 'Description', aliases: ['Komponen'] },
  { field: 'pn', header: 'Part Number', aliases: ['PN', 'P/N'], required: true },
  { field: 'sn', header: 'Serial Number', aliases: ['SN', 'S/N'] },
  { field: 'manufacturer', header: 'Manufacture', aliases: ['Manufacturer'] },
  { field: 'reason', header: 'Reason Customer', aliases: ['Reason'] },
  { field: 'docs_attached', header: 'Doc. Attached', aliases: ['Doc Attached', 'Documents'] },
  { field: 'mt_no', header: 'No. Material Ticket', aliases: ['Material Ticket', 'MT', 'No MT', 'MT No'] },
  { field: 'manual_ref', header: 'Manual Book', aliases: ['Manual'] },
  { field: 'capability', header: 'Cap / No Cap', aliases: ['Cap', 'Capability'] },
  { field: 'job_no', header: 'Job Number', aliases: ['Job No', 'JO', 'No JO', 'JO No', 'Job'], required: true },
  { field: 'shop', header: 'Shop', aliases: [] },
  { field: 'scope', header: 'Scope', aliases: [] },
  { field: 'status', header: 'Status', aliases: [] },
  { field: 'mh_plan', header: 'Man Hours', aliases: ['Man Hours Pln', 'MH Plan', 'Man Hours Plan'], kind: 'num' },
  { field: 'mh_actual', header: 'Man Hours Act', aliases: ['MH Actual', 'Man Hours Actual'], kind: 'num' },
  { field: 'svc_date', header: 'Date (SVC)', aliases: ['Date SVC', 'SVC Date', 'Tanggal SVC'], kind: 'date' },
  { field: 'remarks', header: 'Remarks', aliases: ['Keterangan'] },
  { field: 'customer_wo', header: 'WO Customer', aliases: ['Customer WO', 'WO'] },
]

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const blank = (v: string) => /^(-+|n\/?a)?$/i.test(v.trim())
/** Man-hours: angka, atau "17H 30M" (jam + menit). null = tidak dikenal. */
export function hoursOf(v: string): number | null {
  const m = /^(?:(\d+(?:[.,]\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/i.exec(v.trim())
  if (m && (m[1] || m[2])) return Number((m[1] ?? '0').replace(',', '.')) + Number(m[2] ?? 0) / 60
  return qtyOf(v)
}

/** Indeks kolom per field dari baris judul (dan baris di bawahnya untuk sub-judul Pln./Act.). */
export function mapLegacyHeader(head: string[], sub: string[] = []) {
  const h = head.map((x) => norm(x ?? '')); const idx = {} as Record<LegacyField, number>
  for (const c of LEGACY_COLS) idx[c.field] = h.findIndex((x) => x && [c.header, c.field, ...c.aliases].some((n) => norm(n) === x))
  // "Man Hours" dengan sub-judul Pln. / Act. pada baris berikutnya
  if (idx.mh_plan >= 0 && idx.mh_actual < 0 && /act/i.test(sub[idx.mh_plan + 1] ?? '')) idx.mh_actual = idx.mh_plan + 1
  return { idx, missing: LEGACY_COLS.filter((c) => c.required && idx[c.field] < 0).map((c) => c.header) }
}

export function findLegacySheet(book: SheetTable[]) {
  for (const s of book) for (let i = 0; i < Math.min(20, s.rows.length); i++) {
    const m = mapLegacyHeader(s.rows[i] ?? [], s.rows[i + 1] ?? []); if (!m.missing.length) return { sheet: s, row: i, idx: m.idx }
  }
  return null
}

/** note pada baris ok = isian tanggal / man-hours tidak dikenal yang dikosongkan (data monitoring tetap masuk). */
export interface LegacyRow { line: number; status: 'ok' | 'error'; note?: string; data: Partial<Record<LegacyField, string>> }

/** Baris file → data import. Baris tanpa Part Number dan Description (mis. sub-judul Pln./Act.) diabaikan. */
export function legacyRows(rows: string[][], headRow: number, idx: Record<LegacyField, number>): LegacyRow[] {
  const out: LegacyRow[] = []; const seen = new Map<string, number>()
  rows.forEach((r, i) => {
    if (i <= headRow) return
    const g = (f: LegacyField) => (idx[f] >= 0 ? (r[idx[f]] ?? '').trim() : '')
    if (blank(g('pn')) && blank(g('description'))) return
    const data: Partial<Record<LegacyField, string>> = {}; const bad: string[] = []
    for (const c of LEGACY_COLS) {
      const v = g(c.field); if (blank(v)) { data[c.field] = ''; continue }
      if (c.kind === 'date') { const d = dateOf(v); if (d === null) bad.push(`${c.header} "${v}"`); data[c.field] = d ?? '' }
      else if (c.kind === 'num') { const n = hoursOf(v); if (n === null) bad.push(`${c.header} "${v}"`); data[c.field] = n === null ? '' : String(Math.round(n * 100) / 100) }
      else data[c.field] = c.field === 'status' ? v.toUpperCase() : v
    }
    const line = i + 1; const note = bad.length ? `Dikosongkan (tidak dikenal): ${bad.join(', ')}.` : undefined
    const key = [data.rn_no, data.pn, data.sn].map((x) => (x ?? '').toUpperCase()).join('|')
    if (seen.has(key)) return out.push({ line, status: 'error', data, note: `RN, Part Number, dan Serial Number sama dengan baris ${seen.get(key)}.` })
    seen.set(key, line); out.push({ line, status: 'ok', data, note })
  })
  return out
}

/** Status rekap yang sudah selesai (tidak dihitung progres berjalan) — sama dengan kolom us_legacy.active di database. */
export const LEGACY_DONE = ['SVC', 'C/O', 'U/S']
