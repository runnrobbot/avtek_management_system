import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Ban, CheckCircle2, ClipboardList, Lock, PackageSearch, Pencil, Plus, Replace, ShoppingCart, Trash2, Undo2, Unlock, Wrench, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { mayRead, must, NO_ACCESS, rpc } from '@/services/db'
import { canCreateMt, canDo, canRead, mtViewOnly } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import { mtBalance, mtEndsAtPo, mtItemState, purchaseNeed } from '@/lib/rules'
import { MT_REQUIREMENTS, mtRequirementText, type JobOrder, type MaterialTicket, type MtItem, type PartNumber, type PickList } from '@/lib/types'
import { MtItemsTable } from '@/components/MtItemsModal'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { Stepper, type Step } from '@/components/ui/anime'
import { AttachmentsPanel, AuditTrail, DocNo, PnPicker } from '@/components/shared'
import { ItemImportButton, mergeImported, type ImportedItem } from '@/components/ItemImport'
import { PrintButton } from '@/print/PrintPreview'
import { MT_SOURCE_LABEL } from './MtList'
import { PL_CATEGORIES } from '@/forms/dto'
import { MtItemChanges } from '@/components/MtItemChanges'
import { UomInput } from '@/components/Uom'
import { NumberInput } from '@/components/ui/NumberInput'

interface Data { m: MaterialTicket; items: MtItem[]; jo: JobOrder | null; pls: PickList[]; pos: { po_id: string; purchase_orders: { no: string; status: string } | null }[]
  ros: { ro_id: string; repair_orders: { no: string; status: string } | null }[] }
async function load(id: string, readPo: boolean, readPl: boolean, readRo: boolean): Promise<Data> {
  const m = await must<MaterialTicket>(sb().from('material_tickets').select('*').eq('id', id).single())
  const [items, jo, pls, pos, ros] = await Promise.all([
    must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', id).order('line_no')),
    mayRead<JobOrder>('job_orders', m.jo_id),
    readPl ? must<PickList[]>(sb().from('pick_lists').select('*').eq('mt_id', id).order('created_at')) : [],
    readPo ? must<Data['pos']>(sb().from('po_items').select('po_id, purchase_orders(no, status)').eq('mt_id', id)) : [],
    readRo && m.mt_kind === 'RO' ? must<Data['ros']>(sb().from('ro_items').select('ro_id, repair_orders(no, status)').eq('mt_id', id)) : [],
  ])
  return { m, items, jo, pls, pos, ros }
}

interface EditItem { key: string; id?: string; part_number_id: string | null; pn: string; uom: string; qty: number; /** S/N lama; tidak diisi lagi di form, dikosongkan bila PN diganti. */ sn: string; remarks: string; locked: boolean; min: number; /** qty tersimpan & qty awal: dasar catatan MOQ otomatis (0138) */ saved?: number; base?: number }
interface EditState { hd: { requirement: string; requirement_other: string; customer: string; description: string; header_pn: string; header_sn: string; header_wo: string; ecd: string }; items: EditItem[] }

