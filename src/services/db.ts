import type { PostgrestError } from '@supabase/supabase-js'
import { sb, STORAGE_BUCKET } from '@/lib/supabase'
import { searchTerm } from '@/lib/rules'
import { limiter, prepareFile } from '@/lib/upload'
import type { Attachment, DocType } from '@/lib/types'

/* Lapisan akses data tipis di atas supabase-js. Semua operasi transaksi lewat RPC; baca lewat tabel/view (RLS). */

export class DbError extends Error {
  constructor(message: string, public code?: string) { super(message) }
}
export function toDbError(e: PostgrestError | Error | { message?: string; code?: string } | null): DbError {
  if (!e) return new DbError('Terjadi kesalahan.')
  const code = 'code' in e ? e.code : undefined
  const msg = e.message ?? 'Terjadi kesalahan.'
  if (code === 'P0001') return new DbError(msg, code)                                   // aturan bisnis dari RPC
  // .single() tanpa baris (atau baris tidak boleh dibaca RLS) dan ID di URL yang bukan UUID → halaman 404
  const details = 'details' in e && typeof e.details === 'string' ? e.details : ''
  if ((code === 'PGRST116' && /\b0 rows\b|no rows/i.test(`${details} ${msg}`)) || (code === '22P02' && /uuid/i.test(msg))) return new DbError('Data tidak ditemukan atau Anda tidak memiliki akses.', 'NOT_FOUND')
  // pesan asli database ikut ditampilkan agar penyebab (mis. grant/tabel yang ditolak) dapat dilacak
  if (code === '42501') return new DbError(msg.includes('Akses ditolak') || msg.includes('belum aktif') ? msg : `Akses ditolak: Anda tidak berwenang untuk aksi ini. (${msg})`, code)
  if (code === '23505') return new DbError('Data sudah ada (duplikat). Periksa kode/nama yang dimasukkan.', code)
  // nama constraint ikut ditampilkan agar aturan yang dilanggar dapat dilacak
  if (code === '23514') { const c = /constraint "([^"]+)"/.exec(msg)?.[1]; return new DbError(`Isian belum sesuai aturan. Periksa kembali data yang dimasukkan.${c ? ` (${c})` : ''}`, code) }
  if (code === 'PGRST301' || /JWT/i.test(msg)) return new DbError('Sesi berakhir. Silakan login kembali.', code)
  if (/Failed to fetch|NetworkError/i.test(msg)) return new DbError('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.', code)
  return new DbError(msg, code)
}
/** Membuka respons Supabase; baris dikembalikan sebagai tipe T yang dideklarasikan di lib/types (batas akses data). */
export async function must<T>(q: PromiseLike<{ data: unknown; error: PostgrestError | null }>): Promise<T> {
  const { data, error } = await q
  if (error) throw toDbError(error)
  return data as T
}
/** Tampilan bila dokumen terkait ada tetapi divisi ini tidak berhak membukanya. */
export const NO_ACCESS = 'Ada, tidak dapat dibuka divisi Anda'
/** Dokumen terkait yang boleh tidak ada: null bila tidak dapat dibaca divisi ini (RLS), supaya halaman utamanya tetap terbuka. */
export const mayRead = <T,>(table: string, id: string | null | undefined, select = '*'): Promise<T | null> =>
  id ? must<T | null>(sb().from(table).select(select).eq('id', id).maybeSingle()) : Promise.resolve(null)
export async function rpc<T = void>(fn: string, args: Record<string, unknown>): Promise<T> {
  return must<T>(sb().rpc(fn, args))
}

export interface PageQuery {
  table: string; select?: string; page: number; pageSize: number; search?: string; searchCols?: string[]
  eq?: Record<string, string | boolean | number | null | undefined>; inValues?: Record<string, string[]>
  order?: { col: string; asc: boolean }; gte?: Record<string, string | undefined>; lte?: Record<string, string | undefined>; gt?: Record<string, number>
  /** Pencarian lewat tabel relasi: baris `table` yang kolom `cols`-nya cocok → filter `col` (FK) termasuk id tersebut, digabung (OR) dengan searchCols. */
  searchRefs?: { col: string; table: string; cols: string[] }[]
}
export async function listPage<T>(q: PageQuery): Promise<{ rows: T[]; count: number }> {
  let r = sb().from(q.table).select(q.select ?? '*', { count: 'exact' })
  Object.entries(q.eq ?? {}).forEach(([k, v]) => { if (v !== undefined && v !== '') r = v === null ? r.is(k, null) : r.eq(k, v) })
  Object.entries(q.inValues ?? {}).forEach(([k, v]) => { if (v.length) r = r.in(k, v) })
  Object.entries(q.gte ?? {}).forEach(([k, v]) => { if (v) r = r.gte(k, v) })
  Object.entries(q.lte ?? {}).forEach(([k, v]) => { if (v) r = r.lte(k, v) })
  Object.entries(q.gt ?? {}).forEach(([k, v]) => { r = r.gt(k, v) })
  const s = searchTerm(q.search ?? '')
  if (s && (q.searchCols?.length || q.searchRefs?.length)) {
    const ors = (q.searchCols ?? []).map((c) => `${c}.ilike.*${s}*`)
    for (const ref of q.searchRefs ?? []) {
      const { data, error } = await sb().from(ref.table).select('id').or(ref.cols.map((c) => `${c}.ilike.*${s}*`).join(',')).limit(500)
      if (error) throw toDbError(error)
      const ids = ((data ?? []) as { id: string }[]).map((x) => x.id)
      if (ids.length) ors.push(`${ref.col}.in.(${ids.join(',')})`)
    }
    // tidak ada yang cocok sama sekali → hasil kosong
    r = ors.length ? r.or(ors.join(',')) : r.in('id', [])
  }
  if (q.order) r = r.order(q.order.col, { ascending: q.order.asc })
  const from = (q.page - 1) * q.pageSize
  const { data, error, count } = await r.range(from, from + q.pageSize - 1)
  if (error) throw toDbError(error)
  return { rows: (data ?? []) as T[], count: count ?? 0 }
}
/** Mengambil SELURUH baris sesuai filter (per 1000 baris, batas default PostgREST) — untuk ekspor rekap. */
export async function listAll<T>(q: Omit<PageQuery, 'page' | 'pageSize'>, max = 20000): Promise<T[]> {
  const out: T[] = []
  for (let page = 1; ; page++) {
    const { rows } = await listPage<T>({ ...q, page, pageSize: 1000 })
    out.push(...rows)
    if (rows.length < 1000 || out.length >= max) return out
  }
}
export async function count(table: string, filter?: Record<string, string | string[]>): Promise<number> {
  let r = sb().from(table).select('id', { count: 'exact', head: true })
  Object.entries(filter ?? {}).forEach(([k, v]) => { r = Array.isArray(v) ? r.in(k, v) : r.eq(k, v) })
  const { count: n, error } = await r
  if (error) throw toDbError(error)
  return n ?? 0
}

