import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Download, Plane } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { count, listAll } from '@/services/db'
import { downloadExcelCsv, toTsv, type CsvColumn } from '@/lib/csv'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, type Tone } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { useToast } from '@/components/ui/overlay'
import { DocNo } from '@/components/shared'

/** Baris view v_exim_items: satu item PO/RO dari terbit sampai Exim & RN. Tanpa harga. */
interface EximItem {
  doc: 'PO' | 'RO'; doc_id: string; doc_no: string; doc_date: string; vendor_name: string; doc_status: string
  id: string; line_no: number; pn: string; sn: string; description: string; qty: number; uom: string; qty_received: number
  internal_ref: string; reference: string; exp_shipper: string; exp_awb: string; exp_ship_date: string | null
  imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string; last_rn_no: string | null; last_rn_date: string | null; stage: string
  freight_cost: number; duty_tax: number; exim_currency: string; eo_no: string; pib_cn: string; exp_freight_cost: number
}

const STAGES: { value: string; tone: Tone }[] = [
  { value: 'Belum ada data Exim', tone: 'amber' }, { value: 'Dikirim ke vendor', tone: 'blue' }, { value: 'Dalam pengiriman', tone: 'blue' },
  { value: 'Diterima sebagian', tone: 'gold' }, { value: 'Diterima', tone: 'green' }, { value: 'Dibatalkan', tone: 'neutral' },
]
const toneOf = (s: string) => STAGES.find((x) => x.value === s)?.tone ?? 'neutral'
const OPEN = ['Belum ada data Exim', 'Dikirim ke vendor', 'Dalam pengiriman', 'Diterima sebagian']
const SEARCH = ['pib_cn', 'doc_no', 'vendor_name', 'pn', 'sn', 'description', 'internal_ref', 'reference', 'imp_awb', 'exp_awb', 'imp_shipper', 'exp_shipper', 'exim_note', 'last_rn_no']

const REKAP: CsvColumn<EximItem>[] = [
  { header: 'Dokumen', value: (r) => r.doc }, { header: 'Nomor', value: (r) => r.doc_no }, { header: 'Tanggal', value: (r) => r.doc_date }, { header: 'Vendor', value: (r) => r.vendor_name },
  { header: 'Status Dokumen', value: (r) => r.doc_status }, { header: 'Line', value: (r) => r.line_no }, { header: 'Part Number', value: (r) => r.pn }, { header: 'S/N', value: (r) => r.sn },
  { header: 'Description', value: (r) => r.description }, { header: 'Qty', value: (r) => r.qty }, { header: 'UoM', value: (r) => r.uom }, { header: 'Internal Ref (MT)', value: (r) => r.internal_ref },
  { header: 'Reff / Scope', value: (r) => r.reference }, { header: 'Shipper Export', value: (r) => r.exp_shipper }, { header: 'AWB Export', value: (r) => r.exp_awb },
  { header: 'Tgl Export', value: (r) => r.exp_ship_date }, { header: 'Freight Cost Export', value: (r) => Number(r.exp_freight_cost) || '' },
  { header: 'PIB / CN', value: (r) => r.pib_cn }, { header: 'Shipper Import', value: (r) => r.imp_shipper }, { header: 'AWB Import', value: (r) => r.imp_awb },
  { header: 'Tgl Import', value: (r) => r.imp_ship_date }, { header: 'Freight Cost Import', value: (r) => Number(r.freight_cost) || '' }, { header: 'Duty Tax', value: (r) => Number(r.duty_tax) || '' },
  { header: 'Mata Uang Biaya', value: (r) => r.exim_currency }, { header: 'No. EO', value: (r) => r.eo_no }, { header: 'Catatan Exim', value: (r) => r.exim_note }, { header: 'Qty Diterima', value: (r) => r.qty_received },
  { header: 'RN Terakhir', value: (r) => r.last_rn_no }, { header: 'Tgl RN', value: (r) => r.last_rn_date }, { header: 'Tahap', value: (r) => r.stage },
]

