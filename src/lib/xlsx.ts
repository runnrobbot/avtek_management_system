/**
 * Baca/tulis file Excel (.xlsx) sederhana tanpa library: cukup untuk template, ekspor, dan impor master data.
 * Tulis: semua sel teks (inline string), kolom berformat Text supaya nomor telepon / PN berawalan 0 tidak berubah.
 * Baca: sheet pertama di workbook, nilai sel sebagai teks. File .csv / .txt juga diterima (lihat readTable).
 */
import { parseCsv } from '@/lib/rules'

/** headerRow / titleRow: indeks baris (0 = baris 1) yang ditebalkan; freeze: jumlah baris atas yang dibekukan. */
/** Sel teks; angka (number) ditulis sebagai angka dengan format #,##0.00 agar dapat dijumlah di Excel. */
export interface SheetSpec { name: string; rows: (string | number)[][]; widths?: number[]; headerRow?: number; titleRow?: number; freeze?: number
  /** Gaya sel tertentu (nomor XF), menggantikan gaya bawaan. */ style?: (r: number, c: number) => number | undefined; /** Tombol filter pada baris ini (0 = baris pertama). */ filterRow?: number }
/** Gaya rekap Store (template stok awal): kepala oranye, kolom Qty hijau, kolom Qty alternate krem, bergaris. */
export const XF = { HEAD: 6, HEAD_QTY: 7, HEAD_ALT: 8, CELL: 9, CELL_QTY: 10, CELL_ALT: 11, CELL_MID: 12, TITLE: 13 }

const enc = new TextEncoder()
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/** ZIP tanpa kompresi (stored); Excel membukanya seperti xlsx biasa. */
export function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const local: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0
  for (const f of files) {
    const name = enc.encode(f.name); const crc = crc32(f.data); const sz = f.data.length
    const h = new DataView(new ArrayBuffer(30))
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true)
    h.setUint32(14, crc, true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, name.length, true)
    local.push(new Uint8Array(h.buffer), name, f.data)
    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true)
    c.setUint32(16, crc, true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true)
    central.push(new Uint8Array(c.buffer), name)
    off += 30 + name.length + sz
  }
  const cd = concat(central)
  const e = new DataView(new ArrayBuffer(22))
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cd.length, true); e.setUint32(16, off, true)
  return concat([...local, cd, new Uint8Array(e.buffer)])
}

