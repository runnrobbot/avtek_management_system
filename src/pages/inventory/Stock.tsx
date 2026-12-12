import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Boxes, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { cx, fmtDate, fmtDateTime, fmtQty, today } from '@/lib/format'
import type { LedgerRow, PartNumber, StockLot, StockSummary } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, KV, KVGrid, Spinner, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { CATEGORIES } from '@/pages/master/PartNumbers'
import { docLink } from './Ledger'

function Summary() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [f, setF] = useState<'all' | 'available' | 'hold' | 'expired'>((sp.get('f') as 'hold') ?? 'available'); const [cat, setCat] = useState('')
  const gt = f === 'available' ? 'qty_available' : f === 'hold' ? 'qty_hold' : f === 'expired' ? 'qty_expired' : null
  const t = useServerTable<StockSummary & { id: string }>({ table: 'v_stock_summary', select: '*, id:part_number_id', searchCols: ['pn', 'description', 'alt_pn'], eq: { category: cat }, defaultSort: { col: 'pn', asc: true }, gt: gt ? { [gt]: 0 } : undefined })
  const rows = t.rows
  const cols: Column<StockSummary & { id: string }>[] = [
    { key: 'pn', header: 'Part Number', sortKey: 'pn', mobile: 'title', cell: (r) => <span className="font-mono font-medium">{r.pn}</span> },
    { key: 'desc', header: 'Description', cell: (r) => r.description },
    { key: 'alt', header: 'Alt PN', cell: (r) => r.alt_pn || '-' },
    { key: 'type', header: 'Type', cell: (r) => r.type_code ?? '-' },
    { key: 'av', header: 'Available', align: 'right', sortKey: 'qty_available', cell: (r) => <b className={r.qty_available > 0 ? 'text-emerald-700' : 'text-ink-400'}>{fmtQty(r.qty_available)}</b> },
    { key: 'hold', header: 'Hold', align: 'right', sortKey: 'qty_hold', cell: (r) => <span className={r.qty_hold > 0 ? 'text-gold-600' : 'text-ink-400'}>{fmtQty(r.qty_hold)}</span> },
    { key: 'us', header: 'U/S', align: 'right', cell: (r) => <span className={r.qty_unserviceable > 0 ? 'text-signal-500' : 'text-ink-400'} title="Kondisi U/S, AR, BER, Scrap: tidak dapat dikeluarkan">{fmtQty(r.qty_unserviceable)}</span> },
    { key: 'exp', header: 'Expired', align: 'right', cell: (r) => <span className={r.qty_expired > 0 ? 'text-signal-500' : 'text-ink-400'}>{fmtQty(r.qty_expired)}</span> },
    { key: 'uom', header: 'UOM', cell: (r) => r.uom },
  ]
  return (
    <>
      <PageHeader title="Inventory Stock" crumbs={[{ label: 'Inventory' }, { label: 'Stock' }]} subtitle="Saldo dihitung dari lot stok yang hanya berubah melalui transaksi bereferensi (Stock Ledger). Available = status Available dan belum kedaluwarsa; Hold dan Expired tidak dapat dikeluarkan."
        actions={canDo(role, 'so.create') && <Button icon={Plus} onClick={() => nav('/stock/opening')}>Tambah stok (saldo awal)</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={f} onChange={setF} tabs={[{ value: 'available', label: 'Ada stok tersedia' }, { value: 'hold', label: 'Hold' }, { value: 'expired', label: 'Expired' }, { value: 'all', label: 'Semua PN' }]} /></Toolbar>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN / description" /><FilterSelect label="Kategori" value={cat} onChange={setCat} options={CATEGORIES} /></Toolbar>
          <DataTable columns={cols} rows={rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => nav(`/stock/${r.part_number_id}`)}
            empty={<EmptyState icon={Boxes} title="Belum ada stok">Stok masuk melalui Receiving Notice yang Accepted, verifikasi Material Return, atau Saldo Awal / Stock Opname.</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

function Detail({ pnId }: { pnId: string }) {
  const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => ({
    pn: await must<PartNumber>(sb().from('part_numbers').select('*').eq('id', pnId).single()),
    lots: await must<StockLot[]>(sb().from('stock_lots').select('*').eq('part_number_id', pnId).order('created_at', { ascending: false })),
    ledger: canRead(role, 'ledger') ? await must<LedgerRow[]>(sb().from('stock_ledger').select('*').eq('part_number_id', pnId).order('id', { ascending: false }).limit(200)) : [],
  }), [pnId])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('PN tidak ditemukan.')} retry={reload} /></PageBody>
  const { pn, lots, ledger } = data
  const t = today()
  const isExp = (l: StockLot) => !!l.expiry_date && l.expiry_date < t
  const avail = lots.filter((l) => l.status === 'Available' && !isExp(l)).reduce((n, l) => n + l.qty, 0)
  const lotCols: Column<StockLot>[] = [
    { key: 'src', header: 'Sumber', mobile: 'title', cell: (l) => <span className="font-mono text-[12px]">{l.source_doc_no}</span> },
    { key: 'st', header: 'Status', cell: (l) => <Badge>{isExp(l) && l.status === 'Available' ? 'Expired' : l.status}</Badge> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b>{fmtQty(l.qty)}</b> },
    { key: 'sn', header: 'S/N · Lot', cell: (l) => [l.sn, l.batch_lot].filter(Boolean).join(' · ') || '-' },
    { key: 'cond', header: 'Kondisi', cell: (l) => l.condition },
    { key: 'exp', header: 'Expiry', cell: (l) => <span className={cx(isExp(l) && 'font-semibold text-signal-500')}>{fmtDate(l.expiry_date)}</span> },
    { key: 'loc', header: 'Lokasi', cell: (l) => [l.store_location, l.rack].filter(Boolean).join(' / ') || '-' },
    { key: 'own', header: 'Owner', cell: (l) => l.owner },
  ]
  const ledCols: Column<LedgerRow>[] = [
    { key: 'at', header: 'Waktu', mobile: 'title', cell: (l) => fmtDateTime(l.at) },
    { key: 'mv', header: 'Pergerakan', cell: (l) => <Badge tone={l.qty < 0 ? 'brand' : l.qty > 0 ? 'green' : 'neutral'}>{l.movement}</Badge> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b className="tabular">{l.qty > 0 ? '+' : ''}{fmtQty(l.qty)}</b> },
    { key: 'after', header: 'Saldo lot', align: 'right', cell: (l) => `${fmtQty(l.lot_qty_after)} (${l.lot_status_after})` },
    { key: 'doc', header: 'Dokumen', cell: (l) => docLink(l) },
    { key: 'note', header: 'Catatan', cell: (l) => l.note || '-' },
  ]
  return (
    <>
      <PageHeader title={<span className="font-mono">{pn.pn}</span>} crumbs={[{ label: 'Inventory' }, { label: 'Stock', to: '/stock' }, { label: pn.pn }]} subtitle={pn.description}
        actions={<button onClick={() => nav('/stock')} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-[13px] text-ink-600 hover:bg-ink-100"><ArrowLeft size={16} />Daftar stok</button>} />
      <PageBody>
        <Card><KVGrid><KV k="Available (eligible)" v={<span className="font-display text-xl font-bold text-emerald-700">{fmtQty(avail)} {pn.uom}</span>} /><KV k="Category / Type" v={`${pn.category} / ${pn.type_code ?? 'Belum ditetapkan'}`} /><KV k="Alt PN" v={pn.alt_pn} mono /><KV k="Manufacturer" v={pn.manufacturer} /></KVGrid></Card>
        <Card title="Lot stok" pad={false}><DataTable columns={lotCols} rows={lots} empty={<EmptyState title="Belum ada lot untuk PN ini" />} /></Card>
        {canRead(role, 'ledger') ? <Card title="Stock Ledger (200 terakhir)" pad={false}><DataTable columns={ledCols} rows={ledger} empty={<EmptyState title="Belum ada pergerakan" />} /></Card>
          : <Alert kind="info">Riwayat Stock Ledger hanya dapat dilihat Store, Purchasing, Engineering, dan Maintenance Manager.</Alert>}
        <p className="text-xs text-ink-500">Lihat juga <Link to="/master/part-numbers" className="text-brand-600 hover:underline">Master Part Number</Link>.</p>
      </PageBody>
    </>
  )
}

export default function Stock() {
  const { pnId } = useParams()
  return pnId ? <Detail pnId={pnId} /> : <Summary />
}
