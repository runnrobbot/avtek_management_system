import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Factory } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canRead, type READ } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { Badge, Card, ErrorState, Skeleton } from '@/components/ui/primitives'
import { Stepper, type Step } from '@/components/ui/anime'

/* Hasil RPC production_progress (tanpa harga). */
interface MtRow { id: string; no: string; mt_date: string; stage: string; priority: string; source: string; items: number; qty_request: number; qty_issued: number }
interface PlRow { id: string; no: string; pl_date: string; kind: 'ISSUE' | 'RETURN'; status: string; items: number }
interface PoRow { id: string; no: string; po_date: string; status: string; vendor_name: string; imp_awb: string; imp_ship_date: string | null; qty: number; qty_received: number }
interface RoRow { id: string; no: string; ro_date: string; status: string; vendor_name: string; exp_awb: string; imp_awb: string; qty: number; qty_received: number }
interface MatBlock { mts: MtRow[]; pick_lists: PlRow[]; pos: PoRow[] }
export interface JoBlock extends MatBlock {
  jo: { id: string; jo_no: string; jo_date: string; ecd: string | null; status: string; shop: string; customer_name: string; part_description: string; pn: string; sn: string; main_work: string; quotation_id: string | null; quotation_no: string | null }
  us: { id: string; status: string; svc: string; mh_plan: number; mh_actual: number; stage_note: string; target_svc: string | null; description: string; sn: string } | null
  ros: RoRow[]; pdrs: { id: string; no: string; pdr_date: string; status: string; part_name: string; pn: string }[]; dos: { id: string; no: string; do_date: string; deliver_to: string }[]
}
interface Progress { jobs: JoBlock[]; direct: MatBlock | null }

const OPEN_DOC = ['Issued', 'Partially Received']
const isLate = (j: JoBlock['jo'], us: JoBlock['us']) => j.status === 'Open' && !!j.ecd && j.ecd < new Date().toISOString().slice(0, 10) && us?.status !== 'Delivered'

/** Tahapan produksi satu JO: JO → material → pengerjaan → selesai → dikirim. */
export function joSteps(b: JoBlock): Step[] {
  const mtOpen = b.mts.filter((m) => !['Closed', 'Cancelled', 'Rejected'].includes(m.stage))
  const buyOpen = [...b.pos, ...b.ros].filter((d) => OPEN_DOC.includes(d.status))
  const us = b.us
  const doneWork = us ? ['Completed', 'Delivered'].includes(us.status) || us.svc === 'SVC' : b.jo.status === 'Closed'
  const delivered = us ? us.status === 'Delivered' : b.jo.status === 'Closed'
  return [
    { label: 'JO diterbitkan', state: 'done', sub: fmtDate(b.jo.jo_date) },
    { label: 'Material', state: b.mts.length === 0 ? (doneWork ? 'done' : 'todo') : mtOpen.length || buyOpen.length ? 'now' : 'done',
      sub: b.mts.length ? `${b.mts.length} MT${mtOpen.length ? ` · ${mtOpen.length} aktif` : ''}${buyOpen.length ? ` · ${buyOpen.length} PO/RO terbuka` : ''}` : 'Belum ada MT' },
    { label: 'Pengerjaan', state: doneWork ? 'done' : us && us.status !== 'At Store' ? 'now' : b.jo.status === 'Open' ? 'now' : 'todo', sub: us?.status ?? (b.jo.status === 'Open' ? 'Berjalan' : undefined) },
    { label: 'Selesai', state: doneWork ? 'done' : 'todo', sub: us && us.svc !== 'Not Assessed' ? us.svc : undefined },
    { label: us ? 'Dikirim (DO)' : 'JO ditutup', state: delivered ? 'done' : 'todo', sub: b.dos[0]?.no },
  ]
}

function Doc({ to, read, children }: { to: string; read: keyof typeof READ; children: string }) {
  const { role, pages } = useAuth()
  return canRead(role, read, pages) ? <Link to={to} className="font-mono text-[12.5px] text-brand-600 hover:underline">{children}</Link> : <span className="font-mono text-[12.5px]">{children}</span>
}
function Group({ title, empty, children }: { title: string; empty?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">{title}</p>
      {empty ? <p className="text-[12.5px] text-ink-400">-</p> : <ul className="space-y-1.5 text-[12.5px]">{children}</ul>}
    </div>
  )
}
const Row = ({ children }: { children: ReactNode }) => <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5">{children}</li>
const Muted = ({ children }: { children: ReactNode }) => <span className="text-ink-500">{children}</span>

function Material({ b }: { b: MatBlock }) {
  const issue = b.pick_lists.filter((p) => p.kind === 'ISSUE'); const ret = b.pick_lists.filter((p) => p.kind === 'RETURN')
  return <>
    <Group title="Material Ticket" empty={!b.mts.length}>{b.mts.map((m) => <Row key={m.id}><Doc to={`/mt/${m.id}`} read="mt">{m.no}</Doc><Badge>{m.stage}</Badge>{m.priority !== 'Normal' && <Badge>{m.priority}</Badge>}<Muted>dikeluarkan {fmtQty(m.qty_issued)} / {fmtQty(m.qty_request)}</Muted></Row>)}</Group>
    <Group title="Purchase Order" empty={!b.pos.length}>{b.pos.map((p) => <Row key={p.id}><Doc to={`/purchasing/po/${p.id}`} read="po">{p.no}</Doc><Badge>{p.status}</Badge><Muted>{p.vendor_name} · diterima {fmtQty(p.qty_received)} / {fmtQty(p.qty)}{p.imp_awb && ` · AWB ${p.imp_awb}`}</Muted></Row>)}</Group>
    <Group title="Pick List" empty={!b.pick_lists.length}>
      <Row><Muted>{issue.length} pengeluaran · {ret.length} return{ret.some((r) => r.status !== 'Verified') ? ` (${ret.filter((r) => r.status !== 'Verified').length} belum diverifikasi)` : ''}</Muted></Row>
      {b.pick_lists.slice(-3).map((p) => <Row key={p.id}><Doc to={`/picklists/${p.id}`} read="pl">{p.no}</Doc><Muted>{fmtDate(p.pl_date)}</Muted></Row>)}
    </Group>
  </>
}

