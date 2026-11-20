import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Plus, ShoppingCart } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { canDo } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import type { PurchaseOrder } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'

export default function PoList() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [status, setStatus] = useState(sp.get('status') ?? '')
  const t = useServerTable<PurchaseOrder>({ table: 'purchase_orders', searchCols: ['no', 'vendor_name', 'reference', 'internal_ref'],
    inValues: { status: status === 'open' ? ['Issued', 'Partially Received'] : status ? [status] : [] }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<PurchaseOrder>[] = [
    { key: 'no', header: 'PO #', sortKey: 'no', mobile: 'title', cell: (o) => <DocNo>{o.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'po_date', cell: (o) => fmtDate(o.po_date) },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (o) => o.vendor_name },
    { key: 'ref', header: 'Internal ref (MT)', cell: (o) => <span className="font-mono text-[12px]">{o.internal_ref || '-'}</span> },
    { key: 'cur', header: 'Currency', cell: (o) => o.currency },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (o) => <Badge>{o.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Purchase Order (AT-069)" crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order' }]} subtitle="Dibuat Purchasing. Item yang berasal dari MT menyimpan referensi MT & baris MT. Outstanding diperbarui dari Receiving Notice yang valid."
        actions={canDo(role, 'po.create') && <Button icon={Plus} onClick={() => nav('/purchasing/po/new')}>Buat PO</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="PO #, vendor, referensi, MT" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Outstanding' }, 'Issued', 'Partially Received', 'Received', 'Cancelled']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(o) => nav(`/purchasing/po/${o.id}`)}
            empty={<EmptyState icon={ShoppingCart} title="Belum ada Purchase Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
