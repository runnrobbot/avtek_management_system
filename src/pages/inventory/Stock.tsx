import { useState } from 'react'
import { MinusCircle, Tags } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Boxes, CalendarClock, Download, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { cx, fmtDate, fmtDateTime, fmtQty, plusMonth, today } from '@/lib/format'
import { MAT_CATEGORIES, type LedgerRow, type PartNumber, type StockLot, type StockMtLock, type StockSummary } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, KV, KVGrid, Spinner, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { MoveBadge, docLink } from './Ledger'
import { PnPhoto, PnThumb, usePnPhotos } from '@/components/PnPhoto'
import { StockReportModal } from '@/components/StockReportModal'

/** Indikator stok: merah = habis, kuning = di bawah / sama dengan stok minimum (diisi Engineering / MM di Master PN). */
function StockLevel({ r }: { r: StockSummary }) {
  if (r.stock_level === 'OUT') return <b className="inline-flex items-center gap-1.5 rounded bg-signal-50 px-1.5 text-signal-700" title="Stok habis">{fmtQty(r.qty_available)}</b>
  if (r.stock_level === 'LOW') return <b className="inline-flex items-center gap-1.5 rounded bg-gold-100 px-1.5 text-gold-600" title={`Stok menipis (minimum ${fmtQty(Number(r.min_stock))})`}>{fmtQty(r.qty_available)}</b>
  return <b className={r.qty_available > 0 ? 'text-emerald-700' : 'text-ink-400'}>{fmtQty(r.qty_available)}</b>
}

type StockTab = 'all' | 'available' | 'hold' | 'expired' | 'soon' | 'low' | 'out'
const GT: Partial<Record<StockTab, string>> = { available: 'qty_onhand', hold: 'qty_hold', expired: 'qty_expired', soon: 'qty_expiring' }
const SEARCH = ['pn', 'description', 'alt_pn']
/** Tab Akan kedaluwarsa diurutkan dari tanggal terdekat. */
const sortOf = (f: StockTab) => ({ col: f === 'soon' ? 'next_expiry' : 'pn', asc: true })
const daysTo = (d: string) => Math.round((Date.parse(d) - Date.parse(today())) / 864e5)
const leftText = (d: string) => { const n = daysTo(d); return n <= 0 ? 'hari ini' : `${n} hari lagi` }

/** Pengingat barang yang kedaluwarsa dalam satu bulan ke depan (0145); tidak tampil bila tidak ada. */
function ExpiringAlert({ onShow }: { onShow: () => void }) {
  const { data } = useAsync(async () => {
    const { data: rows, count, error } = await sb().from('v_stock_summary').select('*', { count: 'exact' }).gt('qty_expiring', 0).order('next_expiry').order('pn').limit(5)
    if (error) throw new Error(error.message)
    return { rows: rows as StockSummary[], count: count ?? 0 }
  }, [])
  if (!data?.count) return null
  return (
    <Alert kind="warn" title={`${data.count} PN akan kedaluwarsa dalam satu bulan`} action={<Button size="sm" v="secondary" icon={CalendarClock} onClick={onShow}>Lihat semua</Button>}>
      <ul className="space-y-0.5">{data.rows.map((r) => <li key={r.row_key} className="flex flex-wrap gap-x-2"><Link to={`/stock/${r.part_number_id}`} className="font-mono font-semibold hover:underline">{r.pn}</Link><span>{r.description}</span><span>{`${fmtQty(Number(r.qty_expiring))} ${r.uom}`}</span><span>{fmtDate(r.next_expiry)}</span><b>{leftText(r.next_expiry!)}</b></li>)}</ul>
    </Alert>
  )
}

