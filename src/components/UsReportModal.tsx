import { useState } from 'react'
import { Download, FileSpreadsheet, FileText } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { listAll, rpc } from '@/services/db'
import { tr } from '@/i18n/translate'
import { getLang } from '@/i18n/lang'
import { downloadExcelCsv } from '@/lib/csv'
import { cx, fmtDateTime, today } from '@/lib/format'
import { saveXlsx } from '@/lib/xlsx'
import { allText, periodText, usReportCsvText, usReportRows, usReportXlsx, type UsReportContext, type UsReportData } from '@/lib/usReport'
import { svcLabel, type UsComponent } from '@/lib/types'
import { Alert, Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import type { useProgressCategories } from '@/components/ProgressChart'
import logoUrl from '@/assets/avtek-logo.png'

const FORMATS = [
  { key: 'xlsx', icon: FileSpreadsheet, title: 'Excel (.xlsx)', desc: 'Berkop logo AVTEK: ringkasan, grafik dan garis tren, register, progress per tahap, tindak lanjut, dan riwayat progress. Siap dicetak.' },
  { key: 'csv', icon: FileText, title: 'CSV (.csv)', desc: 'Tabel semua kolom per komponen, lalu tren dan grafik batang teks di bawahnya. CSV tidak dapat memuat gambar grafik, logo, atau warna.' },
] as const

interface Props { onClose: () => void; search: string; searchCols: string[]; status: string; svc: string; cats: ReturnType<typeof useProgressCategories> }

/** Unduh laporan US Component: pengguna memilih Excel atau CSV; pencarian dan filter daftar ikut dipakai. */
export function UsReportModal({ onClose, search, searchCols, status, svc, cats }: Props) {
  const { profile } = useAuth(); const toast = useToast(); const act = useAction()
  const [fmt, setFmt] = useState<'xlsx' | 'csv'>('xlsx'); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const filter = [status, svc && (getLang() === 'en' ? tr(svcLabel(svc)) : svcLabel(svc)), search.trim() && `"${search.trim()}"`].filter(Boolean).join(', '); const bad = !!from && !!to && from > to
  const run = () => act.run(async () => {
    try {
      const [all, data] = await Promise.all([
        listAll<UsComponent>({ table: 'us_components', select: '*', search, searchCols, eq: { status, svc }, order: { col: 'received_date', asc: true } }),
        rpc<UsReportData>('us_component_report', {}),
      ])
      const list = all.filter((c) => (!from || c.received_date >= from) && (!to || c.received_date <= to))
      if (!list.length) return toast('warning', 'Tidak ada data US Component untuk diunduh.')
      const ctx: UsReportContext = { today: today(), now: fmtDateTime(new Date().toISOString()), by: profile?.full_name || '-', period: periodText(from, to), filter: filter || allText(), categories: cats.byId, origin: window.location.origin }
      const rows = usReportRows(list, data, ctx); const name = `Laporan Progress US Component ${today()}`
      if (fmt === 'csv') downloadExcelCsv(name + '.csv', usReportCsvText(rows, data.history, ctx.today, ctx.origin))
      else {
        const res = await fetch(logoUrl); if (!res.ok) throw new Error('Logo laporan gagal dimuat. Periksa koneksi lalu coba lagi.')
        saveXlsx(name + '.xlsx', usReportXlsx(rows, data.history, ctx, new Uint8Array(await res.arrayBuffer())))
      }
      toast('success', `Laporan diunduh (${rows.length} komponen).`); onClose()
    } catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} size="lg" title="Unduh laporan US Component"
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={Download} busy={act.busy} disabled={bad || !cats.data} onClick={() => void run()}>{fmt === 'xlsx' ? 'Unduh Excel' : 'Unduh CSV'}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Format laporan">
          {FORMATS.map((f) => (
            <button key={f.key} type="button" role="radio" aria-checked={fmt === f.key} onClick={() => setFmt(f.key)}
              className={cx('flex items-start gap-3 rounded-xl border p-4 text-left transition', fmt === f.key ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500' : 'border-ink-200 hover:border-ink-300')}>
              <f.icon size={20} className={cx('mt-0.5 shrink-0', fmt === f.key ? 'text-brand-600' : 'text-ink-500')} />
              <span><b className="block text-[13.5px] text-ink-900">{f.title}</b><span className="mt-1 block text-[12.5px] text-ink-600">{f.desc}</span></span>
            </button>))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tanggal masuk dari" hint="Kosongkan untuk semua tanggal.">{(id) => <input id={id} type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="Tanggal masuk sampai">{(id) => <input id={id} type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        </div>
        {bad && <Alert kind="error">Tanggal awal melewati tanggal akhir.</Alert>}
        {cats.error && <Alert kind="error">{cats.error.message}</Alert>}
        {filter && <Alert kind="info" title="Filter daftar ikut dipakai">{filter}</Alert>}
      </div>
    </Modal>
  )
}
