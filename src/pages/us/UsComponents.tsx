import { useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, BadgeCheck, ClipboardEdit, FileCheck2, Gauge, Plane, Plus, ShieldCheck, Truck, Wrench } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime, today } from '@/lib/format'
import type { DeliveryOrder, JobOrder, RepairOrder, StageMh, SvcResult, UsComponent, UsStatus } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { Stepper, type Step } from '@/components/ui/anime'
import { AttachmentsPanel, AuditTrail } from '@/components/shared'
import { RelatedPdr } from '@/components/RelatedPdr'
import { MaterialUsage } from './JobOrders'

const STATUSES: UsStatus[] = ['At Store', 'At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage', 'At Vendor', 'Completed', 'Delivered']
// Tahap produksi sesuai kolom PRODUCTION MHRS pada rekap Incoming US.
export const PROD_STAGES = ['Incoming Inspection', 'Disassembly', 'Cleaning', 'Inspection', 'Repair', 'Inspection (after Repair)', 'Assembly', 'Testing', 'Fault Isolation'] as const
const late = (c: UsComponent) => c.status !== 'Delivered' && !!c.target_svc && c.target_svc < today()

function UsList() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth()
  const [status, setStatus] = useState(sp.get('status') ?? ''); const [cm, setCm] = useState(''); const [svc, setSvc] = useState('')
  const t = useServerTable<UsComponent & { job_orders: { jo_no: string } | null }>({ table: 'us_components', select: '*, job_orders(jo_no)', searchCols: ['description', 'pn', 'sn', 'customer_name', 'customer_wo'], eq: { status, civ_mil: cm, svc }, defaultSort: { col: 'received_date', asc: false } })
  const cols: Column<UsComponent & { job_orders: { jo_no: string } | null }>[] = [
    { key: 'desc', header: 'Komponen', mobile: 'title', cell: (c) => <><b>{c.description}</b><span className="block font-mono text-[11.5px] text-ink-500">{c.pn} · SN {c.sn || '-'}</span></> },
    { key: 'date', header: 'Masuk', sortKey: 'received_date', cell: (c) => fmtDate(c.received_date) },
    { key: 'cust', header: 'Customer', cell: (c) => <>{c.customer_name}{c.civ_mil && <span className="ml-1"><Badge>{c.civ_mil}</Badge></span>}</> },
    { key: 'jo', header: 'Job No.', cell: (c) => c.job_orders?.jo_no ?? <Badge tone="amber">Belum ada JO</Badge> },
    { key: 'cap', header: 'Cap', cell: (c) => <Badge>{c.capability}</Badge> },
    { key: 'tgt', header: 'Target SVC', cell: (c) => <span className={late(c) ? 'font-semibold text-signal-500' : ''}>{fmtDate(c.target_svc)}</span> },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (c) => <Badge>{c.status}</Badge> },
    { key: 'svc', header: 'SVC', cell: (c) => <Badge>{c.svc}</Badge> },
  ]
  return (
    <>
      <PageHeader title="US Component Monitoring" crumbs={[{ label: 'US Component' }]} subtitle="Komponen unserviceable milik customer — monitoring tersendiri, tidak menambah stok Inventory Material. Entri terbentuk dari Receiving Notice sumber US."
        actions={canDo(role, 'rn.create') && <Button icon={Plus} onClick={() => nav('/receiving/new?source=US')}>Terima komponen (RN US)</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="Komponen, PN, SN, customer, WO" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUSES} />
            <FilterSelect label="SVC" value={svc} onChange={setSvc} options={['Not Assessed', 'SVC', 'U/S', 'RAI']} />
            <FilterSelect label="Civil/Military" value={cm} onChange={setCm} options={['Civil', 'Military']} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(c) => nav(`/us/${c.id}`)} empty={<EmptyState icon={Plane} title="Belum ada US Component" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

function UsDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const c = await must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single())
    const [jo, ros, dos, rn] = await Promise.all([
      c.jo_id ? must<JobOrder>(sb().from('job_orders').select('*').eq('id', c.jo_id).single()) : null,
      must<RepairOrder[]>(sb().from('repair_orders').select('*').eq('us_component_id', id).order('created_at')),
      must<DeliveryOrder[]>(sb().from('delivery_orders').select('*').eq('us_component_id', id)),
      must<{ no: string }[]>(sb().from('receiving_notices').select('no').eq('id', c.rn_id)),
    ])
    return { c, jo, ros, dos, rnNo: rn[0]?.no ?? null }
  }, [id])
  const [review, setReview] = useState(false); const [prog, setProg] = useState(false); const [svcOpen, setSvcOpen] = useState(false); const [rel, setRel] = useState<'docs' | 'auth' | null>(null)
  const [rv, setRv] = useState({ capability: 'Review', manual_ref: '', scope: '', shop: '', mh_plan: 0, target_svc: '', project_code: '', customer_wo: '' })
  const [pg, setPg] = useState<{ status: UsStatus; mh_actual: number; note: string; stages: Record<string, StageMh> }>({ status: 'WIP', mh_actual: 0, note: '', stages: {} })
  const [sv, setSv] = useState<{ result: SvcResult; note: string; date: string }>({ result: 'SVC', note: '', date: today() })
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Komponen tidak ditemukan.')} retry={reload} /></PageBody>
  const { c, jo, ros, dos, rnNo } = data
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setReview(false); setProg(false); setSvcOpen(false); setRel(null); reload() } catch (e) { toast('error', (e as Error).message) } })
  const active = c.status !== 'Delivered'
  const steps: Step[] = [
    { label: 'Diterima (RN US)', state: 'done', sub: fmtDate(c.received_date) },
    { label: 'Job Order', state: c.jo_id ? 'done' : 'now', sub: jo?.jo_no },
    { label: 'Pengerjaan', state: ['WIP', 'Awaiting Parts', 'Awaiting Stage', 'At Vendor', 'At Workshop'].includes(c.status) ? 'now' : c.status === 'Completed' || c.status === 'Delivered' ? 'done' : 'todo', sub: ['Completed', 'Delivered', 'At Store'].includes(c.status) ? undefined : c.status },
    { label: 'Serviceability', state: c.svc === 'SVC' ? 'done' : c.svc === 'Not Assessed' ? 'todo' : 'blocked', sub: c.svc !== 'Not Assessed' ? c.svc : undefined },
    { label: 'Verifikasi dokumen release', state: c.release_docs_at ? 'done' : c.svc === 'SVC' ? 'now' : 'todo' },
    { label: 'Otorisasi release', state: c.release_auth_at ? 'done' : c.release_docs_at ? 'now' : 'todo' },
    { label: 'Delivery (AT-031)', state: c.status === 'Delivered' ? 'done' : c.release_auth_at ? 'now' : 'todo', sub: dos[0]?.no },
  ]
  const openReview = () => { setRv({ capability: c.capability, manual_ref: c.manual_ref, scope: c.scope, shop: c.shop, mh_plan: c.mh_plan, target_svc: c.target_svc ?? '', project_code: c.project_code, customer_wo: c.customer_wo }); setReview(true) }
  const openProg = () => { setPg({ status: ['At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage'].includes(c.status) ? c.status : 'WIP', mh_actual: c.mh_actual, note: '', stages: { ...c.production_stages } }); setProg(true) }
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{c.description}<StatusBadge value={c.status} /></span>} crumbs={[{ label: 'US Component', to: '/us' }, { label: `${c.pn} / ${c.sn || '-'}` }]} subtitle={`${c.customer_name} · ${c.civ_mil}`}
        actions={<>
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/us')}>Daftar</Button>
          {active && canDo(role, 'us.review') && <Button v="secondary" icon={ClipboardEdit} onClick={openReview}>Review / scope</Button>}
          {active && !c.jo_id && canDo(role, 'jo.create') && <Button icon={Wrench} onClick={() => nav(`/jo/new?us=${c.id}`)}>Terbitkan JO</Button>}
          {active && canDo(role, 'us.progress') && !['Completed', 'At Vendor'].includes(c.status) && <Button v="secondary" icon={Gauge} onClick={openProg}>Update progress</Button>}
          {active && c.jo_id && canDo(role, 'ro.create') && !['Completed', 'At Vendor'].includes(c.status) && <Button v="secondary" onClick={() => nav(`/purchasing/ro/new?us=${c.id}`)}>Buat RO (sub-contract)</Button>}
          {active && c.jo_id && canDo(role, 'us.svc') && !['At Vendor', 'At Store'].includes(c.status) && <Button icon={BadgeCheck} onClick={() => { setSv({ result: 'SVC', note: '', date: today() }); setSvcOpen(true) }}>Penilaian SVC</Button>}
          {c.svc === 'SVC' && c.status === 'Completed' && !c.release_docs_at && canDo(role, 'us.release.docs') && <Button icon={FileCheck2} onClick={() => setRel('docs')}>Verifikasi dokumen release</Button>}
          {c.svc === 'SVC' && c.release_docs_at && !c.release_auth_at && canDo(role, 'us.release.auth') && <Button icon={ShieldCheck} onClick={() => setRel('auth')}>Otorisasi release</Button>}
          {c.release_auth_at && c.status === 'Completed' && canDo(role, 'do.create') && <Button v="success" icon={Truck} onClick={() => nav(`/delivery/new?us=${c.id}`)}>Buat Delivery Order</Button>}
        </>} />
      <PageBody>
        <Card><Stepper steps={steps} /></Card>
        {late(c) && <Alert kind="warn" title="Target SVC terlampaui">Target {fmtDate(c.target_svc)}. Periksa kekurangan material atau tahapan.</Alert>}
        {c.svc === 'SVC' && !c.release_auth_at && <Alert kind="info" title="SVC belum berarti boleh dikirim">Delivery hanya setelah dokumen release diverifikasi Engineering dan release diotorisasi Maintenance Manager. Pejabat & dokumen release final menunggu konfirmasi.</Alert>}
        {(c.svc === 'U/S' || c.svc === 'RAI') && <Alert kind="warn" title={`Hasil ${c.svc}`}>{c.svc_note} — alur tindak lanjut U/S/RAI (mis. pengembalian ke customer) menunggu konfirmasi.</Alert>}
        <Card title="Data komponen">
          <KVGrid>
            <KV k="RN" v={rnNo ? <Link className="font-mono text-brand-600 hover:underline" to={`/receiving/${c.rn_id}`}>{rnNo}</Link> : '-'} /><KV k="Customer" v={c.customer_name} /><KV k="Civil/Military" v={c.civ_mil ? <Badge>{c.civ_mil}</Badge> : '-'} />
            <KV k="Part Number" v={c.pn} mono /><KV k="Serial Number" v={c.sn} mono /><KV k="Manufacture" v={c.manufacturer} /><KV k="Reason customer" v={c.reason} />
            <KV k="Doc. attached" v={c.docs_attached.join(', ')} /><KV k="Manual book" v={c.manual_ref} /><KV k="Cap / No Cap" v={<Badge>{c.capability}</Badge>} /><KV k="Shop" v={`${c.shop || '-'} (${c.shop_line})`} />
            <KV k="Scope" v={c.scope} /><KV k="Job No." v={jo ? <Link className="text-brand-600 hover:underline" to={`/jo/${jo.id}`}>{jo.jo_no}</Link> : '-'} /><KV k="WO customer" v={c.customer_wo} /><KV k="Kode project" v={c.project_code} />
            <KV k="Target SVC" v={fmtDate(c.target_svc)} /><KV k="Man hours plan / act" v={`${c.mh_plan} / ${c.mh_actual}`} /><KV k="Date (SVC)" v={fmtDate(c.svc_date)} /><KV k="Stage" v={c.stage_note} />
            <KV k="Release docs" v={c.release_docs_at ? fmtDateTime(c.release_docs_at) : '-'} /><KV k="Release authorized" v={c.release_auth_at ? fmtDateTime(c.release_auth_at) : '-'} />
          </KVGrid>
        </Card>
        {Object.keys(c.production_stages).length > 0 && <Card title="Production man-hours per tahap" pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-[13px]"><thead className="bg-ink-50 text-[11px] uppercase text-ink-500"><tr><th className="px-4 py-2 text-left">Tahap</th><th className="px-4 py-2 text-right">Plan</th><th className="px-4 py-2 text-right">Actual</th></tr></thead>
            <tbody className="divide-y divide-ink-100">{PROD_STAGES.filter((s) => c.production_stages[s]).map((s) => <tr key={s}><td className="px-4 py-2">{s}</td><td className="px-4 py-2 text-right">{c.production_stages[s].plan ?? '-'}</td><td className="px-4 py-2 text-right">{c.production_stages[s].actual ?? '-'}</td></tr>)}</tbody></table></div>
        </Card>}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Repair Order" pad={false}>{ros.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Tidak ada.</p> : <ul className="divide-y divide-ink-100">{ros.map((r) => <li key={r.id}><Link to={`/purchasing/ro/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-mono text-[13px]">{r.no}</span><span className="text-xs text-ink-500">{r.vendor_name}</span><Badge className="ml-auto">{r.status}</Badge></Link></li>)}</ul>}</Card>
          <Card title="Delivery Order" pad={false}>{dos.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum dikirim.</p> : <ul className="divide-y divide-ink-100">{dos.map((d) => <li key={d.id}><Link to={`/delivery/${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-mono text-[13px]">{d.no}</span><span className="ml-auto text-xs text-ink-500">{fmtDate(d.do_date)}</span></Link></li>)}</ul>}</Card>
        </div>
        {c.jo_id && <MaterialUsage joId={c.jo_id} />}
        <RelatedPdr by="us" id={c.id} />
        <AttachmentsPanel docType="us" docId={c.id} canUpload={canDo(role, 'us.review') || canDo(role, 'us.progress') || canDo(role, 'rn.create')} />
        <AuditTrail docType="us" docId={c.id} />
      </PageBody>

      <Modal open={review} onClose={() => setReview(false)} size="lg" title="Review komponen (PPIC & Engineering)"
        footer={<><Button v="secondary" onClick={() => setReview(false)}>Batal</Button><Button busy={act.busy} onClick={() => void run(() => rpc('us_review', { p_id: c.id, p: { ...rv, target_svc: rv.target_svc || null } }), 'Review disimpan.')}>Simpan</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cap / No Cap">{(fid) => <select id={fid} className="input" value={rv.capability} onChange={(e) => setRv({ ...rv, capability: e.target.value })}><option>Review</option><option>Capable</option><option>No Cap</option></select>}</Field>
          <Field label="Manual book">{(fid) => <input id={fid} className="input" value={rv.manual_ref} onChange={(e) => setRv({ ...rv, manual_ref: e.target.value })} placeholder="CMM 32-40-08, Rev. 15" />}</Field>
          <Field label="Shop">{(fid) => <input id={fid} className="input" value={rv.shop} onChange={(e) => setRv({ ...rv, shop: e.target.value })} placeholder="Brake" />}</Field>
          <Field label="Scope">{(fid) => <input id={fid} className="input" value={rv.scope} onChange={(e) => setRv({ ...rv, scope: e.target.value })} placeholder="Repair / Overhaul / Test" />}</Field>
          <Field label="Man hours plan">{(fid) => <input id={fid} type="number" min={0} step="0.5" className="input" value={rv.mh_plan} onChange={(e) => setRv({ ...rv, mh_plan: Number(e.target.value) })} />}</Field>
          <Field label="Target SVC">{(fid) => <input id={fid} type="date" className="input" value={rv.target_svc} onChange={(e) => setRv({ ...rv, target_svc: e.target.value })} />}</Field>
          <Field label="Kode project">{(fid) => <input id={fid} className="input" value={rv.project_code} onChange={(e) => setRv({ ...rv, project_code: e.target.value })} />}</Field>
          <Field label="WO customer">{(fid) => <input id={fid} className="input" value={rv.customer_wo} onChange={(e) => setRv({ ...rv, customer_wo: e.target.value })} />}</Field>
        </div>
      </Modal>
      <Modal open={prog} onClose={() => setProg(false)} size="lg" title="Update progress pengerjaan"
        footer={<><Button v="secondary" onClick={() => setProg(false)}>Batal</Button><Button busy={act.busy} onClick={() => void run(() => rpc('us_update_progress', { p_id: c.id, p_status: pg.status, p_mh_actual: pg.mh_actual, p_stages: pg.stages, p_note: pg.note }), 'Progress diperbarui.')}>Simpan</Button></>}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Status">{(fid) => <select id={fid} className="input" value={pg.status} onChange={(e) => setPg({ ...pg, status: e.target.value as UsStatus })}>{(['At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage'] as UsStatus[]).map((s) => <option key={s}>{s}</option>)}</select>}</Field>
            <Field label="Man hours actual (total)">{(fid) => <input id={fid} type="number" min={0} step="0.5" className="input" value={pg.mh_actual} onChange={(e) => setPg({ ...pg, mh_actual: Number(e.target.value) })} />}</Field>
            <Field label="Catatan stage">{(fid) => <input id={fid} className="input" value={pg.note} onChange={(e) => setPg({ ...pg, note: e.target.value })} />}</Field>
          </div>
          <p className="text-xs font-semibold text-ink-700">Man-hours per tahap (opsional)</p>
          <div className="grid gap-2 sm:grid-cols-3">{PROD_STAGES.map((s) => (
            <div key={s} className="rounded-lg border border-ink-200 p-2"><p className="mb-1 text-[12px] font-medium">{s}</p><div className="grid grid-cols-2 gap-1">
              <input type="number" min={0} step="0.5" className="input" placeholder="Plan" value={pg.stages[s]?.plan ?? ''} onChange={(e) => setPg({ ...pg, stages: { ...pg.stages, [s]: { ...pg.stages[s], plan: e.target.value === '' ? undefined : Number(e.target.value) } } })} aria-label={`${s} plan`} />
              <input type="number" min={0} step="0.5" className="input" placeholder="Act" value={pg.stages[s]?.actual ?? ''} onChange={(e) => setPg({ ...pg, stages: { ...pg.stages, [s]: { ...pg.stages[s], actual: e.target.value === '' ? undefined : Number(e.target.value) } } })} aria-label={`${s} actual`} />
            </div></div>))}</div>
        </div>
      </Modal>
      <Modal open={svcOpen} onClose={() => setSvcOpen(false)} title="Penilaian serviceability"
        footer={<><Button v="secondary" onClick={() => setSvcOpen(false)}>Batal</Button><Button busy={act.busy} disabled={sv.result !== 'SVC' && !sv.note.trim()} onClick={() => void run(() => rpc('us_set_svc', { p_id: c.id, p_result: sv.result, p_note: sv.note, p_svc_date: sv.date }), `Hasil ${sv.result} dicatat.`)}>Simpan</Button></>}>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">{(['SVC', 'U/S', 'RAI'] as SvcResult[]).map((r) => <button key={r} onClick={() => setSv({ ...sv, result: r })} className={`min-h-12 rounded-xl border-2 font-display font-bold transition ${sv.result === r ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-ink-200 text-ink-600 hover:border-ink-300'}`}>{r}</button>)}</div>
          <Field label="Date (SVC)">{(fid) => <input id={fid} type="date" className="input" value={sv.date} onChange={(e) => setSv({ ...sv, date: e.target.value })} />}</Field>
          <Field label="Catatan" required={sv.result !== 'SVC'}>{(fid) => <textarea id={fid} className="input min-h-20" value={sv.note} onChange={(e) => setSv({ ...sv, note: e.target.value })} />}</Field>
          <Alert kind="info">Penilaian ulang mereset verifikasi dokumen release dan otorisasi release.</Alert>
        </div>
      </Modal>
      <ConfirmDialog open={!!rel} title={rel === 'docs' ? 'Verifikasi dokumen release' : 'Otorisasi release'} tone="success" busy={act.busy} note={{ label: 'Catatan (mis. nomor dokumen release)' }} onClose={() => setRel(null)}
        onConfirm={(note) => void run(() => rpc(rel === 'docs' ? 'us_verify_release_docs' : 'us_authorize_release', { p_id: c.id, p_note: note }), rel === 'docs' ? 'Dokumen release diverifikasi.' : 'Release diotorisasi; komponen siap Delivery Order.')}>
        <p>{rel === 'docs' ? 'Konfirmasi bahwa dokumen release komponen SVC telah lengkap dan diperiksa.' : 'Otorisasi pengiriman komponen kepada customer.'}</p>
      </ConfirmDialog>
    </>
  )
}

export default function UsComponents() {
  return <Routes><Route index element={<UsList />} /><Route path=":id" element={<UsDetail />} /></Routes>
}
