import { reportCsv, reportXlsx, REPORTS, type RCol, type Report, type ReportContext, type ReportResult, type Row } from './reports'

const col = (h: string, k: string, t: RCol['t'] = 'text', w = 14): RCol => ({ h, k, t, w })
const base = (key: string): Report => REPORTS.find((r) => r.key === key)!

/** Istilah kolom disamakan dengan halaman Inventory Stock. */
const TERM: Record<string, string> = { Available: 'Tersedia', Expired: 'Kedaluwarsa' }

/** Laporan Inventory Stock untuk Store: rekap per PN + UOM, lot yang akan kedaluwarsa dalam satu bulan, dan rincian lot berisi. Tanpa harga. */
export function stockReportSheets(stock: Row[], lots: Row[], today: string, until: string): ReportResult[] {
  const main = base('stock'), lot = base('lot'); const filled = lots.filter((l) => Number(l.qty) > 0)
  const soon = filled.filter((l) => l.status === 'Available' && !!l.expiry_date && String(l.expiry_date) >= today && String(l.expiry_date) <= until)
    .sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)))
  // salinan definisi laporan: urutan sheet mengikuti daftar ini, bukan urutan Pusat Laporan
  return [
    { report: { ...main }, rows: stock, cols: [...main.cols.map((c) => ({ ...c, h: TERM[c.h] ?? c.h })), col('Effectivity', 'effectivity', 'text', 22), col('Lokasi', 'locations', 'text', 24), col('Akan kedaluwarsa (1 bulan)', 'qty_expiring', 'num', 16), col('Kedaluwarsa terdekat', 'next_expiry', 'date', 15)] },
    { report: { ...lot, key: 'lot_soon', title: 'Akan kedaluwarsa (1 bulan)', sheet: 'Akan kedaluwarsa' }, rows: soon, cols: lot.cols },
    { report: { ...lot }, rows: filled, cols: lot.cols },
  ]
}
/** Excel: tiga sheet + ringkasan. CSV: rekap per PN + UOM saja (CSV hanya satu tabel). */
export const stockReportFile = (list: ReportResult[], format: 'xlsx' | 'csv', ctx: ReportContext) => (format === 'xlsx' ? reportXlsx(list, { ...ctx, title: 'Laporan Inventory Stock' }) : reportCsv(list[0]))
