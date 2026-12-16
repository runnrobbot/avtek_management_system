import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Check, MinusCircle, Plus, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import { ADJ_REASONS, type PartNumber, type StockAdjustment as Adj, type StockAdjustmentItem as AdjItem, type StockLot } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field, KV, KVGrid, Spinner, StatusBadge, Tabs } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { AuditTrail, DocNo, PnPicker } from '@/components/shared'

const lotText = (l: StockLot) => [l.source_doc_no, l.sn && `S/N ${l.sn}`, l.batch_lot && `Lot ${l.batch_lot}`, [l.store_location, l.rack].filter(Boolean).join(' / '), l.status].filter(Boolean).join(' · ')

/** Pengajuan koreksi stok berkurang (Store). Stok baru berkurang setelah disetujui Maintenance Manager. */
function NewAdjustment({ initPn, initLot, onClose, onDone }: { initPn?: string | null; initLot?: string | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const act = useAction()
  const [pn, setPn] = useState<PartNumber | null>(null)
  const [reason, setReason] = useState<(typeof ADJ_REASONS)[number]>('Selisih stock opname'); const [note, setNote] = useState('')
  const [qty, setQty] = useState<Record<string, number>>({}); const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (initPn) void must<PartNumber>(sb().from('part_numbers').select('*').eq('id', initPn).single()).then(setPn).catch(() => null) }, [initPn])
  const lots = useAsync(() => (pn ? must<StockLot[]>(sb().from('stock_lots').select('*').eq('part_number_id', pn.id).gt('qty', 0).order('created_at')) : Promise.resolve([] as StockLot[])), [pn?.id])
  useEffect(() => { setQty(initLot && pn?.id === initPn ? { [initLot]: 1 } : {}) }, [pn?.id, initLot, initPn])
  const lines = Object.entries(qty).filter(([, q]) => q > 0)
  const submit = () => act.run(async () => {
    setErr(null)
    if (!note.trim()) return setErr('Keterangan wajib diisi (mis. nomor berita acara stock opname / kerusakan).')
    if (!lines.length) return setErr('Isi qty koreksi minimal pada satu lot.')
    try {
      await rpc('stock_adjust_create', { p: { reason, note: note.trim() }, p_lines: lines.map(([lot_id, q]) => ({ lot_id, qty: q })) })
      toast('success', 'Koreksi stok diajukan. Stok berkurang setelah disetujui Maintenance Manager.'); onDone()
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} size="lg" title="Ajukan koreksi stok (berkurang)"
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={MinusCircle} busy={act.busy} onClick={() => void submit()}>Ajukan ke MM</Button></>}>
      <div className="space-y-4">
        <Alert kind="info">Untuk barang kurang saat stock opname, rusak, hilang, atau kedaluwarsa. Pengajuan tidak langsung memotong stok: Maintenance Manager menyetujui atau menolak.</Alert>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Part Number" required>{(id) => <PnPicker id={id} value={pn?.id ?? null} label={pn?.pn} onChange={(p) => setPn(p)} />}</Field>
          <Field label="Alasan" required>{(id) => <select id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>{ADJ_REASONS.map((r) => <option key={r}>{r}</option>)}</select>}</Field>
        </div>
        <Field label="Keterangan" required hint="Nomor berita acara, kronologi singkat.">{(id) => <textarea id={id} className="input min-h-16" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {pn && (lots.loading ? <Spinner /> : !lots.data?.length ? <p className="text-[13px] text-ink-500">Tidak ada lot dengan qty untuk {pn.pn}.</p> : (
          <div className="divide-y divide-ink-100 rounded-xl border border-ink-200">{lots.data.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 text-[12.5px]">{lotText(l)}<span className="block text-ink-500">Qty lot {fmtQty(l.qty)} {l.uom ?? pn.uom}</span></span>
              <input type="number" min={0} max={l.qty} step="any" aria-label="Qty koreksi" className="input w-28" value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Number(e.target.value) })} />
            </div>))}</div>))}
        {err && <Alert kind="error">{err}</Alert>}
      </div>
    </Modal>
  )
}

