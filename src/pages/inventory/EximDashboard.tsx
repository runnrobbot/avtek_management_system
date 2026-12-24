import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Download, Plane, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { count, listAll } from '@/services/db'
import { canDo } from '@/lib/roles'
import { downloadExcelCsv, toTsv, type CsvColumn } from '@/lib/csv'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, Tabs, type Tone } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { useToast } from '@/components/ui/overlay'
import { DocNo } from '@/components/shared'
import type { ItemShip } from '@/components/EximPanel'

/** Baris view v_exim_items: satu item PO/RO dari terbit sampai Exim & RN. Data Exim per item (0105). Tanpa harga. */
interface EximItem {
  doc: 'PO' | 'RO'; doc_id: string; doc_no: string; doc_date: string; vendor_name: string; doc_status: string
  id: string; line_no: number; pn: string; sn: string; description: string; qty: number; uom: string; qty_received: number
  internal_ref: string; reference: string; exp_shipper: string; exp_awb: string; exp_ship_date: string | null
  imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string; last_rn_no: string | null; last_rn_date: string | null; stage: string
  freight_cost: number; duty_tax: number; exim_currency: string; eo_no: string; pib_cn: string; exp_freight_cost: number
  imp_pib_no: string; imp_pib_date: string | null; imp_fob_pib: number; imp_bm: number; imp_ppn: number; imp_pph: number; ph_storage_cost: number
  exp_shipment_id: string | null; imp_shipment_id: string | null; exim_cost_idr: number | null
  exp_qty: number; exp_left: number; imp_qty: number; imp_left: number; exp_shipments: ItemShip[]; imp_shipments: ItemShip[]
}
/** Baris view v_exim_shipments: satu isian Exim (pengiriman). */
interface Shipment {
  id: string; direction: 'export' | 'import'; shipper: string; awb: string; ship_date: string | null; pib_no: string; pib_date: string | null; pib_cn: string; note: string
  updated_at: string; total_cost: number; item_count: number; doc_nos: string | null
}

const STAGES: { value: string; tone: Tone }[] = [
  { value: 'Belum ada data Exim', tone: 'amber' }, { value: 'Dikirim ke vendor', tone: 'blue' }, { value: 'Dalam pengiriman', tone: 'blue' },
  { value: 'Diterima sebagian', tone: 'gold' }, { value: 'Diterima', tone: 'green' }, { value: 'Dibatalkan', tone: 'neutral' },
]
const toneOf = (s: string) => STAGES.find((x) => x.value === s)?.tone ?? 'neutral'
const OPEN = ['Belum ada data Exim', 'Dikirim ke vendor', 'Dalam pengiriman', 'Diterima sebagian']
const SEARCH = ['pib_cn', 'imp_pib_no', 'doc_no', 'vendor_name', 'pn', 'sn', 'description', 'internal_ref', 'reference', 'imp_awb', 'exp_awb', 'imp_shipper', 'exp_shipper', 'exim_note', 'last_rn_no']

/** Tanggal semua pengiriman item, mis. "2026-01-28; 2026-02-10". */
const dates = (x: ItemShip[], k: 'ship_date' | 'pib_date') => x.map((s) => s[k]).filter(Boolean).join('; ')