function Summary() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [f, setF] = useState<StockTab>((sp.get('f') as StockTab) ?? 'available'); const [cat, setCat] = useState(''); const [report, setReport] = useState(false)
  const filter = { searchCols: SEARCH, eq: { category: cat, stock_level: f === 'low' ? 'LOW' : f === 'out' ? 'OUT' : '' }, gt: GT[f] ? { [GT[f]]: 0 } : undefined }
  const t = useServerTable<StockSummary & { id: string }>({ table: 'v_stock_summary', select: '*, id:row_key', ...filter, defaultSort: sortOf(f) })
  const pickTab = (v: StockTab) => { setF(v); t.setSort(sortOf(v)) }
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
    { key: 'av', header: 'Tersedia', align: 'right', sortKey: 'qty_available', cell: (r) => <StockLevel r={r} /> },
    // Available sudah dikurangi qty yang dikunci MT (sejak stock check, 0108)
    { key: 'lock', header: 'Dikunci MT', align: 'right', sortKey: 'qty_locked_mt', cell: (r) => <span className={Number(r.qty_locked_mt) > 0 ? 'font-semibold text-gold-600' : 'text-ink-400'}>{fmtQty(Number(r.qty_locked_mt))}</span> },
    { key: 'phy', header: 'Stok fisik', align: 'right', sortKey: 'qty_onhand', cell: (r) => <span className={Number(r.qty_onhand) > 0 ? '' : 'text-ink-400'}>{fmtQty(Number(r.qty_onhand))}</span> },
    // qty Hold / Min / kedaluwarsa hanya tampil pada tab-nya masing-masing; tabel depan memuat Effectivity dan Lokasi (0145)
    ...(f === 'hold' ? [{ key: 'hold', header: 'Hold', align: 'right' as const, sortKey: 'qty_hold', cell: (r: StockSummary) => <span className="text-gold-600">{fmtQty(Number(r.qty_hold))}</span> }] : []),
    ...(f === 'low' ? [{ key: 'min', header: 'Min', align: 'right' as const, cell: (r: StockSummary) => fmtQty(Number(r.min_stock)) }] : []),
    ...(f === 'expired' ? [{ key: 'exp', header: 'Kedaluwarsa', align: 'right' as const, sortKey: 'qty_expired', cell: (r: StockSummary) => <span className="text-signal-500">{fmtQty(Number(r.qty_expired))}</span> }] : []),
    ...(f === 'soon' ? [{ key: 'soon', header: 'Akan kedaluwarsa', align: 'right' as const, sortKey: 'next_expiry', cell: (r: StockSummary) => <span className="text-gold-600"><b>{fmtQty(Number(r.qty_expiring))}</b><span className="block text-[11.5px]">{fmtDate(r.next_expiry)}</span><span className="block text-[11.5px]">{r.next_expiry && leftText(r.next_expiry)}</span></span> }] : []),
    { key: 'eff', header: 'Effectivity', cell: (r) => <span className="whitespace-pre-line text-[12.5px]">{r.effectivity || '-'}</span> },
    { key: 'loc', header: 'Lokasi', cell: (r) => <span className="whitespace-pre-line text-[12.5px]">{r.locations || '-'}</span> },
  ]
  return (
    <>
      <PageHeader title="Inventory Stock" crumbs={[{ label: 'Inventory' }, { label: 'Stock' }]} subtitle="Saldo dihitung dari lot stok yang hanya berubah melalui transaksi bereferensi (Stock Ledger). Tersedia = stok fisik yang belum kedaluwarsa dikurangi qty yang dikunci MT sejak stock check; stok fisik berkurang saat Pick List / DO. Stok Hold dan kedaluwarsa tidak dapat dikeluarkan."
        actions={<>{role === 'store' && <Button v="secondary" icon={Download} onClick={() => setReport(true)}>Unduh laporan</Button>}{canDo(role, 'so.create') && <Button icon={Plus} onClick={() => nav('/stock/opening')}>Tambah stok (saldo awal)</Button>}</>} />
      <PageBody>
        <ExpiringAlert onShow={() => pickTab('soon')} />
        <Card pad={false}>
          <Toolbar><Tabs value={f} onChange={pickTab} tabs={[{ value: 'available', label: 'Ada stok fisik' }, { value: 'hold', label: 'Hold' }, { value: 'soon', label: 'Akan kedaluwarsa' }, { value: 'expired', label: 'Kedaluwarsa' }, { value: 'low', label: 'Menipis (≤ min)' }, { value: 'out', label: 'Habis' }, { value: 'all', label: 'Semua PN' }]} /></Toolbar>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN / Alt PN / description" /><FilterSelect label="Kategori" value={cat} onChange={setCat} options={MAT_CATEGORIES} /></Toolbar>
          <DataTable columns={cols} rows={rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => nav(`/stock/${r.part_number_id}`)}
            empty={<EmptyState icon={Boxes} title="Belum ada stok">Stok masuk melalui Receiving Notice yang Accepted, verifikasi Material Return, atau Saldo Awal / Stock Opname.</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
        {report && <StockReportModal onClose={() => setReport(false)} filter={{ ...filter, search: t.search }} />}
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
  const isSoon = (l: StockLot) => l.qty > 0 && l.status === 'Available' && !!l.expiry_date && l.expiry_date >= t && l.expiry_date <= plusMonth(t)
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
    { key: 'exp', header: 'Tgl kedaluwarsa', cell: (l) => <span className={cx(isExp(l) && 'font-semibold text-signal-500', isSoon(l) && 'font-semibold text-gold-600')}>{fmtDate(l.expiry_date)}{isSoon(l) && <span className="block text-[11px]">{leftText(l.expiry_date!)}</span>}</span> },
    { key: 'loc', header: 'Lokasi', cell: (l) => [l.store_location, l.rack].filter(Boolean).join(' / ') || '-' },
    { key: 'own', header: 'Pemilik', cell: (l) => l.owner },
    ...(canDo(role, 'so.create') ? [{ key: 'adj', header: '', cell: (l: StockLot) => l.qty > 0 ? <Button v="ghost" size="sm" icon={MinusCircle} onClick={() => nav(`/stock/adjustments?pn=${pnId}&lot=${l.id}`)}>Koreksi stok</Button> : null }] : []),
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
        <Card><div className="flex flex-wrap items-start gap-5"><PnPhoto path={pn.photo_path} pn={pn.pn} /><div className="min-w-0 flex-1 basis-64"><KVGrid><KV k="Tersedia per UOM" v={<span className="flex flex-wrap gap-x-4 font-display text-xl font-bold text-emerald-700">{uoms.map((u) => <span key={u}>{fmtQty(ofUom(u, 'qty_available'))} {u}</span>)}</span>} /><KV k="Stok fisik" v={uoms.map((u) => `${fmtQty(ofUom(u, 'qty_onhand'))} ${u}`).join(' · ')} /><KV k="UOM Master" v={pn.uom} /><KV k="Kategori / Type" v={`${pn.category} / ${pn.type_code ?? 'Belum ditetapkan'}`} /><KV k="Alt PN" v={pn.alt_pn} mono /><KV k="Pabrikan" v={pn.manufacturer} /><KV k="Effectivity" v={pn.effectivity} /></KVGrid></div></div></Card>
        <Card title="Stok dikunci MT" subtitle="Qty dikunci sejak stock check Store dan hanya dapat dikeluarkan untuk MT tersebut. Kunci lepas otomatis saat material dikeluarkan atau MT ditolak, dibatalkan, atau ditutup.">
          {locks.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada stok yang dikunci MT.</p> : (
            <ul className="divide-y divide-ink-100 text-[13px]">{locks.map((l) => <li key={l.mt_id + l.uom} className="flex flex-wrap items-center gap-3 py-2">
              <Link to={`/mt/${l.mt_id}`} className="font-mono font-semibold text-brand-600 hover:underline">{l.mt_no}</Link><Badge>{l.stage}</Badge>
              <span className="text-ink-500">{[l.requested_by_name, l.jo_no, l.checked_at && fmtDateTime(l.checked_at)].filter(Boolean).join(' · ')}</span>
              <b className="ml-auto tabular">{fmtQty(l.qty)} {l.uom}</b></li>)}</ul>)}
          {uoms.some((u) => ofUom(u, 'qty_locked_mt') > 0) && <ul className="mt-2 space-y-0.5 text-xs text-ink-500">{uoms.filter((u) => ofUom(u, 'qty_locked_mt') > 0).map((u) => <li key={u}>{`Tersedia = stok fisik ${fmtQty(ofUom(u, 'qty_onhand'))} − dikunci MT ${fmtQty(ofUom(u, 'qty_locked_mt'))} = ${fmtQty(ofUom(u, 'qty_available'))} ${u}`}</li>)}</ul>}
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
