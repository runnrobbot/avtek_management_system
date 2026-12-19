import { useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, ClipboardList, ShieldCheck, Undo2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import { returnable } from '@/lib/rules'
import type { JobOrder, LedgerRow, MaterialTicket, PickList, PickListItem, ReceivingNotice } from '@/lib/types'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge, Tabs } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, DocNo } from '@/components/shared'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { PrintButton } from '@/print/PrintPreview'

type Row = PickList & { material_tickets: { no: string } | null; job_orders: { jo_no: string } | null; receiving_notices: { no: string } | null }
function PlList() {
  const nav = useNavigate(); const [sp] = useSearchParams()
  const [kind, setKind] = useState<'ISSUE' | 'RETURN'>(sp.get('kind') === 'RETURN' ? 'RETURN' : 'ISSUE')
  const t = useServerTable<Row>({ table: 'pick_lists', select: '*, material_tickets(no), job_orders(jo_no), receiving_notices(no)', searchCols: ['no', 'name', 'wo'], eq: { kind }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<Row>[] = [
    { key: 'no', header: 'No', sortKey: 'no', mobile: 'title', cell: (p) => <DocNo>{p.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'pl_date', cell: (p) => fmtDate(p.pl_date) },
    { key: 'mt', header: 'MT / RN', cell: (p) => <span className="font-mono text-[12px]">{p.material_tickets?.no ?? (p.receiving_notices ? `RN ${p.receiving_notices.no}` : '-')}</span> },
    { key: 'jo', header: 'J.O', cell: (p) => p.job_orders?.jo_no ?? '-' },
    { key: 'name', header: kind === 'ISSUE' ? 'Diambil oleh' : 'Dikembalikan oleh', cell: (p) => p.name },
    { key: 'duty', header: 'Person on duty', cell: (p) => p.on_duty_name || '-' },
    { key: 'st', header: 'Status', cell: (p) => <Badge>{p.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Pick List & Material Return (AT-074)" crumbs={[{ label: 'Inventory' }, { label: 'Pick List' }]}
        subtitle="Pick List diterbitkan Store dari MT yang disetujui. Material berlebih dikembalikan Production dengan referensi Pick List asal dan diverifikasi Store sebelum masuk stok." />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={kind} onChange={setKind} tabs={[{ value: 'ISSUE', label: 'Pengeluaran' }, { value: 'RETURN', label: 'Pengembalian' }]} /><SearchInput value={t.search} onChange={t.setSearch} placeholder="No, nama, W.O" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(p) => nav(`/picklists/${p.id}`)}
            empty={<EmptyState icon={ClipboardList} title={kind === 'ISSUE' ? 'Belum ada Pick List' : 'Belum ada material return'}>{kind === 'ISSUE' && 'Pick List dibuat dari halaman Material Ticket yang sudah disetujui.'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

function PlDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const p = await must<PickList>(sb().from('pick_lists').select('*').eq('id', id).single())
    const [items, mt, rn, jo, ref, returns, ledger] = await Promise.all([
      must<PickListItem[]>(sb().from('pick_list_items').select('*').eq('pick_list_id', id).order('line_no')),
      p.mt_id ? must<MaterialTicket>(sb().from('material_tickets').select('*').eq('id', p.mt_id).single()) : null,
      p.rn_id ? must<Pick<ReceivingNotice, 'id' | 'no'>>(sb().from('receiving_notices').select('id, no').eq('id', p.rn_id).single()) : null,
      p.jo_id ? must<JobOrder>(sb().from('job_orders').select('*').eq('id', p.jo_id).single()) : null,
      p.ref_issue_id ? must<PickList>(sb().from('pick_lists').select('*').eq('id', p.ref_issue_id).single()) : null,
      p.kind === 'ISSUE' ? must<PickList[]>(sb().from('pick_lists').select('*').eq('ref_issue_id', id).order('created_at')) : [],
      must<LedgerRow[]>(sb().from('stock_ledger').select('*').eq('doc_id', id).order('id')).catch(() => [] as LedgerRow[]),
    ])
    const retItems = returns.length ? await must<PickListItem[]>(sb().from('pick_list_items').select('*').in('pick_list_id', returns.map((r) => r.id))) : []
    return { p, items, mt, rn, jo, ref, returns, retItems, ledger }
  }, [id])
  const [ret, setRet] = useState<Record<string, { qty: number; remarks: string }> | null>(null); const [retNote, setRetNote] = useState('')
  const [verify, setVerify] = useState<'Available' | 'Hold' | null>(null); const [vNote, setVNote] = useState('')
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Dokumen tidak ditemukan.')} retry={reload} /></PageBody>
  const { p, items, mt, rn, jo, ref, returns, retItems, ledger } = data
  const returnedBefore = (itemId: string) => retItems.filter((r) => r.ref_item_id === itemId).reduce((n, r) => n + r.qty, 0)
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setRet(null); setVerify(null); reload() } catch (e) { toast('error', (e as Error).message) } })
  const cols: Column<PickListItem>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'desc', header: 'Description', mobile: 'title', cell: (i) => i.description },
    { key: 'pn', header: 'Part No./Type', cell: (i) => <span className="font-mono">{i.pn}</span> },
    { key: 'qty', header: 'Quantity', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    ...(p.kind === 'ISSUE' ? [{ key: 'ret', header: 'Sudah dikembalikan', align: 'right' as const, cell: (i: PickListItem) => fmtQty(returnedBefore(i.id)) }] : []),
    { key: 'rem', header: 'Remaks', cell: (i) => i.remarks || '-' },
  ]
  const anyReturnable = items.some((i) => returnable(i.qty, returnedBefore(i.id)) > 0)
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{p.kind === 'ISSUE' ? 'Pick List' : 'Material Return'} {p.no}<StatusBadge value={p.status} /></span>}
        crumbs={[{ label: 'Inventory' }, { label: 'Pick List', to: '/picklists' }, { label: p.no }]} subtitle={`${mt ? `MT ${mt.no}` : rn ? `Lanjutan RN RO ${rn.no} (stok sementara)` : ''}${jo ? ` · JO ${jo.jo_no}` : ''}`}
        actions={<>
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/picklists')}>Daftar</Button>
          <PrintButton kind="pl" id={p.id} />
          <CorrectionButton doc="pl" id={p.id} ownerId={p.created_by} title={`${p.kind === 'ISSUE' ? 'Pick List' : 'Material Return'} ${p.no}`} onSaved={reload} values={p as unknown as Record<string, unknown>}
            fields={[{ key: 'name', label: 'Name', required: true }, { key: 'wo', label: 'WO' }, ...(p.kind === 'ISSUE' ? [{ key: 'take_at', label: 'Take at' }] : [{ key: 'return_at', label: 'Return at' }]),
              { key: 'received_by_name', label: 'Received by' }, { key: 'on_duty_name', label: 'On duty' }, { key: 'note', label: 'Catatan', type: 'textarea' }]}
            itemFields={[{ key: 'remarks', label: 'Remaks' }]} items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn}`, values: i as unknown as Record<string, unknown> }))} />
          {p.kind === 'ISSUE' && !p.rn_id && canDo(role, 'pl.return') && anyReturnable && <Button icon={Undo2} onClick={() => { setRet(Object.fromEntries(items.map((i) => [i.id, { qty: 0, remarks: '' }]))); setRetNote('') }}>Kembalikan material berlebih</Button>}
          {p.kind === 'RETURN' && p.status === 'Pending Verification' && canDo(role, 'pl.verify') && <><Button v="secondary" onClick={() => { setVerify('Hold'); setVNote('') }}>Verifikasi → Hold</Button><Button v="success" icon={ShieldCheck} onClick={() => { setVerify('Available'); setVNote('') }}>Verifikasi → Available</Button></>}
        </>} />
      <PageBody>
        {p.kind === 'RETURN' && p.status === 'Pending Verification' && <Alert kind="warn" title="Menunggu verifikasi Store">Stok belum bertambah sampai Store memverifikasi kondisi material yang dikembalikan.</Alert>}
        <Card title="Header (AT-074)">
          <KVGrid>
            <KV k="NAME" v={p.name} /><KV k="J.O" v={jo ? <Link className="text-brand-600 hover:underline" to={`/jo/${jo.id}`}>{jo.jo_no}</Link> : '-'} /><KV k="DATE" v={fmtDate(p.pl_date)} /><KV k="W.O" v={p.wo} />
            <KV k="TAKE AT" v={p.take_at} /><KV k="RETURN AT" v={p.return_at} /><KV k="Kategori" v={p.categories.join(', ')} />{mt && <KV k="MT" v={<Link className="font-mono text-brand-600 hover:underline" to={`/mt/${mt.id}`}>{mt.no}</Link>} />}
            {rn && <KV k="RN RO (stok sementara)" v={<Link className="font-mono text-brand-600 hover:underline" to={`/receiving/${rn.id}`}>{rn.no}</Link>} />}
            <KV k="Received by" v={p.received_by_name} /><KV k="Person on duty" v={p.on_duty_name} />
            {ref && <KV k="Pick List asal" v={<Link className="font-mono text-brand-600 hover:underline" to={`/picklists/${ref.id}`}>{ref.no}</Link>} />}
            {p.verified_at && <KV k="Diverifikasi" v={`${p.verified_condition} · ${fmtDateTime(p.verified_at)}`} />}
            {p.note && <KV k="Catatan" v={p.note} />}
          </KVGrid>
        </Card>
        <Card title="Item" pad={false}><DataTable columns={cols} rows={items} /></Card>
        {p.kind === 'ISSUE' && returns.length > 0 && <Card title="Material return dari Pick List ini" pad={false}><ul className="divide-y divide-ink-100">{returns.map((r) => <li key={r.id}><Link to={`/picklists/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><DocNo>{r.no}</DocNo><Badge>{r.status}</Badge><span className="ml-auto text-xs text-ink-500">{fmtDate(r.pl_date)}</span></Link></li>)}</ul></Card>}
        {ledger.length > 0 && <Card title="Pergerakan stok (ledger)" pad={false}><ul className="divide-y divide-ink-100 text-[13px]">{ledger.map((l) => <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2"><Badge tone={l.qty < 0 ? 'brand' : 'green'}>{l.movement}</Badge><span className="tabular font-semibold">{l.qty > 0 ? '+' : ''}{fmtQty(l.qty)}</span><span className="text-ink-500">saldo lot {fmtQty(l.lot_qty_after)} ({l.lot_status_after})</span><span className="ml-auto text-xs text-ink-400">{fmtDateTime(l.at)}</span></li>)}</ul></Card>}
        <AttachmentsPanel docType="pl" docId={p.id} canUpload={canDo(role, 'pl.issue') || canDo(role, 'pl.return')} />
        <AuditTrail docType="pl" docId={p.id} />
      </PageBody>
      <Modal open={!!ret} onClose={() => setRet(null)} size="lg" title={`Material return dari ${p.no}`}
        footer={<><Button v="secondary" onClick={() => setRet(null)}>Batal</Button><Button busy={act.busy} onClick={() => ret && void run(async () => {
          const lines = Object.entries(ret).filter(([, x]) => x.qty > 0).map(([ref_item_id, x]) => ({ ref_item_id, qty: x.qty, remarks: x.remarks }))
          if (!lines.length) throw new Error('Isi qty return minimal satu item.')
          const rid = await rpc<string>('pl_return_create', { p_issue_id: p.id, p: { note: retNote }, p_lines: lines }); nav(`/picklists/${rid}`)
        }, 'Return dibuat; menunggu verifikasi Store.')}>Ajukan return</Button></>}>
        <div className="space-y-2">
          {items.map((i) => { const max = returnable(i.qty, returnedBefore(i.id)); const x = ret?.[i.id]; return x && (
            <div key={i.id} className="grid items-end gap-2 rounded-lg border border-ink-200 p-3 sm:grid-cols-5">
              <div className="sm:col-span-2"><p className="font-mono text-[13px]">{i.pn}</p><p className="text-xs text-ink-500">{i.description} · dapat dikembalikan {fmtQty(max)}</p></div>
              <Field label="Qty return">{(fid) => <input id={fid} type="number" min={0} max={max} step="any" disabled={max === 0} className="input" value={x.qty} onChange={(e) => setRet({ ...ret!, [i.id]: { ...x, qty: Number(e.target.value) } })} />}</Field>
              <Field label="Remaks" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={x.remarks} placeholder="Kelebihan material" onChange={(e) => setRet({ ...ret!, [i.id]: { ...x, remarks: e.target.value } })} />}</Field>
            </div>) })}
          <Field label="Catatan">{(fid) => <input id={fid} className="input" value={retNote} onChange={(e) => setRetNote(e.target.value)} />}</Field>
        </div>
      </Modal>
      <Modal open={!!verify} onClose={() => setVerify(null)} title={`Verifikasi return → ${verify}`}
        footer={<><Button v="secondary" onClick={() => setVerify(null)}>Batal</Button><Button v={verify === 'Available' ? 'success' : 'primary'} busy={act.busy} disabled={verify === 'Hold' && !vNote.trim()} onClick={() => verify && void run(() => rpc('pl_return_verify', { p_id: p.id, p_condition: verify, p_note: vNote }), 'Return diverifikasi dan tercatat di ledger.')}>Verifikasi</Button></>}>
        <div className="space-y-3 text-[13px]">
          <p>{verify === 'Available' ? 'Material kembali ke stok tersedia (lot asal bila masih Available, atau lot baru).' : 'Material dicatat sebagai lot Hold dan tidak dihitung tersedia.'}</p>
          <Field label="Catatan" required={verify === 'Hold'}>{(fid) => <textarea id={fid} className="input min-h-20" value={vNote} onChange={(e) => setVNote(e.target.value)} />}</Field>
        </div>
      </Modal>
    </>
  )
}

export default function PickLists() {
  return <Routes><Route index element={<PlList />} /><Route path=":id" element={<PlDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
