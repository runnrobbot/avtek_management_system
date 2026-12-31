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
import { quoteNo } from '@/lib/quotation'
import { QuoteTrackingButton } from '@/components/QuoteTracking'

export const Q_STATUS = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Cancelled'] as const

/** Hanya kolom yang tampil: gambar tanda tangan, narasi, dan syarat tidak ikut diunduh di daftar. */
const LIST_COLS = ['id', 'no', 'rev', 'type', 'quote_date', 'customer_snapshot', 'subject', 'status', 'closed_at', 'created_at'].join(',')

export default function Quotations() {
  const { type: t0 = 'rq' } = useParams(); const type = t0 === 'sq' ? 'SQ' : 'RQ'
  const [sp] = useSearchParams(); const nav = useNavigate(); const { role } = useAuth()
  const [status, setStatus] = useState(sp.get('status') ?? '')
  const t = useServerTable<Quotation>({ table: 'quotations', select: LIST_COLS, live: ['quotations'], searchCols: type === 'SQ' ? ['no', 'subject', 'reference', 'customer_snapshot->>name'] : ['no', 'reference', 'customer_snapshot->>name'], eq: { type, status }, defaultSort: { col: 'created_at', asc: false } }, [type])
  const cols: Column<Quotation>[] = [
    { key: 'no', header: 'No.', sortKey: 'no', mobile: 'title', cell: (q) => <DocNo>{quoteNo(q)}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'quote_date', cell: (q) => fmtDate(q.quote_date) },
    { key: 'cust', header: 'Customer', cell: (q) => q.customer_snapshot.name },
    ...(type === 'SQ' ? [{ key: 'subj', header: 'Perihal', cell: (q: Quotation) => q.subject }] : []),
    { key: 'st', header: 'Status', sortKey: 'status', cell: (q) => <span className="inline-flex gap-1"><Badge>{q.status}</Badge>{q.closed_at && <Badge tone="green">Selesai</Badge>}</span> },
    { key: 'track', header: 'Progres', align: 'right', cell: (q) => <QuoteTrackingButton id={q.id} size="sm" label="Ringkasan" /> },
  ]
  return (
    <>
      <PageHeader title={type === 'RQ' ? 'Repair Quotation (RQ)' : 'Sales Quotation (SQ)'} crumbs={[{ label: 'Sales' }, { label: type }]}
        subtitle="Quotation adalah dokumen penawaran Sales — bukan transaksi produksi. Data baru diteruskan ke proses produksi/material setelah customer menyetujui."
        actions={canDo(role, 'quotation.manage') && <Button icon={Plus} onClick={() => nav(`/sales/${t0}/new`)}>Buat {type}</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="No., perihal, referensi, customer" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[...Q_STATUS]} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(q) => nav(`/sales/q/${q.id}`)}
            empty={<EmptyState icon={FileText} title={`Belum ada ${type}`} action={canDo(role, 'quotation.manage') && <Button icon={Plus} onClick={() => nav(`/sales/${t0}/new`)}>Buat {type}</Button>} />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
