import { useState } from 'react'
import { History } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { fmtDateTime } from '@/lib/format'
import { auditFor, ROLE_LABEL, ROLES } from '@/lib/roles'
import type { AuditRow } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'

const DOC_TYPES = [['quotation', 'Quotation'], ['company', 'Company Address'], ['pn_request', 'Pengajuan PN'], ['part_number', 'Master PN'], ['customer', 'Customer'], ['vendor', 'Vendor'], ['mt', 'Material Ticket'], ['po', 'PO'], ['ro', 'RO'], ['rn', 'RN'], ['pl', 'Pick List'], ['do', 'DO'], ['jo', 'JO'], ['us', 'US Component'], ['so', 'Saldo awal'], ['qs', 'Quality System'], ['pdr', 'PDR'], ['profile', 'Pengguna']] as const

export default function Audit() {
  const { role: myRole } = useAuth()
  const [doc, setDoc] = useState(''); const [role, setRole] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const t = useServerTable<AuditRow>({ table: 'audit_log', searchCols: ['doc_no', 'action', 'user_name', 'related'], eq: { doc_type: doc, user_role: role }, gte: { at: from || undefined }, lte: { at: to ? `${to}T23:59:59` : undefined }, defaultSort: { col: 'id', asc: false }, pageSize: 30 })
  const cols: Column<AuditRow>[] = [
    { key: 'at', header: 'Waktu', sortKey: 'id', mobile: 'title', cell: (a) => fmtDateTime(a.at) },
    { key: 'user', header: 'User', cell: (a) => <>{a.user_name || '-'}{a.user_role && <span className="block text-xs text-ink-500">{ROLE_LABEL[a.user_role]}</span>}</> },
    { key: 'act', header: 'Tindakan', cell: (a) => <b>{a.action}</b> },
    { key: 'doc', header: 'Dokumen', cell: (a) => <><Badge>{DOC_TYPES.find((d) => d[0] === a.doc_type)?.[1] ?? a.doc_type}</Badge> <span className="font-mono text-[12px]">{a.doc_no}</span></> },
    { key: 'st', header: 'Status', cell: (a) => a.from_status || a.to_status ? `${a.from_status ?? '–'} → ${a.to_status ?? '–'}` : '-' },
    { key: 'rel', header: 'Referensi', cell: (a) => a.related || '-' },
    { key: 'det', header: 'Detail', cell: (a) => { const d = a.details; const s = typeof d.note === 'string' && d.note ? d.note : Object.keys(d).length ? JSON.stringify(d).slice(0, 140) : ''; return <span className="text-xs text-ink-600">{s || '-'}</span> } },
  ]
  return (
    <>
      <PageHeader title="Audit Trail" crumbs={[{ label: 'Administrasi' }, { label: 'Audit Trail' }]} subtitle="Dicatat otomatis oleh sistem untuk setiap transaksi, perubahan status, dan perubahan master data. Tidak dapat diubah atau dihapus. Anda hanya melihat dokumen yang boleh diakses divisi Anda." />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="No. dokumen, tindakan, user, referensi" />
            <FilterSelect label="Dokumen" value={doc} onChange={setDoc} options={DOC_TYPES.map(([value, label]) => ({ value, label }))} />
            <FilterSelect label="Role" value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
            <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Dari tanggal" />
            <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Sampai tanggal" />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows?.map((a) => auditFor(myRole, a))} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} empty={<EmptyState icon={History} title="Belum ada catatan audit" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