const REKAP: CsvColumn<EximItem>[] = [
  { header: 'Dokumen', value: (r) => r.doc }, { header: 'Nomor', value: (r) => r.doc_no }, { header: 'Tanggal', value: (r) => r.doc_date }, { header: 'Vendor', value: (r) => r.vendor_name },
  { header: 'Status Dokumen', value: (r) => r.doc_status }, { header: 'Line', value: (r) => r.line_no }, { header: 'Part Number', value: (r) => r.pn }, { header: 'S/N', value: (r) => r.sn },
  { header: 'Description', value: (r) => r.description }, { header: 'Qty', value: (r) => r.qty }, { header: 'UoM', value: (r) => r.uom }, { header: 'Internal Ref (MT)', value: (r) => r.internal_ref },
  { header: 'Reff / Scope', value: (r) => r.reference },
  // form isian Dashboard Exim Pak Donny (0095): EXPORT lalu IMPORT, biaya IDR = nilai satu isian (bisa mencakup item lain)
  { header: 'EXPORT Shipper', value: (r) => r.exp_shipper }, { header: 'EXPORT Date Shipment', value: (r) => dates(r.exp_shipments, 'ship_date') }, { header: 'EXPORT No. AWB', value: (r) => r.exp_awb },
  { header: 'EXPORT Freight Cost', value: (r) => Number(r.exp_freight_cost) || '' },
  { header: 'IMPORT No AWB', value: (r) => r.imp_awb }, { header: 'IMPORT No PIB', value: (r) => r.imp_pib_no }, { header: 'IMPORT Tgl PIB', value: (r) => dates(r.imp_shipments, 'pib_date') },
  { header: 'IMPORT PIB / CN', value: (r) => r.pib_cn }, { header: 'IMPORT Ship Date', value: (r) => dates(r.imp_shipments, 'ship_date') }, { header: 'IMPORT Shipper', value: (r) => r.imp_shipper },
  { header: 'IMPORT Freight Cost', value: (r) => Number(r.freight_cost) || '' }, { header: 'IMPORT Nilai FOB PIB', value: (r) => Number(r.imp_fob_pib) || '' }, { header: 'IMPORT BM', value: (r) => Number(r.imp_bm) || '' },
  { header: 'IMPORT PPN', value: (r) => Number(r.imp_ppn) || '' }, { header: 'IMPORT PPH', value: (r) => Number(r.imp_pph) || '' }, { header: 'IMPORT Duty Tax', value: (r) => Number(r.duty_tax) || '' },
  { header: 'IMPORT Biaya PH & Storage', value: (r) => Number(r.ph_storage_cost) || '' },
  { header: 'Porsi Biaya Exim Item (IDR)', value: (r) => Number(r.exim_cost_idr) || '' },
  { header: 'Mata Uang Biaya', value: (r) => r.exim_currency }, { header: 'No. EO', value: (r) => r.eo_no }, { header: 'Catatan Exim', value: (r) => r.exim_note }, { header: 'Qty Diterima', value: (r) => r.qty_received },
  { header: 'RN Terakhir', value: (r) => r.last_rn_no }, { header: 'Tgl RN', value: (r) => r.last_rn_date }, { header: 'Tahap', value: (r) => r.stage },
  { header: 'Qty Dikirim Export', value: (r) => Number(r.exp_qty) || '' }, { header: 'Qty Dikirim Import', value: (r) => Number(r.imp_qty) || '' }, { header: 'Sisa Belum Dikirim Import', value: (r) => Number(r.imp_left) },
]

type Tab = 'items' | 'data'