export default function EximDashboard() {
  const nav = useNavigate(); const toast = useToast(); const exp = useAction()
  const [doc, setDoc] = useState(''); const [stage, setStage] = useState('open')
  const stages = stage === 'open' ? OPEN : stage ? [stage] : []
  const t = useServerTable<EximItem>({ table: 'v_exim_items', searchCols: SEARCH, eq: { doc }, inValues: { stage: stages }, defaultSort: { col: 'doc_date', asc: false } })
  const kpi = useAsync(async () => Object.fromEntries(await Promise.all(OPEN.map(async (s) => [s, await count('v_exim_items', doc ? { stage: s, doc } : { stage: s })] as const))), [doc])

  const exportRekap = () => exp.run(async () => {
    try {
      const rows = await listAll<EximItem>({ table: 'v_exim_items', search: t.search, searchCols: SEARCH, eq: { doc }, inValues: { stage: stages }, order: { col: 'doc_date', asc: true } })
      if (!rows.length) return toast('warning', 'Tidak ada data untuk diekspor.')
      rows.sort((a, b) => a.doc_date.localeCompare(b.doc_date) || a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no)
      downloadExcelCsv(`Rekap Purchasing & Exim ${new Date().toISOString().slice(0, 10)}.csv`, toTsv(rows, REKAP))
      toast('success', `Rekap diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) }
  })

  const shipment = (r: EximItem) => {
    const parts = [r.exp_awb && `Exp ${r.exp_awb}${r.exp_ship_date ? ` (${fmtDate(r.exp_ship_date)})` : ''}`, r.imp_awb && `Imp ${r.imp_awb}${r.imp_ship_date ? ` (${fmtDate(r.imp_ship_date)})` : ''}`].filter(Boolean)
    return parts.length ? <span className="font-mono text-[12px]">{parts.join(' · ')}</span> : <span className="text-ink-400">-</span>
  }
  const cols: Column<EximItem>[] = [
    { key: 'no', header: 'Dokumen', sortKey: 'doc_no', mobile: 'title', cell: (r) => <span className="flex items-center gap-2"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span> },
    { key: 'date', header: 'Tanggal', sortKey: 'doc_date', cell: (r) => fmtDate(r.doc_date) },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (r) => r.vendor_name },
    { key: 'item', header: 'Item', cell: (r) => <span><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<br /><span className="text-xs text-ink-500">{r.description}</span></span> },
    { key: 'qty', header: 'Diterima / Qty', cell: (r) => <span className="tabular">{fmtQty(r.qty_received)} / {fmtQty(r.qty)} {r.uom}</span> },
    { key: 'awb', header: 'Pengiriman (AWB)', cell: shipment },
    { key: 'cost', header: 'Freight / Duty (IDR)', cell: (r) => Number(r.freight_cost) || Number(r.duty_tax) || Number(r.exp_freight_cost) ? <span className="text-[12px]">
      {Number(r.exp_freight_cost) > 0 && <span className="block">Exp {fmtMoney(Number(r.exp_freight_cost), r.exim_currency)}</span>}
      <span className="block">{r.doc === 'RO' ? 'Imp ' : ''}{fmtMoney(Number(r.freight_cost), r.exim_currency)}</span><span className="text-ink-500">Duty {fmtMoney(Number(r.duty_tax), r.exim_currency)}</span></span> : <span className="text-ink-400">-</span> },
    { key: 'rn', header: 'RN terakhir', cell: (r) => r.last_rn_no ? <span className="font-mono text-[12px]">{r.last_rn_no}</span> : '-' },
    { key: 'stage', header: 'Tahap', sortKey: 'stage', cell: (r) => <Badge tone={toneOf(r.stage)}>{r.stage}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Dashboard Exim" crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim' }]}
        subtitle="Semua item PO/RO dari terbit sampai Export/Import dan penerimaan RN. Klik baris untuk mengisi data Exim pada PO/RO (tanpa nomor tersendiri)."
        actions={<Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportRekap()}>Ekspor rekap</Button>} />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {OPEN.map((s) => (
            <button key={s} type="button" onClick={() => setStage(s)} className={`rounded-xl border bg-white p-4 text-left transition hover:border-brand-300 ${stage === s ? 'border-brand-500 ring-1 ring-brand-500' : 'border-ink-100'}`}>
              <div className="text-xs text-ink-500">{s}</div>
              <div className="mt-1 text-2xl font-semibold tabular">{kpi.data ? kpi.data[s] : '…'}</div>
              <div className="text-[11px] text-ink-400">item {doc || 'PO & RO'}</div>
            </button>
          ))}
        </div>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No. PO/RO, vendor, PN, S/N, MT, AWB, shipper, RN" />
            <FilterSelect label="Dokumen" value={doc} onChange={setDoc} options={['PO', 'RO']} />
            <FilterSelect label="Tahap" value={stage} onChange={setStage} options={[{ value: 'open', label: 'Belum selesai' }, ...STAGES.map((s) => s.value)]} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort}
            onRowClick={(r) => nav(r.doc === 'PO' ? `/purchasing/po/${r.doc_id}` : `/purchasing/ro/${r.doc_id}`)}
            empty={<EmptyState icon={Plane} title="Tidak ada item PO/RO pada filter ini" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
