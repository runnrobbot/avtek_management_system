import { useEffect, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Lock, Plus, Send, Undo2, Wrench } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead, ROLE_LABEL } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty, today } from '@/lib/format'
import { JO_TYPES } from '@/lib/types'
import type { Customer, JobOrder, JoType, MaterialTicket, PickList, PickListItem, Quotation, QuotationForward, ReceivingNotice, UsComponent } from '@/lib/types'

const joTypeLabel = (t: JoType | null) => JO_TYPES.find((x) => x.value === t)?.label ?? '-'
type RnRef = Pick<ReceivingNotice, 'id' | 'no' | 'rn_date' | 'supplier' | 'customer_id'>
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Skeleton, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, CustomerPicker, DocNo } from '@/components/shared'
import { ProductionProgress } from '@/components/ProductionProgress'
import { RelatedPdr } from '@/components/RelatedPdr'
import { PrintButton } from '@/print/PrintPreview'

/** Pemakaian material per JO: issued − return terverifikasi, dari Pick List yang merujuk JO. */
export function MaterialUsage({ joId }: { joId: string }) {
  const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const mts = await must<Pick<MaterialTicket, 'id' | 'no' | 'stage'>[]>(sb().from('material_tickets').select('id, no, stage').eq('jo_id', joId))
    if (!canRead(role, 'pl')) return { mts, rows: [] as { pn: string; description: string; uom: string; issued: number; returned: number; pending: number }[] }
    const pls = await must<PickList[]>(sb().from('pick_lists').select('*').eq('jo_id', joId))
    const items = pls.length ? await must<PickListItem[]>(sb().from('pick_list_items').select('*').in('pick_list_id', pls.map((p) => p.id))) : []
    const m = new Map<string, { pn: string; description: string; uom: string; issued: number; returned: number; pending: number }>()
    items.forEach((i) => {
      const p = pls.find((x) => x.id === i.pick_list_id)!; const r = m.get(i.part_number_id) ?? { pn: i.pn, description: i.description, uom: i.uom, issued: 0, returned: 0, pending: 0 }
      if (p.kind === 'ISSUE') r.issued += i.qty; else if (p.status === 'Verified') r.returned += i.qty; else r.pending += i.qty
      m.set(i.part_number_id, r)
    })
    return { mts, rows: [...m.entries()].map(([id, v]) => ({ id, ...v })) }
  }, [joId, role])
  return (
    <Card title="Material usage by JO" subtitle="Net = issued − return terverifikasi. Return yang belum diverifikasi ditampilkan terpisah." pad={false}>
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : <>
        {data!.mts.length > 0 && <p className="border-b border-ink-100 px-4 py-2 text-[12.5px]">MT: {data!.mts.map((m) => <Link key={m.id} to={`/mt/${m.id}`} className="mr-3 font-mono text-brand-600 hover:underline">{m.no}</Link>)}</p>}
        {!canRead(role, 'pl') ? <p className="p-4 text-[13px] text-ink-500">Rincian Pick List tidak tersedia untuk role Anda.</p> :
          <DataTable columns={[
            { key: 'pn', header: 'PN', mobile: 'title', cell: (r) => <><span className="font-mono">{r.pn}</span><span className="block text-xs text-ink-500">{r.description}</span></> },
            { key: 'i', header: 'Issued', align: 'right', cell: (r) => fmtQty(r.issued) },
            { key: 'r', header: 'Returned (verified)', align: 'right', cell: (r) => fmtQty(r.returned) },
            { key: 'p', header: 'Return pending', align: 'right', cell: (r) => fmtQty(r.pending) },
            { key: 'n', header: 'Net usage', align: 'right', cell: (r) => <b>{fmtQty(r.issued - r.returned)} {r.uom}</b> },
          ]} rows={data!.rows.map((r) => ({ ...r, id: r.pn }))} empty={<p className="p-4 text-[13px] text-ink-500">Belum ada material dikeluarkan untuk JO ini.</p>} />}
      </>}
    </Card>
  )
}

