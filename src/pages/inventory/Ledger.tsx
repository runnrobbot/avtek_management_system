import { useState } from 'react'
import { Link } from 'react-router'
import { ScrollText } from 'lucide-react'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'
import { fmtDateTime, fmtQty } from '@/lib/format'
import type { LedgerRow, Movement } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'

const ROUTE: Record<string, string> = { rn: '/receiving/', pl: '/picklists/', do: '/delivery/', so: '/stock/opening#', adj: '/stock/adjustments#' }
export function docLink(l: Pick<LedgerRow, 'doc_type' | 'doc_id' | 'doc_no'>) {
  const base = ROUTE[l.doc_type]
  return base ? <Link className="font-mono text-[12px] text-brand-600 hover:underline" to={`${base}${l.doc_id}`} onClick={(e) => e.stopPropagation()}>{l.doc_no}</Link> : <span className="font-mono text-[12px]">{l.doc_no}</span>
}
const MOVES: Movement[] = ['OPENING', 'RECEIPT', 'RECEIPT_HOLD', 'HOLD_RELEASE', 'REJECT', 'ISSUE', 'DELIVERY', 'RETURN', 'RETURN_HOLD', 'ADJUST', 'TEMPORARY STOCK']
/** Barang RO (0120): hanya catatan, tidak punya lot dan tidak mengubah stok. */
export const MoveBadge = ({ l }: { l: LedgerRow }) => <Badge tone={l.movement === 'TEMPORARY STOCK' ? 'amber' : l.qty < 0 ? 'brand' : l.qty > 0 ? 'green' : 'neutral'}>{l.movement}</Badge>
type Row = LedgerRow & { part_numbers: { pn: string; description: string; uom: string } | null; stock_lots: { uom: string } | null; job_orders: { jo_no: string } | null }

export default function Ledger() {
  const [mv, setMv] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const t = useServerTable<Row>({ table: 'stock_ledger', select: '*, part_numbers(pn, description, uom), stock_lots(uom), job_orders(jo_no)', searchCols: ['doc_no', 'note', 'pn'], searchRefs: [{ col: 'part_number_id', table: 'part_numbers', cols: ['pn', 'alt_pn', 'description'] }], eq: { movement: mv }, gte: { at: from || undefined }, lte: { at: to ? `${to}T23:59:59` : undefined }, defaultSort: { col: 'id', asc: false }, pageSize: 30 })
  const rec = useAsync(() => must<{ lot_id: string }[]>(sb().from('v_stock_reconciliation').select('lot_id').eq('balanced', false).limit(5)), [])
  const cols: Column<Row>[] = [
    { key: 'at', header: 'Waktu', sortKey: 'id', mobile: 'title', cell: (l) => fmtDateTime(l.at) },
    { key: 'pn', header: 'Part Number', cell: (l) => l.part_number_id ? <Link className="font-mono hover:text-brand-600" to={`/stock/${l.part_number_id}`} onClick={(e) => e.stopPropagation()}>{l.part_numbers?.pn}</Link> : <span className="font-mono">{l.pn}</span> },
    { key: 'mv', header: 'Pergerakan', cell: (l) => <MoveBadge l={l} /> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b className="tabular">{l.qty > 0 ? '+' : ''}{fmtQty(l.qty)} {l.stock_lots?.uom ?? l.uom ?? l.part_numbers?.uom}</b> },
    { key: 'after', header: 'Saldo lot', align: 'right', cell: (l) => l.lot_id ? `${fmtQty(l.lot_qty_after ?? 0)} · ${l.lot_status_after}` : '-' },
    { key: 'doc', header: 'Dokumen', cell: docLink },
    { key: 'jo', header: 'JO', cell: (l) => l.job_orders?.jo_no ?? '-' },
    { key: 'note', header: 'Catatan', cell: (l) => l.note || '-' },
  ]
  return (
    <>
      <PageHeader title="Stock Ledger" crumbs={[{ label: 'Inventory' }, { label: 'Stock Ledger' }]} subtitle="Riwayat seluruh pergerakan stok. Setiap baris memiliki dokumen sumber; saldo lot dapat direkonsiliasi dengan jumlah pergerakannya. TEMPORARY STOCK = barang RO, hanya catatan dan tidak mengubah stok." />
      <PageBody>
        {rec.data && (rec.data.length === 0 ? <Alert kind="success" title="Rekonsiliasi seimbang">Saldo setiap lot sama dengan jumlah pergerakan di ledger.</Alert> : <Alert kind="error" title="Ada lot tidak seimbang">Periksa v_stock_reconciliation; segera laporkan ke administrator.</Alert>)}
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari part number / deskripsi / nomor dokumen / catatan" />
            <FilterSelect label="Pergerakan" value={mv} onChange={setMv} options={MOVES} />
            <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Dari tanggal" />
            <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Sampai tanggal" />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} empty={<EmptyState icon={ScrollText} title="Belum ada pergerakan stok" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