export default function EximDashboard() {
  const nav = useNavigate(); const toast = useToast(); const exp = useAction()
  const { role } = useAuth(); const canEdit = canDo(role, 'po.create')
  const [sp, setSp] = useSearchParams(); const tab: Tab = sp.get('tab') === 'data' ? 'data' : 'items'
  const [doc, setDoc] = useState(''); const [stage, setStage] = useState('open'); const [dir, setDir] = useState('')
  const stages = stage === 'open' ? OPEN : stage ? [stage] : []
  const t = useServerTable<EximItem>({ table: 'v_exim_items', searchCols: SEARCH, eq: { doc }, inValues: { stage: stages }, defaultSort: { col: 'doc_date', asc: false } })
  const s = useServerTable<Shipment>({ table: 'v_exim_shipments', searchCols: ['awb', 'shipper', 'pib_no', 'pib_cn', 'doc_nos', 'note'], eq: { direction: dir }, defaultSort: { col: 'updated_at', asc: false } })
  const kpi = useAsync(async () => Object.fromEntries(await Promise.all(OPEN.map(async (x) => [x, await count('v_exim_items', doc ? { stage: x, doc } : { stage: x })] as const))), [doc])

  const exportRekap = () => exp.run(async () => {
    try {
      const rows = await listAll<EximItem>({ table: 'v_exim_items', search: t.search, searchCols: SEARCH, eq: { doc }, inValues: { stage: stages }, order: { col: 'doc_date', asc: true } })
      if (!rows.length) return toast('warning', 'Tidak ada data untuk diekspor.')
      rows.sort((a, b) => a.doc_date.localeCompare(b.doc_date) || a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no)
      downloadExcelCsv(`Rekap Purchasing & Exim ${new Date().toISOString().slice(0, 10)}.csv`, toTsv(rows, REKAP))
      toast('success', `Rekap diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) }
  })

  const awbLinks = (label: string, ships: ItemShip[], left: number, uom: string) => ships.length > 0 && <>
    {ships.map((x) => <button key={x.id} type="button" className="block text-left font-mono text-[12px] text-brand-600 hover:underline" onClick={(e) => { e.stopPropagation(); nav(`/purchasing/exim/${x.id}`) }}>{`${label} ${x.awb || '(tanpa AWB)'}${x.ship_date ? ` (${fmtDate(x.ship_date)})` : ''} · ${fmtQty(x.qty)}`}</button>)}
    {Number(left) > 0 && <span className="block text-[12px] font-semibold text-amber-700">{`Sisa ${label} ${fmtQty(left)} ${uom}`}</span>}</>
  const cols: Column<EximItem>[] = [
    { key: 'no', header: 'Dokumen', sortKey: 'doc_no', mobile: 'title', cell: (r) => <span className="flex items-center gap-2"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span> },
    { key: 'date', header: 'Tanggal', sortKey: 'doc_date', cell: (r) => fmtDate(r.doc_date) },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (r) => r.vendor_name },
    { key: 'item', header: 'Item', cell: (r) => <span><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<br /><span className="text-xs text-ink-500">{r.description}</span></span> },
    { key: 'qty', header: 'Diterima / Qty', cell: (r) => <span className="tabular">{fmtQty(r.qty_received)} / {fmtQty(r.qty)} {r.uom}</span> },
    { key: 'awb', header: 'Pengiriman (AWB)', cell: (r) => r.exp_shipments.length || r.imp_shipments.length
      ? <span>{awbLinks('Exp', r.exp_shipments, r.exp_left, r.uom)}{awbLinks('Imp', r.imp_shipments, r.imp_left, r.uom)}</span> : <span className="text-ink-400">-</span> },
    { key: 'pib', header: 'PIB', cell: (r) => r.imp_pib_no || r.pib_cn ? <span className="text-[12px]"><span className="block font-mono">{r.imp_pib_no || '-'}{r.imp_pib_date ? ` (${fmtDate(r.imp_pib_date)})` : ''}</span>{r.pib_cn && <span className="text-ink-500">CN {r.pib_cn}</span>}</span> : <span className="text-ink-400">-</span> },
    { key: 'cost', header: 'Porsi biaya Exim (IDR)', cell: (r) => Number(r.exim_cost_idr) > 0 ? <span className="tabular text-[12px]" title="Porsi item ini dari biaya isian Export/Import (dibagi sesuai nilai barang).">{fmtMoney(Number(r.exim_cost_idr), 'IDR')}</span> : <span className="text-ink-400">-</span> },
    { key: 'rn', header: 'RN terakhir', cell: (r) => r.last_rn_no ? <span className="font-mono text-[12px]">{r.last_rn_no}</span> : '-' },
    { key: 'stage', header: 'Tahap', sortKey: 'stage', cell: (r) => <Badge tone={toneOf(r.stage)}>{r.stage}</Badge> },
  ]
  const sCols: Column<Shipment>[] = [
    { key: 'dir', header: 'Jenis', sortKey: 'direction', cell: (r) => <Badge tone={r.direction === 'export' ? 'blue' : 'green'}>{r.direction === 'export' ? 'Export' : 'Import'}</Badge> },
    { key: 'awb', header: 'No. AWB', sortKey: 'awb', mobile: 'title', cell: (r) => <span className="font-mono text-[12px]">{r.awb || '-'}</span> },
    { key: 'shipper', header: 'Shipper', sortKey: 'shipper', cell: (r) => r.shipper || '-' },
    { key: 'date', header: 'Ship Date', sortKey: 'ship_date', cell: (r) => (r.ship_date ? fmtDate(r.ship_date) : '-') },
    { key: 'pib', header: 'PIB', cell: (r) => r.pib_no || r.pib_cn ? <span className="font-mono text-[12px]">{r.pib_no || '-'}{r.pib_cn ? ` · CN ${r.pib_cn}` : ''}</span> : <span className="text-ink-400">-</span> },
    { key: 'docs', header: 'PO/RO', cell: (r) => <span className="text-[12px]">{r.doc_nos ?? '-'}</span> },
    { key: 'n', header: 'Item', sortKey: 'item_count', cell: (r) => <span className="tabular">{r.item_count}</span> },
    { key: 'cost', header: 'Total biaya (IDR)', sortKey: 'total_cost', cell: (r) => Number(r.total_cost) ? <span className="tabular">{fmtMoney(Number(r.total_cost), 'IDR')}</span> : <span className="text-ink-400">-</span> },
    { key: 'upd', header: 'Diubah', sortKey: 'updated_at', cell: (r) => fmtDate(r.updated_at) },
  ]
  return (
    <>
      <PageHeader title="Dashboard Exim" crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim' }]}
        subtitle="Semua item PO/RO dari terbit sampai Export/Import dan penerimaan RN. Data Exim diisi per item: satu isian Export/Import untuk item terpilih, boleh lintas PO/RO dan boleh bertahap."
        actions={<div className="flex gap-2">
          <Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportRekap()}>Ekspor rekap</Button>
          {canEdit && <Button icon={Plus} onClick={() => nav('/purchasing/exim/new')}>Isi data Exim</Button>}
        </div>} />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {OPEN.map((x) => (
            <button key={x} type="button" onClick={() => { setStage(x); setSp({}) }} className={`rounded-xl border bg-white p-4 text-left transition hover:border-brand-300 ${tab === 'items' && stage === x ? 'border-brand-500 ring-1 ring-brand-500' : 'border-ink-100'}`}>
              <div className="text-xs text-ink-500">{x}</div>
              <div className="mt-1 text-2xl font-semibold tabular">{kpi.data ? kpi.data[x] : '…'}</div>
              <div className="text-[11px] text-ink-400">item {doc || 'PO & RO'}</div>
            </button>
          ))}
        </div>
        <Tabs<Tab> value={tab} onChange={(v) => setSp(v === 'data' ? { tab: 'data' } : {})} tabs={[{ value: 'items', label: 'Item PO/RO' }, { value: 'data', label: 'Data Exim (per AWB)', count: s.count }]} />
        {tab === 'items' ? (
          <Card pad={false}>
            <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No. PO/RO, vendor, PN, S/N, MT, AWB, shipper, RN" />
              <FilterSelect label="Dokumen" value={doc} onChange={setDoc} options={['PO', 'RO']} />
              <FilterSelect label="Tahap" value={stage} onChange={setStage} options={[{ value: 'open', label: 'Belum selesai' }, ...STAGES.map((x) => x.value)]} /></Toolbar>
            <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort}
              onRowClick={(r) => nav(r.doc === 'PO' ? `/purchasing/po/${r.doc_id}` : `/purchasing/ro/${r.doc_id}`)}
              empty={<EmptyState icon={Plane} title="Tidak ada item PO/RO pada filter ini" />} />
            <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
          </Card>
        ) : (
          <Card pad={false}>
            <Toolbar><SearchInput value={s.search} onChange={s.setSearch} placeholder="AWB, shipper, PIB, No. PO/RO, catatan" />
              <FilterSelect label="Jenis" value={dir} onChange={setDir} options={[{ value: 'export', label: 'Export' }, { value: 'import', label: 'Import' }]} /></Toolbar>
            <DataTable columns={sCols} rows={s.rows} loading={s.loading} error={s.error} retry={s.reload} sort={s.sort} onSort={s.setSort}
              onRowClick={(r) => nav(`/purchasing/exim/${r.id}`)}
              empty={<EmptyState icon={Plane} title="Belum ada data Exim" action={canEdit ? <Button icon={Plus} onClick={() => nav('/purchasing/exim/new')}>Isi data Exim</Button> : undefined} />} />
            <Pagination page={s.page} pageSize={s.pageSize} count={s.count} onPage={s.setPage} />
          </Card>
        )}
      </PageBody>
    </>
  )
}
