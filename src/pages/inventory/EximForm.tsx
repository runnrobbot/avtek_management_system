import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { PlaneLanding, PlaneTakeoff, Save, Trash2, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { listAll, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field, Spinner, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { DocNo } from '@/components/shared'
import { EMPTY_SHIPMENT, EximFields, shipmentTotal, type EximDir, type ShipmentData } from '@/components/EximPanel'

/* Isi / ubah data Exim (0105): satu isian Export atau Import untuk item PO/RO yang dipilih (boleh lintas PO/RO).
   Daftar item diambil dari Dashboard Exim (v_exim_items); biaya dibagi ke item sesuai nilai barang. */
interface Item {
  id: string; doc: 'PO' | 'RO'; doc_id: string; doc_no: string; vendor_name: string; line_no: number; pn: string; sn: string; description: string
  qty: number; uom: string; qty_received: number; stage: string; exp_shipment_id: string | null; imp_shipment_id: string | null; exp_awb: string; imp_awb: string
}
type Shipment = ShipmentData & { id: string; direction: EximDir; ship_date: string | null; pib_date: string | null }
const SEARCH = ['doc_no', 'vendor_name', 'pn', 'sn', 'description', 'imp_awb', 'exp_awb']
const NOT_CANCELLED = ['Belum ada data Exim', 'Dikirim ke vendor', 'Dalam pengiriman', 'Diterima sebagian', 'Diterima']

export default function EximForm() {
  const { id } = useParams(); const [sp] = useSearchParams(); const nav = useNavigate(); const toast = useToast()
  const { role } = useAuth(); const canEdit = canDo(role, 'po.create')
  const act = useAction(); const del = useAction()
  const [dir, setDir] = useState<EximDir>(sp.get('dir') === 'export' ? 'export' : 'import')
  const [f, setF] = useState<ShipmentData>(EMPTY_SHIPMENT)
  const [sel, setSel] = useState<Map<string, Item>>(new Map())
  const [err, setErr] = useState<string | null>(null)
  const [askDel, setAskDel] = useState(false)
  const [doc, setDoc] = useState(''); const [freeOnly, setFreeOnly] = useState('free')

  // data awal: isian yang diubah, atau item satu PO/RO dari tombol "Isi data Exim" di detail PO/RO
  const init = useAsync(async () => {
    if (id) {
      const [s] = await listAll<Shipment>({ table: 'exim_shipments', eq: { id } })
      if (!s) throw new Error('Data Exim tidak ditemukan.')
      const items = await listAll<Item>({ table: 'v_exim_items', eq: { [s.direction === 'export' ? 'exp_shipment_id' : 'imp_shipment_id']: id } })
      return { s, items }
    }
    const d = sp.get('doc'), docId = sp.get('id')
    if (d && docId) {
      const items = await listAll<Item>({ table: 'v_exim_items', eq: { doc: d.toUpperCase(), doc_id: docId }, order: { col: 'line_no', asc: true } })
      return { s: null, items: items.filter((r) => r.stage !== 'Dibatalkan') }
    }
    return { s: null, items: [] as Item[] }
  }, [id], { live: false })
  useEffect(() => {
    if (!init.data) return
    const { s, items } = init.data
    if (s) {
      setDir(s.direction)
      setF({ ...EMPTY_SHIPMENT, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ''])) } as ShipmentData)
      setSel(new Map(items.map((r) => [r.id, r])))
    } else setSel(new Map(items.filter((r) => !(dir === 'export' ? r.exp_shipment_id : r.imp_shipment_id)).map((r) => [r.id, r])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [init.data])

  const slot = dir === 'export' ? 'exp_shipment_id' : 'imp_shipment_id'
  const t = useServerTable<Item>({ table: 'v_exim_items', searchCols: SEARCH, eq: { doc, ...(freeOnly === 'free' ? { [slot]: null } : {}) }, inValues: { stage: NOT_CANCELLED }, defaultSort: { col: 'doc_date', asc: false }, pageSize: 15 }, [slot, freeOnly])
  const taken = (r: Item) => { const s = r[slot]; return !!s && s !== id }
  const toggle = (r: Item) => {
    if (taken(r)) return toast('warning', `${r.doc_no} line ${r.line_no} sudah ada di data ${dir === 'export' ? 'Export' : 'Import'} lain.`)
    setSel((m) => { const n = new Map(m); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, r); return n })
  }
  const picked = useMemo(() => [...sel.values()].sort((a, b) => a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no), [sel])

  const save = () => act.run(async () => {
    setErr(null)
    if (!picked.length) return setErr('Pilih minimal satu item PO/RO.')
    try {
      const p = { direction: dir, ...Object.fromEntries(Object.keys(EMPTY_SHIPMENT).map((k) => [k, f[k as keyof ShipmentData] ?? ''])) }
      await rpc<string>('exim_shipment_save', { p_id: id ?? null, p, p_items: picked.map((r) => ({ doc: r.doc.toLowerCase(), id: r.id })) })
      toast('success', `Data ${dir === 'export' ? 'Export' : 'Import'} disimpan untuk ${picked.length} item.`)
      nav('/purchasing/exim?tab=data')
    } catch (e) { setErr((e as Error).message) }
  })
  const remove = () => del.run(async () => {
    try { await rpc('exim_shipment_delete', { p_id: id }); toast('success', 'Data Exim dihapus.'); nav('/purchasing/exim?tab=data') } catch (e) { toast('error', (e as Error).message) }
  })

  const cols: Column<Item>[] = [
    { key: 'pick', header: '', cell: (r) => <input type="checkbox" aria-label={`Pilih ${r.doc_no} line ${r.line_no}`} checked={sel.has(r.id)} disabled={!canEdit || taken(r)} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} /> },
    { key: 'no', header: 'Dokumen', sortKey: 'doc_no', mobile: 'title', cell: (r) => <span className="flex items-center gap-2"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo><span className="text-xs text-ink-500">line {r.line_no}</span></span> },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (r) => r.vendor_name },
    { key: 'item', header: 'Item', cell: (r) => <span><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<br /><span className="text-xs text-ink-500">{r.description}</span></span> },
    { key: 'qty', header: 'Diterima / Qty', cell: (r) => <span className="tabular">{fmtQty(r.qty_received)} / {fmtQty(r.qty)} {r.uom}</span> },
    { key: 'cur', header: dir === 'export' ? 'Export saat ini' : 'Import saat ini', cell: (r) => { const s = r[slot]; const awb = dir === 'export' ? r.exp_awb : r.imp_awb
      return !s ? <span className="text-ink-400">-</span> : s === id ? <Badge tone="green">Isian ini</Badge> : <span className="text-[12px] text-ink-500">Isian lain{awb ? ` · AWB ${awb}` : ''}</span> } },
  ]

  if (id && init.loading && !init.data) return <Spinner />
  if (init.error) return <PageBody><Alert kind="error">{init.error.message}</Alert></PageBody>
  const title = id ? `Ubah data ${dir === 'export' ? 'Export' : 'Import'}` : 'Isi data Exim'
  return (
    <>
      <PageHeader title={title} crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim', to: '/purchasing/exim' }, { label: title }]}
        subtitle="Satu isian untuk item PO/RO yang dipilih (boleh lintas PO/RO). Semua biaya manual dalam IDR dan dibagi ke item sesuai nilai barang. Tidak dicetak."
        actions={<div className="flex gap-2">
          {id && canEdit && <Button v="danger" icon={Trash2} onClick={() => setAskDel(true)}>Hapus</Button>}
          {canEdit && <Button icon={Save} busy={act.busy} onClick={() => void save()}>Simpan</Button>}
        </div>} />
      <PageBody>
        {!canEdit && <Alert kind="warn">Hanya Purchasing yang dapat mengisi data Exim.</Alert>}
        <Card title="Data pengiriman" actions={!id && <Tabs value={dir} onChange={(v) => { setDir(v); setSel(new Map((init.data?.items ?? []).filter((r) => !(v === 'export' ? r.exp_shipment_id : r.imp_shipment_id)).map((r) => [r.id, r]))) }} tabs={[{ value: 'import', label: 'Import' }, { value: 'export', label: 'Export' }]} />}>
          <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-ink-700">{dir === 'export' ? <PlaneTakeoff size={14} /> : <PlaneLanding size={14} />}{dir === 'export' ? 'EXPORT' : 'IMPORT'}</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><EximFields dir={dir} value={f} onChange={setF} disabled={!canEdit} />
            <Field label="Catatan Exim" hint="Mis. forwarder, status bea cukai." className="sm:col-span-2 lg:col-span-4">{(fid) => <textarea id={fid} className="input min-h-16" disabled={!canEdit} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
          </div>
          <p className="mt-3 text-[13px] text-ink-600">Total biaya isian ini: <b className="tabular">{fmtMoney(shipmentTotal(f, dir), 'IDR')}</b>{dir === 'import' && ' (Nilai FOB PIB tidak dijumlahkan)'} · dibagi ke {picked.length} item terpilih.</p>
        </Card>

        <Card title={`Item terpilih (${picked.length})`} subtitle="Satu item paling banyak satu isian Export dan satu isian Import.">
          {!picked.length ? <p className="text-[13px] text-ink-500">Belum ada item. Centang item pada daftar di bawah.</p> : (
            <ul className="divide-y divide-ink-100">
              {picked.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-2 text-[13px]">
                  <Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo><span className="text-ink-500">line {r.line_no}</span>
                  <span className="font-mono text-[12px]">{r.pn}</span><span className="truncate text-ink-500">{r.description}</span>
                  {canEdit && <button type="button" aria-label="Lepas item" className="ml-auto rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700" onClick={() => toggle(r)}><X size={14} /></button>}
                </li>
              ))}
            </ul>
          )}
          {err && <div className="mt-3"><Alert kind="error">{err}</Alert></div>}
        </Card>

        {canEdit && <Card pad={false} title="Pilih item PO/RO">
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No. PO/RO, vendor, PN, S/N, AWB" />
            <FilterSelect label="Dokumen" value={doc} onChange={setDoc} options={['PO', 'RO']} />
            <FilterSelect label="Item" value={freeOnly} onChange={setFreeOnly} options={[{ value: 'free', label: dir === 'export' ? 'Belum ada data Export' : 'Belum ada data Import' }, { value: 'all', label: 'Semua item' }]} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={toggle}
            empty={<EmptyState title="Tidak ada item PO/RO pada filter ini" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>}
      </PageBody>
      <ConfirmDialog open={askDel} title="Hapus data Exim?" tone="danger" confirmLabel="Hapus" busy={del.busy} onClose={() => setAskDel(false)} onConfirm={() => void remove()}>
        Data {dir === 'export' ? 'Export' : 'Import'} ini dilepas dari {picked.length} item dan biayanya tidak lagi dihitung ke Total biaya PO/RO. Tercatat di audit trail.
      </ConfirmDialog>
    </>
  )
}