function JoList() {
  const nav = useNavigate(); const { role } = useAuth(); const [status, setStatus] = useState('')
  const t = useServerTable<JobOrder>({ table: 'job_orders', searchCols: ['jo_no', 'customer_name', 'part_description', 'pn', 'sn'], eq: { status }, defaultSort: { col: 'created_at', asc: false } })
  const fwd = useAsync(() => canDo(role, 'jo.create') ? must<(QuotationForward & { quotations: Pick<Quotation, 'no' | 'subject' | 'customer_snapshot'> | null })[]>(sb().from('quotation_forwards').select('*, quotations(no, subject, customer_snapshot)').eq('status', 'Pending').eq('target_role', role!)) : Promise.resolve([]), [role])
  const cols: Column<JobOrder>[] = [
    { key: 'no', header: 'JO No.', sortKey: 'jo_no', mobile: 'title', cell: (j) => <><DocNo>{j.jo_no}</DocNo>{j.jo_type && <span className="block text-[11.5px] text-ink-500">{joTypeLabel(j.jo_type)}</span>}</> },
    { key: 'date', header: 'Date', sortKey: 'jo_date', cell: (j) => fmtDate(j.jo_date) },
    { key: 'cust', header: 'Customer', cell: (j) => j.customer_name },
    { key: 'part', header: 'Part', cell: (j) => <>{j.part_description}<span className="block font-mono text-[11.5px] text-ink-500">{j.pn} {j.sn && `· SN ${j.sn}`}</span></> },
    { key: 'shop', header: 'Jalur', cell: (j) => j.shop },
    { key: 'ecd', header: 'ECD', sortKey: 'ecd', cell: (j) => fmtDate(j.ecd) },
    { key: 'st', header: 'Status', cell: (j) => <Badge>{j.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Job Order (AT-009)" crumbs={[{ label: 'US Component' }, { label: 'Job Order' }]} subtitle="Diterbitkan PPIC Bizhub / Hangar, dengan atau tanpa RQ. Material yang dipakai ditelusuri ke JO melalui MT dan Pick List."
        actions={canDo(role, 'jo.create') && <Button icon={Plus} onClick={() => nav('/jo/new')}>Terbitkan JO</Button>} />
      <PageBody>
        {fwd.data && fwd.data.length > 0 && <Card title={`RQ diteruskan ke ${role ? ROLE_LABEL[role] : ''} (${fwd.data.length})`} pad={false}>
          <ul className="divide-y divide-ink-100">{fwd.data.map((f) => <li key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5"><DocNo>{f.quotations?.no ?? '-'}</DocNo><span className="text-[13px]">{f.quotations?.customer_snapshot.name} · {f.quotations?.subject}</span><span className="text-xs text-ink-500">{fmtDateTime(f.forwarded_at)}</span>
            <Button size="sm" className="ml-auto" onClick={() => nav(`/jo/new?quotation=${f.quotation_id}`)}>Terbitkan JO</Button></li>)}</ul>
        </Card>}
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="JO No., customer, part, PN, SN" /><FilterSelect label="Status" value={status} onChange={setStatus} options={['Open', 'Closed']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(j) => nav(`/jo/${j.id}`)} empty={<EmptyState icon={Wrench} title="Belum ada Job Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

function JoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction(); const { role } = useAuth()
  const fwd = useAsync(() => must<(QuotationForward & { quotations: Quotation | null })[]>(sb().from('quotation_forwards').select('*, quotations(*)').eq('status', 'Pending').eq('target_role', role!)), [role])
  // JO boleh diterbitkan sebelum approval customer (dikonfirmasi MM): semua RQ aktif dapat dipilih.
  const rqs = useAsync(() => must<Quotation[]>(sb().from('quotations').select('*').eq('type', 'RQ').not('status', 'in', '(Rejected,Cancelled)').order('created_at', { ascending: false }).limit(200)), [])
  const comps = useAsync(() => must<UsComponent[]>(sb().from('us_components').select('*').is('jo_id', null).neq('status', 'Delivered').order('received_date', { ascending: false }).limit(200)), [])
  // RN US = penerimaan barang/pesawat customer; JO Hangar wajib merujuk RN saat pesawat masuk hangar.
  const rns = useAsync(() => must<RnRef[]>(sb().from('receiving_notices').select('id, no, rn_date, supplier, customer_id').eq('source', 'US').order('rn_date', { ascending: false }).limit(200)), [])
  const [rnId, setRnId] = useState('')
  const [qid, setQid] = useState(sp.get('quotation') ?? ''); const [cid, setCid] = useState(sp.get('us') ?? '')
  const [cust, setCust] = useState<{ id: string; name: string } | null>(null)
  const [part, setPart] = useState({ part_description: '', pn: '', sn: '' })
  const [f, setF] = useState({ jo_type: '' as JoType | '', jo_date: today(), ecd: '', main_work: '', additional_work: '', cust_ro: '', amendment: '', qty_text: '', wo: '' })
  const [err, setErr] = useState<string | null>(null)
  const q = rqs.data?.find((x) => x.id === qid) ?? fwd.data?.find((x) => x.quotation_id === qid)?.quotations ?? null
  const comp = comps.data?.find((c) => c.id === cid) ?? null
  const rnRef = comp ? rns.data?.find((r) => r.id === comp.rn_id) ?? null : rns.data?.find((r) => r.id === rnId) ?? null
  // RN wajib untuk semua JO (dikonfirmasi), kecuali JO Internal dari PPIC Workshop.
  const rnRequired = role === 'ppic_hangar' || f.jo_type !== 'INT'
  useEffect(() => { if (comp && !f.main_work) setF((x) => ({ ...x, main_work: comp.scope })) }, [comp, f.main_work])
  const submit = () => act.run(async () => {
    setErr(null)
    if (!f.jo_type) return setErr('Pilih jenis JO terlebih dahulu.')
    if (rnRequired && !comp && !rnId) return setErr(role === 'ppic_hangar' ? 'JO Hangar wajib merujuk RN saat pesawat/komponen masuk hangar.' : 'JO wajib merujuk RN saat komponen customer diterima (RN US). Hanya JO Internal yang boleh tanpa RN.')
    if (!q && !comp && !cust && !rnRef?.customer_id) return setErr('Tanpa RQ dan tanpa US Component, customer wajib dipilih.')
    if (!f.ecd || !f.main_work.trim()) return setErr('ECD dan Main work wajib diisi.')
    try {
      const id = await rpc<string>('jo_create', { p: { ...f, ...(comp ? {} : part), quotation_id: q?.id ?? null, us_component_id: comp?.id ?? null, rn_id: comp ? null : rnId || null, customer_id: !q && !comp ? cust?.id ?? null : null } })
      toast('success', 'JO diterbitkan dengan nomor otomatis.'); nav(`/jo/${id}`)
    }
    catch (e) { setErr((e as Error).message) }
  })
  const [ret, setRet] = useState(false)
  const pendingFwd = fwd.data?.find((x) => x.quotation_id === qid)
  return (
    <>
      <PageHeader title="Terbitkan Job Order (AT-009)" crumbs={[{ label: 'US Component' }, { label: 'Job Order', to: '/jo' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        {!canDo(role, 'jo.create') && <Alert kind="warn">JO diterbitkan oleh PPIC Workshop / PPIC Hangar.</Alert>}
        <Card title="Referensi">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="RQ (Repair Quotation)" hint="Opsional. Produksi dapat berjalan tanpa RQ. Tanda ★ = diteruskan Sales ke jalur Anda.">{(id) => <select id={id} className="input" value={qid} onChange={(e) => setQid(e.target.value)}><option value="">Tanpa RQ</option>
              {rqs.data?.map((r) => <option key={r.id} value={r.id}>{fwd.data?.some((x) => x.quotation_id === r.id) ? '★ ' : ''}{r.no} · {r.customer_snapshot.name} · {r.status}</option>)}</select>}</Field>
            <Field label="US Component" hint="Opsional (mis. JO inspeksi Hangar tanpa komponen).">{(id) => <select id={id} className="input" value={cid} onChange={(e) => setCid(e.target.value)}><option value="">Tanpa komponen</option>{comps.data?.map((c) => <option key={c.id} value={c.id}>{c.description} · SN {c.sn || '-'} ({c.customer_name})</option>)}</select>}</Field>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {comp ? <Field label="RN (Receiving Notice)" hint="Diambil dari RN penerimaan komponen.">{(id) => <input id={id} className="input font-mono" readOnly value={rnRef?.no ?? (comp.rn_id ? 'Terhubung' : '-')} />}</Field>
              : <Field label="RN (Receiving Notice)" required={rnRequired} hint={rnRequired ? (role === 'ppic_hangar' ? 'Wajib: RN yang dibuat Store saat pesawat/komponen masuk hangar.' : 'Wajib: RN US saat komponen customer diterima. JO Internal boleh tanpa RN.') : 'Opsional untuk JO Internal.'}>{(id) => <select id={id} className="input" value={rnId} onChange={(e) => setRnId(e.target.value)}><option value="">{rnRequired ? 'Pilih RN…' : 'Tanpa RN'}</option>{rns.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {fmtDate(r.rn_date)} · {r.supplier}</option>)}</select>}</Field>}
          </div>
          {!q && !comp && <div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Customer" required={!rnRef?.customer_id} hint={rnRef?.customer_id ? 'Kosongkan untuk memakai customer dari RN.' : 'Tanpa RQ dan tanpa US Component: pilih customer dari Master Customer.'}>{(id) => <CustomerPicker id={id} value={cust?.id ?? null} label={cust?.name} onChange={(c: Customer | null) => setCust(c ? { id: c.id, name: c.name } : null)} />}</Field></div>}
          {pendingFwd?.note && <p className="mt-3 text-[13px] text-ink-600">Catatan Sales: {pendingFwd.note}</p>}
          {q && comp && q.customer_id !== comp.customer_id && <div className="mt-3"><Alert kind="warn" title="Customer berbeda">Customer RQ ({q.customer_snapshot.name}) berbeda dengan pemilik komponen ({comp.customer_name}). Pastikan referensi benar.</Alert></div>}
          {q && pendingFwd && <div className="mt-3"><Button size="sm" v="ghost" icon={Undo2} onClick={() => setRet(true)}>Kembalikan RQ ke Sales (input ulang)</Button></div>}
        </Card>
        <Card title="Data JO">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="1. Jenis JO" required hint={f.jo_type ? `Nomor otomatis: JO.${f.jo_type}.0001/DD/MM/YY` : 'Nomor JO dibuat otomatis sesuai jenis.'}>{(id) => <select id={id} className="input" value={f.jo_type} onChange={(e) => setF({ ...f, jo_type: e.target.value as JoType })}><option value="">Pilih jenis…</option>{JO_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>}</Field>
            <Field label="Date">{(id) => <input id={id} type="date" className="input" value={f.jo_date} onChange={(e) => setF({ ...f, jo_date: e.target.value })} />}</Field>
            <Field label="2. ECD" required>{(id) => <input id={id} type="date" className="input" value={f.ecd} onChange={(e) => setF({ ...f, ecd: e.target.value })} />}</Field>
            <Field label="Qty">{(id) => <input id={id} className="input" value={f.qty_text} onChange={(e) => setF({ ...f, qty_text: e.target.value })} placeholder={comp ? '1 EA' : 'otomatis dari RQ'} />}</Field>
            <Field label="Customer RO/WO">{(id) => <input id={id} className="input" value={f.cust_ro} onChange={(e) => setF({ ...f, cust_ro: e.target.value })} placeholder={comp?.customer_wo || q?.reference || ''} />}</Field>
            <Field label="Amendment">{(id) => <input id={id} className="input" value={f.amendment} onChange={(e) => setF({ ...f, amendment: e.target.value })} placeholder="NIL" />}</Field>
            {!comp && <>
              <Field label="Part / pesawat" className="sm:col-span-2">{(id) => <input id={id} className="input" value={part.part_description} onChange={(e) => setPart({ ...part, part_description: e.target.value })} placeholder={q ? 'otomatis dari item RQ' : 'mis. Brake Assy / CN-235'} />}</Field>
              <Field label="P/N">{(id) => <input id={id} className="input font-mono" value={part.pn} onChange={(e) => setPart({ ...part, pn: e.target.value })} placeholder={q ? 'otomatis dari item RQ' : ''} />}</Field>
              <Field label="S/N / Reg.">{(id) => <input id={id} className="input font-mono" value={part.sn} onChange={(e) => setPart({ ...part, sn: e.target.value })} />}</Field>
            </>}
            <Field label="W.O">{(id) => <input id={id} className="input" value={f.wo} onChange={(e) => setF({ ...f, wo: e.target.value })} />}</Field>
            <Field label="Main work" required className="sm:col-span-2 lg:col-span-4">{(id) => <textarea id={id} className="input min-h-20" value={f.main_work} onChange={(e) => setF({ ...f, main_work: e.target.value })} />}</Field>
            <Field label="Additional request" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={f.additional_work} onChange={(e) => setF({ ...f, additional_work: e.target.value })} placeholder="NIL" />}</Field>
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} disabled={!canDo(role, 'jo.create')} onClick={() => void submit()}>Terbitkan JO</Button></div>
      </PageBody>
      <ConfirmDialog open={ret} title="Kembalikan RQ ke Sales" tone="danger" busy={act.busy} note={{ label: 'Alasan / data yang perlu diperbaiki', required: true }} onClose={() => setRet(false)}
        onConfirm={(note) => pendingFwd && void act.run(async () => { try { await rpc('forward_return', { p_forward_id: pendingFwd.id, p_note: note }); toast('success', 'RQ dikembalikan ke Sales.'); nav('/jo') } catch (e) { toast('error', (e as Error).message) } })} />
    </>
  )
}

function JoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const j = await must<JobOrder>(sb().from('job_orders').select('*').eq('id', id).single())
    const q = j.quotation_id && canRead(role, 'quotation') ? await must<Quotation>(sb().from('quotations').select('*').eq('id', j.quotation_id).single()) : null
    const rn = j.rn_id ? await must<Pick<ReceivingNotice, 'id' | 'no'>>(sb().from('receiving_notices').select('id, no').eq('id', j.rn_id).single()).catch(() => null) : null
    return { j, q, rn }
  }, [id, role])
  const [close, setClose] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('JO tidak ditemukan.')} retry={reload} /></PageBody>
  const { j, q, rn } = data
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">JO {j.jo_no}<StatusBadge value={j.status} /></span>} crumbs={[{ label: 'US Component' }, { label: 'Job Order', to: '/jo' }, { label: j.jo_no }]} subtitle={`${j.customer_name} · ${j.part_description}`}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/jo')}>Daftar</Button><PrintButton kind="jo" id={j.id} />
          {canDo(role, 'mt.create') && j.status === 'Open' && <Button v="secondary" onClick={() => nav('/mt/new')}>Buat MT</Button>}
          {canDo(role, 'jo.create') && j.status === 'Open' && <Button v="ghost" icon={Lock} onClick={() => setClose(true)}>Tutup JO</Button>}</>} />
      <PageBody>
        <Card title="AT-009">
          <KVGrid>
            <KV k="1. JO No." v={j.jo_no} mono /><KV k="Jenis JO" v={joTypeLabel(j.jo_type)} /><KV k="2. ECD" v={fmtDate(j.ecd)} /><KV k="3. Customer" v={j.customer_name} /><KV k="4. S/N" v={j.sn} /><KV k="Qty" v={j.qty_text} />
            <KV k="Customer RO/WO" v={j.cust_ro} /><KV k="Amendment" v={j.amendment} /><KV k="Part" v={j.part_description} /><KV k="P/N" v={j.pn} mono />
            <KV k="Main work" v={j.main_work} /><KV k="Additional request" v={j.additional_work} /><KV k="Date" v={fmtDate(j.jo_date)} />
            <KV k="Jalur" v={j.shop} /><KV k="W.O" v={j.wo} />
            <KV k="RQ" v={q ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${q.id}`}>{q.no}</Link> : j.quotation_id ? 'Terhubung' : 'Tanpa RQ'} />
            <KV k="RN" v={rn ? (canRead(role, 'rn') ? <Link className="font-mono text-brand-600 hover:underline" to={`/receiving/${rn.id}`}>{rn.no}</Link> : <span className="font-mono">{rn.no}</span>) : '-'} />
            {j.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${j.us_component_id}`}>Lihat komponen</Link>} />}
          </KVGrid>
        </Card>
        <ProductionProgress kind="jo" id={j.id} />
        <MaterialUsage joId={j.id} />
        <RelatedPdr by="jo" id={j.id} />
        <AttachmentsPanel docType="jo" docId={j.id} canUpload={canDo(role, 'jo.create')} />
        <AuditTrail docType="jo" docId={j.id} />
      </PageBody>
      <ConfirmDialog open={close} title="Tutup Job Order" busy={act.busy} note={{ label: 'Catatan' }} onClose={() => setClose(false)}
        onConfirm={(note) => void act.run(async () => { try { await rpc('jo_close', { p_id: j.id, p_note: note }); toast('success', 'JO ditutup.'); setClose(false); reload() } catch (e) { toast('error', (e as Error).message) } })}>
        <p>JO tidak dapat ditutup bila masih ada MT aktif atau komponen yang belum selesai.</p>
      </ConfirmDialog>
    </>
  )
}

export default function JobOrders() {
  return <Routes><Route index element={<JoList />} /><Route path="new" element={<JoForm />} /><Route path=":id" element={<JoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
