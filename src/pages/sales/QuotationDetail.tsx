import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Ban, CheckCircle2, Link2, Pencil, Send, Undo2, XCircle, Forward, PenLine } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, ROLE_LABEL } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, today } from '@/lib/format'
import { quoteTotals } from '@/lib/rules'
import type { JobOrder, MaterialTicket, PartNumber, PnRequest, Quotation, QuotationForward, QuotationItem, QuotationStatus } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { Stepper, type Step } from '@/components/ui/anime'
import { AttachmentsPanel, AuditTrail, DocNo, PnPicker } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'
import { SignaturePad } from '@/components/ui/SignaturePad'
import { ProductionProgress } from '@/components/ProductionProgress'
import { CurrencyPanel } from '@/components/PrintCurrencyFields'
import { WORK_PACKAGE_FIELDS } from '@/forms/dto'

async function load(id: string) {
  const q = await must<Quotation>(sb().from('quotations').select('*').eq('id', id).single())
  const [items, fwd, reqs, jos, mts] = await Promise.all([
    must<QuotationItem[]>(sb().from('quotation_items').select('*').eq('quotation_id', id).order('line_no')),
    must<QuotationForward[]>(sb().from('quotation_forwards').select('*').eq('quotation_id', id).order('forwarded_at', { ascending: false })),
    must<PnRequest[]>(sb().from('pn_requests').select('*').eq('quotation_id', id)),
    must<JobOrder[]>(sb().from('job_orders').select('*').eq('quotation_id', id)),
    must<MaterialTicket[]>(sb().from('material_tickets').select('*').eq('quotation_id', id)),
  ])
  return { q, items, fwd, reqs, jos, mts }
}

