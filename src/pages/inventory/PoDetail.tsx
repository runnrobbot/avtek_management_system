import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Ban, PackageCheck, StickyNote } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtPrice, fmtQty } from '@/lib/format'
import { poChargesOf, poOutstanding, poTotals } from '@/lib/rules'
import { PO_DOCS } from '@/forms/dto'
import type { PoItem, PurchaseOrder, ReceivingNotice, RnItem } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, ErrorState, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, DocNo } from '@/components/shared'
import { EximPanel } from '@/components/EximPanel'
import { CostPanel } from '@/components/CostPanel'
import { PrintFieldsPanel } from '@/components/PrintFieldsPanel'
import { CurrencyPanel } from '@/components/PrintCurrencyFields'
import { ExtraFieldsPanel, quotationNo } from '@/components/ExtraFieldsPanel'
import { PrintButton } from '@/print/PrintPreview'

type PoLine = PoItem & { material_tickets: { no: string } | null }
async function load(id: string) {
  const o = await must<PurchaseOrder>(sb().from('purchase_orders').select('*').eq('id', id).single())
  const items = await must<PoLine[]>(sb().from('po_items').select('*, material_tickets(no)').eq('po_id', id).order('line_no'))
  const rnItems = items.length ? await must<RnItem[]>(sb().from('rn_items').select('*').in('po_item_id', items.map((i) => i.id))) : []
  const rns = rnItems.length ? await must<ReceivingNotice[]>(sb().from('receiving_notices').select('*').in('id', [...new Set(rnItems.map((r) => r.rn_id))]).order('created_at')) : []
  const sqNo = await quotationNo('SQ', o.sq_id)
  return { o, items, rnItems, rns, sqNo }
}