// ---------------------------------------------------------------- lampiran (Supabase Storage, bucket privat)
const MAX = 10 * 1024 * 1024
const ALLOWED = /^(application\/pdf|image\/(png|jpe?g|webp)|application\/vnd\.openxmlformats-officedocument\.(spreadsheetml\.sheet|wordprocessingml\.document)|application\/msword|application\/vnd\.ms-excel|text\/csv)$/
/** UUID v4 untuk nama file lampiran. crypto.randomUUID hanya ada di secure context (HTTPS/localhost);
    di http://<IP-LAN> dipakai crypto.getRandomValues yang tersedia di semua konteks. */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
/** Alasan file tidak dapat diunggah; kosong bila boleh. */
export const attachmentError = (file: File): string =>
  file.size <= 0 ? 'File kosong.' : file.size > MAX ? `${file.name} melebihi batas 10 MB.`
    : !ALLOWED.test(file.type) ? `Tipe file ${file.name} tidak diizinkan (PDF, gambar, Excel, Word, CSV).` : ''
async function uploadAttachment(docType: DocType, docId: string, original: File, userId: string): Promise<void> {
  const bad = attachmentError(original); if (bad) throw new DbError(bad)
  const file = await prepareFile(original)
  const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-120)
  const path = `${docType}/${docId}/${uuid()}-${safe}`
  const up = await sb().storage.from(STORAGE_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) throw new DbError(/row-level|security|Unauthorized|403/i.test(up.error.message) ? 'Anda tidak berwenang mengunggah lampiran untuk dokumen ini.' : up.error.message)
  const { error } = await sb().from('attachments').insert({ doc_type: docType, doc_id: docId, storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size, uploaded_by: userId })
  if (error) throw toDbError(error)
}
const uploadSlot = limiter(5)   // lima file bersamaan untuk seluruh aplikasi
export interface UploadFail { file: File; message: string }
/** Mengunggah banyak lampiran bersamaan. File yang gagal dikembalikan dan tidak menghentikan file lainnya. */
export async function uploadAttachments(docType: DocType, docId: string, files: File[], userId: string, onDone?: () => void): Promise<UploadFail[]> {
  const r = await Promise.all(files.map((file) => uploadSlot(() => uploadAttachment(docType, docId, file, userId)).then(() => null, (e: Error) => ({ file, message: e.message })).finally(onDone)))
  return r.filter((x) => x !== null)
}
/** Dokumen pendukung PN baru → pengajuan PN yang terbentuk saat dokumen (MT/RN/RQ/SQ) disimpan. Mengembalikan pesan gagal (kosong = berhasil). */
export async function uploadPnDocs(items: { pn: string; files?: File[] }[], userId: string, onDone?: () => void): Promise<string> {
  const errs: string[] = []; const key = (s: string) => s.trim().toUpperCase()
  await Promise.all(items.map(async ({ pn, files }) => {
    if (!files?.length) return
    try {
      const rows = await must<{ id: string; pn: string; status: string }[]>(sb().from('pn_requests').select('id, pn, status').ilike('pn', key(pn).replace(/[%_*\\]/g, '_')).order('requested_at', { ascending: false }).limit(50))
      const same = rows.filter((r) => key(r.pn) === key(pn)); const req = same.find((r) => r.status === 'Open') ?? same.find((r) => r.status === 'Registered')
      if (!req) throw new DbError('pengajuan PN tidak ditemukan.')
      const fail = await uploadAttachments('pn_request', req.id, files, userId, onDone); if (fail.length) throw new DbError(fail.map((x) => `${x.file.name}: ${x.message}`).join(' '))
    } catch (e) { errs.push(`${key(pn)}: ${(e as Error).message}`) }
  }))
  return errs.length ? `Dokumen pendukung PN belum terunggah (${errs.join(' ')}). Unggah ulang di halaman Pengajuan PN.` : ''
}
export const listAttachments = (docType: DocType, docId: string) =>
  must<Attachment[]>(sb().from('attachments').select('*').eq('doc_type', docType).eq('doc_id', docId).order('uploaded_at', { ascending: false }))
export async function attachmentUrl(path: string): Promise<string> {
  const { data, error } = await sb().storage.from(STORAGE_BUCKET).createSignedUrl(path, 120)
  if (error || !data) throw new DbError('Tidak dapat membuka lampiran (akses ditolak atau file tidak ada).')
  return data.signedUrl
}