function JoCard({ b, showJo }: { b: JoBlock; showJo: boolean }) {
  const late = isLate(b.jo, b.us)
  return (
    <div className="space-y-4 rounded-xl border border-ink-200 p-4">
      {showJo && <div className="flex flex-wrap items-center gap-2">
        <Doc to={`/jo/${b.jo.id}`} read="jo">{`JO ${b.jo.jo_no}`}</Doc><Badge>{b.jo.status}</Badge><Badge tone={b.jo.shop === 'Hangar' ? 'dark' : 'brand'}>{b.jo.shop === 'Hangar' ? 'Hangar' : 'Bizhub'}</Badge>
        <span className="text-[12.5px] text-ink-600">{b.jo.part_description}{b.jo.sn && ` · S/N ${b.jo.sn}`}</span>
        <span className={`ml-auto text-[12.5px] ${late ? 'font-semibold text-signal-600' : 'text-ink-500'}`}>ECD {fmtDate(b.jo.ecd)}{late && ' · terlambat'}</span>
      </div>}
      {!showJo && late && <p className="text-[12.5px] font-semibold text-signal-600">Melewati ECD {fmtDate(b.jo.ecd)}.</p>}
      <Stepper steps={joSteps(b)} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Group title="US Component" empty={!b.us}>{b.us && <>
          <Row><Doc to={`/us/${b.us.id}`} read="us">{b.us.description || 'Komponen'}</Doc><Badge>{b.us.status}</Badge>{b.us.svc !== 'Not Assessed' && <Badge>{b.us.svc}</Badge>}</Row>
          <Row><Muted>MH {fmtQty(b.us.mh_actual)} / {fmtQty(b.us.mh_plan)}{b.us.target_svc && ` · target SVC ${fmtDate(b.us.target_svc)}`}</Muted></Row>
          {b.us.stage_note && <Row><Muted>{b.us.stage_note}</Muted></Row>}</>}
        </Group>
        <Material b={b} />
        <Group title="Repair Order" empty={!b.ros.length}>{b.ros.map((r) => <Row key={r.id}><Doc to={`/purchasing/ro/${r.id}`} read="ro">{r.no}</Doc><Badge>{r.status}</Badge><Muted>{r.vendor_name} · kembali {fmtQty(r.qty_received)} / {fmtQty(r.qty)}</Muted></Row>)}</Group>
        <Group title="PDR" empty={!b.pdrs.length}>{b.pdrs.map((d) => <Row key={d.id}><Doc to={`/pdr/${d.id}`} read="pdr">{d.no}</Doc><Badge>{d.status}</Badge><Muted>{d.part_name}</Muted></Row>)}</Group>
        <Group title="Delivery Order" empty={!b.dos.length}>{b.dos.map((d) => <Row key={d.id}><Doc to={`/delivery/${d.id}`} read="do">{d.no}</Doc><Muted>{fmtDate(d.do_date)} · {d.deliver_to}</Muted></Row>)}</Group>
      </div>
    </div>
  )
}

/** Panel "Progres Produksi": dari JO (apa yang dikerjakan) atau dari RQ/SQ (apa saja yang berjalan di produksi). Tanpa harga. */
export function ProductionProgress({ kind, id }: { kind: 'jo' | 'quotation'; id: string }) {
  const { data, error, loading, reload } = useAsync(async () => (await rpc<Progress | null>('production_progress', { p_kind: kind, p_id: id })) ?? { jobs: [], direct: null }, [kind, id])
  const direct = data?.direct && (data.direct.mts.length || data.direct.pos.length || data.direct.pick_lists.length) ? data.direct : null
  return (
    <Card title={<span className="inline-flex items-center gap-2"><Factory size={15} />Progres Produksi</span>}
      subtitle={kind === 'jo' ? 'Pekerjaan dan material untuk JO ini, dari MT sampai pengiriman.' : 'RQ/SQ tidak wajib untuk produksi. Bagian ini menampilkan pekerjaan produksi yang terhubung dengan quotation ini.'}>
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={3} /> : (
        <div className="space-y-4">
          {data!.jobs.map((b) => <JoCard key={b.jo.id} b={b} showJo={kind === 'quotation'} />)}
          {direct && <div className="space-y-3 rounded-xl border border-ink-200 p-4">
            <p className="text-[13px] font-semibold text-ink-800">Material langsung dari quotation (tanpa JO)</p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"><Material b={direct} /></div>
          </div>}
          {!data!.jobs.length && !direct && <p className="text-[13px] text-ink-500">Belum ada JO atau material produksi yang terhubung dengan quotation ini.</p>}
        </div>
      )}
    </Card>
  )
}