export default function PoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => load(id), [id])
  const [cancel, setCancel] = useState(false); const [note, setNote] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('PO tidak ditemukan.')} retry={reload} /></PageBody>
  const { o, items, rnItems, rns, sqNo } = data
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setCancel(false); setNote(false); reload() } catch (e) { toast('error', (e as Error).message) } })
  const tot = poTotals(items, o.vat_rate, o.other_amount, poChargesOf(o))
  const open = o.status === 'Issued' || o.status === 'Partially Received'
  const cols: Column<PoLine>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span><span className="block text-xs text-ink-500">{i.description}</span>{i.remarks && <span className="block text-xs italic text-ink-500">{i.remarks}</span>}</> },
    { key: 'vendor', header: 'Vendor', cell: (i) => i.vendor_name || '-' },
    { key: 'mt', header: 'Ref MT', cell: (i) => i.mt_id ? <Link className="font-mono text-[12px] text-brand-600 hover:underline" to={`/mt/${i.mt_id}`}>{i.material_tickets?.no}</Link> : <span className="text-ink-400">tanpa MT</span> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => i.moq_note ? <span>{fmtQty(i.qty)} {i.uom}<span className="block text-[11px] text-amber-700">MOQ · MT {fmtQty(Number(i.mt_qty ?? i.qty))}: {i.moq_note}</span></span> : `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'cond', header: 'Cond / lead', cell: (i) => `${i.condition} · ${i.lead_time || '-'}` },
    { key: 'price', header: 'Unit price', align: 'right', cell: (i) => fmtPrice(i.unit_price, o.currency) },
    { key: 'amt', header: 'Amount', align: 'right', cell: (i) => fmtMoney(i.qty * i.unit_price, o.currency) },
    { key: 'rcv', header: 'Accepted', align: 'right', cell: (i) => fmtQty(i.qty_received) },
    { key: 'out', header: 'Outstanding', align: 'right', cell: (i) => <b>{fmtQty(poOutstanding(i, rnItems))}</b> },
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Purchase Order {o.no}<StatusBadge value={o.status} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order', to: '/purchasing/po' }, { label: o.no }]} subtitle={o.vendor_name}
        actions={<>
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/po')}>Daftar</Button>
          <PrintButton kind="po" id={o.id} />
          {canDo(role, 'rn.create') && open && <Button icon={PackageCheck} onClick={() => nav(`/receiving/new?source=PO&po=${o.id}`)}>Buat Receiving Notice</Button>}
          {canDo(role, 'po.create') && <Button v="ghost" icon={StickyNote} onClick={() => setNote(true)}>Catatan internal</Button>}
          {canDo(role, 'po.create') && o.status === 'Issued' && rns.length === 0 && <Button v="ghost" icon={Ban} onClick={() => setCancel(true)}>Batalkan</Button>}
        </>} />
      <PageBody>
        {o.status === 'Cancelled' && <Alert kind="error" title="PO dibatalkan">{o.cancel_reason}</Alert>}
        <Card title="Header (AT-069)">
          <KVGrid>
            <KV k="PO #" v={o.no} mono /><KV k="Date" v={fmtDate(o.po_date)} /><KV k="Reff" v={o.reference} /><KV k="Vendor" v={o.vendor_lines.length ? <span className="whitespace-pre-line">{o.vendor_lines.join('\n')}</span> : o.vendor_name} />
            <KV k="Buyer" v={o.buyer} /><KV k="Ship via" v={<span className="whitespace-pre-line">{o.ship_via}</span>} /><KV k="Method" v={o.method} /><KV k="Terms / FOB" v={`${o.terms || '-'} / ${o.fob || '-'}`} />
            <KV k="Internal REF" v={o.internal_ref} mono /><KV k="Currency" v={o.currency} />{o.internal_note && <KV k="Catatan internal (tidak dicetak)" v={o.internal_note} />}
          </KVGrid>
          {o.comments && <div className="mt-4 rounded-lg bg-ink-50 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">Comments or Special Instruction</p><p className="mt-1 whitespace-pre-line font-mono text-[12.5px]">{o.comments}</p></div>}
        </Card>
        <Card title="Item & outstanding" pad={false}>
          <DataTable columns={cols} rows={items} />
          <dl className="ml-auto w-full max-w-xs space-y-1 px-4 py-3 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, o.currency)}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Disc</dt><dd className="tabular">{fmtMoney(tot.other, o.currency)}</dd></div>
            <div className="flex justify-between"><dt>Shipping Cost</dt><dd className="tabular">{fmtMoney(tot.shipping, o.currency)}</dd></div>
            <div className="flex justify-between"><dt>Bank fee</dt><dd className="tabular">{fmtMoney(tot.bank, o.currency)}</dd></div>
            <div className="flex justify-between"><dt>Misc Charges / Hazmat Fee</dt><dd className="tabular">{fmtMoney(tot.misc, o.currency)}</dd></div>
            {o.vat_rate > 0 && <div className="flex justify-between"><dt>Vat ({o.vat_rate}%)</dt><dd className="tabular">{fmtMoney(tot.vat, o.currency)}</dd></div>}
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.total, o.currency)}</dd></div>
          </dl>
        </Card>
        <CurrencyPanel doc="po" id={o.id} currency={o.currency} printCur={o.print_currency} rate={o.fx_rate} total={tot.total} canEdit={canDo(role, 'po.create') && o.status !== 'Cancelled'} onSaved={reload} />
        <PrintFieldsPanel subtitle="Tercetak pada AT-069. Dapat dilengkapi setelah PO terbit." canEdit={canDo(role, 'po.create')} onSaved={reload}
          fields={[{ key: 'bill_lines', label: '(5) Bill To (per baris)', type: 'lines' }, { key: 'ship_lines', label: '(6) Ship To (per baris)', type: 'lines', hint: 'Baris email (terakhir) dicetak setelah Attn.' },
            { key: 'ship_attn', label: 'Attn — Ship To' }, { key: 'external_ref', label: 'External Ref', type: 'area' },
            { key: 'delivery_docs', label: '(28) Dokumen yang wajib disertakan vendor', type: 'checks', options: PO_DOCS },
            { key: 'signer_name', label: '(29) Authorized Signature — nama' }, { key: 'signer_title', label: '(29) Jabatan' }]}
          values={o} save={(v) => ({ fn: 'po_ro_set_print_fields', args: { p_doc: 'po', p_id: o.id, p: v } })} />
        <EximPanel doc="po" id={o.id} data={o} onSaved={reload} />
        <CostPanel doc="po" id={o.id} currency={o.currency} rate={o.cost_fx_rate} otherCosts={o.other_costs ?? []} stamp={o} canEdit={o.status !== 'Cancelled'} />
        <ExtraFieldsPanel canEdit={canDo(role, 'po.create')} onSaved={reload} values={o} currency={o.currency} save={(v) => ({ fn: 'po_ro_set_extra', args: { p_doc: 'po', p_id: o.id, p: v } })} fields={[
          { key: 'sq_id', label: 'SQ No.', type: 'quotation', qtype: 'SQ', qlabel: sqNo, hint: 'Hanya SQ yang sudah Approved. Dipakai untuk baris PO tanpa MT; baris dari MT otomatis mengikuti SQ/RQ milik MT-nya.' },
          { key: 'project_name', label: 'Project Name' }, { key: 'project_code', label: 'Kode Project' },
          { key: 'ph_storage_cost', label: 'Biaya PH & Storage', type: 'money' },
        ]} />
        <Card title="Receiving Notice" pad={false}>
          {rns.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada penerimaan.</p> : <ul className="divide-y divide-ink-100">{rns.map((r) => <li key={r.id}><Link to={`/receiving/${r.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><DocNo>{r.no}</DocNo><Badge>{r.status}</Badge><span className="ml-auto text-xs text-ink-500">{fmtDate(r.rn_date)}</span></Link></li>)}</ul>}
        </Card>
        <AttachmentsPanel docType="po" docId={o.id} canUpload={canDo(role, 'po.create')} />
        <AuditTrail docType="po" docId={o.id} />
      </PageBody>
      <ConfirmDialog open={cancel} title="Batalkan PO" tone="danger" busy={act.busy} note={{ label: 'Alasan pembatalan', required: true }} onClose={() => setCancel(false)} onConfirm={(r) => void run(() => rpc('po_cancel', { p_id: o.id, p_reason: r }), 'PO dibatalkan; qty dipesan pada MT dikembalikan.')}>
        <p>PO yang sudah memiliki Receiving Notice tidak dapat dibatalkan. Dokumen tetap tersimpan dengan status Cancelled.</p>
      </ConfirmDialog>
      <ConfirmDialog open={note} title="Catatan internal PO" busy={act.busy} note={{ label: 'Catatan (tidak dicetak pada AT-069)' }} onClose={() => setNote(false)} onConfirm={(n) => void run(() => rpc('po_update_note', { p_id: o.id, p_note: n }), 'Catatan disimpan.')} />
    </>
  )
}
