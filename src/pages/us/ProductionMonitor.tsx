import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Factory } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { canRead } from '@/lib/roles'
import { rpc } from '@/services/db'
import { fmtDate, fmtQty } from '@/lib/format'
import type { ShopLine } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Card, EmptyState, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, SearchInput, Toolbar, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'
import { LegacyRegister, ProgressBoard } from './ProgressBoard'
import { UsList } from './UsComponents'

/** Baris RPC production_monitor: satu per JO, tanpa harga. */
interface MonitorRow {
  id: string; jo_no: string; jo_date: string; ecd: string; status: 'Open' | 'Closed'; shop: ShopLine; customer_name: string; part_description: string; pn: string; sn: string; main_work: string
  us_component_id: string | null; us_status: string | null; mh_plan: number | null; mh_actual: number | null
  mt_total: number; mt_waiting: number; mt_approved: number; mt_closed: number; po_open: number; ro_open: number; pdr_open: number; delivered: boolean; late: boolean
  shop_name: string; pic_sales: string; pic_shop: string
}
type Kpi = 'late' | 'mt' | 'buy' | 'pdr' | ''
const KPIS: { key: Exclude<Kpi, ''>; label: string; hint: string; test: (r: MonitorRow) => boolean }[] = [
  { key: 'late', label: 'Melewati ECD', hint: 'JO open, belum dikirim', test: (r) => r.late },
  { key: 'mt', label: 'MT menunggu approval', hint: 'JO dengan MT belum disetujui', test: (r) => r.mt_waiting > 0 },
  { key: 'buy', label: 'Menunggu PO / RO', hint: 'PO/RO belum diterima penuh', test: (r) => r.po_open + r.ro_open > 0 },
  { key: 'pdr', label: 'PDR Open', hint: 'Ada discrepancy terbuka', test: (r) => r.pdr_open > 0 },
]

type Tab = 'us' | 'jo' | 'progress' | 'legacy'
/** Satu halaman untuk US Component dan Monitoring Produksi (Firman, 30 Des). Tab mengikuti akses US Component / Job Order; tab aktif ada di alamat. */
export default function ProductionMonitor() {
  const { role, pages } = useAuth(); const [sp, setSp] = useSearchParams()
  const tabs: { value: Tab; label: string }[] = [
    ...(canRead(role, 'us', pages) ? [{ value: 'us' as const, label: 'US Component' }] : []),
    ...(canRead(role, 'jo', pages) ? [{ value: 'jo' as const, label: 'Job Order' }, { value: 'progress' as const, label: 'Progress komponen' }, { value: 'legacy' as const, label: 'Pekerjaan lama' }] : []),
  ]
  const tab = tabs.find((t) => t.value === sp.get('tab'))?.value ?? tabs[0]?.value
  return (
    <>
      <PageHeader title="US Component & Production Monitoring" crumbs={[{ label: 'US Component' }, { label: 'US Component & Production Monitoring' }]}
        subtitle="Komponen customer dari RN US (tidak menambah stok), semua JO Bizhub dan Hangar, progress produksi per komponen, dan pekerjaan lama hasil import rekap." />
      <PageBody>
        <Tabs value={tab} onChange={(v) => setSp({ tab: v }, { replace: true })} tabs={tabs} />
        {tab === 'us' && <UsList />}
        {tab === 'jo' && <JoMonitor />}
        {tab === 'progress' && <ProgressBoard />}
        {tab === 'legacy' && <LegacyRegister />}
      </PageBody>
    </>
  )
}

