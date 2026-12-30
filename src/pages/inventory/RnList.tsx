import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { PackageCheck, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { must } from '@/services/db'
import { sb } from '@/lib/supabase'
import { canDo } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import { shopLineLabel, type ReceivingNotice } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'

const NONE = '00000000-0000-0000-0000-000000000000'

export default function RnList() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [status, setStatus] = useState(sp.get('status') ?? ''); const [src, setSrc] = useState(''); const [line, setLine] = useState('')
  // RN dengan revisi yang menunggu persetujuan Maintenance Manager (0137)
  const [rev, setRev] = useState(sp.get('revisi') ? '1' : '')
  const pend = useAsync(async () => (await must<{ rn_id: string }[]>(sb().from('rn_revisions').select('rn_id').eq('status', 'Pending'))).map((x) => x.rn_id), [])
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const t = useServerTable<ReceivingNotice>({ table: 'receiving_notices', searchCols: ['no', 'supplier', 'quote_ref', 'your_ref', 'our_ref'], eq: { status, source: src, shop_line: line }, ...(rev ? { inValues: { id: pend.data?.length ? pend.data : [NONE] } } : {}), gte: { rn_date: from }, lte: { rn_date: to }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<ReceivingNotice>[] = [
    { key: 'no', header: 'RN No', sortKey: 'no', mobile: 'title', cell: (r) => <DocNo>{r.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'rn_date', cell: (r) => fmtDate(r.rn_date) },
    { key: 'src', header: 'Sumber', cell: (r) => <Badge tone={r.source === 'US' ? 'blue' : 'neutral'}>{r.source}</Badge> },
    { key: 'line', header: 'Jalur', cell: (r) => (r.source === 'RO' ? '-' : r.shop_line ? <Badge tone={r.shop_line === 'Hangar' ? 'amber' : 'neutral'}>{shopLineLabel(r.shop_line)}</Badge> : <span className="text-ink-500">Belum ditentukan</span>) },
    { key: 'sup', header: 'Supplier / Customer', cell: (r) => r.supplier },
    { key: 'ref', header: 'Our ref', cell: (r) => <span className="font-mono text-[12px]">{r.our_ref || '-'}</span> },
    { key: 'by', header: 'Received by', cell: (r) => r.received_by_name },
    { key: 'st', header: 'Status', cell: (r) => <span className="flex flex-wrap gap-1"><Badge>{r.status}</Badge>{pend.data?.includes(r.id) && <Badge tone="amber">Revisi menunggu MM</Badge>}</span> },
  ]
  return (
    <>
      <PageHeader title="Receiving Notice (AT-008-R2)" crumbs={[{ label: 'Inventory' }, { label: 'Receiving Notice' }]}
        subtitle="Penerimaan berdasarkan PO/RO, atau US Component customer. Hold & Rejected tidak dihitung sebagai stok tersedia; inspeksi per item hanya dapat diproses sekali."
        actions={canDo(role, 'rn.create') && <Button icon={Plus} onClick={() => nav('/receiving/new')}>Buat RN</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="RN No, supplier, referensi" />
            <FilterSelect label="Sumber" value={src} onChange={setSrc} options={['PO', 'RO', 'US']} />
            <FilterSelect label="Jalur" value={line} onChange={setLine} options={(['Workshop', 'Hangar'] as const).map((v) => ({ value: v, label: shopLineLabel(v) }))} />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={['Pending Inspection', 'Hold', 'Completed', 'Recorded', 'Closed']} />
            <FilterSelect label="Revisi" value={rev} onChange={setRev} options={[{ value: '1', label: 'Menunggu approval MM' }]} />
            <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Dari tanggal" />
            <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Sampai tanggal" />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => nav(`/receiving/${r.id}`)} empty={<EmptyState icon={PackageCheck} title="Belum ada Receiving Notice" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
