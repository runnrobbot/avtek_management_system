import { useState } from 'react'
import { Archive, FileSpreadsheet, Plus, Send, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime, today } from '@/lib/format'
import type { PartNumber, StockOpening as SO } from '@/lib/types'
import { ItemImportButton, mergeImported } from '@/components/ItemImport'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, EmptyState, Field } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { DocNo, PnPicker } from '@/components/shared'
import { stockTemplate } from '@/lib/stockImport'
import { StockImport } from '@/components/StockImport'
import { UomInput } from '@/components/Uom'
import { NumberInput } from '@/components/ui/NumberInput'

interface Line { pn: PartNumber | null; qty: number; /** UOM lot (otomatis dari PN, dapat diganti; stok per PN + UOM). */ uom: string; sn: string; batch_lot: string; condition: string; expiry_date: string; store_location: string; rack: string; status: 'Available' | 'Hold' }
const blank = (): Line => ({ pn: null, qty: 1, uom: '', sn: '', batch_lot: '', condition: 'NEW', expiry_date: '', store_location: '', rack: '', status: 'Available' })

function NewOpening({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const act = useAction()
  const [h, setH] = useState({ reference: '', so_date: today(), note: '' }); const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.reference.trim()) return setErr('Referensi wajib diisi (mis. nomor berita acara stock opname).')
    const bad = lines.findIndex((l) => !l.pn || !(l.qty > 0))
    if (bad >= 0) return setErr(`Baris ${bad + 1}: PN dan Qty > 0 wajib.`)
    try {
      await rpc('stock_opening_create', { p: h, p_lines: lines.map((l) => ({ part_number_id: l.pn!.id, qty: l.qty, uom: l.uom || l.pn!.uom, sn: l.sn, batch_lot: l.batch_lot, condition: l.condition, expiry_date: l.expiry_date || null, store_location: l.store_location, rack: l.rack, status: l.status })) })
      toast('success', `Saldo awal ${lines.length} baris diposting ke Stock Ledger.`); onDone()
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} size="xl" title="Posting saldo awal / stock opname"
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Posting {lines.length} baris</Button></>}>
      <div className="space-y-4">
        <Alert kind="warn">Posting bersifat final dan langsung menambah stok melalui ledger (OPENING). Pastikan angka berasal dari hasil stock opname yang sah. Saldo awal diposting Store tanpa approval.</Alert>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Referensi" required hint="Contoh: REF S/O 06/03/2024">{(id) => <input id={id} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
          <Field label="Tanggal">{(id) => <input id={id} type="date" className="input" value={h.so_date} onChange={(e) => setH({ ...h, so_date: e.target.value })} />}</Field>
        </div>
        <div className="space-y-2">{lines.map((l, i) => (
          <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
            <Field label={`${i + 1}. PN`} className="sm:col-span-5 lg:col-span-2">{(id) => <PnPicker id={id} value={l.pn?.id ?? null} label={l.pn?.pn} onChange={(p) => setL(i, { pn: p, uom: p?.uom ?? '' })} />}</Field>
            <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(id) => <UomInput id={id} value={l.uom} disabled={!l.pn} onChange={(v) => setL(i, { uom: v })} />}</Field>
            <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(id) => <NumberInput id={id} value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
            <Field label="Status" className="sm:col-span-2 lg:col-span-1">{(id) => <select id={id} className="input" value={l.status} onChange={(e) => setL(i, { status: e.target.value as 'Hold' })}><option>Available</option><option>Hold</option></select>}</Field>
            <Field label="S/N" className="sm:col-span-3 lg:col-span-1">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
            <Field label="Kondisi" className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} className="input" value={l.condition} onChange={(e) => setL(i, { condition: e.target.value })} />}</Field>
            <Field label="Expiry" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="date" className="input" value={l.expiry_date} onChange={(e) => setL(i, { expiry_date: e.target.value })} />}</Field>
            <Field label="Store" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={l.store_location} onChange={(e) => setL(i, { store_location: e.target.value })} />}</Field>
            <Field label="Rack" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={l.rack} onChange={(e) => setL(i, { rack: e.target.value })} />}</Field>
            <div className="flex justify-end lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
          </div>))}</div>
        <div className="flex flex-wrap gap-2"><Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah baris</Button>
          <ItemImportButton title="Saldo Awal" fields={['pn', 'description', 'qty', 'alt_pn', 'alt_qty', 'uom', 'sn', 'batch', 'condition', 'expiry', 'store', 'rack', 'status']} rule="required" template={stockTemplate}
            onAdd={(its) => setLines((x) => mergeImported(x, (l) => !l.pn, its.map(({ row: r, pn: p }): Line => ({ pn: p, qty: r.qty, uom: r.uom || p!.uom, sn: r.sn, batch_lot: r.batch, condition: r.condition || 'NEW', expiry_date: r.expiry, store_location: r.store, rack: r.rack, status: r.status }))))} /></div>
        {err && <Alert kind="error">{err}</Alert>}
      </div>
    </Modal>
  )
}

export default function StockOpening() {
  const { role } = useAuth(); const [open, setOpen] = useState(false); const [imp, setImp] = useState(false)
  const t = useServerTable<SO>({ table: 'stock_openings', searchCols: ['no', 'reference'], defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<SO>[] = [
    { key: 'no', header: 'No', mobile: 'title', cell: (s) => <span id={s.id}><DocNo>{s.no}</DocNo></span> },
    { key: 'date', header: 'Tanggal', cell: (s) => fmtDate(s.so_date) },
    { key: 'ref', header: 'Referensi', cell: (s) => s.reference },
    { key: 'at', header: 'Diposting', cell: (s) => fmtDateTime(s.created_at) },
  ]
  return (
    <>
      <PageHeader title="Saldo Awal / Stock Opname" crumbs={[{ label: 'Inventory' }, { label: 'Saldo Awal' }]} subtitle="Satu-satunya cara memasukkan stok tanpa PO, misalnya saat migrasi dari REKAP INVENTORY MATERIAL. Wajib referensi dan tercatat di Stock Ledger."
        actions={(canDo(role, 'so.create') || canDo(role, 'pn.manage')) && <><Button v="secondary" icon={FileSpreadsheet} onClick={() => setImp(true)}>Import Excel stok awal</Button>
          {canDo(role, 'so.create') && <Button icon={Plus} onClick={() => setOpen(true)}>Posting saldo awal</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No / referensi" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} empty={<EmptyState icon={Archive} title="Belum ada saldo awal" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {open && <NewOpening onClose={() => setOpen(false)} onDone={() => { setOpen(false); t.reload() }} />}
      {imp && <StockImport onClose={() => setImp(false)} onDone={t.reload} />}
    </>
  )
}
