import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Plus, Send, Trash2, Truck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { searchTerm } from '@/lib/rules'
import type { DeliveryOrder, DoItem, JobOrder, PartNumber, RepairOrder, RoItem, UsComponent } from '@/lib/types'
import { PrintFieldsPanel } from '@/components/PrintFieldsPanel'
import { DO_DOCS } from '@/forms/dto'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, Tabs } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, DocNo, PnPicker } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'

function DoList() {
  const nav = useNavigate(); const { role } = useAuth(); const [kind, setKind] = useState('')
  const t = useServerTable<DeliveryOrder>({ table: 'delivery_orders', searchCols: ['no', 'deliver_to', 'your_ref', 'our_ref'], eq: { kind }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<DeliveryOrder>[] = [
    { key: 'no', header: 'DO No', sortKey: 'no', mobile: 'title', cell: (d) => <DocNo>{d.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'do_date', cell: (d) => fmtDate(d.do_date) },
    { key: 'kind', header: 'Jenis', cell: (d) => <Badge tone={d.kind === 'US Component' ? 'blue' : 'neutral'}>{d.kind}</Badge> },
    { key: 'to', header: 'Deliver to', cell: (d) => d.deliver_to.split('\n')[0] },
    { key: 'ref', header: 'Your / Our ref', cell: (d) => `${d.your_ref || '-'} / ${d.our_ref || '-'}` },
    { key: 'by', header: 'Shipped by', cell: (d) => d.shipped_by_name },
  ]
  return (
    <>
      <PageHeader title="Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order' }]} subtitle="Pengiriman material atau US Component (setelah SVC). DO tidak mengubah stok; material keluar melalui Pick List."
        actions={canDo(role, 'do.create') && <Button icon={Plus} onClick={() => nav('/delivery/new')}>Buat DO</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="DO No, tujuan, referensi" /><FilterSelect label="Jenis" value={kind} onChange={setKind} options={['Material', 'US Component']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(d) => nav(`/delivery/${d.id}`)} empty={<EmptyState icon={Truck} title="Belum ada Delivery Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

interface Line { pn: PartNumber | null; pnText: string; description: string; sn: string; qty: number; uom: string; remarks: string }
const blank = (): Line => ({ pn: null, pnText: '', description: '', sn: '', qty: 1, uom: 'EA', remarks: '' })
function DoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [kind, setKind] = useState<'Material' | 'US Component'>(sp.get('us') ? 'US Component' : 'Material')
  const [comp, setComp] = useState<UsComponent | null>(null)
  // DO ke vendor untuk RO: tujuan, Our Ref, dan item diisi dari RO
  const ros = useAsync(() => must<Pick<RepairOrder, 'id' | 'no' | 'ro_date' | 'vendor_name' | 'vendor_lines' | 'status'>[]>(sb().from('repair_orders').select('id, no, ro_date, vendor_name, vendor_lines, status').neq('status', 'Cancelled').order('created_at', { ascending: false }).limit(200)), [])
  const [roId, setRoId] = useState('')
  const pickRo = async (rid: string) => {
    setRoId(rid); const r = ros.data?.find((x) => x.id === rid); if (!r) return
    setH((x) => ({ ...x, deliver_to: [r.vendor_name, ...r.vendor_lines].join('\n'), our_ref: r.no, our_ref_date: r.ro_date }))
    try {
      const its = await must<(RoItem & { part_numbers: PartNumber | null })[]>(sb().from('ro_items').select('*, part_numbers(*)').eq('ro_id', rid).order('line_no'))
      if (its.length) setLines(its.map((i) => ({ ...blank(), pn: i.part_numbers, pnText: i.pn, description: i.description, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks || `Untuk ${r.no}` })))
    } catch (e) { setErr((e as Error).message) }
  }
  const [h, setH] = useState({ deliver_to: '', your_ref: '', your_ref_date: '', our_ref: '', our_ref_date: '', received_by_name: '', comment: '' })
  const [docs, setDocs] = useState<Record<string, boolean>>({}); const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const cache = useRef(new Map<string, UsComponent>()).current
  const pick = (c: UsComponent | null) => {
    setComp(c); if (!c) return
    setH((x) => ({ ...x, deliver_to: x.deliver_to || c.customer_name, your_ref: x.your_ref || c.customer_wo }))
    // (5)/(6) Our Ref & Date = nomor dan tanggal JO Avtek (Completion Guide AT-031)
    if (c.jo_id) void must<JobOrder>(sb().from('job_orders').select('*').eq('id', c.jo_id).single()).then((j) => setH((x) => ({ ...x, our_ref: x.our_ref || j.jo_no, our_ref_date: x.our_ref_date || j.jo_date })), () => undefined)
  }
  useEffect(() => { const id = sp.get('us'); if (id) void must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single()).then(pick, (e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const searchComp = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('us_components').select('*').eq('status', 'Completed').eq('svc', 'SVC').order('updated_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`pn.ilike.*${s}*,sn.ilike.*${s}*,customer_name.ilike.*${s}*`)
    const rows = await must<UsComponent[]>(r); rows.forEach((c) => cache.set(c.id, c))
    return rows.map((c) => ({ value: c.id, label: `${c.description} · SN ${c.sn || '-'}`, sub: `${c.pn} · ${c.customer_name}` }))
  }, [cache])
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.deliver_to.trim()) return setErr('Deliver To wajib diisi.')
    if (kind === 'US Component' && !comp) return setErr('Pilih komponen yang sudah siap kirim (SVC & release lengkap).')
    if (kind === 'Material' && lines.some((l) => !(l.pn || (l.pnText.trim() && l.description.trim())) || !(l.qty > 0))) return setErr('Setiap baris wajib PN, Description, dan Qty > 0.')
    try {
      const id = await rpc<string>('do_create', { p: { kind, ...h, us_component_id: comp?.id ?? null, ro_id: kind === 'Material' ? roId || null : null, docs_shipped: Object.fromEntries(Object.entries(docs).filter(([, v]) => v)) },
        p_items: kind === 'US Component' ? [] : lines.map((l) => ({ part_number_id: l.pn?.id ?? null, pn: l.pn?.pn ?? l.pnText, description: l.pn?.description ?? l.description, sn: l.sn, qty: l.qty, uom: l.pn?.uom ?? l.uom, remarks: l.remarks })) })
      await rpc('do_set_print_fields', { p_id: id, p: { your_ref_date: h.your_ref_date, our_ref_date: h.our_ref_date, received_by_name: h.received_by_name } })
      toast('success', 'Delivery Order diterbitkan.'); nav(`/delivery/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Buat Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card>
          <Tabs value={kind} onChange={(k) => { setKind(k); setComp(null); setRoId('') }} tabs={[{ value: 'Material', label: 'Material' }, { value: 'US Component', label: 'US Component' }]} />
          {kind === 'Material' && <div className="mt-3"><Alert kind="info">DO material tidak mengurangi stok. Material harus sudah dikeluarkan melalui Pick List; keterkaitan DO dengan stok menunggu konfirmasi.</Alert></div>}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {kind === 'Material' && <Field label="Referensi RO (DO ke vendor)" className="sm:col-span-2" hint="Opsional. Pilih RO bila material dikirim ke vendor untuk repair/plating; tujuan, Our Ref, dan item diisi dari RO.">{(id) => <select id={id} className="input" value={roId} onChange={(e) => void pickRo(e.target.value)}><option value="">Tanpa RO</option>{ros.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {r.vendor_name} · {r.status}</option>)}</select>}</Field>}
            {kind === 'US Component' && <Field label="Komponen siap kirim" required className="sm:col-span-2" hint="Hanya komponen yang sudah selesai dan SVC.">{(id) => <AsyncCombobox id={id} value={comp?.id ?? null} label={comp ? `${comp.description} · SN ${comp.sn}` : undefined} search={searchComp} onChange={(o) => pick(o ? cache.get(o.value) ?? null : null)} placeholder="Cari komponen…" emptyHint="Tidak ada komponen SVC yang siap dikirim." />}</Field>}
            <Field label="2. Deliver To" required hint="Baris 1–2 dicetak.">{(id) => <textarea id={id} className="input min-h-20" value={h.deliver_to} onChange={(e) => setH({ ...h, deliver_to: e.target.value })} />}</Field>
            <div className="grid gap-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="3. Your Ref (PO/RO customer)">{(id) => <input id={id} className="input" value={h.your_ref} onChange={(e) => setH({ ...h, your_ref: e.target.value })} />}</Field>
                <Field label="4. Date (PO/RO customer)">{(id) => <input id={id} type="date" className="input" value={h.your_ref_date} onChange={(e) => setH({ ...h, your_ref_date: e.target.value })} />}</Field>
                <Field label="5. Our Ref (JO / Sales Order)">{(id) => <input id={id} className="input" value={h.our_ref} onChange={(e) => setH({ ...h, our_ref: e.target.value })} />}</Field>
                <Field label="6. Date (JO / Sales Order)">{(id) => <input id={id} type="date" className="input" value={h.our_ref_date} onChange={(e) => setH({ ...h, our_ref_date: e.target.value })} />}</Field>
              </div>
            </div>
            <Field label="Received by (nama penerima)">{(id) => <input id={id} className="input" value={h.received_by_name} onChange={(e) => setH({ ...h, received_by_name: e.target.value })} />}</Field>
            <Field label="Catatan internal (tidak dicetak)">{(id) => <input id={id} className="input" value={h.comment} onChange={(e) => setH({ ...h, comment: e.target.value })} />}</Field>
          </div>
        </Card>
        <Card title="Document Shipped">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{DO_DOCS.map((d) => <label key={d} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={!!docs[d]} onChange={(e) => setDocs({ ...docs, [d]: e.target.checked })} />{d}</label>)}</div>
        </Card>
        {kind === 'Material' && <Card title="Item" actions={<Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah</Button>}>
          <div className="space-y-2">{lines.map((l, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <Field label="PN dari Master" className="sm:col-span-6 lg:col-span-4">{(id) => <PnPicker id={id} value={l.pn?.id ?? null} label={l.pn?.pn} onChange={(p) => setL(i, { pn: p })} />}</Field>
              {!l.pn && <><Field label="PN (manual)" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input font-mono" value={l.pnText} onChange={(e) => setL(i, { pnText: e.target.value })} />}</Field>
                <Field label="Description" className="sm:col-span-4 lg:col-span-3">{(id) => <input id={id} className="input" value={l.description} onChange={(e) => setL(i, { description: e.target.value })} />}</Field></>}
              <Field label="S/N" className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
              <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={l.qty} onChange={(e) => setL(i, { qty: Number(e.target.value) })} />}</Field>
              <div className="flex justify-end lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
              <Field label="Remarks" className="sm:col-span-6 lg:col-span-12">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
            </div>))}</div>
        </Card>}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Terbitkan DO</Button></div>
      </PageBody>
    </>
  )
}

function DoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const d = await must<DeliveryOrder>(sb().from('delivery_orders').select('*').eq('id', id).single())
    const items = await must<DoItem[]>(sb().from('do_items').select('*').eq('do_id', id).order('line_no'))
    const ro = d.ro_id ? await must<Pick<RepairOrder, 'id' | 'no'>>(sb().from('repair_orders').select('id, no').eq('id', d.ro_id).single()).catch(() => null) : null
    return { d, items, ro }
  }, [id])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('DO tidak ditemukan.')} retry={reload} /></PageBody>
  const { d, items, ro } = data
  const cols: Column<DoItem>[] = [
    { key: 'desc', header: 'Description', mobile: 'title', cell: (i) => i.description },
    { key: 'pn', header: 'Part Number', cell: (i) => <span className="font-mono">{i.pn}</span> },
    { key: 'sn', header: 'Serial Number', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'rem', header: 'Remarks', cell: (i) => i.remarks || '-' },
  ]
  return (
    <>
      <PageHeader title={`DO ${d.no}`} crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: d.no }]} subtitle={`${d.kind} · ${d.deliver_to.split('\n')[0]}`}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/delivery')}>Daftar</Button><PrintButton kind="do" id={d.id} /></>} />
      <PageBody>
        <Card title="Header (AT-031)">
          <KVGrid><KV k="Date" v={fmtDate(d.do_date)} /><KV k="Deliver to" v={<span className="whitespace-pre-line">{d.deliver_to}</span>} /><KV k="Your ref" v={d.your_ref} /><KV k="Our ref" v={d.our_ref} />
            <KV k="Shipped by" v={d.shipped_by_name} /><KV k="Received by" v={d.received_by_name} /><KV k="Document shipped" v={Object.keys(d.docs_shipped).filter((k) => d.docs_shipped[k]).join(', ') || '-'} />
            {d.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${d.us_component_id}`}>Lihat komponen</Link>} />}
            {d.ro_id && <KV k="Repair Order" v={ro ? (canRead(role, 'ro') ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${ro.id}`}>{ro.no}</Link> : <span className="font-mono">{ro.no}</span>) : 'Terhubung'} />}{d.comment && <KV k="Catatan internal" v={d.comment} />}</KVGrid>
        </Card>
        <Card title="Item" pad={false}><DataTable columns={cols} rows={items} /></Card>
        <PrintFieldsPanel subtitle="Tercetak pada AT-031: tanggal referensi dan nama penerima di bawah tanda tangan. Tanggal & nama pengirim mengikuti DO." canEdit={canDo(role, 'do.create')} onSaved={reload}
          fields={[{ key: 'your_ref_date', label: '4. Date (PO/RO customer)', type: 'date' }, { key: 'our_ref_date', label: '6. Date (JO / Sales Order)', type: 'date' }, { key: 'received_by_name', label: '(16) Received by — nama penerima' }]}
          values={d} save={(v) => ({ fn: 'do_set_print_fields', args: { p_id: d.id, p: v } })} />
        <AttachmentsPanel docType="do" docId={d.id} canUpload={canDo(role, 'do.create')} />
        <AuditTrail docType="do" docId={d.id} />
      </PageBody>
    </>
  )
}

export default function Delivery() {
  return <Routes><Route index element={<DoList />} /><Route path="new" element={<DoForm />} /><Route path=":id" element={<DoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
