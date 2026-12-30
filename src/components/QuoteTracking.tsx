import { createContext, useContext, useState } from 'react'
import { Link } from 'react-router'
import { Activity } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canRead, type READ } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { quoteNo } from '@/lib/quotation'
import { usSteps } from '@/lib/usSteps'
import { svcLabel, usStatusLabel, type InspectionStatus, type ProgressCategory, type UsComponent } from '@/lib/types'
import { Alert, Badge, Button, Card, ErrorState, KV, KVGrid, Skeleton, StatusBadge } from './ui/primitives'
import { Modal } from './ui/overlay'
import { Stepper } from './ui/anime'
import { DataTable, type Column } from './ui/DataTable'
import { StageChart } from './ProgressChart'

/* Hasil RPC quote_tracking (0144): dokumen dihubungkan lewat nomor RQ / SQ; tanpa harga. */
type Kind = 'rn' | 'jo' | 'mt' | 'po' | 'ro' | 'pl' | 'pdr' | 'do'
interface Doc { kind: Kind; id: string; no: string; date: string; status: string; note: string }
interface Item { id: string; line_no: number; pn: string; description: string; qty: number; uom: string; received: number }
type Comp = UsComponent & { rn_no: string; inspection: InspectionStatus; jo_no: string | null; jo_date: string | null; jo_ecd: string | null; jo_status: string | null; main_work: string | null; pic_sales: string; pic_shop: string; category: ProgressCategory | null; do_no: string | null }
interface Tracking { quote: { id: string; no: string; type: 'RQ' | 'SQ'; rev: number; status: string; date: string; customer: string; wo: string; closed: boolean }; items: Item[]; components: Comp[]; docs: Doc[] }

const KIND: Record<Kind, { label: string; path: string }> = {
  rn: { label: 'Receiving Notice', path: '/receiving/' }, jo: { label: 'Job Order', path: '/jo/' }, mt: { label: 'Material Ticket', path: '/mt/' }, po: { label: 'Purchase Order', path: '/purchasing/po/' },
  ro: { label: 'Repair Order', path: '/purchasing/ro/' }, pl: { label: 'Pick List / Return', path: '/picklists/' }, pdr: { label: 'PDR', path: '/pdr/' }, do: { label: 'Delivery Order', path: '/delivery/' },
}
const track = (id: string) => rpc<Tracking>('quote_tracking', { p_id: id })

/** Di dalam popup tautan dibuka di tab baru, agar isian form RN yang belum disimpan tidak hilang. */
const NewTab = createContext(false)
/** Nomor dokumen: menjadi tautan hanya bila divisi pengguna dapat membuka halamannya. */
function DocLink({ kind, id, no }: { kind: Kind | 'us'; id: string; no: string }) {
  const { role, pages } = useAuth(); const tab = useContext(NewTab); const cls = 'font-mono text-[12.5px]'
  return canRead(role, kind as keyof typeof READ, pages) ? <Link to={(kind === 'us' ? '/us/' : KIND[kind].path) + id} {...(tab ? { target: '_blank', rel: 'noopener' } : {})} className={`${cls} text-brand-600 hover:underline`}>{no}</Link> : <span className={cls}>{no}</span>
}
const docCols: Column<Doc>[] = [
  { key: 'kind', header: 'Dokumen', cell: (d) => KIND[d.kind].label },
  { key: 'no', header: 'No.', mobile: 'title', cell: (d) => <DocLink kind={d.kind} id={d.id} no={d.no} /> },
  { key: 'date', header: 'Tanggal', cell: (d) => fmtDate(d.date) },
  { key: 'st', header: 'Status', cell: (d) => <Badge>{d.status}</Badge> },
  { key: 'note', header: 'Keterangan', cell: (d) => d.note || '-' },
]

/** Kartu "Dokumen terkait" di detail RQ / SQ: semua dokumen yang memakai nomor quotation ini. */
export function QuoteDocsCard({ id, type }: { id: string; type: 'RQ' | 'SQ' }) {
  const { data, error, loading, reload } = useAsync(() => track(id), [id])
  return (
    <Card title="Dokumen terkait" subtitle={type === 'RQ' ? 'Dokumen yang memakai No. RQ ini, mulai dari RN US Component sampai Delivery Order.' : 'Dokumen yang memakai No. SQ ini, mulai dari RN berdasarkan PO beserta PO dan MT-nya.'} pad={false}>
      {error ? <div className="p-4"><ErrorState error={error} retry={reload} /></div> : loading && !data ? <div className="p-4"><Skeleton rows={2} /></div>
        : data!.docs.length ? <DataTable columns={docCols} rows={data!.docs} /> : <p className="p-4 text-[13px] text-ink-500">Nomor ini belum dipakai di dokumen lain.</p>}
    </Card>
  )
}