function JoMonitor() {
  const nav = useNavigate(); const [status, setStatus] = useState('Open'); const [line, setLine] = useState(''); const [shop, setShop] = useState(''); const [q, setQ] = useState(''); const [kpi, setKpi] = useState<Kpi>('')
  const { data, error, loading, reload } = useAsync(() => rpc<MonitorRow[]>('production_monitor', { p_status: status || null }), [status])
  const base = useMemo(() => (data ?? []).filter((r) => (!line || r.shop === line) && (!shop || r.shop_name === shop)), [data, line, shop])
  const shops = useMemo(() => [...new Set((data ?? []).map((r) => r.shop_name).filter(Boolean))].sort(), [data])
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase(); const k = KPIS.find((x) => x.key === kpi)
    return base.filter((r) => (!k || k.test(r)) && (!s || [r.jo_no, r.customer_name, r.part_description, r.pn, r.sn, r.main_work].some((v) => v.toLowerCase().includes(s))))
  }, [base, q, kpi])
  const cols: Column<MonitorRow>[] = [
    { key: 'no', header: 'JO', mobile: 'title', cell: (r) => <span className="flex flex-wrap items-center gap-2"><DocNo>{r.jo_no}</DocNo><Badge tone={r.shop === 'Hangar' ? 'dark' : 'brand'}>{r.shop === 'Hangar' ? 'Hangar' : 'Bizhub'}</Badge></span> },
    { key: 'ps', header: 'PIC Sales', cell: (r) => r.pic_sales || '-' },
    { key: 'pp', header: 'PIC Shop', cell: (r) => r.pic_shop || '-' },
    { key: 'cust', header: 'Customer', cell: (r) => r.customer_name },
    { key: 'part', header: 'Pekerjaan', cell: (r) => <>{r.part_description || r.main_work}<span className="block font-mono text-[11.5px] text-ink-500">{r.pn}{r.sn && ` · S/N ${r.sn}`}</span></> },
    { key: 'ecd', header: 'ECD', cell: (r) => <span className={r.late ? 'font-semibold text-signal-600' : ''}>{fmtDate(r.ecd)}{r.late && ' · terlambat'}</span> },
    { key: 'us', header: 'Pengerjaan', cell: (r) => r.us_status ? <span className="flex flex-col items-start gap-0.5"><Badge>{r.us_status}</Badge>{r.mh_plan ? <span className="text-[11px] text-ink-500">MH {fmtQty(r.mh_actual)} / {fmtQty(r.mh_plan)}</span> : null}</span> : <span className="text-ink-400">Tanpa komponen</span> },
    { key: 'mt', header: 'MT', cell: (r) => r.mt_total ? <span className="text-[12.5px]">{r.mt_closed}/{r.mt_total} selesai{r.mt_waiting > 0 && <span className="block text-amber-700">{r.mt_waiting} menunggu approval</span>}</span> : <span className="text-ink-400">-</span> },
    { key: 'buy', header: 'PO / RO terbuka', align: 'right', cell: (r) => r.po_open + r.ro_open ? <span className="tabular">{r.po_open} / {r.ro_open}</span> : <span className="text-ink-400">-</span> },
    { key: 'pdr', header: 'PDR', align: 'right', cell: (r) => r.pdr_open ? <Badge tone="red">{r.pdr_open} open</Badge> : <span className="text-ink-400">-</span> },
    { key: 'st', header: 'Status', cell: (r) => <Badge>{r.delivered ? 'Delivered' : r.status}</Badge> },
  ]
  return (
    <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {KPIS.map((k) => (
            <button key={k.key} type="button" onClick={() => setKpi(kpi === k.key ? '' : k.key)} className={`rounded-xl border bg-white p-4 text-left transition hover:border-brand-300 ${kpi === k.key ? 'border-brand-500 ring-1 ring-brand-500' : 'border-ink-100'}`}>
              <div className="text-xs text-ink-500">{k.label}</div>
              <div className="mt-1 text-2xl font-semibold tabular">{data ? base.filter(k.test).length : '…'}</div>
              <div className="text-[11px] text-ink-400">{k.hint}</div>
            </button>
          ))}
        </div>
        <Card pad={false}>
          <Toolbar><SearchInput value={q} onChange={setQ} placeholder="JO, customer, part, PN, S/N" />
            <FilterSelect label="Jalur" value={line} onChange={setLine} options={[{ value: 'Workshop', label: 'Bizhub (Workshop)' }, { value: 'Hangar', label: 'Hangar' }]} />
            <FilterSelect label="Shop" value={shop} onChange={setShop} options={shops} />
            <FilterSelect label="Status JO" value={status} onChange={setStatus} options={['Open', 'Closed']} /></Toolbar>
          <DataTable columns={cols} rows={rows} loading={loading} error={error} retry={reload} onRowClick={(r) => nav(`/jo/${r.id}`)}
            empty={<EmptyState icon={Factory} title="Tidak ada JO pada filter ini" />} />
        </Card>
    </>
  )
}