function AdjDetail({ a, onClose, onDone }: { a: Adj; onClose: () => void; onDone: () => void }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const items = useAsync(() => must<AdjItem[]>(sb().from('stock_adjustment_items').select('*').eq('adjustment_id', a.id).order('line_no')), [a.id])
  const [dec, setDec] = useState<'ok' | 'no' | null>(null)
  const decide = (approve: boolean, note: string) => act.run(async () => {
    try { await rpc('stock_adjust_decide', { p_id: a.id, p_approve: approve, p_note: note }); toast('success', approve ? 'Disetujui: stok lot dikurangi (ADJUST).' : 'Pengajuan ditolak; stok tidak berubah.'); setDec(null); onDone() } catch (e) { toast('error', (e as Error).message) }
  })
  const pending = a.status === 'Pending' && role === 'maintenance_manager'
  return (
    <Modal open onClose={onClose} size="lg" title={<span className="flex items-center gap-3">Koreksi stok {a.no}<StatusBadge value={a.status} /></span>}
      footer={pending ? <><Button v="secondary" icon={X} onClick={() => setDec('no')}>Tolak</Button><Button v="success" icon={Check} onClick={() => setDec('ok')}>Setujui</Button></> : <Button v="secondary" onClick={onClose}>Tutup</Button>}>
      <div className="space-y-4">
        <KVGrid><KV k="Alasan" v={a.reason} /><KV k="Diajukan" v={`${a.created_by_name} · ${fmtDateTime(a.created_at)}`} /><KV k="Keterangan" v={<span className="whitespace-pre-line">{a.note}</span>} />
          {a.status !== 'Pending' && <KV k="Diputuskan" v={`${a.decided_by_name} · ${fmtDateTime(a.decided_at)}${a.decision_note ? ` — ${a.decision_note}` : ''}`} />}</KVGrid>
        {items.loading ? <Spinner /> : <table className="w-full text-[13px]">
          <thead className="text-left text-xs text-ink-500"><tr><th className="py-1 pr-3">PN</th><th className="py-1 pr-3">Lot</th><th className="py-1 pr-3 text-right">Qty lot saat diajukan</th><th className="py-1 text-right">Dikurangi</th></tr></thead>
          <tbody>{items.data?.map((i) => <tr key={i.id} className="border-t border-ink-100">
            <td className="py-1 pr-3"><Link className="font-mono text-brand-600 hover:underline" to={`/stock/${i.part_number_id}`}>{i.pn}</Link><span className="block text-xs text-ink-500">{i.description}</span></td>
            <td className="py-1 pr-3 text-[12px]">{i.lot_label}</td><td className="py-1 pr-3 text-right tabular">{fmtQty(i.qty_lot_before)}</td><td className="py-1 text-right font-semibold tabular">−{fmtQty(i.qty)}</td></tr>)}</tbody>
        </table>}
        <AuditTrail docType="so" docId={a.id} />
      </div>
      <ConfirmDialog open={!!dec} title={dec === 'ok' ? 'Setujui koreksi stok' : 'Tolak koreksi stok'} tone={dec === 'ok' ? 'success' : 'danger'} busy={act.busy}
        note={{ label: dec === 'ok' ? 'Catatan (opsional)' : 'Alasan penolakan', required: dec === 'no' }} onClose={() => setDec(null)} onConfirm={(n) => void decide(dec === 'ok', n)}>
        <p>{dec === 'ok' ? 'Stok lot dikurangi sesuai pengajuan dan tercatat di Stock Ledger (ADJUST).' : 'Stok tidak berubah.'}</p>
      </ConfirmDialog>
    </Modal>
  )
}

export default function StockAdjustments() {
  const { role } = useAuth(); const [sp, setSp] = useSearchParams()
  const [st, setSt] = useState<'Pending' | ''>('Pending'); const [open, setOpen] = useState(!!sp.get('pn')); const [sel, setSel] = useState<Adj | null>(null)
  const t = useServerTable<Adj>({ table: 'stock_adjustments', searchCols: ['no', 'note', 'created_by_name'], eq: { status: st }, defaultSort: { col: 'created_at', asc: false } })
  useEffect(() => { const h = location.hash.slice(1); if (h && t.rows?.length) { const a = t.rows.find((r) => r.id === h); if (a) setSel(a) } }, [t.rows])
  const cols: Column<Adj>[] = [
    { key: 'no', header: 'No', mobile: 'title', cell: (a) => <DocNo>{a.no}</DocNo> },
    { key: 'date', header: 'Tanggal', cell: (a) => fmtDate(a.adj_date) },
    { key: 'reason', header: 'Alasan', cell: (a) => a.reason },
    { key: 'note', header: 'Keterangan', cell: (a) => <span className="line-clamp-2">{a.note}</span> },
    { key: 'by', header: 'Diajukan', cell: (a) => a.created_by_name },
    { key: 'st', header: 'Status', cell: (a) => <StatusBadge value={a.status} /> },
  ]
  const closeNew = () => { setOpen(false); if (sp.get('pn')) setSp({}, { replace: true }) }
  return (
    <>
      <PageHeader title="Koreksi Stok" crumbs={[{ label: 'Inventory' }, { label: 'Koreksi Stok' }]}
        subtitle="Pengurangan stok karena selisih stock opname, rusak, hilang, atau kedaluwarsa. Diajukan Store, disetujui Maintenance Manager, tercatat di Stock Ledger (ADJUST)."
        actions={canDo(role, 'so.create') && <Button icon={Plus} onClick={() => setOpen(true)}>Ajukan koreksi</Button>} />
      <PageBody>
        {role === 'maintenance_manager' && st === 'Pending' && t.count > 0 && <Alert kind="warn" title={`${t.count} pengajuan menunggu persetujuan Anda`}>Buka pengajuan untuk menyetujui atau menolak.</Alert>}
        <Card pad={false}>
          <Toolbar><Tabs value={st} onChange={setSt} tabs={[{ value: 'Pending', label: 'Menunggu MM' }, { value: '', label: 'Semua' }]} /><SearchInput value={t.search} onChange={t.setSearch} placeholder="No / keterangan" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} onRowClick={setSel} empty={<EmptyState icon={MinusCircle} title="Belum ada koreksi stok" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
        <p className="text-xs text-ink-500">Barang lebih saat stock opname dimasukkan lewat <Link className="text-brand-600 hover:underline" to="/stock/opening">Saldo Awal / Stock Opname</Link>. <Badge>ADJUST</Badge> hanya untuk pengurangan.</p>
      </PageBody>
      {open && <NewAdjustment initPn={sp.get('pn')} initLot={sp.get('lot')} onClose={closeNew} onDone={() => { closeNew(); t.reload() }} />}
      {sel && <AdjDetail a={sel} onClose={() => setSel(null)} onDone={() => { setSel(null); t.reload() }} />}
    </>
  )
}
