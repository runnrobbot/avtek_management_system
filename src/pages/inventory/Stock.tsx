import { useState } from 'react'
import { MinusCircle, Pencil, Bookmark } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Boxes, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { cx, fmtDate, fmtDateTime, fmtMoney, fmtQty, today } from '@/lib/format'
import { MAT_CATEGORIES, type LedgerRow, type PartNumber, type StockBorrow, type StockLot, type StockMtLock, type StockReservation, type StockSummary } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, Tabs } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { QuotationRefPicker } from '@/components/ExtraFieldsPanel'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { docLink } from './Ledger'
import { UomInput } from '@/components/Uom'
import { NumberInput } from '@/components/ui/NumberInput'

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
  const rows = t.rows
  const cols: Column<StockSummary & { id: string }>[] = [
    { key: 'pn', header: 'Part Number', sortKey: 'pn', mobile: 'title', cell: (r) => <span className="font-mono font-medium">{r.pn}</span> },
    { key: 'desc', header: 'Description', cell: (r) => r.description },
    // stok per PN + UOM: satu baris per UOM (UOM Master PN selalu tampil; UOM lain muncul bila ada lot)
    { key: 'uom', header: 'UOM', sortKey: 'uom', cell: (r) => <span>{r.uom}{!r.is_default_uom && <span className="block text-[11px] text-ink-500">UOM lain</span>}</span> },
    // PN OEM dan alternate dalam satu baris: qty tersedia seluruh PN alternate (Alt. PN yang terdaftar di Master)
    { key: 'alt', header: 'Alt PN · qty', cell: (r) => r.alt_pn ? <span className="text-[12.5px]"><span className="whitespace-pre-line font-mono">{r.alt_pn}</span>
      <b className={`block tabular ${Number(r.qty_alt_available) > 0 ? 'text-emerald-700' : 'text-ink-400'}`}>{fmtQty(Number(r.qty_alt_available))} {r.uom}</b></span> : <span className="text-ink-400">-</span> },
    { key: 'type', header: 'Type', cell: (r) => r.type_code ?? '-' },
    { key: 'av', header: 'Available', align: 'right', sortKey: 'qty_available', cell: (r) => <StockLevel r={r} /> },
    // Available sudah dikurangi qty yang dikunci MT (sejak stock check) dan cadangan RQ/SQ (0108)
    { key: 'lock', header: 'Dikunci MT', align: 'right', sortKey: 'qty_locked_mt', cell: (r) => <span className={Number(r.qty_locked_mt) > 0 ? 'font-semibold text-gold-600' : 'text-ink-400'}>{fmtQty(Number(r.qty_locked_mt))}</span> },
    { key: 'resv', header: 'Cadangan RQ/SQ', align: 'right', sortKey: 'qty_reserved', cell: (r) => <span className={Number(r.qty_reserved) > 0 ? 'text-gold-600' : 'text-ink-400'}>{fmtQty(Number(r.qty_reserved))}</span> },
    { key: 'phy', header: 'Stok fisik', align: 'right', sortKey: 'qty_onhand', cell: (r) => <span className={Number(r.qty_onhand) > 0 ? '' : 'text-ink-400'}>{fmtQty(Number(r.qty_onhand))}</span> },
    { key: 'min', header: 'Min', align: 'right', cell: (r) => Number(r.min_stock) > 0 ? fmtQty(Number(r.min_stock)) : <span className="text-ink-400">-</span> },
    { key: 'hold', header: 'Hold', align: 'right', sortKey: 'qty_hold', cell: (r) => <span className={r.qty_hold > 0 ? 'text-gold-600' : 'text-ink-400'}>{fmtQty(r.qty_hold)}</span> },
    { key: 'exp', header: 'Expired', align: 'right', cell: (r) => <span className={r.qty_expired > 0 ? 'text-signal-500' : 'text-ink-400'}>{fmtQty(r.qty_expired)}</span> },
  ]
  return (
    <>
      <PageHeader title="Inventory Stock" crumbs={[{ label: 'Inventory' }, { label: 'Stock' }]} subtitle="Saldo dihitung dari lot stok yang hanya berubah melalui transaksi bereferensi (Stock Ledger). Available = stok fisik yang belum kedaluwarsa dikurangi qty yang dikunci MT sejak stock check dan cadangan RQ/SQ; stok fisik berkurang saat Pick List / DO. Hold dan Expired tidak dapat dikeluarkan."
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

/** Harga modal hanya untuk Sales, Purchasing, MM (Store tidak melihat harga). */
const seesCost = (role: string | null | undefined) => role === 'sales' || role === 'purchasing' || role === 'maintenance_manager'

function Detail({ pnId }: { pnId: string }) {
  const nav = useNavigate(); const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => ({
    pn: await must<PartNumber>(sb().from('part_numbers').select('*').eq('id', pnId).single()),
    lots: await must<StockLot[]>(sb().from('stock_lots').select('*').eq('part_number_id', pnId).order('created_at', { ascending: false })),
    ledger: canRead(role, 'ledger') ? await must<LedgerRow[]>(sb().from('stock_ledger').select('*').eq('part_number_id', pnId).order('id', { ascending: false }).limit(200)) : [],
    costs: seesCost(role) ? new Map((await rpc<{ lot_id: string; unit_cost: number | null; source: string | null }[]>('stock_lot_costs', { p_pn: pnId })).map((c) => [c.lot_id, c])) : null,
    sum: await must<StockSummary[]>(sb().from('v_stock_summary').select('*').eq('part_number_id', pnId)),
    locks: await rpc<StockMtLock[]>('stock_mt_locks', { p_pn: pnId }),
    res: await rpc<StockReservation[]>('stock_reservation_list', { p_pn: pnId }),
    borrows: await must<StockBorrow[]>(sb().from('stock_borrows').select('*').eq('part_number_id', pnId).order('at', { ascending: false }).limit(20)),
  }), [pnId, role])
  const [costLot, setCostLot] = useState<{ lot: StockLot; v: number } | null>(null)
  const [resv, setResv] = useState<{ type: 'SQ' | 'RQ'; q: { id: string; no: string } | null; qty: number; note: string; uom: string } | null>(null)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('PN tidak ditemukan.')} retry={reload} /></PageBody>
  const { pn, lots, ledger, costs, res, borrows, sum, locks } = data
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setCostLot(null); setResv(null); reload() } catch (e) { toast('error', (e as Error).message) } })
  const activeRes = res.filter((r) => r.active)
  const t = today()
  const isExp = (l: StockLot) => !!l.expiry_date && l.expiry_date < t
  // stok per UOM (tanpa konversi); UOM Master PN didahulukan
  const uoms = [...new Set([pn.uom, ...lots.map((l) => l.uom), ...res.map((r) => r.uom)])]
  const ofUom = (u: string, k: 'qty_available' | 'qty_onhand' | 'qty_locked_mt' | 'qty_reserved') => Number(sum.find((s) => s.uom === u)?.[k] ?? 0)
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
    ...(costs ? [{ key: 'cost', header: 'Harga modal (IDR)', align: 'right' as const, cell: (l: StockLot) => {
      const c = costs.get(l.id)
      return <span className="inline-flex items-center gap-1">{c?.unit_cost != null ? <span className="tabular">{fmtMoney(Number(c.unit_cost), 'IDR')}<span className="block text-[11px] text-ink-500">{c.source}</span></span> : <span className="text-ink-400">-</span>}
        {canDo(role, 'po.create') && <Button v="ghost" size="sm" icon={Pencil} aria-label="Ubah harga modal" onClick={() => setCostLot({ lot: l, v: Number(l.unit_cost_idr ?? c?.unit_cost ?? 0) })} />}</span>
    } }] : []),
    ...(canDo(role, 'so.create') ? [{ key: 'adj', header: '', cell: (l: StockLot) => l.qty > 0 ? <Button v="ghost" size="sm" icon={MinusCircle} onClick={() => nav(`/stock/adjustments?pn=${pnId}&lot=${l.id}`)}>Koreksi</Button> : null }] : []),
  ]
  const ledCols: Column<LedgerRow>[] = [
    { key: 'at', header: 'Waktu', mobile: 'title', cell: (l) => fmtDateTime(l.at) },
    { key: 'mv', header: 'Pergerakan', cell: (l) => <Badge tone={l.qty < 0 ? 'brand' : l.qty > 0 ? 'green' : 'neutral'}>{l.movement}</Badge> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b className="tabular">{l.qty > 0 ? '+' : ''}{fmtQty(l.qty)} <span className="font-normal text-ink-500">{lotUom.get(l.lot_id) ?? ''}</span></b> },
    { key: 'after', header: 'Saldo lot', align: 'right', cell: (l) => `${fmtQty(l.lot_qty_after)} (${l.lot_status_after})` },
    { key: 'doc', header: 'Dokumen', cell: (l) => docLink(l) },
    { key: 'note', header: 'Catatan', cell: (l) => l.note || '-' },
  ]
  return (
    <>
      <PageHeader title={<span className="font-mono">{pn.pn}</span>} crumbs={[{ label: 'Inventory' }, { label: 'Stock', to: '/stock' }, { label: pn.pn }]} subtitle={pn.description}
        actions={<button onClick={() => nav('/stock')} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-[13px] text-ink-600 hover:bg-ink-100"><ArrowLeft size={16} />Daftar stok</button>} />
      <PageBody>
        <Card><KVGrid><KV k="Available per UOM" v={<span className="flex flex-wrap gap-x-4 font-display text-xl font-bold text-emerald-700">{uoms.map((u) => <span key={u}>{fmtQty(ofUom(u, 'qty_available'))} {u}</span>)}</span>} /><KV k="Stok fisik" v={uoms.map((u) => `${fmtQty(ofUom(u, 'qty_onhand'))} ${u}`).join(' · ')} /><KV k="UOM Master" v={pn.uom} /><KV k="Category / Type" v={`${pn.category} / ${pn.type_code ?? 'Belum ditetapkan'}`} /><KV k="Alt PN" v={pn.alt_pn} mono /><KV k="Manufacturer" v={pn.manufacturer} /></KVGrid></Card>
        <Card title="Stok dikunci MT" subtitle="Qty dikunci sejak stock check Store dan hanya dapat dikeluarkan untuk MT tersebut. Kunci lepas otomatis saat material dikeluarkan atau MT ditolak, dibatalkan, atau ditutup.">
          {locks.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada stok yang dikunci MT.</p> : (
            <ul className="divide-y divide-ink-100 text-[13px]">{locks.map((l) => <li key={l.mt_id + l.uom} className="flex flex-wrap items-center gap-3 py-2">
              <Link to={`/mt/${l.mt_id}`} className="font-mono font-semibold text-brand-600 hover:underline">{l.mt_no}</Link><Badge>{l.stage}</Badge>
              <span className="text-ink-500">{[l.requested_by_name, l.jo_no, l.checked_at && fmtDateTime(l.checked_at)].filter(Boolean).join(' · ')}</span>
              <b className="ml-auto tabular">{fmtQty(l.qty)} {l.uom}</b></li>)}</ul>)}
          {uoms.some((u) => ofUom(u, 'qty_locked_mt') + ofUom(u, 'qty_reserved') > 0) && <ul className="mt-2 space-y-0.5 text-xs text-ink-500">{uoms.filter((u) => ofUom(u, 'qty_locked_mt') + ofUom(u, 'qty_reserved') > 0).map((u) => <li key={u}>Available {u} = stok fisik {fmtQty(ofUom(u, 'qty_onhand'))} − dikunci MT {fmtQty(ofUom(u, 'qty_locked_mt'))} − cadangan RQ/SQ {fmtQty(ofUom(u, 'qty_reserved'))} = <b>{fmtQty(ofUom(u, 'qty_available'))}</b> {u}</li>)}</ul>}
        </Card>
        <Card title="Lot stok" pad={false}><DataTable columns={lotCols} rows={lots} empty={<EmptyState title="Belum ada lot untuk PN ini" />} /></Card>
        <Card title="Cadangan project (RQ/SQ)" subtitle="Barang yang dibeli untuk RQ/SQ dicadangkan otomatis saat RN Accepted. Project lain hanya dapat meminjamnya dalam keadaan darurat dengan alasan; pinjaman terganti saat pembelian project peminjam datang. Cadangan yang sudah dikunci MT tidak dapat dipinjam dan dihitung di Stok dikunci MT."
          actions={(canDo(role, 'so.create') || canDo(role, 'po.create')) && <Button size="sm" v="secondary" icon={Bookmark} onClick={() => setResv({ type: 'SQ', q: null, qty: 0, note: '', uom: pn.uom })}>Atur cadangan</Button>}>
          {activeRes.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada cadangan RQ/SQ aktif.</p> : (
            <ul className="divide-y divide-ink-100 text-[13px]">{activeRes.map((r) => <li key={r.quotation_id + r.uom} className="flex flex-wrap items-center gap-3 py-2">
              <span className="font-mono font-semibold">{r.quotation_no}</span><span className="text-ink-500">{r.customer}</span>{r.note && <span className="text-xs text-ink-500">· {r.note}</span>}
              <b className="ml-auto tabular">{fmtQty(r.qty)} {r.uom}</b>
              {(canDo(role, 'so.create') || canDo(role, 'po.create')) && <Button v="ghost" size="sm" icon={Pencil} aria-label="Ubah cadangan" onClick={() => setResv({ type: r.quotation_no.startsWith('RQ') ? 'RQ' : 'SQ', q: { id: r.quotation_id, no: r.quotation_no }, qty: Number(r.qty), note: r.note, uom: r.uom })} />}
            </li>)}</ul>)}
          {borrows.length > 0 && <div className="mt-3 rounded-lg bg-ink-50 p-3"><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-400">Pinjaman stok cadangan</p>
            <ul className="space-y-1 text-[12.5px]">{borrows.map((b) => <li key={b.id} className="flex flex-wrap gap-2">
              {docLink({ doc_type: b.doc_type, doc_id: b.doc_id, doc_no: b.doc_no })}<span>{fmtQty(b.qty)} {b.uom} dari {b.lenders}</span><span className="text-ink-500">“{b.reason}” · {b.created_by_name} · {fmtDateTime(b.at)}</span>
              <span className="ml-auto">{Number(b.qty_open) > 0 ? <Badge tone="amber">Belum diganti {fmtQty(b.qty_open)}</Badge> : <Badge tone="green">Sudah diganti</Badge>}</span></li>)}</ul></div>}
        </Card>
        {canRead(role, 'ledger') ? <Card title="Stock Ledger (200 terakhir)" pad={false}><DataTable columns={ledCols} rows={ledger} empty={<EmptyState title="Belum ada pergerakan" />} /></Card>
          : <Alert kind="info">Riwayat Stock Ledger hanya dapat dilihat Store, Purchasing, Engineering, dan Maintenance Manager.</Alert>}
        <p className="text-xs text-ink-500">Lihat juga <Link to="/master/part-numbers" className="text-brand-600 hover:underline">Master Part Number</Link>.</p>
      </PageBody>
      <Modal open={!!costLot} onClose={() => setCostLot(null)} title="Harga modal lot"
        footer={<><Button v="secondary" onClick={() => setCostLot(null)}>Batal</Button>
          {costLot?.lot.unit_cost_idr != null && <Button v="ghost" busy={act.busy} onClick={() => void run(() => rpc('stock_lot_set_cost', { p_lot: costLot.lot.id, p_cost: null }), 'Harga modal kembali mengikuti PO.')}>Ikuti PO</Button>}
          <Button busy={act.busy} onClick={() => costLot && void run(() => rpc('stock_lot_set_cost', { p_lot: costLot.lot.id, p_cost: costLot.v }), 'Harga modal disimpan.')}>Simpan</Button></>}>
        {costLot && <div className="space-y-3">
          <p className="text-[13px] text-ink-500">Lot {costLot.lot.source_doc_no}{costLot.lot.sn ? ` · S/N ${costLot.lot.sn}` : ''}. Lot dari PO otomatis memakai harga PO × kurs termasuk biaya Exim; isi manual untuk saldo awal atau koreksi.</p>
          <Field label="Harga modal per unit (IDR)">{(id) => <MoneyInput id={id} value={costLot.v} onChange={(v) => setCostLot({ ...costLot, v })} />}</Field>
        </div>}
      </Modal>
      <Modal open={!!resv} onClose={() => setResv(null)} title={`Cadangan ${pn.pn} untuk RQ/SQ`}
        footer={<><Button v="secondary" onClick={() => setResv(null)}>Batal</Button>
          <Button busy={act.busy} disabled={!resv?.q || !resv.note.trim()} onClick={() => resv?.q && void run(() => rpc('stock_reserve_set', { p_pn: pn.id, p_quotation: resv.q!.id, p_qty: resv.qty, p_note: resv.note, p_uom: resv.uom || pn.uom }), resv.qty > 0 ? 'Cadangan disimpan.' : 'Cadangan dilepas.')}>Simpan</Button></>}>
        {resv && <div className="space-y-3">
          <Field label="RQ / SQ" required>{(id) => <div className="flex gap-2"><select className="input w-24" aria-label="Jenis" value={resv.type} onChange={(e) => setResv({ ...resv, type: e.target.value as 'SQ', q: null })}><option>SQ</option><option>RQ</option></select>
            <div className="flex-1"><QuotationRefPicker id={id} type={resv.type} value={resv.q?.id ?? null} label={resv.q?.no} onChange={(q) => setResv({ ...resv, q: q ? { id: q.id, no: q.no } : null })} /></div></div>}</Field>
          <Field label="UOM" hint="Cadangan dihitung per PN + UOM.">{(id) => <UomInput id={id} value={resv.uom} onChange={(v) => setResv({ ...resv, uom: v })} />}</Field>
          <Field label={`Qty dicadangkan (${resv.uom || pn.uom})`} hint="0 = lepas cadangan (mis. project batal).">{(id) => <NumberInput id={id} value={resv.qty} onChange={(n) => setResv({ ...resv, qty: n })} />}</Field>
          <Field label="Keterangan" required>{(id) => <input id={id} className="input" value={resv.note} onChange={(e) => setResv({ ...resv, note: e.target.value })} />}</Field>
        </div>}
      </Modal>
    </>
  )
}

export default function Stock() {
  const { pnId } = useParams()
  return pnId ? <Detail pnId={pnId} /> : <Summary />
}
