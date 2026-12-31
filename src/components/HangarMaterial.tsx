import { useState } from 'react'
import { Link } from 'react-router'
import { ClipboardList, PackagePlus, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtQty, today } from '@/lib/format'
import type { JobOrder, MtItem, PartNumber, PickList } from '@/lib/types'
import { PL_CATEGORIES } from '@/forms/dto'
import { Alert, Button, Card, ErrorState, Field, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { DataTable } from '@/components/ui/DataTable'
import { NumberInput } from '@/components/ui/NumberInput'
import { PnPicker } from '@/components/shared'
import { UomInput } from '@/components/Uom'
import { PrintButton } from '@/print/PrintPreview'

interface Row { id: string; received_date: string; mt_item_id: string | null; pn: string; description: string; sn: string; batch_lot: string; qty: number; uom: string; remarks: string; received_by_name: string; cancelled_at: string | null; cancel_reason: string; taken: number; balance: number }
interface Line { pnId: string | null; pn: string; description: string; mtItem: string | null; qty: number; uom: string; sn: string; batch: string; remarks: string }
const blank = (): Line => ({ pnId: null, pn: '', description: '', mtItem: null, qty: 1, uom: '', sn: '', batch: '', remarks: '' })
type MtLine = Pick<MtItem, 'id' | 'part_number_id' | 'pn' | 'description' | 'uom' | 'qty_request'> & { material_tickets: { no: string } }

/** Material JO Hangar dan JO.H (0146, 0153): diterima langsung tanpa RN, keluar lewat Pick List. Monitoring saja, tidak mengubah stok Store. */
export function HangarMaterial({ jo }: { jo: JobOrder }) {
  const { role, pages } = useAuth(); const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const [rows, pls, mts] = await Promise.all([
      must<Row[]>(sb().from('v_hangar_material').select('*').eq('jo_id', jo.id).order('created_at')),
      must<PickList[]>(sb().from('pick_lists').select('*').eq('jo_id', jo.id).eq('hangar', true).order('created_at')),
      canRead(role, 'mt', pages) ? must<MtLine[]>(sb().from('mt_items').select('id, part_number_id, pn, description, uom, qty_request, material_tickets!inner(no, jo_id, stage)')
        .eq('material_tickets.jo_id', jo.id).not('material_tickets.stage', 'in', '(Rejected,Cancelled)').not('part_number_id', 'is', null).order('line_no')) : [],
    ])
    return { rows, pls, mts }
  }, [jo.id, role])
  const [recv, setRecv] = useState<Line[] | null>(null); const [date, setDate] = useState(today())
  const [take, setTake] = useState<{ name: string; categories: string[]; qty: Record<string, number> } | null>(null)
  const [cancel, setCancel] = useState<Row | null>(null); const [err, setErr] = useState<string | null>(null)
  const can = canDo(role, jo.jo_type === 'HH' ? 'jo.create' : 'hangar.material') && jo.status === 'Open'
  const rows = data?.rows ?? []; const open = rows.filter((r) => r.balance > 0)
  const mtNo = (id: string | null) => data?.mts.find((m) => m.id === id)?.material_tickets.no ?? ''
  // sisa permintaan MT yang belum diterima di hangar
  const fromMt = (data?.mts ?? []).map((m) => ({ m, left: m.qty_request - rows.filter((r) => r.mt_item_id === m.id && !r.cancelled_at).reduce((n, r) => n + r.qty, 0) })).filter((x) => x.left > 0)
  const setL = (i: number, p: Partial<Line>) => setRecv((x) => x && x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const run = (fn: () => Promise<unknown>, ok: string, done: () => void) => act.run(async () => { setErr(null); try { await fn(); toast('success', ok); done(); reload() } catch (e) { setErr((e as Error).message) } })
  const saveRecv = () => {
    const bad = recv!.findIndex((l) => !l.pnId || !(l.qty > 0))
    if (bad >= 0) return setErr(`Baris ${bad + 1}: PN dan Qty > 0 wajib diisi.`)
    void run(() => rpc('hangar_receive', { p_jo_id: jo.id, p_date: date || null, p_items: recv!.map((l) => ({ part_number_id: l.pnId, mt_item_id: l.mtItem, qty: l.qty, uom: l.uom, sn: l.sn, batch_lot: l.batch, remarks: l.remarks })) }), 'Material hangar diterima.', () => setRecv(null))
  }
  const saveTake = () => {
    const lines = Object.entries(take!.qty).filter(([, q]) => q > 0).map(([receipt_id, qty]) => ({ receipt_id, qty }))
    if (!take!.name.trim()) return setErr('NAME (pengambil material) wajib diisi.')
    if (!lines.length) return setErr('Isi qty ambil minimal satu item.')
    void run(() => rpc('hangar_issue', { p_jo_id: jo.id, p: { name: take!.name, categories: take!.categories }, p_lines: lines }), 'Pick List diterbitkan; sisa material hangar berkurang.', () => setTake(null))
  }
  return (
    <>
      <Card title="Material hangar" subtitle="Diterima langsung di hangar tanpa RN dan keluar lewat Pick List. Untuk monitoring saja, tidak mengubah stok Store." pad={false}
        actions={can && <><Button size="sm" v="secondary" icon={PackagePlus} onClick={() => { setErr(null); setDate(today()); setRecv([blank()]) }}>Terima material</Button>
          <Button size="sm" icon={ClipboardList} disabled={!open.length} onClick={() => { setErr(null); setTake({ name: '', categories: [], qty: {} }) }}>Buat Pick List</Button></>}>
        {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : <>
          <DataTable columns={[
            { key: 'pn', header: 'PN', mobile: 'title', cell: (r) => <><span className="font-mono">{r.pn}</span><span className="block text-xs text-ink-500">{r.description}</span></> },
            { key: 'sn', header: 'S/N · Lot', cell: (r) => [r.sn, r.batch_lot].filter(Boolean).join(' · ') || '-' },
            { key: 'd', header: 'Diterima', cell: (r) => <>{fmtDate(r.received_date)}<span className="block text-xs text-ink-500">{r.received_by_name}</span></> },
            { key: 'mt', header: 'MT', cell: (r) => <span className="font-mono text-[12px]">{mtNo(r.mt_item_id) || '-'}</span> },
            { key: 'q', header: 'Qty terima', align: 'right', cell: (r) => <>{fmtQty(r.qty)} {r.uom}</> },
            { key: 't', header: 'Diambil', align: 'right', cell: (r) => fmtQty(r.taken) },
            { key: 'b', header: 'Sisa', align: 'right', cell: (r) => <b>{fmtQty(r.balance)} {r.uom}</b> },
            { key: 'r', header: 'Remarks', cell: (r) => (r.cancelled_at ? <span className="text-signal-500">{`Dibatalkan: ${r.cancel_reason}`}</span> : r.remarks || '-') },
            ...(can ? [{ key: 'x', header: '', cell: (r: Row) => !r.cancelled_at && !r.taken && <Button size="sm" v="ghost" icon={Trash2} onClick={() => setCancel(r)}>Batalkan</Button> }] : []),
          ]} rows={rows} empty={<p className="p-4 text-[13px] text-ink-500">Belum ada material yang diterima di hangar untuk JO ini.</p>} />
          {data!.pls.length > 0 && <ul className="divide-y divide-ink-100 border-t border-ink-100 text-[13px]">{data!.pls.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
            {canRead(role, 'pl', pages) ? <Link className="font-mono text-brand-600 hover:underline" to={`/picklists/${p.id}`}>{p.no}</Link> : <span className="font-mono">{p.no}</span>}
            <span className="text-ink-500">{fmtDate(p.pl_date)} · {p.name}</span><span className="ml-auto"><PrintButton kind="pl" id={p.id} /></span></li>)}</ul>}
        </>}
      </Card>
      <Modal open={!!recv} onClose={() => setRecv(null)} size="lg" title="Terima material hangar"
        footer={<><Button v="secondary" onClick={() => setRecv(null)}>Batal</Button><Button icon={PackagePlus} busy={act.busy} onClick={saveRecv}>Terima</Button></>}>
        {recv && <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Tanggal terima">{(id) => <input id={id} type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
            {fromMt.length > 0 && <Button v="secondary" onClick={() => setRecv(fromMt.map(({ m, left }) => ({ ...blank(), pnId: m.part_number_id, pn: m.pn, description: m.description, mtItem: m.id, qty: left, uom: m.uom, remarks: m.material_tickets.no })))}>Isi dari MT</Button>}
          </div>
          {recv.map((l, i) => <div key={i} className="grid gap-3 rounded-xl border border-ink-200 p-3 sm:grid-cols-6">
            <Field label={`${i + 1}. Part Number`} required hint={l.description || undefined} className="sm:col-span-4">{(id) => <PnPicker id={id} value={l.pnId} label={l.pn} onChange={(p: PartNumber | null) => setL(i, { pnId: p?.id ?? null, pn: p?.pn ?? '', description: p?.description ?? '', uom: p?.uom ?? '', mtItem: null })} />}</Field>
            <Field label="Qty" required>{(id) => <NumberInput id={id} value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
            <Field label="UOM">{(id) => <UomInput id={id} value={l.uom} disabled={!l.pnId} onChange={(v) => setL(i, { uom: v })} />}</Field>
            <Field label="S/N" className="sm:col-span-2">{(id) => <input id={id} className="input font-mono" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
            <Field label="Batch / Lot" className="sm:col-span-2">{(id) => <input id={id} className="input font-mono" value={l.batch} onChange={(e) => setL(i, { batch: e.target.value })} />}</Field>
            <Field label="Remarks" className="sm:col-span-2">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
            {recv.length > 1 && <div className="sm:col-span-6"><Button size="sm" v="ghost" icon={Trash2} onClick={() => setRecv(recv.filter((_, k) => k !== i))}>Hapus baris</Button></div>}
          </div>)}
          <Button size="sm" v="secondary" icon={Plus} onClick={() => setRecv([...recv, blank()])}>Tambah baris</Button>
          {err && <Alert kind="error">{err}</Alert>}
        </div>}
      </Modal>
      <Modal open={!!take} onClose={() => setTake(null)} size="lg" title="Pick List material hangar"
        footer={<><Button v="secondary" onClick={() => setTake(null)}>Batal</Button><Button icon={ClipboardList} busy={act.busy} onClick={saveTake}>Terbitkan Pick List</Button></>}>
        {take && <div className="space-y-3">
          <Field label="NAME (pengambil material)" required>{(id) => <input id={id} className="input" value={take.name} onChange={(e) => setTake({ ...take, name: e.target.value })} />}</Field>
          <div className="flex flex-wrap gap-2">{PL_CATEGORIES.map((c) => <label key={c} className="flex min-h-9 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[12px]"><input type="checkbox" className="size-4 accent-brand-500" checked={take.categories.includes(c)} onChange={(e) => setTake({ ...take, categories: e.target.checked ? [...take.categories, c] : take.categories.filter((x) => x !== c) })} />{c}</label>)}</div>
          {open.map((r) => <div key={r.id} className="grid items-end gap-3 rounded-xl border border-ink-200 p-3 sm:grid-cols-4">
            <div className="text-[13px] sm:col-span-3"><p className="font-mono">{r.pn}{r.sn && ` · SN ${r.sn}`}{r.batch_lot && ` · ${r.batch_lot}`}</p><p className="text-xs text-ink-500">{r.description}</p><p className="text-xs">{`Sisa ${fmtQty(r.balance)} ${r.uom}`}</p></div>
            <Field label="Qty ambil">{(id) => <NumberInput id={id} value={take.qty[r.id] ?? 0} onChange={(n) => setTake({ ...take, qty: { ...take.qty, [r.id]: n } })} />}</Field>
          </div>)}
          {err && <Alert kind="error">{err}</Alert>}
        </div>}
      </Modal>
      <ConfirmDialog open={!!cancel} title="Batalkan penerimaan material" busy={act.busy} note={{ label: 'Alasan', required: true }} onClose={() => setCancel(null)}
        onConfirm={(note: string) => void act.run(async () => { try { await rpc('hangar_receipt_cancel', { p_id: cancel!.id, p_reason: note }); toast('success', 'Penerimaan material dibatalkan.'); setCancel(null); reload() } catch (e) { toast('error', (e as Error).message) } })}>
        {cancel && `${cancel.pn} · ${fmtQty(cancel.qty)} ${cancel.uom}`}
      </ConfirmDialog>
    </>
  )
}