export default function QuotationDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => load(id), [id])
  const [dlg, setDlg] = useState<null | { to: QuotationStatus; title: string; needNote: boolean; tone: 'primary' | 'danger' | 'success' }>(null)
  const [approve, setApprove] = useState(false); const [apDate, setApDate] = useState(today()); const [apRef, setApRef] = useState('')
  const [fwdOpen, setFwdOpen] = useState(false)
  const [signer, setSigner] = useState(''); const [csig, setCsig] = useState<string | null>(null); const [signOpen, setSignOpen] = useState(false)
  const [link, setLink] = useState<QuotationItem | null>(null); const [linkPn, setLinkPn] = useState<PartNumber | null>(null)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Quotation tidak ditemukan.')} retry={reload} /></PageBody>
  const { q, items, fwd, reqs, jos, mts } = data
  const sales = canDo(role, 'quotation.manage')
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setDlg(null); setApprove(false); setFwdOpen(false); setLink(null); setSignOpen(false); reload() } catch (e) { toast('error', (e as Error).message) } })
  const openSign = () => { setSigner(q.customer_signer_name || q.attention); setCsig(q.customer_signature) }
  const tot = quoteTotals(items, q.tax_rate)
  const unlinked = items.filter((i) => !i.part_number_id)
  const activeFwd = fwd.find((f) => f.status !== 'Returned')
  const steps: Step[] = [
    { label: 'Draft', state: 'done' },
    { label: 'Dikirim ke customer', state: q.status === 'Draft' ? 'todo' : 'done' },
    { label: 'Approval customer', state: q.status === 'Approved' ? 'done' : q.status === 'Rejected' || q.status === 'Cancelled' ? 'blocked' : q.status === 'Submitted' ? 'now' : 'todo', sub: q.status === 'Approved' ? fmtDate(q.customer_approval_date) : q.status === 'Rejected' ? 'Ditolak' : undefined },
    ...(q.type === 'RQ' ? [
      { label: 'Diteruskan ke PPIC', state: activeFwd?.status === 'Accepted' ? 'done' : activeFwd ? 'now' : q.status === 'Approved' ? 'now' : 'todo', sub: activeFwd ? activeFwd.status : undefined } as Step,
      { label: 'Job Order', state: jos.length ? 'done' : 'todo', sub: jos[0]?.jo_no } as Step,
    ] : [{ label: 'Selesai', state: q.status === 'Approved' ? 'done' : 'todo' } as Step]),
  ]
  const itemCols: Column<QuotationItem>[] = [
    { key: 'no', header: 'No', cell: (i) => i.line_no, mobile: 'hide' },
    { key: 'pn', header: 'PN', mobile: 'title', cell: (i) => <span className="font-mono">{i.pn}</span> },
    { key: 'desc', header: 'Description', cell: (i) => <>{i.section && <span className="block text-[11.5px] font-semibold text-ink-800">{i.section}</span>}{i.description}</> },
    { key: 'm', header: 'Master PN', cell: (i) => i.part_number_id ? <Badge tone="green">Terdaftar</Badge> : <span className="inline-flex flex-wrap items-center gap-1"><Badge tone="amber">Belum terdaftar</Badge>{sales && q.status === 'Approved' && <Button size="sm" v="ghost" icon={Link2} onClick={() => { setLink(i); setLinkPn(null) }}>Tautkan</Button>}</span> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'price', header: 'Unit price', align: 'right', cell: (i) => fmtMoney(i.unit_price, q.currency) },
    { key: 'amt', header: 'Amount', align: 'right', cell: (i) => fmtMoney(i.qty * i.unit_price, q.currency) },
    ...(q.type === 'SQ' ? [{ key: 'cond', header: 'Cond', cell: (i: QuotationItem) => i.cond || '-' }] : []),
    { key: 'tat', header: q.type === 'SQ' ? 'Lead Time' : 'TAT', cell: (i) => i.tat || '-' },
    ...(items.some((i) => i.note) ? [{ key: 'rem', header: 'Remarks', cell: (i: QuotationItem) => i.note || '-' }] : []),
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{q.no}<StatusBadge value={q.status} /></span>} crumbs={[{ label: 'Sales' }, { label: q.type, to: `/sales/${q.type.toLowerCase()}` }, { label: q.no }]}
        subtitle={`${q.customer_snapshot.name} · ${q.subject}`}
        actions={<>
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav(`/sales/${q.type.toLowerCase()}`)}>Daftar</Button>
          <PrintButton kind={q.type === 'RQ' ? 'rq' : 'sq'} id={q.id} />
          {sales && q.status === 'Draft' && <><Button v="secondary" icon={Pencil} onClick={() => nav(`/sales/q/${q.id}/edit`)}>Ubah</Button><Button icon={Send} busy={act.busy} onClick={() => void run(() => rpc('quotation_transition', { p_id: q.id, p_to: 'Submitted', p_note: '', p_approval_date: null, p_approval_ref: '' }), 'Quotation ditandai terkirim ke customer.')}>Kirim ke customer</Button></>}
          {sales && q.status === 'Submitted' && <>
            <Button v="secondary" icon={Undo2} onClick={() => setDlg({ to: 'Draft', title: 'Kembalikan ke Draft (revisi)', needNote: true, tone: 'primary' })}>Revisi</Button>
            <Button v="danger" icon={XCircle} onClick={() => setDlg({ to: 'Rejected', title: 'Catat penolakan customer', needNote: true, tone: 'danger' })}>Ditolak customer</Button>
            <Button v="success" icon={CheckCircle2} onClick={() => { openSign(); setApprove(true) }}>Approval customer</Button></>}
          {sales && (q.status === 'Draft' || q.status === 'Submitted') && <Button v="ghost" icon={Ban} onClick={() => setDlg({ to: 'Cancelled', title: 'Batalkan quotation', needNote: true, tone: 'danger' })}>Batalkan</Button>}
          {sales && q.status === 'Approved' && q.type === 'RQ' && !activeFwd && <Button icon={Forward} onClick={() => setFwdOpen(true)}>Teruskan ke PPIC</Button>}
          {sales && (q.status === 'Submitted' || q.status === 'Approved') && <Button v="secondary" icon={PenLine} onClick={() => { openSign(); setSignOpen(true) }}>{q.customer_signature ? 'Ubah TTD customer' : 'TTD customer'}</Button>}
        </>} />
      <PageBody>
        <Card><Stepper steps={steps} /></Card>
        {q.status === 'Submitted' && <Alert kind="info" title="Menunggu approval customer">Quotation belum menjadi pekerjaan produksi. Data tetap di proses Sales sampai approval dicatat.</Alert>}
        {q.status === 'Approved' && unlinked.length > 0 && <Alert kind="warn" title={`${unlinked.length} PN belum terdaftar di Master`}>Pengajuan sudah diteruskan ke Engineering. Penerusan ke produksi menunggu PN terdaftar, atau Sales menautkan baris ke PN yang sudah ada.</Alert>}
        {fwd.some((f) => f.status === 'Returned') && !activeFwd && <Alert kind="error" title="Dikembalikan PPIC untuk input ulang">{fwd.find((f) => f.status === 'Returned')?.response_note}</Alert>}
        <Card title="Informasi quotation">
          <KVGrid>
            <KV k="Jenis" v={q.type} /><KV k="Tanggal" v={fmtDate(q.quote_date)} /><KV k="Customer" v={q.customer_snapshot.name} />
            {q.type === 'RQ' && <KV k="Jalur" v={q.shop} />}<KV k="Reference" v={q.reference} /><KV k="Valid until" v={fmtDate(q.valid_until)} /><KV k="Attention" v={q.attention} />
            <KV k="Perusahaan (PT)" v={q.issuer?.name} />
            <KV k="Payment terms" v={q.payment_terms} /><KV k="Prepared by" v={`${q.prepared_by_name}${q.prepared_by_title ? ' · ' + q.prepared_by_title : ''}`} /><KV k="Approval customer" v={q.customer_approval_date ? `${fmtDate(q.customer_approval_date)}${q.customer_approval_ref ? ' · ' + q.customer_approval_ref : ''}` : '-'} />
            {q.status_note && <KV k="Catatan status" v={q.status_note} />}
          </KVGrid>
        </Card>
        {q.type === 'RQ' && q.work_package && Object.keys(q.work_package).length > 0 && <Card title="Work Package"><KVGrid>{WORK_PACKAGE_FIELDS.map((f) => <KV key={f.key} k={f.label} v={q.work_package?.[f.key] || '-'} />)}</KVGrid></Card>}
        {q.conditions.length > 0 && <Card title={`Standard Conditions (${q.conditions.length} baris)`}><ul className="space-y-0.5 text-[12.5px] text-ink-700">{q.conditions.map((c, k) => <li key={k} className={/[A-Z]/.test(c) && !/[a-z]/.test(c) ? 'pt-1 font-semibold text-ink-900' : /^\s*[a-z][.)]\s/.test(c) ? 'pl-4' : ''}>{c}</li>)}</ul></Card>}
        <Card title="Item" pad={false}>
          <DataTable columns={itemCols} rows={items} />
          <dl className="ml-auto w-full max-w-xs space-y-1 px-4 py-3 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, q.currency)}</dd></div>
            <div className="flex justify-between"><dt>Vat ({q.tax_rate}%)</dt><dd className="tabular">{fmtMoney(tot.tax, q.currency)}</dd></div>
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.grand, q.currency)}</dd></div>
          </dl>
        </Card>
        <CurrencyPanel doc="quotation" id={q.id} currency={q.currency} printCur={q.print_currency} rate={q.fx_rate} total={tot.grand} canEdit={false} onSaved={reload} />
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Penerusan & dokumen lanjutan">
            <div className="space-y-3 text-[13px]">
              {fwd.length === 0 && jos.length === 0 && mts.length === 0 && <p className="text-ink-500">Belum diteruskan ke proses produksi/material.</p>}
              {fwd.map((f) => <div key={f.id} className="rounded-lg border border-ink-200 p-3"><div className="flex flex-wrap items-center gap-2"><Badge>{f.status}</Badge><span>ke {ROLE_LABEL[f.target_role]}</span><span className="text-xs text-ink-500">{fmtDateTime(f.forwarded_at)}</span></div>{f.note && <p className="mt-1 text-ink-600">{f.note}</p>}{f.response_note && <p className="mt-1 text-ink-800">Respon: {f.response_note}</p>}</div>)}
              {jos.map((j) => <p key={j.id}>Job Order <Link className="font-mono text-brand-600 hover:underline" to={`/jo/${j.id}`}>{j.jo_no}</Link></p>)}
              {mts.map((m) => <p key={m.id}>Material Ticket <Link className="font-mono text-brand-600 hover:underline" to={`/mt/${m.id}`}>{m.no}</Link> <Badge>{m.stage}</Badge></p>)}
            </div>
          </Card>
          <Card title="Pengajuan PN ke Engineering">
            {reqs.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada.</p> : <ul className="space-y-2 text-[13px]">{reqs.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2"><DocNo>{r.pn}</DocNo><span>{r.description}</span><Badge>{r.status}</Badge>{r.response_note && <span className="text-ink-500">· {r.response_note}</span>}</li>)}</ul>}
          </Card>
        </div>
        <ProductionProgress kind="quotation" id={q.id} />
        <Card title="Tanda tangan">
          <div className="grid gap-4 sm:grid-cols-2 text-[13px]">
            <div><p className="mb-1 text-xs font-semibold text-ink-700">Authorized Signature</p>{q.prepared_signature ? <img src={q.prepared_signature} alt="Tanda tangan Sales" className="h-20 max-w-60 object-contain" /> : <p className="text-ink-500">Belum ada tanda tangan digital.</p>}<p className="mt-1">{q.prepared_by_name}{q.prepared_by_title && <span className="text-ink-500"> · {q.prepared_by_title}</span>}</p></div>
            <div><p className="mb-1 text-xs font-semibold text-ink-700">Approved by Customer</p>{q.customer_signature ? <img src={q.customer_signature} alt="Tanda tangan customer" className="h-20 max-w-60 object-contain" /> : <p className="text-ink-500">Belum ditandatangani.</p>}{q.customer_signer_name && <p className="mt-1">{q.customer_signer_name}</p>}</div>
          </div>
        </Card>
        <AttachmentsPanel docType="quotation" docId={q.id} canUpload={sales} />
        <AuditTrail docType="quotation" docId={q.id} title="Histori status quotation" />
      </PageBody>

      <ConfirmDialog open={!!dlg} title={dlg?.title ?? ''} tone={dlg?.tone} busy={act.busy} note={{ label: 'Catatan / alasan', required: dlg?.needNote }}
        onClose={() => setDlg(null)} onConfirm={(note) => dlg && void run(() => rpc('quotation_transition', { p_id: q.id, p_to: dlg.to, p_note: note, p_approval_date: null, p_approval_ref: '' }), `Status menjadi ${dlg.to}.`)} />
      <Modal open={approve} onClose={() => setApprove(false)} title="Catat approval customer"
        footer={<><Button v="secondary" onClick={() => setApprove(false)}>Batal</Button><Button v="success" busy={act.busy} disabled={!apDate || (!!csig && !signer.trim())} onClick={() => void run(async () => {
          await rpc('quotation_transition', { p_id: q.id, p_to: 'Approved', p_note: '', p_approval_date: apDate, p_approval_ref: apRef })
          if (csig) await rpc('quotation_customer_sign', { p_id: q.id, p_name: signer, p_signature: csig })
        }, 'Approval customer dicatat.')}>Simpan approval</Button></>}>
        <div className="space-y-3">
          <Field label="Tanggal approval customer" required>{(fid) => <input id={fid} type="date" className="input" value={apDate} onChange={(e) => setApDate(e.target.value)} />}</Field>
          <Field label="Referensi approval" hint="Mis. nomor PO/WO/email customer. Unggah buktinya pada Dokumen pendukung.">{(fid) => <input id={fid} className="input" value={apRef} onChange={(e) => setApRef(e.target.value)} />}</Field>
          <Field label="Nama penanda tangan customer" hint="Wajib bila menambahkan tanda tangan.">{(fid) => <input id={fid} className="input" value={signer} onChange={(e) => setSigner(e.target.value)} />}</Field>
          <SignaturePad label="Tanda tangan digital customer (opsional)" value={csig} onChange={setCsig} />
          {unlinked.length > 0 && <Alert kind="info">{unlinked.length} PN belum terdaftar akan otomatis diajukan ke Engineering.</Alert>}
        </div>
      </Modal>
      <Modal open={signOpen} onClose={() => setSignOpen(false)} title="Tanda tangan digital customer"
        footer={<><Button v="secondary" onClick={() => setSignOpen(false)}>Batal</Button><Button busy={act.busy} disabled={!signer.trim() || !csig} onClick={() => void run(() => rpc('quotation_customer_sign', { p_id: q.id, p_name: signer, p_signature: csig }), 'Tanda tangan customer disimpan.')}>Simpan</Button></>}>
        <div className="space-y-3">
          <Field label="Nama penanda tangan customer" required>{(fid) => <input id={fid} className="input" value={signer} onChange={(e) => setSigner(e.target.value)} />}</Field>
          <SignaturePad label="Tanda tangan" value={csig} onChange={setCsig} />
        </div>
      </Modal>
      <ConfirmDialog open={fwdOpen} title={`Teruskan ke PPIC ${q.shop}`} busy={act.busy} note={{ label: 'Catatan untuk PPIC' }} onClose={() => setFwdOpen(false)}
        onConfirm={(note) => void run(() => rpc('quotation_forward', { p_id: q.id, p_note: note }), 'RQ diteruskan ke PPIC.')}>
        <p>PPIC akan mengonfirmasi dengan menerbitkan Job Order, atau mengembalikan ke Sales bila perlu input ulang.</p>
      </ConfirmDialog>
      <Modal open={!!link} onClose={() => setLink(null)} title={`Tautkan baris ${link?.line_no} ke Master PN`}
        footer={<><Button v="secondary" onClick={() => setLink(null)}>Batal</Button><Button busy={act.busy} disabled={!linkPn} onClick={() => link && linkPn && void run(() => rpc('quotation_link_pn', { p_item_id: link.id, p_part_number_id: linkPn.id }), 'Baris ditautkan ke Master PN.')}>Tautkan</Button></>}>
        <div className="space-y-3 text-[13px]"><p>PN pada quotation: <b className="font-mono">{link?.pn}</b> — {link?.description}. Teks quotation yang sudah dikirim tidak berubah.</p>
          <Field label="PN di Master">{(fid) => <PnPicker id={fid} value={linkPn?.id ?? null} label={linkPn?.pn} onChange={setLinkPn} />}</Field></div>
      </Modal>
    </>
  )
}
