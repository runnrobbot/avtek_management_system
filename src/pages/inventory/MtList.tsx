import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ClipboardCheck, Eye, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { MT_SOURCES, canCreateMt, canDo } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import { mtRequirementText, type MaterialTicket, type MtStage } from '@/lib/types'
import { MtItemsModal } from '@/components/MtItemsModal'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'

// PPIC Hangar / PPIC Bizhub hanya untuk MT lama; sumber aktif: Production, Store, Project dari SQ / RQ
export const MT_SOURCE_LABEL = { PRODUCTION: 'Production', FLOATING: 'Store (floating stock)', SQ: 'Project dari SQ', RQ: 'Project dari RQ', PPIC_HANGAR: 'PPIC Hangar', PPIC_WORKSHOP: 'PPIC Bizhub' } as const
const STAGES: (MtStage | '')[] = ['', 'Submitted', 'Pending Approval', 'Approved', 'Closed', 'Rejected', 'Cancelled']

export default function MtList() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role, pages } = useAuth()
  const [stage, setStage] = useState<MtStage | ''>((sp.get('stage') as MtStage) ?? ''); const [src, setSrc] = useState(''); const [peek, setPeek] = useState<string | null>(null)
  const t = useServerTable<MaterialTicket & { job_orders: { jo_no: string } | null }>({ table: 'material_tickets', select: '*, job_orders(jo_no)', searchCols: ['no', 'requested_by_name', 'note', 'header_pn'], eq: { stage, source: src }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<MaterialTicket & { job_orders: { jo_no: string } | null }>[] = [
    { key: 'no', header: 'MT No', sortKey: 'no', mobile: 'title', cell: (m) => <DocNo>{m.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'mt_date', cell: (m) => fmtDate(m.mt_date) },
    { key: 'kind', header: 'Jenis', cell: (m) => <Badge tone={m.mt_kind === 'Support' ? 'blue' : 'neutral'}>{m.mt_kind}</Badge> },
    { key: 'src', header: 'Sumber', cell: (m) => MT_SOURCE_LABEL[m.source] },
    { key: 'jo', header: 'JO', cell: (m) => m.job_orders?.jo_no ?? '-' },
    { key: 'req', header: 'Requirement', cell: (m) => m.requirement ? <Badge>{mtRequirementText(m)}</Badge> : '-' },
    { key: 'by', header: 'Requested by', cell: (m) => m.requested_by_name },
    { key: 'st', header: 'Stage', sortKey: 'stage', cell: (m) => <Badge>{m.stage}</Badge> },
    // pop-up detail item: rincian barang dapat diperiksa (dan di-approve MM) tanpa membuka print preview
    { key: 'item', header: '', cell: (m) => <Button size="sm" v={m.stage === 'Pending Approval' && canDo(role, 'mt.approve') ? 'primary' : 'ghost'} icon={Eye} onClick={(e) => { e.stopPropagation(); setPeek(m.id) }}>Detail item</Button> },
  ]
  return (
    <>
      <PageHeader title="Material Ticket (AT-011R2)" crumbs={[{ label: 'Inventory' }, { label: 'Material Ticket' }]}
        subtitle="Mengontrol permintaan, pengeluaran, dan saldo kebutuhan material: Qty Request, Qty Issued, Qty Balance. Alur: permintaan → stock check Store → approval Maintenance Manager → Pick List / Purchasing."
        actions={canCreateMt(role, pages) && <Button icon={Plus} onClick={() => nav('/mt/new')}>Buat MT</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <Tabs value={stage} onChange={setStage} tabs={STAGES.map((s) => ({ value: s, label: s || 'Semua' }))} />
          </Toolbar>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari MT No, pemohon, catatan, PN header" />
            <FilterSelect label="Sumber" value={src} onChange={setSrc} options={MT_SOURCES.map((value) => ({ value, label: MT_SOURCE_LABEL[value] }))} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(m) => nav(`/mt/${m.id}`)}
            empty={<EmptyState icon={ClipboardCheck} title="Belum ada Material Ticket" action={canCreateMt(role, pages) && <Button icon={Plus} onClick={() => nav('/mt/new')}>Buat MT</Button>} />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      <MtItemsModal mtId={peek} onClose={() => setPeek(null)} onDecided={t.reload} />
    </>
  )
}