export default function MtDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role, session, pages } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => load(id, canRead(role, 'po'), canRead(role, 'pl'), canRead(role, 'ro')), [id, role])
  const [check, setCheck] = useState<Record<string, { sys: number; all: number; v: number }> | null>(null)
  const [decide, setDecide] = useState<'Approved' | 'Rejected' | null>(null)
  const [cancel, setCancel] = useState(false); const [unapp, setUnapp] = useState(false); const [close, setClose] = useState(false)
  const [issue, setIssue] = useState<Record<string, { qty: number; sys: number; locked: number; remarks: string }> | null>(null)
  const [plHead, setPlHead] = useState({ name: '', wo: '', take_at: '', on_duty: '', categories: [] as string[] })
  // edit MT: pemilik mengajukan → MM membuka akses → pengaju mengedit → MM approve lagi. MM bebas mengedit.
  // Purchasing mengubah PN / qty pembelian lewat pengajuan perubahan item (MtItemChanges).
  const [editReq, setEditReq] = useState(false); const [editOpen, setEditOpen] = useState(false)
  const [ed, setEd] = useState<EditState | null>(null)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('MT tidak ditemukan.')} retry={reload} /></PageBody>
  const { m, items, jo, pls, pos, ros } = data
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setCheck(null); setDecide(null); setCancel(false); setUnapp(false); setClose(false); setIssue(null); setEditReq(false); setEditOpen(false); setEd(null); reload() } catch (e) { toast('error', (e as Error).message) } })
  const pendingPn = items.filter((i) => i.pn_status === 'Pending').length; const rejectedPn = items.filter((i) => i.pn_status === 'Rejected').length
  const openCheck = () => act.run(async () => {
    try {
      // stok bebas = stok eligible − qty yang sudah dikunci MT lain
      // per PN + UOM (stok tidak dikonversi antar UOM)
      const fr = Object.fromEntries((await rpc<{ part_number_id: string; uom: string; available: number; free: number }[]>('mt_stock_free', { p_mt: m.id })).map((r) => [`${r.part_number_id}|${r.uom}`, r]))
      const used: Record<string, number> = {}
      setCheck(Object.fromEntries(items.map((i) => { const k = i.part_number_id ? `${i.part_number_id}|${i.uom}` : i.id; const f = i.part_number_id ? fr[k] : undefined; const left = Math.max(0, Number(f?.free ?? 0) - (used[k] ?? 0)); const v = Math.min(i.qty_request, left); used[k] = (used[k] ?? 0) + v; return [i.id, { sys: left, all: Number(f?.available ?? 0), v }] })))
    } catch (e) { toast('error', (e as Error).message) }
  })
  const openIssue = () => act.run(async () => {
    try {
      // batas per PN + UOM: stok yang dikunci MT lain tidak dapat diambil (0108); baris dengan PN sama berbagi batas
      const lim = Object.fromEntries((await rpc<{ part_number_id: string; uom: string; onhand: number; max_issue: number }[]>('mt_stock_issue', { p_mt: m.id })).map((r) => [`${r.part_number_id}|${r.uom}`, r]))
      const used: Record<string, number> = {}
      setIssue(Object.fromEntries(items.filter((i) => mtBalance(i) > 0).map((i) => { const k = `${i.part_number_id}|${i.uom}`; const sys = Math.max(0, Number(lim[k]?.max_issue ?? 0) - (used[k] ?? 0)); const qty = Math.min(mtBalance(i), sys); used[k] = (used[k] ?? 0) + qty; return [i.id, { sys, locked: Math.max(0, Number(lim[k]?.onhand ?? 0) - Number(lim[k]?.max_issue ?? 0)), qty, remarks: '' }] })))
      setPlHead((h) => ({ ...h, wo: h.wo || m.header_wo || jo?.wo || jo?.cust_ro || '' }))
    } catch (e) { toast('error', (e as Error).message) }
  })
  const need = items.reduce((n, i) => n + purchaseNeed(i), 0)
  // MT terkunci untuk edit bila salah satu item sudah memiliki PO aktif (batalkan PO terlebih dahulu)
  const hasPo = pos.some((p) => p.purchase_orders?.status !== 'Cancelled')
  const me = session?.user.id
  const isMM = canDo(role, 'mt.approve')
  const isRequester = me === m.requested_by && !mtViewOnly(role)
  const live = m.stage === 'Submitted' || m.stage === 'Pending Approval' || m.stage === 'Approved'
  // MT terkunci untuk pengajuan edit bila salah satu item sudah memiliki PO aktif (batalkan PO terlebih dahulu)
  // batal: pemohon atau MM, selama belum ada Pick List dan belum ada PO / RO aktif (0108); sesudah itu pakai Tutup MT
  const unused = !pls.length && !ros.length && !hasPo && !items.some((i) => i.qty_issued > 0 || i.qty_ordered > 0)
  // Unapproved (0138): approval dibatalkan MM, akses edit langsung terbuka untuk pembuat MT tanpa pengajuan
  const unapproved = m.stage === 'Pending Approval' && !!m.edit_open && !m.edit_requested_at
  const canCancel = (isRequester || isMM) && (!m.edit_open || unapproved) && live && unused
  // batal approval (0109): MM, MT Approved → Pending Approval, dengan syarat pemakaian yang sama
  const canUnapprove = isMM && m.stage === 'Approved' && unused
  const canRequest = !isMM && live && !m.edit_open && !m.edit_requested_at && !hasPo && isRequester
  const canOpen = isMM && live && !m.edit_open && !!m.edit_requested_at && !hasPo
  const canEdit = live && (isMM || (!!m.edit_open && m.edit_for === me && !mtViewOnly(role)))
  const isRo = m.mt_kind === 'RO'
  // Store (floating stock) + Support: selesai di PO; Pick List hanya tampil bila sudah pernah terbit (0118)
  const atPo = mtEndsAtPo(m); const usesPl = !atPo || pls.length > 0
  const startEdit = () => setEd({
    hd: { requirement: m.requirement ?? 'Repair', requirement_other: m.requirement_other ?? '', customer: m.header_customer, description: m.header_description, header_pn: m.header_pn, header_sn: m.header_sn, header_wo: m.header_wo ?? '', ecd: m.ecd ?? '' },
    items: items.map((i) => ({ key: i.id, id: i.id, part_number_id: i.part_number_id, pn: i.pn, uom: i.uom, qty: i.qty_request, sn: i.sn, remarks: i.remarks, locked: i.qty_issued > 0 || i.qty_ordered > 0, min: Math.max(i.qty_issued, i.qty_ordered), saved: i.qty_request, base: i.qty_original ?? i.qty_request })),
  })
  // Qty berubah → server menambahkan catatan MOQ di Remarks (0138); tidak untuk MT RO
  const moqNote = (x: EditItem) => !isRo && x.saved !== undefined && x.qty !== x.saved && x.qty !== x.base ? `MOQ: qty ${fmtQty(x.base ?? 0)} → ${fmtQty(x.qty)} ${x.uom}` : ''
  const saveEdit = () => ed && void run(async () => {
    const bad = ed.items.find((x) => !x.part_number_id && !x.id)
    if (bad) throw new Error('Item baru wajib memilih PN dari Master Part Number.')
    const noRem = ed.items.findIndex((x) => !!x.part_number_id && !x.remarks.trim() && !moqNote(x))
    if (noRem >= 0) throw new Error(`Baris ${noRem + 1}: Remarks wajib diisi.`)
    await rpc('mt_update', { p_id: m.id, p: ed.hd, p_items: ed.items.map((x) => ({ ...(x.id ? { id: x.id } : {}), ...(x.part_number_id ? { part_number_id: x.part_number_id } : {}), uom: x.uom, qty: x.qty, sn: x.sn, remarks: x.remarks })) })
  }, isMM && !m.edit_open ? 'MT diperbarui.' : 'MT diperbarui. Maintenance Manager perlu approve untuk mengunci kembali.')
  const setEi = (k: string, p: Partial<EditItem>) => ed && setEd({ ...ed, items: ed.items.map((x) => (x.key === k ? { ...x, ...p } : x)) })
  // MT RO: tanpa stock check Store, tetapi wajib approval MM sebelum dapat ditarik ke Repair Order (0109)
  const roNos = [...new Map(ros.map((r) => [r.ro_id, r])).values()]
  const approvalStep: Step = { label: 'Approval MM', state: m.approved_at ? (m.stage === 'Rejected' ? 'blocked' : 'done') : m.stage === 'Pending Approval' ? 'now' : 'todo', sub: m.approved_by_name ?? undefined }
  const steps: Step[] = isRo ? [
    { label: 'Diajukan', state: 'done', sub: fmtDate(m.mt_date) },
    approvalStep,
    { label: 'Repair Order', state: m.stage === 'Closed' || (m.stage === 'Approved' && items.every((i) => i.qty_ordered >= i.qty_request)) ? 'done' : m.stage === 'Approved' ? 'now' : m.stage === 'Cancelled' ? 'blocked' : 'todo', sub: roNos.length ? `${roNos.length} RO` : undefined },
    // MT RO baru Closed setelah barang kembali dari vendor dan diterima lewat RN RO (Accepted)
    { label: 'Barang kembali (RN RO)', state: m.stage === 'Closed' ? 'done' : m.stage === 'Approved' && items.every((i) => i.qty_ordered >= i.qty_request) ? 'now' : 'todo', sub: m.stage === 'Approved' ? `${fmtQty(items.reduce((n, i) => n + Math.min(i.qty_received, i.qty_request), 0))} / ${fmtQty(items.reduce((n, i) => n + i.qty_request, 0))} diterima` : undefined },
    { label: 'Closed', state: m.stage === 'Closed' ? 'done' : 'todo' },
  ] : [
    { label: 'Diajukan', state: 'done', sub: fmtDate(m.mt_date) },
    { label: 'Stock check Store', state: m.checked_at ? 'done' : m.stage === 'Submitted' ? 'now' : m.stage === 'Cancelled' ? 'blocked' : 'todo' },
    approvalStep,
    atPo ? { label: 'Pembelian (PO)', state: m.stage === 'Closed' ? 'done' : m.stage === 'Approved' ? 'now' : 'todo', sub: pos.length ? `${new Set(pos.filter((p) => p.purchase_orders?.status !== 'Cancelled').map((p) => p.po_id)).size} PO` : undefined }
      : { label: 'Pengeluaran / pembelian', state: m.stage === 'Closed' ? 'done' : m.stage === 'Approved' ? 'now' : 'todo', sub: m.stage === 'Approved' ? `${pls.filter((p) => p.kind === 'ISSUE').length} Pick List · ${new Set(pos.map((p) => p.po_id)).size} PO` : undefined },
    { label: 'Closed', state: m.stage === 'Closed' ? 'done' : 'todo' },
  ]
  const cols: Column<MtItem>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'pn', header: 'P/N', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span><span className="block text-xs text-ink-500">{i.description}</span>
      {(i.previous_pn ?? i.original_pn) && <span className="block text-[11px] text-amber-700">Interchange dari {i.previous_pn ?? i.original_pn}</span>}
      {Number(i.moq_extra ?? 0) > 0 && <span className="block text-[11px] text-emerald-700">MOQ disetujui: +{fmtQty(Number(i.moq_extra))} {i.uom}</span>}
