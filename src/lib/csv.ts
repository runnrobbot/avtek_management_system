/**
 * Ekspor rekap ke file yang langsung terbuka rapi di Microsoft Excel.
 * Format: teks UTF-16LE + BOM, dipisah tab. Excel membaca format ini per kolom tanpa bergantung pada
 * pengaturan pemisah daftar (koma/titik koma) Windows, dan huruf non-ASCII tidak rusak.
 */
export interface CsvColumn<T> { header: string; value: (row: T) => string | number | null | undefined }

const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v)
  return /[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toTsv<T>(rows: T[], cols: CsvColumn<T>[]): string {
  return [cols.map((c) => cell(c.header)).join('\t'), ...rows.map((r) => cols.map((c) => cell(c.value(r))).join('\t'))].join('\r\n')
}

export function excelCsvBytes(text: string): Uint8Array {
  const buf = new Uint8Array(2 + text.length * 2)
  buf[0] = 0xff; buf[1] = 0xfe                                   // BOM UTF-16LE
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); buf[2 + i * 2] = c & 0xff; buf[3 + i * 2] = c >> 8 }
  return buf
}
export const downloadExcelCsv = (filename: string, text: string) => saveFile(filename, excelCsvBytes(text), 'text/csv;charset=utf-16le')

export function saveFile(filename: string, data: Uint8Array, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const a = document.createElement('a'); a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
