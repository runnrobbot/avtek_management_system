import { useState } from 'react'
import { Download } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { listAll, type PageQuery } from '@/services/db'
import { tr } from '@/i18n/translate'
import { getLang } from '@/i18n/lang'
import { saveFile } from '@/lib/csv'
import { fmtDateTime, plusMonth, today } from '@/lib/format'
import type { Row } from '@/lib/reports'
import { stockReportFile, stockReportSheets } from '@/lib/stockReport'
import { Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import logoUrl from '@/assets/avtek-logo.png'

type Filter = Pick<PageQuery, 'search' | 'searchCols' | 'eq' | 'gt'>
/** Unduh laporan Inventory Stock (khusus Store): semua stok, atau mengikuti tab, pencarian, dan kategori yang sedang tampil. */
export function StockReportModal({ onClose, filter }: { onClose: () => void; filter: Filter }) {
  const { profile } = useAuth(); const toast = useToast(); const act = useAction()
  const [fmt, setFmt] = useState<'xlsx' | 'csv'>('xlsx'); const [scope, setScope] = useState<'all' | 'view'>('all')
  const run = () => act.run(async () => {
    try {
      const [stock, lots, res] = await Promise.all([
        listAll<Row>({ table: 'v_stock_summary', ...(scope === 'view' ? filter : {}), order: { col: 'row_key', asc: true } }, 100000),
        fmt === 'xlsx' ? listAll<Row>({ table: 'stock_lots', select: '*, p:part_numbers(pn, description)', gt: { qty: 0 }, order: { col: 'id', asc: true } }, 100000) : [],
        fetch(logoUrl),
      ])
      if (!stock.length) return toast('warning', 'Tidak ada stok untuk diunduh.')
      if (!res.ok) throw new Error('Logo laporan gagal dimuat. Periksa koneksi lalu coba lagi.')
      const by = (k: (r: Row) => string) => (a: Row, b: Row) => k(a).localeCompare(k(b), 'en', { numeric: true })
      const keys = new Set(stock.map((r) => r.row_key)); const pnOf = (r: Row) => String((r.p as Row | null)?.pn ?? '')
      const sheets = stockReportSheets(stock.sort(by((r) => `${r.pn} ${r.uom}`)), lots.filter((l) => keys.has(`${l.part_number_id}|${l.uom}`)).sort(by(pnOf)), today(), plusMonth(today()))
      const data = stockReportFile(sheets, fmt, { period: { from: '', to: '' }, now: fmtDateTime(new Date().toISOString()), by: profile?.full_name || '-', logo: new Uint8Array(await res.arrayBuffer()) })
      const name = `${getLang() === 'en' ? tr('Laporan Inventory Stock') : 'Laporan Inventory Stock'} ${today()}`
      saveFile(`${name}.${fmt}`, data, fmt === 'csv' ? 'text/csv;charset=utf-16le' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      toast('success', `Laporan diunduh (${stock.length} baris stok).`); onClose()
    } catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} title="Unduh laporan Inventory Stock"
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={Download} busy={act.busy} onClick={() => void run()}>{fmt === 'xlsx' ? 'Unduh Excel' : 'Unduh CSV'}</Button></>}>
      <div className="space-y-4">
        <Field label="Isi laporan">{(id) => <select id={id} className="input" value={scope} onChange={(e) => setScope(e.target.value as 'all')}><option value="all">Semua PN</option><option value="view">Sesuai tab, pencarian, dan kategori yang tampil</option></select>}</Field>
        <Field label="Format" hint={fmt === 'xlsx' ? 'Berkop logo AVTEK: ringkasan, stok per PN, lot yang akan kedaluwarsa dalam satu bulan, dan rincian lot. Tanpa harga.' : 'Satu tabel stok per PN, tanpa rincian lot. Tanpa harga.'}>{(id) => <select id={id} className="input" value={fmt} onChange={(e) => setFmt(e.target.value as 'xlsx')}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (.csv)</option></select>}</Field>
      </div>
    </Modal>
  )
}