// eslint-disable-next-line no-control-regex
export const xml = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const colName = (i: number) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function sheetXml(s: SheetSpec): string {
  const width = Math.max(s.widths?.length ?? 0, ...s.rows.map((r) => r.length), 1)
  const cols = Array.from({ length: width }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.widths?.[i] ?? 18}" style="1" customWidth="1"/>`).join('')
  const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${colName(ci)}${ri + 1}" s="5"><v>${v}</v></c>` : `<c r="${colName(ci)}${ri + 1}" s="1"/>`
    const st = s.style?.(ri, ci) ?? (v && ri === s.headerRow ? 2 : v && ri === s.titleRow ? 4 : /\n/.test(v) ? 3 : 1)
    return v === '' ? `<c r="${colName(ci)}${ri + 1}" s="${st}"/>` : `<c r="${colName(ci)}${ri + 1}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`
  }).join('')}</row>`).join('')
  const pane = s.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${s.freeze}" topLeftCell="A${s.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : ''
  const filter = s.filterRow === undefined ? '' : `<autoFilter ref="A${s.filterRow + 1}:${colName(width - 1)}${s.rows.length}"/>`
  return `${HEAD}<worksheet xmlns="${NS}">${pane}<cols>${cols}</cols><sheetData>${rows}</sheetData>${filter}</worksheet>`
}

const gridXf = (font: number, fill: number, mid: boolean, num = 49) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment${mid ? ' horizontal="center"' : ''} vertical="center"${font === 3 || (font === 4 && num === 49) ? ' wrapText="1"' : ''}/></xf>`
// urutan sama dengan XF (6–13)
const GRID_XF = [gridXf(3, 3, true), gridXf(4, 4, true), gridXf(4, 5, true), gridXf(0, 0, false), gridXf(4, 4, true, 0), gridXf(4, 5, true, 0), gridXf(0, 0, true), '<xf numFmtId="49" fontId="5" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'].join('')
const STYLES = `${HEAD}<styleSheet xmlns="${NS}">
<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF1F3FBF"/><name val="Calibri"/></font><font><b/><sz val="18"/><name val="Calibri"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9E1F2"/><bgColor indexed="64"/></patternFill></fill>${['F8CBAD', 'C6E0B4', 'FCE4D6'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((b) => `<${b} style="thin"><color rgb="FF7F7F7F"/></${b}>`).join('')}<diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${GRID_XF}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

export function writeXlsx(sheets: SheetSpec[]): Uint8Array {
  const n = sheets.length
  const files = [
    { name: '[Content_Types].xml', data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ]
  return zip(files.map((f) => ({ name: f.name, data: enc.encode(f.data) })))
}

export const downloadXlsx = (filename: string, sheets: SheetSpec[]) => saveXlsx(filename, writeXlsx(sheets))

export function saveXlsx(filename: string, file: Uint8Array) {
  const url = URL.createObjectURL(new Blob([file as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a'); a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---------------------------------------------------------------- baca

async function unzip(buf: Uint8Array): Promise<(name: string) => Promise<string | null>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('File bukan Excel (.xlsx) yang valid.')
  const entries = new Map<string, { method: number; size: number; at: number }>()
  let p = dv.getUint32(eocd + 16, true); const count = dv.getUint16(eocd + 10, true)
  const dec = new TextDecoder()
  for (let k = 0; k < count && dv.getUint32(p, true) === 0x02014b50; k++) {
    const method = dv.getUint16(p + 10, true); const size = dv.getUint32(p + 20, true)
    const nl = dv.getUint16(p + 28, true); const el = dv.getUint16(p + 30, true); const cl = dv.getUint16(p + 32, true); const lo = dv.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl))
    entries.set(name.toLowerCase(), { method, size, at: lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true) })
    p += 46 + nl + el + cl
  }
  return async (name) => {
    const e = entries.get(name.toLowerCase()); if (!e) return null
    const raw = buf.subarray(e.at, e.at + e.size)
    if (e.method === 0) return dec.decode(raw)
    if (e.method !== 8) throw new Error('Format kompresi file Excel tidak didukung.')
    const out = await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()
    return dec.decode(out)
  }
}

const unxml = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&')
  .replace(/_x([0-9a-f]{4})_/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
/** Gabungan semua <t> dalam satu string (rich text), tanpa teks fonetik <rPh>. */
const texts = (s: string) => [...s.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unxml(m[1])).join('')
const attr = (tag: string, name: string) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1]
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }

/** Satu sheet workbook sebagai tabel teks. */
export interface SheetTable { name: string; rows: string[][] }

function sheetRows(sheet: string, shared: string[]): string[][] {
  const out: string[][] = []
  let next = 0
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const ri = Number(attr(rm[1], 'r') ?? next + 1) - 1; next = ri + 1
    const row: string[] = []; let ci = 0
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], 'r'); if (ref) ci = colIndex(ref)
      const t = attr(cm[1], 't'); const body = cm[2] ?? ''
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? texts(body) : unxml(v ?? '')
      while (row.length < ci) row.push('')
      row[ci] = val; ci++
    }
    while (out.length < ri) out.push([])
    out[ri] = row
  }
  while (out.length && out[out.length - 1].every((c) => !c.trim())) out.pop()
  return out.map((r) => r.map((c) => c.replace(/\r\n?/g, '\n')))
}

/** Semua sheet workbook (urutan seperti di Excel) sebagai tabel teks; baris kosong di akhir dibuang. */
export async function readXlsxBook(data: ArrayBuffer | Uint8Array): Promise<SheetTable[]> {
  const get = await unzip(data instanceof Uint8Array ? data : new Uint8Array(data))
  const wb = await get('xl/workbook.xml'); if (!wb) throw new Error('File bukan Excel (.xlsx) yang valid.')
  const rels = [...((await get('xl/_rels/workbook.xml.rels')) ?? '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0])
  const shared = [...((await get('xl/sharedStrings.xml')) ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => texts(m[1] ?? ''))
  const out: SheetTable[] = []
  for (const [i, tag] of [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).entries()) {
    const rid = attr(tag, '[\\w]+:id'); const rel = rels.find((r) => attr(r, 'Id') === rid)
    const target = (attr(rel ?? '', 'Target') ?? `worksheets/sheet${i + 1}.xml`).replace(/^\/?(xl\/)?/, '')
    const sheet = await get(`xl/${target}`); if (!sheet) continue
    out.push({ name: unxml(attr(tag, 'name') ?? `Sheet${i + 1}`), rows: sheetRows(sheet, shared) })
  }
  if (!out.length) throw new Error('Sheet tidak ditemukan di file Excel.')
  return out
}

/** Isi sheet pertama workbook sebagai tabel teks (baris kosong di akhir dibuang). */
export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  return (await readXlsxBook(data))[0].rows
}

/** File unggahan → tabel teks (sheet pertama). Mendukung .xlsx serta .csv/.txt (UTF-8, UTF-16 dari Excel; koma, titik koma, atau tab). */
export async function readTable(file: File): Promise<string[][]> {
  return (await readBook(file))[0].rows
}

/** File unggahan → semua sheet (.csv/.txt = satu sheet). */
export async function readBook(file: File): Promise<SheetTable[]> {
  const buf = new Uint8Array(await file.arrayBuffer())
  if (buf[0] === 0x50 && buf[1] === 0x4b) return readXlsxBook(buf)      // "PK": zip / xlsx
  if (/\.xls$/i.test(file.name)) throw new Error('Format .xls lama tidak didukung. Simpan ulang sebagai .xlsx (Excel Workbook).')
  const text = buf[0] === 0xff && buf[1] === 0xfe ? new TextDecoder('utf-16le').decode(buf.subarray(2))
    : buf[0] === 0xfe && buf[1] === 0xff ? new TextDecoder('utf-16be').decode(buf.subarray(2))
    : new TextDecoder().decode(buf).replace(/^﻿/, '')
  return [{ name: file.name.replace(/\.[^.]+$/, ''), rows: parseCsv(text) }]
}
