import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { FileText, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { canDo } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import type { Quotation } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'

export const Q_STATUS = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Cancelled'] as const

export default function Quotations() {
  const { type: t0 = 'rq' } = useParams(); const type = t0 === 'sq' ? 'SQ' : 'RQ'
  const [sp] = useSearchParams(); const nav = useNavigate(); const { role } = useAuth()
  const [status, setStatus] = useState(sp.get('status') ?? ''); const [cm, setCm] = useState('')
  const t = useServerTable<Quotation>({ table: 'quotations', searchCols: ['no', 'subject', 'reference', 'customer_snapshot->>name'], eq: { type, status, civ_mil: cm }, defaultSort: { col: 'created_at', asc: false } }, [type])
  const cols: Column<Quotation>[] = [
    { key: 'no', header: 'No.', sortKey: 'no', mobile: 'title', cell: (q) => <DocNo>{q.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'quote_date', cell: (q) => fmtDate(q.quote_date) },
    { key: 'cust', header: 'Customer', cell: (q) => q.customer_snapshot.name },
    { key: 'cm', header: 'Civil/Military', cell: (q) => q.civ_mil ? <Badge>{q.civ_mil}</Badge> : '-' },
    { key: 'subj', header: 'Perihal', cell: (q) => q.subject },
    ...(type === 'RQ' ? [{ key: 'shop', header: 'Jalur', cell: (q: Quotation) => q.shop ?? '-' }] : []),
    { key: 'st', header: 'Status', sortKey: 'status', cell: (q) => <Badge>{q.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title={type === 'RQ' ? 'Request Quotation (RQ)' : 'Sales Quotation (SQ)'} crumbs={[{ label: 'Sales' }, { label: type }]}
        subtitle="Quotation adalah dokumen penawaran Sales — bukan transaksi produksi. Data baru diteruskan ke proses produksi/material setelah customer menyetujui."
        actions={canDo(role, 'quotation.manage') && <Button icon={Plus} onClick={() => nav(`/sales/${t0}/new`)}>Buat {type}</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="No., perihal, referensi, customer" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[...Q_STATUS]} />
            <FilterSelect label="Civil/Military" value={cm} onChange={setCm} options={['Civil', 'Military']} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(q) => nav(`/sales/q/${q.id}`)}
            empty={<EmptyState icon={FileText} title={`Belum ada ${type}`} action={canDo(role, 'quotation.manage') && <Button icon={Plus} onClick={() => nav(`/sales/${t0}/new`)}>Buat {type}</Button>} />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
