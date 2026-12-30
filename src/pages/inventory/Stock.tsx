import { useState } from 'react'
import { MinusCircle, Tags } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Boxes, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { cx, fmtDate, fmtDateTime, fmtQty, today } from '@/lib/format'
import { MAT_CATEGORIES, type LedgerRow, type PartNumber, type StockLot, type StockMtLock, type StockSummary } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, KV, KVGrid, Spinner, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { MoveBadge, docLink } from './Ledger'
import { PnPhoto, PnThumb, usePnPhotos } from '@/components/PnPhoto'

/** Indikator stok: merah = habis, kuning = di bawah / sama dengan stok minimum (diisi Engineering / MM di Master PN). */
function StockLevel({ r }: { r: StockSummary }) {
  if (r.stock_level === 'OUT') return <b className="inline-flex items-center gap-1.5 rounded bg-signal-50 px-1.5 text-signal-700" title="Stok habis">{fmtQty(r.qty_available)}</b>
  if (r.stock_level === 'LOW') return <b className="inline-flex items-center gap-1.5 rounded bg-gold-100 px-1.5 text-gold-600" title={`Stok menipis (minimum ${fmtQty(Number(r.min_stock))})`}>{fmtQty(r.qty_available)}</b>
  return <b className={r.qty_available > 0 ? 'text-emerald-700' : 'text-ink-400'}>{fmtQty(r.qty_available)}</b>
}

