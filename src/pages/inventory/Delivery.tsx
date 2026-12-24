import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, CheckCircle2, FilePen, Plus, Send, Trash2, Truck, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import { placeLine, searchTerm } from '@/lib/rules'
import type { DeliveryOrder, DoItem, DoStatus, LedgerRow, RepairOrder, RoItem, UsComponent } from '@/lib/types'
import { DO_DOCS } from '@/forms/dto'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge, Tabs } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { Stepper, type Step } from '@/components/ui/anime'
import { AttachmentsPanel, AuditTrail, DocNo, TempStockTag } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'
import { UomInput } from '@/components/Uom'
import { ItemImportButton, mergeImported } from '@/components/ItemImport'
import { NumberInput } from '@/components/ui/NumberInput'

const STATUSES: (DoStatus | '')[] = ['', 'Pending Approval', 'Approved', 'Rejected']

function DoList() {
  const nav = useNavigate(); const { role } = useAuth(); const [sp] = useSearchParams()
  const [status, setStatus] = useState<DoStatus | ''>((sp.get('status') as DoStatus) ?? '')
  const t = useServerTable<DeliveryOrder>({ table: 'delivery_orders', searchCols: ['no', 'deliver_to', 'your_ref', 'our_ref'], eq: { status }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<DeliveryOrder>[] = [
    { key: 'no', header: 'DO No', sortKey: 'no', mobile: 'title', cell: (d) => <DocNo>{d.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'do_date', cell: (d) => fmtDate(d.do_date) },
    { key: 'kind', header: 'Referensi', cell: (d) => d.ro_id ? <Badge>RO</Badge> : d.us_component_id ? <Badge tone="blue">US Component</Badge> : '-' },
    { key: 'to', header: 'Deliver to', cell: (d) => d.deliver_to.split('\n')[0] },
    { key: 'ref', header: 'Your / Our ref', cell: (d) => `${d.your_ref || '-'} / ${d.our_ref || '-'}` },
    { key: 'by', header: 'Shipped by', cell: (d) => d.shipped_by_name },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (d) => <Badge>{d.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order' }]} subtitle="DO wajib merujuk US Component atau Repair Order dan disetujui Maintenance Manager sebelum terbit. DO tidak mengubah stok; barang RO dicatat sebagai Temporary Stock."
        actions={canDo(role, 'do.create') && <Button icon={Plus} onClick={() => nav('/delivery/new')}>Buat DO</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={status} onChange={setStatus} tabs={STATUSES.map((s) => ({ value: s, label: s || 'Semua' }))} /></Toolbar>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="DO No, tujuan, referensi" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(d) => nav(`/delivery/${d.id}`)} empty={<EmptyState icon={Truck} title="Belum ada Delivery Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

/** Baris DO sesuai isian form AT-031: (8) Description, (9) Part Number, (10) Serial Number, (11) Qty / UoM, (12) Remarks. */
interface Line { id?: string; part_number_id: string | null; us_component_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string }
const blank = (): Line => ({ part_number_id: null, us_component_id: null, pn: '', description: '', sn: '', qty: 1, uom: '', remarks: '' })
/* Isian AT-031 dipakai bersama oleh Buat DO dan pop-up Koreksi agar keduanya selalu sama. */
interface Head { deliver_to: string; your_ref: string; your_ref_date: string; our_ref: string; our_ref_date: string; received_by_name: string; received_date: string; comment: string; note: string; shipped_by_name: string }
type HeadProps = { h: Head; setH: (h: Head) => void }
function HeadFields({ h, setH }: HeadProps) {
  return (
    <>
      <Field label="2. Address Destination" required>{(id) => <textarea id={id} className="input min-h-20" value={h.deliver_to} onChange={(e) => setH({ ...h, deliver_to: e.target.value })} />}</Field>
      <div className="grid grid-cols-2 gap-3 sm:col-span-2">
        <Field label="3. Ref Customer">{(id) => <input id={id} className="input" value={h.your_ref} onChange={(e) => setH({ ...h, your_ref: e.target.value })} />}</Field>
        <Field label="4. Date Ref Customer">{(id) => <input id={id} type="date" className="input" value={h.your_ref_date} onChange={(e) => setH({ ...h, your_ref_date: e.target.value })} />}</Field>
        <Field label="5. Reff. Internal RO/PO">{(id) => <input id={id} className="input" value={h.our_ref} onChange={(e) => setH({ ...h, our_ref: e.target.value })} />}</Field>
        <Field label="6. Date Issued">{(id) => <input id={id} type="date" className="input" value={h.our_ref_date} onChange={(e) => setH({ ...h, our_ref_date: e.target.value })} />}</Field>
      </div>
    </>
  )
}
/** fixed = PN, Qty, UOM terkunci (komponen customer / DO sudah disetujui). */
function LineFields({ lines, setLines, fixed, snFixed }: { lines: Line[]; setLines: Dispatch<SetStateAction<Line[]>>; fixed: boolean; snFixed: boolean }) {
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // PN yang terdaftar di Master: Description dan UOM terisi otomatis (UOM tetap dapat diketik lain)
  const fillPn = async (i: number) => {
    const l = lines[i]; const pn = l?.pn.trim(); if (!pn || l.part_number_id) return
    const { data } = await sb().from('part_numbers').select('id, pn, description, uom').ilike('pn', pn.replace(/[%_\\]/g, (c) => '\\' + c)).limit(1)
    const mp = (data as { id: string; pn: string; description: string; uom: string }[] | null)?.[0]
    if (mp) setLines((x) => x.map((y, k) => (k === i && y.pn.trim().toUpperCase() === mp.pn.toUpperCase() ? { ...y, part_number_id: mp.id, pn: mp.pn, description: y.description.trim() || mp.description, uom: y.uom.trim() || mp.uom } : y)))
  }
  return (
    <div className="space-y-2">{lines.map((l, i) => (
      <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
        <div className="text-[13px] font-semibold text-ink-600 sm:col-span-6 lg:col-span-12">7. No. Item {i + 1}</div>
        <Field label="8. Description Item" className="sm:col-span-6 lg:col-span-5">{(id) => <input id={id} className="input" value={l.description} onChange={(e) => setL(i, { description: e.target.value })} />}</Field>
        <Field label="9. Part Number Item" className="sm:col-span-3 lg:col-span-4" hint={fixed ? undefined : 'Terdaftar di Master: Description & UOM terisi otomatis (dapat diubah).'}>{(id) => <input id={id} className="input font-mono" readOnly={fixed} value={l.pn} onChange={(e) => setL(i, { pn: e.target.value, part_number_id: null })} onBlur={() => void fillPn(i)} />}</Field>
        <Field label="10. Serial Number" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input font-mono" readOnly={snFixed} value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
        <Field label="11. Qty. Uom" className="sm:col-span-3 lg:col-span-3">{(id) => <div className="flex gap-1"><NumberInput id={id} className="min-w-20 flex-1" readOnly={fixed} value={l.qty} onChange={(n) => setL(i, { qty: n })} />{fixed ? <input aria-label="UOM" className="input w-24 shrink-0" readOnly value={l.uom} /> : <UomInput className="input w-24 shrink-0" value={l.uom} onChange={(v) => setL(i, { uom: v })} />}</div>}</Field>
        <Field label="12. Remarks" className="sm:col-span-6 lg:col-span-8">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
        <div className="flex justify-end sm:col-span-6 lg:col-span-1">{!fixed && lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
      </div>))}</div>
  )
}
const NoteField = ({ h, setH }: HeadProps) => (
  <Field label="Note">{(id) => <textarea id={id} className="input min-h-16" value={h.note} onChange={(e) => setH({ ...h, note: e.target.value })} />}</Field>
)
const DocFields = ({ docs, setDocs }: { docs: Record<string, boolean>; setDocs: (d: Record<string, boolean>) => void }) => (
  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{DO_DOCS.map((d) => <label key={d} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={!!docs[d]} onChange={(e) => setDocs({ ...docs, [d]: e.target.checked })} />{d}</label>)}</div>
)
const SignFields = ({ h, setH }: HeadProps) => (
  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <Field label="14. Customer Comment">{(id) => <input id={id} className="input" value={h.comment} onChange={(e) => setH({ ...h, comment: e.target.value })} />}</Field>
    <Field label="15. Sign of Shipper">{(id) => <input id={id} className="input" value={h.shipped_by_name} onChange={(e) => setH({ ...h, shipped_by_name: e.target.value })} />}</Field>
    <Field label="16. Sign of Receiver">{(id) => <input id={id} className="input" value={h.received_by_name} onChange={(e) => setH({ ...h, received_by_name: e.target.value })} />}</Field>
    <Field label="Date (diterima customer)" hint="Tercetak di Date : di atas Received by. Boleh diisi nanti lewat Koreksi.">{(id) => <input id={id} type="date" className="input" value={h.received_date} onChange={(e) => setH({ ...h, received_date: e.target.value })} />}</Field>
  </div>
)

/** Koreksi DO: seluruh isian AT-031 dalam satu pop-up (0124). Pembuat DO atau MM, dengan alasan. */
function CorrectDo({ d, items, onClose, onSaved }: { d: DeliveryOrder; items: DoItem[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const act = useAction(); const [err, setErr] = useState<string | null>(null); const [reason, setReason] = useState('')
  const [h0] = useState<Head>(() => ({ deliver_to: d.deliver_to, your_ref: d.your_ref, your_ref_date: d.your_ref_date ?? '', our_ref: d.our_ref, our_ref_date: d.our_ref_date ?? '', received_by_name: d.received_by_name, received_date: d.received_date ?? '',
    comment: d.comment, note: d.note ?? '', shipped_by_name: d.shipped_by_name }))
  const [h, setH] = useState(h0); const [docs, setDocs] = useState<Record<string, boolean>>(d.docs_shipped)
  const [lines, setLines] = useState<Line[]>(() => items.map((i) => ({ id: i.id, part_number_id: i.part_number_id, us_component_id: i.us_component_id ?? null, pn: i.pn, description: i.description, sn: i.sn, qty: Number(i.qty), uom: i.uom, remarks: i.remarks })))
  const free = !!d.ro_id && d.status === 'Pending Approval'   // PN, Qty, UOM, tambah / hapus item
  const save = () => act.run(async () => {
    setErr(null)
    if (!h.deliver_to.trim()) return setErr('Address Destination wajib diisi.')
    if (lines.some((l) => !l.pn.trim() || !l.description.trim() || !(l.qty > 0))) return setErr('Setiap item wajib Description, Part Number, dan Qty > 0.')
    if (!reason.trim()) return setErr('Alasan koreksi wajib diisi.')
    const header: Record<string, unknown> = {}
    for (const k of Object.keys(h) as (keyof Head)[]) if (h[k].trim() !== h0[k].trim()) header[k] = k.endsWith('_date') ? h[k] || null : h[k].trim()
    if ([...new Set([...Object.keys(docs), ...Object.keys(d.docs_shipped)])].some((k) => !!docs[k] !== !!d.docs_shipped[k])) header.docs_shipped = Object.fromEntries(Object.entries(docs).filter(([, v]) => v))
    const old = new Map(items.map((i) => [i.id, i]))
    const text = lines.flatMap((l) => {
      const o = l.id ? old.get(l.id) : undefined; if (!o) return []
      const ch = Object.fromEntries((['description', 'sn', 'remarks'] as const).filter((k) => l[k].trim() !== o[k].trim()).map((k) => [k, l[k].trim()]))
      return Object.keys(ch).length ? [{ id: o.id, ...ch }] : []
    })
    const moved = free && (lines.length !== items.length || lines.some((l) => { const o = l.id ? old.get(l.id) : undefined; return !o || o.pn !== l.pn.trim() || Number(o.qty) !== l.qty || o.uom !== l.uom }))
    if (!Object.keys(header).length && !text.length && !moved) return setErr('Belum ada isian yang diubah.')
    try {
      await rpc('do_correct', { p_id: d.id, p: { header, items: text }, p_reason: reason.trim(),
        p_items: moved ? lines.map((l) => ({ id: l.id ?? null, pn: l.pn.trim(), qty: l.qty, uom: l.uom, description: l.description.trim(), sn: l.sn.trim(), remarks: l.remarks.trim() })) : null })
      toast('success', 'Koreksi disimpan dan tercatat di audit trail.'); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} size="xl" title={`Koreksi ${d.no}`}
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={act.busy} disabled={!reason.trim()} onClick={() => void save()}>Simpan koreksi</Button></>}>
      <div className="space-y-5">
        <div className="grid grid-flow-row-dense gap-4 sm:grid-cols-2"><HeadFields h={h} setH={setH} /><NoteField h={h} setH={setH} /></div>
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2"><h3 className="text-[13px] font-semibold text-ink-800">Item</h3>
            {free && <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah</Button>}</div>
          {!free && <p className="text-xs text-ink-500">{d.ro_id ? 'DO sudah disetujui: PN, Qty, dan UOM terkunci.' : 'PN, Qty, dan UOM mengikuti komponen US Component.'}</p>}
          <LineFields lines={lines} setLines={setLines} fixed={!free} snFixed={false} />
        </section>
        <section className="space-y-2"><h3 className="text-[13px] font-semibold text-ink-800">13. Put Tick On Appropriate Box</h3><DocFields docs={docs} setDocs={setDocs} /></section>
        <SignFields h={h} setH={setH} />
        <Field label="Alasan koreksi" required>{(id) => <textarea id={id} className="input min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mis. salah ketik nomor invoice" />}</Field>
        {err && <Alert kind="error">{err}</Alert>}
      </div>
    </Modal>
  )
}

type RoRef = Pick<RepairOrder, 'id' | 'no' | 'ro_date' | 'reference' | 'vendor_name' | 'vendor_lines' | 'status'>
/** US = komponen customer (US Component) · RO = barang ke vendor. */
type RefType = 'US' | 'RO'
interface UsOpt { id: string; pn: string; sn: string; description: string; customer_name: string; customer_address: string; customer_city: string; customer_province: string; customer_country: string; customer_wo: string; jo_no: string | null }
const REF_HINT: Record<RefType, string> = {
  RO: 'Repair Order: DO ke vendor.',
  US: 'Komponen US Component yang sudah selesai dan SVC. Komponen WPT (Waiting Payment) ditahan.',
}
const REF_LABEL: Record<RefType, string> = { US: 'US Component', RO: 'RO' }
function DoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const ros = useAsync(() => must<RoRef[]>(sb().from('repair_orders').select('id, no, ro_date, reference, vendor_name, vendor_lines, status').neq('status', 'Cancelled').order('created_at', { ascending: false }).limit(200)), [])
  const [refType, setRefType] = useState<RefType>('US')
  const [roId, setRoId] = useState('')
  const [usRef, setUsRef] = useState<{ id: string; no: string } | null>(null)
  const usCache = useRef(new Map<string, UsOpt>()).current
  // US Component: tujuan = customer komponen, (3) Ref Customer = WO customer, (5) Reff Internal = nomor JO; item = komponen itu sendiri
  const pickUs = (o: UsOpt | null) => {
    setErr(null); setUsRef(o ? { id: o.id, no: `${o.pn} / SN ${o.sn || '-'}` } : null)
    if (!o) { setLines([blank()]); return }
    const addr = o.customer_address.split('\n').map((x) => x.trim()).filter(Boolean)
    setH((x) => ({ ...x, deliver_to: [o.customer_name, ...addr, placeLine({ city: o.customer_city, province: o.customer_province, country: o.customer_country }, addr)].filter(Boolean).join('\n'),
      your_ref: o.customer_wo || x.your_ref, our_ref: o.jo_no || x.our_ref }))
    setLines([{ part_number_id: null, us_component_id: o.id, pn: o.pn, description: o.description, sn: o.sn, qty: 1, uom: 'Each', remarks: '' }])
  }
  const searchUs = useCallback(async (s: string): Promise<Option[]> => {
    const rows = await rpc<UsOpt[]>('do_us_options', { p_search: searchTerm(s) ?? '' })
    rows.forEach((r) => usCache.set(r.id, r))
    return rows.map((r) => ({ value: r.id, label: `${r.pn} / SN ${r.sn || '-'}`, sub: [r.customer_name, r.description, r.jo_no].filter(Boolean).join(' · ') }))
  }, [usCache])
  const { profile } = useAuth()
  const [h, setH] = useState({ deliver_to: '', your_ref: '', your_ref_date: '', our_ref: '', our_ref_date: '', received_by_name: '', received_date: '', comment: '', note: '', shipped_by_name: profile?.full_name ?? '' })
  const [docs, setDocs] = useState<Record<string, boolean>>({}); const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const switchRef = (t: RefType) => { setRefType(t); setRoId(''); setUsRef(null); setLines([blank()]); setErr(null) }
  // RO: tujuan = vendor RO, (3) Ref Customer = Reference RO, (5) Reff Internal = nomor RO, (6) tanggal RO, item dari RO
  const pickRo = async (rid: string) => {
    setRoId(rid); const r = ros.data?.find((x) => x.id === rid); if (!r) return
    setH((x) => ({ ...x, deliver_to: [r.vendor_name, ...r.vendor_lines].join('\n'), your_ref: r.reference || x.your_ref, our_ref: r.no, our_ref_date: r.ro_date }))
    try {
      const its = await must<RoItem[]>(sb().from('ro_items').select('*').eq('ro_id', rid).order('line_no'))
      if (its.length) setLines(its.map((i) => ({ part_number_id: i.part_number_id, us_component_id: null, pn: i.pn, description: i.description, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks })))
    } catch (e) { setErr((e as Error).message) }
  }
  // dari halaman US Component: ?us=<id>
  useEffect(() => {
    const id = sp.get('us'); if (!id) return
    void (async () => {
      try {
        const c = await must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single())
        const o = (await rpc<UsOpt[]>('do_us_options', { p_search: c.sn || c.pn })).find((x) => x.id === id)
        if (!o) return setErr('Komponen belum selesai dan SVC, masih WPT (Waiting Payment), atau sudah dikirim.')
        usCache.set(o.id, o); pickUs(o)
      } catch (e) { setErr((e as Error).message) }
    })() // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fixed = refType === 'US'   // PN, S/N, qty dari komponen
  const submit = () => act.run(async () => {
    setErr(null)
    if (refType === 'RO' ? !roId : !usRef) return setErr(`Pilih referensi ${refType === 'RO' ? 'Repair Order' : REF_LABEL[refType]} terlebih dahulu.`)
    if (!h.deliver_to.trim()) return setErr('Address Destination wajib diisi.')
    if (lines.some((l) => !l.pn.trim() || !l.description.trim() || !(l.qty > 0))) return setErr('Setiap item wajib Description, Part Number, dan Qty > 0.')
    try {
      const id = await rpc<string>('do_create', { p: { kind: 'Material', ...h, ro_id: refType === 'RO' ? roId : null,
        us_component_id: refType === 'US' ? usRef?.id ?? null : null, docs_shipped: Object.fromEntries(Object.entries(docs).filter(([, v]) => v)) },
        p_items: lines.map((l) => ({ part_number_id: l.part_number_id, us_component_id: l.us_component_id, pn: l.pn.trim(), description: l.description.trim(), sn: l.sn, qty: l.qty, uom: l.uom, remarks: l.remarks })) })
      await rpc('do_set_print_fields', { p_id: id, p: { your_ref_date: h.your_ref_date, our_ref_date: h.our_ref_date, received_by_name: h.received_by_name, received_date: h.received_date, shipped_by_name: h.shipped_by_name, note: h.note } })
      toast('success', 'Delivery Order diajukan; menunggu approval Maintenance Manager.'); nav(`/delivery/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Buat Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="Delivery Order">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Referensi" required hint={REF_HINT[refType]}>{(id) => <div className="flex gap-1">
              <select aria-label="Jenis referensi" className="input w-36" value={refType} onChange={(e) => switchRef(e.target.value as RefType)}>{(['US', 'RO'] as const).map((t) => <option key={t} value={t}>{REF_LABEL[t]}</option>)}</select>
              <div className="flex-1">{refType === 'RO'
                ? <select id={id} className="input" value={roId} onChange={(e) => void pickRo(e.target.value)}><option value="">-</option>{ros.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {r.vendor_name}</option>)}</select>
                : <AsyncCombobox key="US" id={id} value={usRef?.id ?? null} label={usRef?.no} search={searchUs} onChange={(o) => pickUs(o ? usCache.get(o.value) ?? null : null)} placeholder="Cari PN, SN, customer, WO, JO…"
                    emptyHint="Tidak ada komponen selesai & SVC yang siap dikirim." />}</div></div>}</Field>
            <HeadFields h={h} setH={setH} />
          </div>
        </Card>
        <Card title="Item" actions={refType === 'RO' && <><ItemImportButton title="Delivery Order" fields={['pn', 'description', 'qty', 'uom', 'sn', 'remarks']} rule="free"
            onAdd={(its) => { setLines((x) => mergeImported(x, (l) => !l.pn.trim() && !l.description.trim(), its.map(({ row: r, pn: p }): Line => p
              ? { part_number_id: p.id, us_component_id: null, pn: p.pn, description: p.description, sn: r.sn, qty: r.qty, uom: r.uom || p.uom, remarks: r.remarks }
              : { part_number_id: null, us_component_id: null, pn: r.pn.trim(), description: r.description, sn: r.sn, qty: r.qty, uom: r.uom || 'Each', remarks: r.remarks })))
              toast('success', `${its.length} item ditambahkan dari Excel.`) }} />
          <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah</Button></>}>
          <Alert kind="info">{refType === 'US'
            ? 'DO US Component: komponen customer yang sudah selesai (Completed) dan SVC. Tidak mengubah stok; komponen otomatis berstatus Delivered setelah DO disetujui Maintenance Manager.'
            : 'DO ke vendor: barang RO dicatat sebagai Temporary Stock setelah DO disetujui Maintenance Manager dan tidak mengubah stok, jadi tidak perlu Saldo Awal.'}</Alert>
          <div className="mt-3"><LineFields lines={lines} setLines={setLines} fixed={fixed} snFixed={fixed} /></div>
        </Card>
        <Card>
          <NoteField h={h} setH={setH} />
        </Card>
        <Card title="13. Put Tick On Appropriate Box">
          <DocFields docs={docs} setDocs={setDocs} />
        </Card>
        <Card>
          <SignFields h={h} setH={setH} />
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Ajukan DO</Button></div>
      </PageBody>
    </>
  )
}

function DoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role, profile } = useAuth(); const toast = useToast(); const act = useAction()
  const [correct, setCorrect] = useState(false); const [rev, setRev] = useState(0); const [decide, setDecide] = useState<'Approved' | 'Rejected' | null>(null)
  const { data, error, loading, reload } = useAsync(async () => {
    const d = await must<DeliveryOrder>(sb().from('delivery_orders').select('*').eq('id', id).single())
    const items = await must<DoItem[]>(sb().from('do_items').select('*').eq('do_id', id).order('line_no'))
    const ro = d.ro_id ? await must<Pick<RepairOrder, 'id' | 'no'>>(sb().from('repair_orders').select('id, no').eq('id', d.ro_id).single()).catch(() => null) : null
    const moves = canRead(role, 'ledger') ? await must<LedgerRow[]>(sb().from('stock_ledger').select('*').eq('doc_type', 'do').eq('doc_id', id).order('id')).then((r) => r.filter((m) => m.movement !== 'TEMPORARY STOCK')).catch(() => []) : []   // catatan RO (0120) bukan mutasi stok
    return { d, items, ro, moves }
  }, [id])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('DO tidak ditemukan.')} retry={reload} /></PageBody>
  const { d, items, ro, moves } = data
  // DO baru tidak mengurangi stok (0119); DO lama (ke vendor / tanpa referensi) yang sudah memotong stok tetap ditampilkan
  const stockOut = !d.us_component_id && (moves.length > 0 || !d.ro_id)
  const wait = d.status === 'Pending Approval'; const ok = d.status === 'Approved'
  const canCorrect = d.status !== 'Rejected' && !!profile && (profile.id === d.shipped_by || role === 'maintenance_manager')
  const steps: Step[] = [
    { label: 'Diajukan', state: 'done', sub: fmtDate(d.do_date) },
    { label: 'Approval MM', state: wait ? 'now' : ok ? 'done' : 'blocked', sub: d.approved_by_name ?? (ok ? 'DO lama' : undefined) },
    { label: d.ro_id ? 'Dikirim ke vendor' : 'Dikirim ke customer', state: ok ? 'done' : 'todo', sub: ok && d.approved_at ? fmtDate(d.approved_at) : undefined },
    { label: d.ro_id ? 'Diterima vendor' : 'Diterima customer', state: ok ? (d.received_date ? 'done' : 'now') : 'todo', sub: ok && d.received_date ? fmtDate(d.received_date) : undefined },
  ]
  const saveDecision = (note: string) => decide && void act.run(async () => {
    try { await rpc('do_decide', { p_id: d.id, p_decision: decide, p_note: note }); toast('success', decide === 'Approved' ? 'DO disetujui.' : 'DO ditolak.'); setDecide(null); setRev(rev + 1); reload() } catch (e) { toast('error', (e as Error).message) }
  })
  const outOf = (i: DoItem) => moves.filter((m) => m.doc_line_id === i.id)
  const cols: Column<DoItem>[] = [
    { key: 'desc', header: 'Description Item', mobile: 'title', cell: (i) => i.description },
    { key: 'pn', header: 'Part Number Item', cell: (i) => <><span className="font-mono">{i.pn}</span>{!!d.ro_id && !moves.length && <TempStockTag />}</> },
    { key: 'sn', header: 'Serial Number', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty. Uom', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'rem', header: 'Remarks', cell: (i) => i.remarks || '-' },
    ...(stockOut && canRead(role, 'ledger') ? [{ key: 'stock', header: 'Stok keluar', align: 'right' as const, cell: (i: DoItem) => {
      const m = outOf(i); return m.length ? <Link className="tabular text-brand-600 hover:underline" to={`/stock/${i.part_number_id}`}>{fmtQty(m.reduce((n, x) => n - x.qty, 0))} {i.uom}</Link> : '-'
    } }] : []),
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Delivery Order {d.no}<StatusBadge value={d.status} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: d.no }]} subtitle={d.deliver_to.split('\n')[0]}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/delivery')}>Daftar</Button><PrintButton kind="do" id={d.id} />
          {wait && canDo(role, 'do.approve') && <><Button v="danger" icon={XCircle} onClick={() => setDecide('Rejected')}>Tolak</Button><Button v="success" icon={CheckCircle2} onClick={() => setDecide('Approved')}>Approve</Button></>}
          {canCorrect && <Button v="ghost" icon={FilePen} onClick={() => setCorrect(true)}>Koreksi</Button>}</>} />
      <PageBody>
        <Card><Stepper steps={steps} /></Card>
        {wait && <Alert kind="info" title="Menunggu approval Maintenance Manager">DO belum terbit; cetakan bertanda DRAFT sampai disetujui.</Alert>}
        {d.status === 'Rejected' && <Alert kind="error" title="Ditolak Maintenance Manager">{d.approval_note}</Alert>}
        <Card title="Header (AT-031)">
          <KVGrid><KV k="Date" v={fmtDate(d.do_date)} /><KV k="2. Address Destination" v={<span className="whitespace-pre-line">{d.deliver_to}</span>} /><KV k="3. Ref Customer" v={d.your_ref} /><KV k="4. Date Ref Customer" v={fmtDate(d.your_ref_date)} /><KV k="5. Reff. Internal RO/PO" v={d.our_ref} /><KV k="6. Date Issued" v={fmtDate(d.our_ref_date)} />
            <KV k="15. Sign of Shipper" v={d.shipped_by_name} /><KV k="16. Sign of Receiver" v={d.received_by_name} /><KV k="Date (diterima customer)" v={fmtDate(d.received_date ?? null)} /><KV k="13. Put Tick On Appropriate Box" v={Object.keys(d.docs_shipped).filter((k) => d.docs_shipped[k]).join(', ') || '-'} />
            {d.approved_at && <KV k={ok ? 'Approved by' : 'Rejected by'} v={`${d.approved_by_name} · ${fmtDateTime(d.approved_at)}`} />}{ok && d.approval_note && <KV k="Catatan approval" v={d.approval_note} />}
            {d.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${d.us_component_id}`}>Lihat komponen</Link>} />}
            {d.ro_id && <KV k="Repair Order" v={ro ? (canRead(role, 'ro') ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${ro.id}`}>{ro.no}</Link> : <span className="font-mono">{ro.no}</span>) : 'Terhubung'} />}{d.note && <KV k="Note" v={<span className="whitespace-pre-line">{d.note}</span>} />}{d.comment && <KV k="14. Customer Comment" v={d.comment} />}</KVGrid>
        </Card>
        <Card title="Item" pad={false} actions={<Badge tone={stockOut && moves.length ? 'brand' : 'neutral'}>{stockOut ? (moves.length || !canRead(role, 'ledger') ? 'Mengurangi stok' : 'Tidak mengurangi stok (DO lama)') : 'Tidak mengubah stok'}</Badge>}><DataTable columns={cols} rows={items} /></Card>
        <AttachmentsPanel docType="do" docId={d.id} canUpload={canDo(role, 'do.create')} />
        <AuditTrail key={rev} docType="do" docId={d.id} />
      </PageBody>
      {correct && <CorrectDo d={d} items={items} onClose={() => setCorrect(false)} onSaved={() => { setCorrect(false); setRev(rev + 1); reload() }} />}
      <ConfirmDialog open={!!decide} title={decide === 'Approved' ? 'Approve Delivery Order' : 'Tolak Delivery Order'} tone={decide === 'Approved' ? 'success' : 'danger'} busy={act.busy}
        note={{ label: decide === 'Approved' ? 'Catatan (opsional)' : 'Alasan penolakan', required: decide === 'Rejected' }} onClose={() => setDecide(null)} onConfirm={saveDecision}>
        <p>{decide === 'Rejected' ? 'DO yang ditolak tidak dapat dipakai lagi. Store membuat DO baru bila barang tetap akan dikirim.'
          : d.ro_id ? 'Setelah disetujui DO terbit dan barang RO dicatat keluar ke vendor sebagai Temporary Stock.' : 'Setelah disetujui DO terbit dan komponen berstatus Delivered.'}</p>
      </ConfirmDialog>
    </>
  )
}

export default function Delivery() {
  return <Routes><Route index element={<DoList />} /><Route path="new" element={<DoForm />} /><Route path=":id" element={<DoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