</> },
    { key: 'sn', header: 'S/N', cell: (i) => i.sn ? <span className="font-mono text-[12px]">{i.sn}</span> : '-' },
    { key: 'req', header: 'Qty request', align: 'right', cell: (i) => `${fmtQty(i.qty_request)} ${i.uom}` },
    { key: 'stk', header: 'Qty balance (check)', align: 'right', cell: (i) => i.qty_stock == null || i.qty_available == null ? fmtQty(null) : `${fmtQty(Math.max(0, i.qty_stock - i.qty_available))} ${i.uom}` },
    { key: 'av', header: 'Tersedia (check)', align: 'right', cell: (i) => i.qty_available == null ? fmtQty(null) : `${fmtQty(i.qty_available)} ${i.uom}` },
    { key: 'need', header: 'Perlu beli', align: 'right', cell: (i) => i.qty_available === null ? '-' : fmtQty(purchaseNeed(i) + i.qty_ordered) },
    { key: 'ord', header: 'Dipesan / diterima', align: 'right', cell: (i) => `${fmtQty(i.qty_ordered)} / ${fmtQty(i.qty_received)}` },
    ...(usesPl ? [{ key: 'iss', header: 'Keluar (Pick List)', align: 'right', cell: (i) => fmtQty(i.qty_issued) } as Column<MtItem>,
    { key: 'ret', header: 'Returned', align: 'right', cell: (i) => fmtQty(i.qty_returned) } as Column<MtItem>,
    { key: 'bal', header: 'Sisa belum keluar', align: 'right', cell: (i) => <b>{fmtQty(mtBalance(i))}</b> } as Column<MtItem>] : []),
    { key: 'st', header: 'Status', cell: (i) => i.pn_status === 'Pending' ? <Badge tone="amber">PENDING (menunggu Engineering)</Badge> : i.pn_status === 'Rejected' ? <Badge tone="red">PN ditolak Engineering</Badge> : <Badge tone={mtItemState(i, atPo) === 'Terpenuhi' ? 'green' : mtItemState(i, atPo) === 'Perlu Pembelian' ? 'red' : 'amber'}>{mtItemState(i, atPo)}</Badge> },
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Material Ticket {m.no}<StatusBadge value={m.stage} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Material Ticket', to: '/mt' }, { label: m.no }]}
        subtitle={`${MT_SOURCE_LABEL[m.source]} · ${m.requested_by_name}`}
        actions={<>
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/mt')}>Daftar</Button>
          <PrintButton kind="mt" id={m.id} />
          {canDo(role, 'mt.check') && m.stage === 'Submitted' && !isRo && <Button icon={PackageSearch} busy={act.busy} disabled={pendingPn + rejectedPn > 0} title={pendingPn + rejectedPn > 0 ? 'Menunggu verifikasi PN baru oleh Engineering' : undefined} onClick={() => void openCheck()}>Stock check</Button>}
          {isMM && m.stage === 'Pending Approval' && <><Button v="danger" icon={XCircle} onClick={() => setDecide('Rejected')}>Tolak</Button><Button v="success" icon={CheckCircle2} onClick={() => setDecide('Approved')}>{m.edit_open ? 'Approve & kunci kembali' : 'Approve'}</Button></>}
          {canEdit && <Button v="secondary" icon={Pencil} onClick={startEdit}>Edit MT</Button>}
          {canOpen && <Button v="ghost" icon={Unlock} onClick={() => setEditOpen(true)}>Buka akses edit</Button>}
          {canRequest && <Button v="ghost" icon={Replace} onClick={() => setEditReq(true)}>Ajukan edit</Button>}
          {canDo(role, 'pl.issue') && m.stage === 'Approved' && !isRo && !atPo && <Button icon={ClipboardList} busy={act.busy} onClick={() => void openIssue()}>Keluarkan material (Pick List)</Button>}
          {canDo(role, 'po.create') && m.stage === 'Approved' && m.mt_kind !== 'RO' && need > 0 && <Button v="secondary" icon={ShoppingCart} onClick={() => nav(`/purchasing/po/new?mt=${m.id}`)}>Buat PO</Button>}
          {canDo(role, 'ro.create') && m.stage === 'Approved' && m.mt_kind === 'RO' && items.some((i) => i.qty_request > i.qty_ordered) && <Button v="secondary" icon={Wrench} onClick={() => nav(`/purchasing/ro/new?mt=${m.id}`)}>Buat RO</Button>}
          {canDo(role, 'mt.close') && m.stage === 'Approved' && <Button v="ghost" icon={Lock} onClick={() => setClose(true)}>Tutup MT</Button>}
          {canUnapprove && <Button v="ghost" icon={Undo2} onClick={() => setUnapp(true)}>Batalkan approval</Button>}
          {canCancel && <Button v="ghost" icon={Ban} onClick={() => setCancel(true)}>Batalkan</Button>}
        </>} />
      <PageBody>
        <Card><Stepper steps={steps} /></Card>
        {m.stage === 'Rejected' && <Alert kind="error" title="Ditolak Maintenance Manager">{m.approval_note}</Alert>}
        {unapproved && <Alert kind="warn" title="Approval dibatalkan Maintenance Manager">{m.approval_note}<span className="mt-1 block">Pembuat MT dan Maintenance Manager dapat langsung mengubah MT lewat tombol “Edit MT”; preview cetak mengikuti hasil edit. Maintenance Manager approve lagi setelah selesai.</span></Alert>}
        {m.stage === 'Pending Approval' && isRo && !m.edit_open && <Alert kind="info" title="Menunggu approval Maintenance Manager">MT jenis RO baru dapat ditarik ke Repair Order setelah disetujui Maintenance Manager.</Alert>}
        {m.stage === 'Submitted' && pendingPn > 0 && <Alert kind="warn" title={`${pendingPn} baris PN baru menunggu verifikasi Engineering`}>{isRo ? 'MT RO otomatis diteruskan ke approval Maintenance Manager setelah Engineering mendaftarkan PN tersebut ke Master Part Number (menu Pengajuan PN).' : 'Stock check Store dapat dilakukan setelah Engineering mendaftarkan PN tersebut ke Master Part Number (menu Pengajuan PN).'}</Alert>}
        {m.stage === 'Submitted' && rejectedPn > 0 && <Alert kind="error" title={`${rejectedPn} baris PN ditolak Engineering`}>Batalkan MT ini lalu terbitkan MT baru dengan PN yang benar.</Alert>}
        {m.edit_open && !unapproved && <Alert kind="warn" title={`MT dibuka untuk edit oleh ${m.edit_requested_by_name || 'pengaju'}`}>Pengaju edit dapat mengubah header dan item MT (tombol “Edit MT”); nomor MT tetap. Selama diedit MT tidak dapat dibuatkan PO/RO sampai Maintenance Manager approve lagi untuk mengunci.{m.edit_note && <span className="mt-1 block">Alasan: {m.edit_note}</span>}</Alert>}
        {!m.edit_open && m.edit_requested_at && live && <Alert kind="info" title={`Pengajuan edit MT (${m.edit_requested_by_name || '-'} · ${fmtDateTime(m.edit_requested_at)})`}>{m.edit_note}{isMM && (hasPo ? ' — MT sudah memiliki PO; batalkan PO terlebih dahulu.' : ' — gunakan tombol “Buka akses edit”.')}</Alert>}

        {m.stage === 'Approved' && m.mt_kind !== 'RO' && need > 0 && <Alert kind="info" title={`Ada kebutuhan pembelian ${fmtQty(need)} qty`}>{atPo ? 'Purchasing dapat membuat PO dengan referensi baris MT ini. MT otomatis Closed setelah semua kebutuhan dibuatkan PO.' : 'Purchasing dapat membuat PO dengan referensi baris MT ini.'}</Alert>}
        <Card title="Header (AT-011R2)">
          <KVGrid>
            <KV k="1. Date" v={fmtDate(m.mt_date)} /><KV k="2. MT No." v={m.no} mono /><KV k="3. Requirement" v={m.requirement ? <Badge>{mtRequirementText(m)}</Badge> : '-'} /><KV k="4. JO." v={jo ? <Link className="text-brand-600 hover:underline" to={`/jo/${jo.id}`}>{jo.jo_no}</Link> : m.jo_id ? NO_ACCESS : '-'} /><KV k="WO" v={m.header_wo || '-'} mono />
            <KV k="5. Customer" v={m.header_customer || '-'} /><KV k="6. Description" v={m.header_description || '-'} /><KV k="7. P/N. / SN." v={m.header_pn || m.header_sn ? `${m.header_pn} / ${m.header_sn}` : '-'} mono /><KV k="8. ECD" v={fmtDate(m.ecd)} /><KV k="Jenis MT" v={<Badge tone={m.mt_kind === 'Support' ? 'blue' : 'neutral'}>{m.mt_kind}</Badge>} /><KV k="Sumber" v={MT_SOURCE_LABEL[m.source]} />
            <KV k="Stock check" v={fmtDateTime(m.checked_at)} /><KV k="Approved by" v={m.approved_by_name ? `${m.approved_by_name} · ${fmtDateTime(m.approved_at)}` : '-'} />
            {m.note && <KV k="Catatan" v={m.note} />}
          </KVGrid>
        </Card>
        <Card title="Item & saldo kebutuhan" pad={false}><DataTable columns={cols} rows={items} /></Card>
        <MtItemChanges m={m} items={items} onChanged={reload} />
        <div className="grid gap-4 lg:grid-cols-2">
          {!isRo && usesPl && canRead(role, 'pl') && <Card title="Pick List & Return" pad={false}>
            {pls.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada pengeluaran material.</p> : <ul className="divide-y divide-ink-100">{pls.map((p) => <li key={p.id}><Link to={`/picklists/${p.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><DocNo>{p.no}</DocNo><Badge tone={p.kind === 'ISSUE' ? 'brand' : 'blue'}>{p.kind === 'ISSUE' ? 'Issue' : 'Return'}</Badge><Badge>{p.status}</Badge><span className="ml-auto text-xs text-ink-500">{fmtDate(p.pl_date)}</span></Link></li>)}</ul>}
          </Card>}
          {isRo ? canRead(role, 'ro') && <Card title="Repair Order terkait" pad={false}>
            {roNos.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada RO.</p> : <ul className="divide-y divide-ink-100">{roNos.map((r) => <li key={r.ro_id}><Link to={`/purchasing/ro/${r.ro_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><DocNo>{r.repair_orders?.no ?? '-'}</DocNo><Badge>{r.repair_orders?.status ?? '-'}</Badge></Link></li>)}</ul>}
          </Card> : canRead(role, 'po') && <Card title="Purchase Order terkait" pad={false}>
            {pos.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada PO.</p> : <ul className="divide-y divide-ink-100">{[...new Map(pos.map((p) => [p.po_id, p])).values()].map((p) => <li key={p.po_id}><Link to={`/purchasing/po/${p.po_id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><DocNo>{p.purchase_orders?.no ?? '-'}</DocNo><Badge>{p.purchase_orders?.status ?? '-'}</Badge></Link></li>)}</ul>}
          </Card>}
        </div>
        <AttachmentsPanel docType="mt" docId={m.id} canUpload={canCreateMt(role, pages) || canDo(role, 'mt.approve')} />
        <AuditTrail docType="mt" docId={m.id} />
      </PageBody>

      <Modal open={!!check} onClose={() => setCheck(null)} size="lg" title="Stock check Store"
        footer={<><Button v="secondary" onClick={() => setCheck(null)}>Batal</Button><Button busy={act.busy} onClick={() => check && void run(() => rpc('mt_stock_check', { p_id: m.id, p_lines: Object.entries(check).map(([item_id, x]) => ({ item_id, qty_available: x.v })) }), 'Stock check dicatat; MT diteruskan ke Maintenance Manager.')}>Simpan & teruskan ke MM</Button></>}>
        <p className="mb-3 text-[13px] text-ink-600">Stok eligible = status Available dan belum kedaluwarsa (Hold/Rejected/Expired tidak dihitung). Stok bebas = stok eligible dikurangi qty yang sudah dikunci MT lain. Isi qty yang benar-benar tersedia berdasarkan pemeriksaan fisik; tidak boleh melebihi stok bebas. Setelah disimpan, qty ini dikunci untuk MT ini dan Available di Inventory Stock langsung berkurang.</p>
        <div className="space-y-2">{items.map((i) => check?.[i.id] && (
          <div key={i.id} className="grid items-end gap-2 rounded-lg border border-ink-200 p-3 sm:grid-cols-4">
            <div className="sm:col-span-2"><p className="font-mono text-[13px]">{i.pn}</p><p className="text-xs text-ink-500">{i.description} · request {fmtQty(i.qty_request)} {i.uom} · Qty balance setelah check {fmtQty(Math.max(0, check[i.id].sys - check[i.id].v))} {i.uom}</p></div>
            <p className="text-[13px]">Stok bebas: <b>{fmtQty(check[i.id].sys)} {i.uom}</b>{check[i.id].all > check[i.id].sys && <span className="block text-xs text-ink-500">dari {fmtQty(check[i.id].all)} Available; sisanya dikunci MT lain</span>}</p>
            <Field label="Qty tersedia">{(fid) => <NumberInput id={fid} value={check[i.id].v} onChange={(n) => setCheck({ ...check, [i.id]: { ...check[i.id], v: n } })} />}</Field>
          </div>))}</div>
      </Modal>

      <Modal open={!!issue} onClose={() => setIssue(null)} size="lg" title="Pick List (AT-074) — pengeluaran material ke Production"
        footer={<><Button v="secondary" onClick={() => setIssue(null)}>Batal</Button><Button busy={act.busy} disabled={!plHead.name.trim()} onClick={() => issue && void run(async () => {
          const lines = Object.entries(issue).filter(([, x]) => x.qty > 0).map(([mt_item_id, x]) => ({ mt_item_id, qty: x.qty, remarks: x.remarks }))
          if (!lines.length) throw new Error('Isi qty minimal satu item.')
          const plId = await rpc<string>('pl_issue', { p_mt_id: m.id, p: plHead, p_lines: lines }); nav(`/picklists/${plId}`)
        }, 'Pick List diterbitkan; stok berkurang dan tercatat di ledger.')}>Keluarkan material</Button></>}>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="NAME (pengambil)" required>{(fid) => <input id={fid} className="input" value={plHead.name} onChange={(e) => setPlHead({ ...plHead, name: e.target.value })} />}</Field>
            <Field label="W.O">{(fid) => <input id={fid} className="input" value={plHead.wo} onChange={(e) => setPlHead({ ...plHead, wo: e.target.value })} />}</Field>
            {role !== 'store' && <Field label="PERSON ON DUTY (Store)" hint="Petugas Store yang menyerahkan material">{(fid) => <input id={fid} className="input" value={plHead.on_duty} onChange={(e) => setPlHead({ ...plHead, on_duty: e.target.value })} />}</Field>}
            <Field label="TAKE AT" hint="Kosong = jam sekarang">{(fid) => <input id={fid} type="time" className="input" value={plHead.take_at} onChange={(e) => setPlHead({ ...plHead, take_at: e.target.value })} />}</Field>
          </div>
          <div className="flex flex-wrap gap-2">{PL_CATEGORIES.map((c) => <label key={c} className="flex min-h-9 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[12px]"><input type="checkbox" className="size-4 accent-brand-500" checked={plHead.categories.includes(c)} onChange={(e) => setPlHead({ ...plHead, categories: e.target.checked ? [...plHead.categories, c] : plHead.categories.filter((x) => x !== c) })} />{c}</label>)}</div>
          {issue && Object.keys(issue).length === 0 && <Alert kind="info">Tidak ada saldo MT yang tersisa.</Alert>}
          {items.filter((i) => issue?.[i.id]).map((i) => { const x = issue![i.id]; return (
            <div key={i.id} className="grid items-end gap-2 rounded-lg border border-ink-200 p-3 sm:grid-cols-5">
              <div className="sm:col-span-2"><p className="font-mono text-[13px]">{i.pn}</p><p className="text-xs text-ink-500">{i.description} · saldo MT {fmtQty(mtBalance(i))} · dapat dikeluarkan {fmtQty(x.sys)}</p>{x.locked > 0 && <p className="text-xs text-gold-600">{fmtQty(x.locked)} {i.uom} lainnya dikunci untuk MT lain</p>}</div>
              <Field label="Qty keluar">{(fid) => <NumberInput id={fid} value={x.qty} onChange={(n) => setIssue({ ...issue!, [i.id]: { ...x, qty: n } })} />}</Field>
              <Field label="Remarks" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={x.remarks} placeholder={`MT ${m.no}`} onChange={(e) => setIssue({ ...issue!, [i.id]: { ...x, remarks: e.target.value } })} />}</Field>
            </div>) })}
        </div>
      </Modal>

      <ConfirmDialog open={!!decide} title={decide === 'Approved' ? 'Approve Material Ticket' : 'Tolak Material Ticket'} tone={decide === 'Approved' ? 'success' : 'danger'} busy={act.busy}
        note={{ label: decide === 'Approved' ? 'Catatan (opsional)' : 'Alasan penolakan', required: decide === 'Rejected' }} onClose={() => setDecide(null)}
        onConfirm={(note) => decide && void run(() => rpc('mt_decide', { p_id: m.id, p_decision: decide, p_note: note }), decide === 'Approved' ? 'MT disetujui.' : 'MT ditolak.')}>
        <MtItemsTable items={items} />
        {decide === 'Approved' && need > 0 && <p>MT memerlukan pembelian {fmtQty(need)} qty; setelah disetujui Purchasing dapat menerbitkan PO.</p>}
        {decide === 'Approved' && atPo && need === 0 && <p>Stok sudah mencukupi, tidak perlu PO: MT langsung Closed setelah disetujui.</p>}
      </ConfirmDialog>
      <ConfirmDialog open={editReq} title="Ajukan edit MT" busy={act.busy} note={{ label: 'Alasan edit', required: true }} onClose={() => setEditReq(false)}
        onConfirm={(note) => void run(() => rpc('mt_edit_request', { p_id: m.id, p_note: note }), 'Pengajuan edit dikirim ke Maintenance Manager.')}>
        <p>Setelah Maintenance Manager membuka akses edit, Anda dapat mengubah header dan item MT milik Anda (termasuk mengganti PN dengan PN yang sudah terdaftar di Master Part Number). Nomor MT tetap; MM approve lagi untuk mengunci.</p>
      </ConfirmDialog>
      <ConfirmDialog open={editOpen} title={`Buka akses edit MT untuk ${m.edit_requested_by_name || 'pengaju'}`} busy={act.busy} note={{ label: 'Catatan (opsional)' }} onClose={() => setEditOpen(false)}
        onConfirm={(note) => void run(() => rpc('mt_edit_open', { p_id: m.id, p_note: note }), 'Akses edit dibuka; MT kembali menunggu approval.')}>
        <p>MT yang sudah Approved kembali ke Pending Approval dan tidak dapat dibuatkan PO/RO selama diedit. Setelah pengaju selesai mengedit, approve MT lagi untuk mengunci kembali.</p>
      </ConfirmDialog>
      <Modal open={!!ed} onClose={() => setEd(null)} size="lg" title={`Edit MT ${m.no}`}
        footer={<><Button v="secondary" onClick={() => setEd(null)}>Batal</Button><Button busy={act.busy} onClick={saveEdit}>Simpan perubahan</Button></>}>
        {ed && <div className="space-y-4">
          <p className="text-[13px] text-ink-500">Nomor, sumber, jenis, dan seri MT tetap. Item yang sudah dikeluarkan atau dipesan tidak dapat dihapus atau diganti PN-nya, dan qty-nya tidak boleh kurang dari yang sudah dikeluarkan/dipesan.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="3. Requirement">{(fid) => <select id={fid} className="input" value={ed.hd.requirement} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, requirement: e.target.value } })}>{MT_REQUIREMENTS.map((r) => <option key={r}>{r}</option>)}{ed.hd.requirement === 'Procure' && <option>Procure</option>}</select>}</Field>
            {ed.hd.requirement === 'Others' && <Field label="Keterangan Others" required>{(fid) => <input id={fid} className="input" value={ed.hd.requirement_other} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, requirement_other: e.target.value } })} />}</Field>}
            <Field label="WO" className="sm:col-span-2 lg:col-span-3">{(fid) => <input id={fid} className="input font-mono" maxLength={200} value={ed.hd.header_wo} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, header_wo: e.target.value } })} />}</Field>
            <Field label="5. Customer">{(fid) => <input id={fid} className="input" value={ed.hd.customer} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, customer: e.target.value } })} />}</Field>
            <Field label="6. Description">{(fid) => <input id={fid} className="input" value={ed.hd.description} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, description: e.target.value } })} />}</Field>
            <Field label="7. Part Number">{(fid) => <input id={fid} className="input font-mono" value={ed.hd.header_pn} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, header_pn: e.target.value } })} />}</Field>
            <Field label="7. SN">{(fid) => <input id={fid} className="input font-mono" value={ed.hd.header_sn} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, header_sn: e.target.value } })} />}</Field>
            <Field label="8. ECD">{(fid) => <input id={fid} type="date" className="input" value={ed.hd.ecd} onChange={(e) => setEd({ ...ed, hd: { ...ed.hd, ecd: e.target.value } })} />}</Field>
          </div>
          <div className="space-y-2">{ed.items.map((x, k) => (
            <div key={x.key} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <Field label={`${k + 1}. Part Number`} className="sm:col-span-6 lg:col-span-5">{(fid) => x.locked
                ? <input id={fid} className="input font-mono" value={x.pn} disabled readOnly title="Sudah dikeluarkan / dipesan" />
                : <PnPicker id={fid} value={x.part_number_id} label={x.pn || undefined} onChange={(pn: PartNumber | null) => setEi(x.key, { part_number_id: pn?.id ?? null, pn: pn?.pn ?? '', uom: pn?.uom ?? '', sn: '' })} />}</Field>
              <Field label="UOM" className="sm:col-span-2 lg:col-span-2">{(fid) => <UomInput id={fid} value={x.uom} disabled={x.locked} onChange={(v) => setEi(x.key, { uom: v })} />}</Field>
              <Field label="Qty request" className="sm:col-span-2 lg:col-span-2">{(fid) => <NumberInput id={fid} value={x.qty} onChange={(n) => setEi(x.key, { qty: n })} />}</Field>
              <div className="flex justify-end sm:col-span-2 lg:col-span-3">{!x.locked && ed.items.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setEd({ ...ed, items: ed.items.filter((y) => y.key !== x.key) })}>Hapus</Button>}</div>
              {/* PN yang masih menunggu Engineering: catatannya ada di Request Notes Pengajuan PN */}
              {(x.part_number_id || !x.id || x.remarks) && <Field label="17. Remarks" required={!!x.part_number_id || !x.id} hint={moqNote(x) ? `Otomatis ditambahkan saat disimpan: ${moqNote(x)}` : undefined} className="sm:col-span-6 lg:col-span-12">{(fid) => <input id={fid} className="input" value={x.remarks} onChange={(e) => setEi(x.key, { remarks: e.target.value })} />}</Field>}
            </div>))}</div>
          <div className="flex flex-wrap gap-2"><Button size="sm" v="secondary" icon={Plus} onClick={() => setEd({ ...ed, items: [...ed.items, { key: `n${Date.now()}`, part_number_id: null, pn: '', uom: '', qty: 1, sn: '', remarks: '', locked: false, min: 0 }] })}>Tambah item</Button>
            <ItemImportButton title={`MT ${m.no}`} fields={['pn', 'description', 'qty', 'uom', 'remarks']} rule="required"
              onAdd={(its: ImportedItem[]) => setEd((e) => e && { ...e, items: mergeImported(e.items, (x) => !x.id && !x.part_number_id, its.map(({ row: r, pn: p }, k) => ({ key: `i${Date.now()}-${k}`, part_number_id: p!.id, pn: p!.pn, uom: r.uom || p!.uom, qty: r.qty, sn: '', remarks: r.remarks, locked: false, min: 0 }))) })} /></div>
        </div>}
      </Modal>
      <ConfirmDialog open={unapp} title="Batalkan approval MT" tone="danger" busy={act.busy} note={{ label: 'Alasan', required: true }} onClose={() => setUnapp(false)} onConfirm={(note) => void run(() => rpc('mt_unapprove', { p_id: m.id, p_note: note }), 'Approval dibatalkan; MT kembali menunggu approval.')}>
        <p>MT kembali ke Pending Approval dan tidak dapat dibuatkan Pick List, PO, atau RO sampai disetujui lagi. Pembuat MT dapat langsung mengeditnya. Stok yang sudah dikunci saat stock check tetap dikunci untuk MT ini.</p>
      </ConfirmDialog>
      <ConfirmDialog open={cancel} title="Batalkan MT" tone="danger" busy={act.busy} note={{ label: 'Alasan', required: true }} onClose={() => setCancel(false)} onConfirm={(note) => void run(() => rpc('mt_cancel', { p_id: m.id, p_note: note }), 'MT dibatalkan; stok yang dikunci sudah dibebaskan.')}>
        <p>Qty yang dikunci MT ini sejak stock check langsung kembali ke Available di Inventory Stock dan dapat dipakai MT lain.</p>
      </ConfirmDialog>
      <ConfirmDialog open={close} title="Tutup MT dengan saldo tersisa" busy={act.busy} note={{ label: 'Alasan penutupan', required: true }} onClose={() => setClose(false)} onConfirm={(note) => void run(() => rpc('mt_close', { p_id: m.id, p_note: note }), 'MT ditutup.')}>
        <p>Sisa saldo tidak akan dikeluarkan lagi dan stok yang masih dikunci MT ini kembali ke Available. Tidak dapat dilakukan bila masih ada item PO dari MT ini yang belum diterima.</p>
      </ConfirmDialog>
    </>
  )
}