function Summary() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [f, setF] = useState<'all' | 'available' | 'hold' | 'expired' | 'low' | 'out'>((sp.get('f') as 'hold') ?? 'available'); const [cat, setCat] = useState('')
  const gt = f === 'available' ? 'qty_onhand' : f === 'hold' ? 'qty_hold' : f === 'expired' ? 'qty_expired' : null
  const t = useServerTable<StockSummary & { id: string }>({ table: 'v_stock_summary', select: '*, id:row_key', searchCols: ['pn', 'description', 'alt_pn'], eq: { category: cat, stock_level: f === 'low' ? 'LOW' : f === 'out' ? 'OUT' : '' }, defaultSort: { col: 'pn', asc: true }, gt: gt ? { [gt]: 0 } : undefined })
  const rows = t.rows; const photoOf = usePnPhotos((rows ?? []).map((r) => r.part_number_id))
  const cols: Column<StockSummary & { id: string }>[] = [
    { key: 'pn', header: 'Part Number', sortKey: 'pn', mobile: 'title', cell: (r) => <span className="flex items-center gap-3"><PnThumb url={photoOf(r.part_number_id)} pn={r.pn} /><span className="font-mono font-medium">{r.pn}</span></span> },
    { key: 'desc', header: 'Description', cell: (r) => r.description },
    // stok per PN + UOM: satu baris per UOM (UOM Master PN selalu tampil; UOM lain muncul bila ada lot)
    { key: 'uom', header: 'UOM', sortKey: 'uom', cell: (r) => <span>{r.uom}{!r.is_default_uom && <span className="block text-[11px] text-ink-500">UOM lain</span>}</span> },
    // PN OEM dan alternate dalam satu baris: qty tersedia seluruh PN alternate (Alt. PN yang terdaftar di Master)
    { key: 'alt', header: 'Alt PN · qty', cell: (r) => r.alt_pn ? <span className="text-[12.5px]"><span className="whitespace-pre-line font-mono">{r.alt_pn}</span>
      <b className={`block tabular ${Number(r.qty_alt_available) > 0 ? 'text-emerald-700' : 'text-ink-400'}`}>{fmtQty(Number(r.qty_alt_available))} {r.uom}</b></span> : <span className="text-ink-400">-</span> },
    { key: 'type', header: 'Type', cell: (r) => r.type_code ?? '-' },
    { key: 'av', header: 'Available', align: 'right', sortKey: 'qty_available', cell: (r) => <StockLevel r={r} /> },
    // Available sudah dikurangi qty yang dikunci MT (sejak stock check, 0108)
    { key: 'lock', header: 'Dikunci MT', align: 'right', sortKey: 'qty_locked_mt', cell: (r) => <span className={Number(r.qty_locked_mt) > 0 ? 'font-semibold text-gold-600' : 'text-ink-400'}>{fmtQty(Number(r.qty_locked_mt))}</span> },
    { key: 'phy', header: 'Stok fisik', align: 'right', sortKey: 'qty_onhand', cell: (r) => <span className={Number(r.qty_onhand) > 0 ? '' : 'text-ink-400'}>{fmtQty(Number(r.qty_onhand))}</span> },
    { key: 'min', header: 'Min', align: 'right', cell: (r) => Number(r.min_stock) > 0 ? fmtQty(Number(r.min_stock)) : <span className="text-ink-400">-</span> },
    { key: 'hold', header: 'Hold', align: 'right', sortKey: 'qty_hold', cell: (r) => <span className={r.qty_hold > 0 ? 'text-gold-600' : 'text-ink-400'}>{fmtQty(r.qty_hold)}</span> },
    { key: 'exp', header: 'Expired', align: 'right', cell: (r) => <span className={r.qty_expired > 0 ? 'text-signal-500' : 'text-ink-400'}>{fmtQty(r.qty_expired)}</span> },
  ]
  return (
    <>
      <PageHeader title="Inventory Stock" crumbs={[{ label: 'Inventory' }, { label: 'Stock' }]} subtitle="Saldo dihitung dari lot stok yang hanya berubah melalui transaksi bereferensi (Stock Ledger). Available = stok fisik yang belum kedaluwarsa dikurangi qty yang dikunci MT sejak stock check; stok fisik berkurang saat Pick List / DO. Hold dan Expired tidak dapat dikeluarkan."
        actions={canDo(role, 'so.create') && <Button icon={Plus} onClick={() => nav('/stock/opening')}>Tambah stok (saldo awal)</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={f} onChange={setF} tabs={[{ value: 'available', label: 'Ada stok fisik' }, { value: 'hold', label: 'Hold' }, { value: 'expired', label: 'Expired' }, { value: 'low', label: 'Menipis (≤ min)' }, { value: 'out', label: 'Habis' }, { value: 'all', label: 'Semua PN' }]} /></Toolbar>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN / Alt PN / description" /><FilterSelect label="Kategori" value={cat} onChange={setCat} options={MAT_CATEGORIES} /></Toolbar>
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
    sum: await must<StockSummary[]>(sb().from('v_stock_summary').select('*').eq('part_number_id', pnId)),
    locks: await rpc<StockMtLock[]>('stock_mt_locks', { p_pn: pnId }),
  }), [pnId, role])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('PN tidak ditemukan.')} retry={reload} /></PageBody>
  const { pn, lots, ledger, sum, locks } = data
  const t = today()
  const isExp = (l: StockLot) => !!l.expiry_date && l.expiry_date < t
  // stok per UOM (tanpa konversi); UOM Master PN didahulukan
  const uoms = [...new Set([pn.uom, ...lots.map((l) => l.uom)])]
  const ofUom = (u: string, k: 'qty_available' | 'qty_onhand' | 'qty_locked_mt') => Number(sum.find((s) => s.uom === u)?.[k] ?? 0)
  const lotUom = new Map(lots.map((l) => [l.id, l.uom]))
  const lotCols: Column<StockLot>[] = [
    { key: 'src', header: 'Sumber', mobile: 'title', cell: (l) => <span className="font-mono text-[12px]">{l.source_doc_no}</span> },
    { key: 'st', header: 'Status', cell: (l) => <Badge>{isExp(l) && l.status === 'Available' ? 'Expired' : l.status}</Badge> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b>{fmtQty(l.qty)}</b> },
    { key: 'uom', header: 'UOM', cell: (l) => l.uom },
    { key: 'sn', header: 'S/N · Lot', cell: (l) => [l.sn, l.batch_lot].filter(Boolean).join(' · ') || '-' },
    { key: 'cond', header: 'Kondisi', cell: (l) => l.condition },
    { key: 'exp', header: 'Expiry', cell: (l) => <span className={cx(isExp(l) && 'font-semibold text-signal-500')}>{fmtDate(l.expiry_date)}</span> },
    { key: 'loc', header: 'Lokasi', cell: (l) => [l.store_location, l.rack].filter(Boolean).join(' / ') || '-' },
    { key: 'own', header: 'Owner', cell: (l) => l.owner },
    ...(canDo(role, 'so.create') ? [{ key: 'adj', header: '', cell: (l: StockLot) => l.qty > 0 ? <Button v="ghost" size="sm" icon={MinusCircle} onClick={() => nav(`/stock/adjustments?pn=${pnId}&lot=${l.id}`)}>Koreksi</Button> : null }] : []),
  ]
  const ledCols: Column<LedgerRow>[] = [
    { key: 'at', header: 'Waktu', mobile: 'title', cell: (l) => fmtDateTime(l.at) },
    { key: 'mv', header: 'Pergerakan', cell: (l) => <MoveBadge l={l} /> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b className="tabular">{l.qty > 0 ? '+' : ''}{fmtQty(l.qty)} <span className="font-normal text-ink-500">{(l.lot_id ? lotUom.get(l.lot_id) : l.uom) ?? ''}</span></b> },
    { key: 'after', header: 'Saldo lot', align: 'right', cell: (l) => l.lot_id ? `${fmtQty(l.lot_qty_after ?? 0)} (${l.lot_status_after})` : '-' },
    { key: 'doc', header: 'Dokumen', cell: (l) => docLink(l) },
    { key: 'note', header: 'Catatan', cell: (l) => l.note || '-' },
  ]
  return (
    <>
      <PageHeader title={<span className="font-mono">{pn.pn}</span>} crumbs={[{ label: 'Inventory' }, { label: 'Stock', to: '/stock' }, { label: pn.pn }]} subtitle={pn.description}
        actions={<button onClick={() => nav('/stock')} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-[13px] text-ink-600 hover:bg-ink-100"><ArrowLeft size={16} />Daftar stok</button>} />
      <PageBody>
        <Card><div className="flex flex-wrap items-start gap-5"><PnPhoto path={pn.photo_path} pn={pn.pn} /><div className="min-w-0 flex-1 basis-64"><KVGrid><KV k="Available per UOM" v={<span className="flex flex-wrap gap-x-4 font-display text-xl font-bold text-emerald-700">{uoms.map((u) => <span key={u}>{fmtQty(ofUom(u, 'qty_available'))} {u}</span>)}</span>} /><KV k="Stok fisik" v={uoms.map((u) => `${fmtQty(ofUom(u, 'qty_onhand'))} ${u}`).join(' · ')} /><KV k="UOM Master" v={pn.uom} /><KV k="Category / Type" v={`${pn.category} / ${pn.type_code ?? 'Belum ditetapkan'}`} /><KV k="Alt PN" v={pn.alt_pn} mono /><KV k="Manufacturer" v={pn.manufacturer} /><KV k="Effectivity" v={pn.effectivity} /></KVGrid></div></div></Card>
        <Card title="Stok dikunci MT" subtitle="Qty dikunci sejak stock check Store dan hanya dapat dikeluarkan untuk MT tersebut. Kunci lepas otomatis saat material dikeluarkan atau MT ditolak, dibatalkan, atau ditutup.">
          {locks.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada stok yang dikunci MT.</p> : (
            <ul className="divide-y divide-ink-100 text-[13px]">{locks.map((l) => <li key={l.mt_id + l.uom} className="flex flex-wrap items-center gap-3 py-2">
              <Link to={`/mt/${l.mt_id}`} className="font-mono font-semibold text-brand-600 hover:underline">{l.mt_no}</Link><Badge>{l.stage}</Badge>
              <span className="text-ink-500">{[l.requested_by_name, l.jo_no, l.checked_at && fmtDateTime(l.checked_at)].filter(Boolean).join(' · ')}</span>
              <b className="ml-auto tabular">{fmtQty(l.qty)} {l.uom}</b></li>)}</ul>)}
          {uoms.some((u) => ofUom(u, 'qty_locked_mt') > 0) && <ul className="mt-2 space-y-0.5 text-xs text-ink-500">{uoms.filter((u) => ofUom(u, 'qty_locked_mt') > 0).map((u) => <li key={u}>Available {u} = stok fisik {fmtQty(ofUom(u, 'qty_onhand'))} − dikunci MT {fmtQty(ofUom(u, 'qty_locked_mt'))} = <b>{fmtQty(ofUom(u, 'qty_available'))}</b> {u}</li>)}</ul>}
        </Card>
        <Card title="Lot stok" pad={false} actions={canRead(role, 'stock_price') && <Button v="secondary" size="sm" icon={Tags} onClick={() => nav(`/purchasing/stock-prices?q=${encodeURIComponent(pn.pn)}`)}>Harga stok</Button>}><DataTable columns={lotCols} rows={lots} empty={<EmptyState title="Belum ada lot untuk PN ini" />} /></Card>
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