function CompCard({ c }: { c: Comp }) {
  return (
    <div className="space-y-4 rounded-xl border border-ink-200 p-4">
      <div className="flex flex-wrap items-center gap-2"><b className="text-[14px]">{c.description}</b><span className="font-mono text-[12px] text-ink-500">{c.pn} · SN {c.sn || '-'}</span><StatusBadge value={c.status} />
        <span className="ml-auto text-[12.5px]"><DocLink kind="us" id={c.id} no="US Component" /></span></div>
      <Stepper steps={usSteps(c, c.jo_no, c.do_no)} />
      {!c.jo_id && (c.inspection === 'Accepted' ? <Alert kind="info">Belum ada JO. Komponen ini dapat diterbitkan JO-nya oleh PPIC.</Alert> : <Alert kind="warn">{`Belum ada JO. Hasil inspeksi RN: ${c.inspection}.`}</Alert>)}
      <KVGrid>
        <KV k="RN" v={<DocLink kind="rn" id={c.rn_id} no={c.rn_no} />} /><KV k="Customer" v={c.customer_name} /><KV k="WO customer" v={c.customer_wo} />
        <KV k="Job No." v={c.jo_id && c.jo_no ? <DocLink kind="jo" id={c.jo_id} no={c.jo_no} /> : 'Belum ada JO'} /><KV k="ECD" v={fmtDate(c.jo_ecd)} /><KV k="Pekerjaan" v={c.main_work} />
        <KV k="Manufacture" v={c.manufacturer} /><KV k="Cap / No Cap" v={c.capability} /><KV k="Shop" v={`${c.shop || '-'} (${c.shop_line})`} />
        <KV k="PIC Sales" v={c.pic_sales} /><KV k="PIC Shop" v={c.pic_shop} /><KV k="Man hours plan / act" v={`${fmtQty(c.mh_plan)} / ${fmtQty(c.mh_actual)}`} />
        <KV k="Status" v={usStatusLabel(c.status)} /><KV k="SVC" v={svcLabel(c.svc)} /><KV k="Target SVC" v={fmtDate(c.target_svc)} />
        {c.stage_note && <KV k="Remarks PPIC" v={c.stage_note} />}
      </KVGrid>
      <StageChart stages={c.production_stages ?? {}} category={c.category} />
    </div>
  )
}

/** Popup ringkasan RQ / SQ: item dan yang sudah diterima, data komponen + progres (RN US → JO → SVC → DO), dan dokumen terkait. */
export function QuoteTrackingModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  return <Modal open={!!id} onClose={onClose} size="xl" title="Ringkasan progres" footer={<Button v="secondary" onClick={onClose}>Tutup</Button>}>{id && <NewTab.Provider value><Body key={id} id={id} /></NewTab.Provider>}</Modal>
}
function Body({ id }: { id: string }) {
  const { data, error, loading, reload } = useAsync(() => track(id), [id])
  if (error) return <ErrorState error={error} retry={reload} />
  if (loading || !data) return <Skeleton rows={4} />
  const { quote: q, items, components, docs } = data; const rq = q.type === 'RQ'
  const cols: Column<Item>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'pn', header: 'PN', mobile: 'title', cell: (i) => <span className="font-mono">{i.pn}</span> },
    { key: 'd', header: 'Description', cell: (i) => i.description },
    { key: 'q', header: 'Qty', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'r', header: 'Diterima (RN)', align: 'right', cell: (i) => (Number(i.received) > 0 ? <Badge tone={Number(i.received) >= Number(i.qty) ? 'green' : 'amber'}>{`${fmtQty(i.received)} / ${fmtQty(i.qty)}`}</Badge> : <span className="text-ink-500">Belum</span>) },
  ]
  const H = ({ children }: { children: string }) => <h3 className="text-[13px] font-bold text-ink-900">{children}</h3>
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <p className="flex flex-wrap items-center gap-2 text-[14px]"><b className="font-mono">{quoteNo(q)}</b><StatusBadge value={q.status} />{q.closed && <Badge tone="green">Selesai</Badge>}</p>
        <KVGrid><KV k="Customer" v={q.customer} /><KV k="Tanggal" v={fmtDate(q.date)} /><KV k="No. WO Customer / Kontrak" v={q.wo} /></KVGrid>
      </div>
      <div className="space-y-2"><H>{rq ? 'Item RQ' : 'Item SQ'}</H><div className="rounded-xl border border-ink-200"><DataTable columns={cols} rows={items} /></div></div>
      {(rq || components.length > 0) && <div className="space-y-2"><H>Data komponen dan progres</H>
        {components.length ? components.map((c) => <CompCard key={c.id} c={c} />) : <Alert kind="info">No. RQ ini belum dipakai di RN US Component. Data komponen dan progresnya muncul setelah komponen diterima dengan nomor ini.</Alert>}</div>}
      <div className="space-y-2"><H>Dokumen terkait</H>{docs.length ? <div className="rounded-xl border border-ink-200"><DataTable columns={docCols} rows={docs} /></div> : <p className="text-[13px] text-ink-500">Nomor ini belum dipakai di dokumen lain.</p>}</div>
    </div>
  )
}

/** Tombol pembuka popup ringkasan (daftar dan detail RQ / SQ). */
export function QuoteTrackingButton({ id, size, label = 'Ringkasan progres' }: { id: string; size?: 'sm'; label?: string }) {
  const [open, setOpen] = useState(false)
  // popup tetap anak dari baris tabel di React: hentikan klik agar tidak membuka halaman detail
  return <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><Button v="secondary" size={size} icon={Activity} onClick={() => setOpen(true)}>{label}</Button><QuoteTrackingModal id={open ? id : null} onClose={() => setOpen(false)} /></span>
}
