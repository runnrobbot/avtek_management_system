import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney, fmtQty } from '@/lib/format'
import { poTotals, purchaseNeed, searchTerm, vendorLines } from '@/lib/rules'
import type { MaterialTicket, MtItem, OtherCost, PoItem, PurchaseOrder, Vendor } from '@/lib/types'
import { PO_DOCS } from '@/forms/dto'
import { VendorPicker } from '@/components/shared'
import { QuotationRefPicker, quotationNo } from '@/components/ExtraFieldsPanel'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, ErrorState, Field, Spinner } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { PrintCurrencyFields, currencyPayload, type CurrencyState } from '@/components/PrintCurrencyFields'
import { UomInput } from '@/components/Uom'
import { CURRENCIES } from '@/lib/currency'

/* Edit PO sekaligus (seperti Edit MT / SQ): header, vendor, biaya, item, isian cetak, isian tambahan, Exim Impor, kurs & biaya IDR.
   Disimpan lewat satu RPC po_update (satu transaksi). Setelah ada Receiving Notice: vendor, currency, qty, harga, tambah/hapus item terkunci. */
type PoLine = PoItem & { material_tickets: { no: string } | null }
interface Line { key: number; id?: string; mt_item_id: string | null; mt_no: string; pn: string; description: string; uom: string; qty: number; unit_price: number; condition: string; lead_time: string; remarks: string; moq_note: string; need?: number }
let seq = 0
const split = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const CHARGES = [['other_amount', '(23) Disc', 'Mengurangi Sub Total sebelum Vat.'], ['shipping_cost', '(24) Shipping Cost', 'Menambah Grand Total.'], ['bank_fee', '(25) Bank fee', 'Menambah Grand Total.'], ['misc_charges', '(26) Misc Charges / Hazmat Fee', 'Menambah Grand Total.']] as const

async function load(id: string) {
  const o = await must<PurchaseOrder>(sb().from('purchase_orders').select('*').eq('id', id).single())
  const items = await must<PoLine[]>(sb().from('po_items').select('*, material_tickets(no)').eq('po_id', id).order('line_no'))
  const rn = items.length ? await must<{ id: string }[]>(sb().from('rn_items').select('id').in('po_item_id', items.map((i) => i.id)).limit(1)) : []
  return { o, items, hasRn: rn.length > 0, sqNo: await quotationNo('SQ', o.sq_id) }
}

export default function PoEdit() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => load(id), [id])
  const [h, setH] = useState<Record<string, string | number> | null>(null)
  const [vendor, setVendor] = useState<{ id: string | null; name: string }>({ id: null, name: '' })
  const [lines, setLines] = useState<Line[]>([])
  const [pr, setPr] = useState({ bill_lines: '', ship_lines: '', ship_attn: '', external_ref: '', delivery_docs: [] as string[], signer_name: '', signer_title: '' })
  const [ex, setEx] = useState({ sq_id: null as string | null, sqLabel: '' as string | undefined, project_name: '', project_code: '', ph_storage_cost: 0 })
  const [ei, setEi] = useState({ pib_cn: '', imp_shipper: '', imp_awb: '', imp_ship_date: '', freight_cost: 0, duty_tax: 0, exim_note: '' })
  const [cost, setCost] = useState({ cost_fx_rate: 0, other_costs: [] as OtherCost[] })
  const [cv, setCv] = useState<CurrencyState>({ print_currency: '', fx_rate: 0 })
  const [refTouched, setRefTouched] = useState(false); const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    const { o, items, sqNo } = data
    setH({ reference: o.reference, buyer: o.buyer, ship_via: o.ship_via, method: o.method, terms: o.terms, fob: o.fob, currency: o.currency, vat_rate: Number(o.vat_rate),
      other_amount: Number(o.other_amount), shipping_cost: Number(o.shipping_cost ?? 0), bank_fee: Number(o.bank_fee ?? 0), misc_charges: Number(o.misc_charges ?? 0),
      comments: o.comments, internal_ref: o.internal_ref, internal_note: o.internal_note, vendor_lines: o.vendor_lines.join('\n') })
    setVendor({ id: o.vendor_id, name: o.vendor_name })
    setLines(items.map((i) => ({ key: ++seq, id: i.id, mt_item_id: i.mt_item_id, mt_no: i.material_tickets?.no ?? '', pn: i.pn, description: i.description, uom: i.uom, qty: Number(i.qty), unit_price: Number(i.unit_price),
      condition: i.condition, lead_time: i.lead_time, remarks: i.remarks ?? '', moq_note: i.moq_note ?? '' })))
    setPr({ bill_lines: (o.bill_lines ?? []).join('\n'), ship_lines: (o.ship_lines ?? []).join('\n'), ship_attn: o.ship_attn ?? '', external_ref: o.external_ref ?? '', delivery_docs: o.delivery_docs ?? [], signer_name: o.signer_name, signer_title: o.signer_title })
    setEx({ sq_id: o.sq_id, sqLabel: sqNo ?? undefined, project_name: o.project_name ?? '', project_code: o.project_code ?? '', ph_storage_cost: Number(o.ph_storage_cost ?? 0) })
    setEi({ pib_cn: o.pib_cn ?? '', imp_shipper: o.imp_shipper, imp_awb: o.imp_awb, imp_ship_date: o.imp_ship_date ?? '', freight_cost: Number(o.freight_cost ?? 0), duty_tax: Number(o.duty_tax ?? 0), exim_note: o.exim_note })
    setCost({ cost_fx_rate: Number(o.cost_fx_rate ?? 0), other_costs: o.other_costs ?? [] })
    setCv({ print_currency: o.print_currency ?? '', fx_rate: Number(o.fx_rate ?? 0) })
  }, [data])

  const searchMt = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('material_tickets').select('id, no, source, requested_by_name').eq('stage', 'Approved').neq('mt_kind', 'RO').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.ilike('no', `%${s}%`)
    return (await must<Pick<MaterialTicket, 'id' | 'no' | 'source' | 'requested_by_name'>[]>(r)).map((m) => ({ value: m.id, label: m.no, sub: `${m.source} · ${m.requested_by_name}` }))
  }, [])
  const addMt = async (mtId: string, mtNo: string) => {
    const items = await must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no'))
    const open = items.filter((i) => purchaseNeed(i) > 0 && !lines.some((l) => l.mt_item_id === i.id))
    if (!open.length) { setErr(`MT ${mtNo} tidak memiliki kebutuhan pembelian yang belum dipesan.`); return }
    setErr(null)
    setLines((x) => [...x, ...open.map((i) => ({ key: ++seq, mt_item_id: i.id, mt_no: mtNo, pn: i.pn, description: i.description, uom: i.uom, qty: purchaseNeed(i), unit_price: 0, condition: 'NEW', lead_time: '', remarks: '', moq_note: '', need: purchaseNeed(i) }))])
  }

  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('PO tidak ditemukan.')} retry={reload} /></PageBody>
  if (!h) return <Spinner />
  const { o, hasRn } = data
  const cur = String(h.currency)
  const tot = poTotals(lines.map((l) => ({ qty: l.qty, unit_price: l.unit_price })), Number(h.vat_rate), Number(h.other_amount), { shipping: Number(h.shipping_cost), bank: Number(h.bank_fee), misc: Number(h.misc_charges) })
  const setL = (k: number, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === k ? { ...l, ...p } : l)))
  const txt = (k: string, label: string, cls = '', area = false) => <Field label={label} className={cls}>{(fid) => area
    ? <textarea id={fid} className="input min-h-16" value={String(h[k] ?? '')} onChange={(e) => setH({ ...h, [k]: e.target.value })} />
    : <input id={fid} className="input" value={String(h[k] ?? '')} onChange={(e) => setH({ ...h, [k]: e.target.value })} />}</Field>

  const save = () => act.run(async () => {
    setErr(null)
    if (!lines.length) return setErr('PO minimal berisi satu item.')
    const bad = lines.find((l) => !(l.qty > 0) || l.unit_price < 0)
    if (bad) return setErr(`${bad.pn}: qty harus > 0; harga ≥ 0.`)
    if (cv.print_currency && cv.print_currency !== cur && !(cv.fx_rate > 0)) return setErr('Kurs (Rp per 1 USD) wajib diisi untuk mencetak dalam mata uang lain.')
    const header: Record<string, unknown> = { ...h, vendor_lines: split(String(h.vendor_lines)), vendor_id: vendor.id }
    if (!refTouched) delete header.internal_ref   // Internal REF otomatis dari nomor MT bila tidak diubah
    try {
      await rpc('po_update', { p_id: o.id, p_items: lines.map((l) => ({ id: l.id, mt_item_id: l.id ? undefined : l.mt_item_id, qty: l.qty, uom: l.uom, unit_price: l.unit_price, condition: l.condition, lead_time: l.lead_time, remarks: l.remarks, moq_note: l.moq_note })),
        p: { header, currency: currencyPayload(cv, cur), print: { ...pr, bill_lines: split(pr.bill_lines), ship_lines: split(pr.ship_lines) },
          extra: { sq_id: ex.sq_id ?? '', project_name: ex.project_name, project_code: ex.project_code, ph_storage_cost: ex.ph_storage_cost },
          exim: ei, costs: { cost_fx_rate: cur === 'IDR' || !cost.cost_fx_rate ? null : cost.cost_fx_rate, other_costs: cost.other_costs } } })
      toast('success', `PO ${o.no} diperbarui.`); nav(`/purchasing/po/${o.id}`)
    } catch (e) { setErr((e as Error).message) }
  })

  return (
    <>
      <PageHeader title={`Edit Purchase Order ${o.no}`} crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order', to: '/purchasing/po' }, { label: o.no, to: `/purchasing/po/${o.id}` }, { label: 'Edit' }]}
        actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(`/purchasing/po/${o.id}`)}>Kembali</Button>} />
      <PageBody>
        {hasRn && <Alert kind="info" title="PO sudah ada penerimaan barang (Receiving Notice)">Vendor, currency, qty, harga, serta tambah/hapus item terkunci. Isian lain tetap dapat diubah.</Alert>}
        <Card title="Vendor & ketentuan (AT-069)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="(4) Vendor" className="sm:col-span-2">{(fid) => hasRn ? <input id={fid} className="input" value={vendor.name} disabled />
              : <VendorPicker id={fid} allowCreate value={vendor.id} label={vendor.name} onChange={(v: Vendor | null) => { if (!v) return; setVendor({ id: v.id, name: v.name }); setH({ ...h, vendor_lines: vendorLines(v).join('\n') }) }} />}</Field>
            <Field label="Alamat vendor (per baris, dicetak)" className="sm:col-span-2">{(fid) => <textarea id={fid} className="input min-h-24" value={String(h.vendor_lines)} onChange={(e) => setH({ ...h, vendor_lines: e.target.value })} />}</Field>
            {txt('reference', '(3) REF', 'sm:col-span-2')}{txt('buyer', '(7) Buyer')}{txt('method', '(9) Shipping Method')}
            {txt('ship_via', '(8) Ship Via', 'sm:col-span-2', true)}{txt('terms', '(10) Terms')}{txt('fob', '(11) FOB')}
            <Field label="Currency">{(fid) => <select id={fid} className="input" value={cur} disabled={hasRn} onChange={(e) => { setH({ ...h, currency: e.target.value }); setCv({ ...cv, print_currency: '' }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="purchase_orders" currency={cur} value={cv} onChange={setCv} total={tot.total} className="grid gap-4 sm:col-span-2 sm:grid-cols-2" />
            <Field label="Vat (%)" hint="Dicetak hanya bila lebih dari 0.">{(fid) => <input id={fid} type="number" min={0} max={100} step="0.01" className="input" value={Number(h.vat_rate)} onChange={(e) => setH({ ...h, vat_rate: Number(e.target.value) })} />}</Field>
            {CHARGES.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}>{(fid) => <MoneyInput id={fid} value={Number(h[k])} onChange={(n) => setH({ ...h, [k]: n })} />}</Field>)}
          </div>
        </Card>

        <Card title="Item" subtitle={hasRn ? 'Qty, UOM, dan harga terkunci karena barang sudah diterima.' : 'Ubah qty/harga, hapus item, atau tambah item dari MT Approved. Qty di atas kebutuhan MT (MOQ) wajib disetujui MM dan beralasan.'}>
          <div className="space-y-3">
            {lines.map((l, i) => (
              <div key={l.key} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
                <div className="sm:col-span-6 lg:col-span-4"><span className="text-xs text-ink-500">{i + 1}.</span> <span className="font-mono text-[13px]">{l.pn}</span>
                  <span className="block text-xs text-ink-500">{l.description}{l.mt_no ? ` · MT ${l.mt_no}` : ''}{l.need !== undefined ? ` · kebutuhan ${fmtQty(l.need)} ${l.uom}` : ''}{!l.id ? ' · item baru' : ''}</span></div>
                <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(fid) => <input id={fid} type="number" min={0} step="any" className="input" disabled={hasRn} value={l.qty} onChange={(e) => setL(l.key, { qty: Number(e.target.value) })} />}</Field>
                <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(fid) => <UomInput id={fid} value={l.uom} disabled={hasRn} onChange={(v) => setL(l.key, { uom: v })} />}</Field>
                <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(fid) => <MoneyInput id={fid} decimals={4} disabled={hasRn} value={l.unit_price} onChange={(n) => setL(l.key, { unit_price: n })} />}</Field>
                <Field label="Cond" className="sm:col-span-1 lg:col-span-1">{(fid) => <input id={fid} className="input" value={l.condition} onChange={(e) => setL(l.key, { condition: e.target.value })} />}</Field>
                <Field label="Lead time" className="sm:col-span-1 lg:col-span-2">{(fid) => <input id={fid} className="input" value={l.lead_time} onChange={(e) => setL(l.key, { lead_time: e.target.value })} />}</Field>
                <div className="flex justify-end sm:col-span-6 lg:col-span-1">{!hasRn && <Button size="sm" v="ghost" icon={Trash2} disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}>Hapus</Button>}</div>
                <Field label="Keterangan item (dicetak di bawah description)" className="sm:col-span-6 lg:col-span-6">{(fid) => <input id={fid} className="input" value={l.remarks} onChange={(e) => setL(l.key, { remarks: e.target.value })} />}</Field>
                {l.mt_item_id && <Field label="Alasan MOQ (bila qty melebihi kebutuhan MT)" className="sm:col-span-6 lg:col-span-6">{(fid) => <input id={fid} className="input" value={l.moq_note} placeholder="Mis. MOQ VENDOR 10 EA" onChange={(e) => setL(l.key, { moq_note: e.target.value })} />}</Field>}
                <div className="text-right text-[12px] text-ink-600 sm:col-span-6 lg:col-span-12">Total price <b className="tabular">{fmtMoney(Math.round(l.qty * l.unit_price * 100) / 100, cur)}</b></div>
              </div>))}
            {!hasRn && <div className="flex items-center gap-2"><Plus size={15} className="text-ink-400" />
              <div className="w-full max-w-md"><AsyncCombobox value={null} search={searchMt} onChange={(op) => op && void addMt(op.value, op.label ?? '').catch((e: Error) => setErr(e.message))} placeholder="Tambah item dari MT Approved (cari nomor)…" emptyHint="Tidak ada MT Approved yang cocok." /></div></div>}
          </div>
          <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            {([['Sub Total', tot.sub], ['Disc', tot.other], ['Shipping Cost', tot.shipping], ['Bank fee', tot.bank], ['Misc Charges / Hazmat Fee', tot.misc], ...(Number(h.vat_rate) > 0 ? [[`Vat (${h.vat_rate}%)`, tot.vat]] : [])] as [string, number][]).map(([k, v]) =>
              <div key={k} className="flex justify-between"><dt>{k}</dt><dd className="tabular">{fmtMoney(v, cur)}</dd></div>)}
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.total, cur)}</dd></div>
          </dl>
        </Card>

        <Card title="Comments & isian cetak">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Internal REF" hint="Kosongkan perubahan agar otomatis dari nomor MT." className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={String(h.internal_ref)} onChange={(e) => { setRefTouched(true); setH({ ...h, internal_ref: e.target.value }) }} />}</Field>
            {txt('internal_note', 'Catatan internal (tidak dicetak)', 'sm:col-span-2')}
            <Field label="(21) Comments or Special Instruction" className="sm:col-span-2 lg:col-span-4">{(fid) => <textarea id={fid} className="input min-h-20 font-mono text-[12.5px]" value={String(h.comments)} onChange={(e) => setH({ ...h, comments: e.target.value })} />}</Field>
            <Field label="(5) Bill To (per baris)" className="sm:col-span-2">{(fid) => <textarea id={fid} className="input min-h-28" value={pr.bill_lines} onChange={(e) => setPr({ ...pr, bill_lines: e.target.value })} />}</Field>
            <Field label="(6) Ship To (per baris)" hint="Baris email (terakhir) dicetak setelah Attn." className="sm:col-span-2">{(fid) => <textarea id={fid} className="input min-h-28" value={pr.ship_lines} onChange={(e) => setPr({ ...pr, ship_lines: e.target.value })} />}</Field>
            <Field label="Attn — Ship To" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={pr.ship_attn} onChange={(e) => setPr({ ...pr, ship_attn: e.target.value })} />}</Field>
            <Field label="External Ref" className="sm:col-span-2">{(fid) => <textarea id={fid} className="input min-h-16" value={pr.external_ref} onChange={(e) => setPr({ ...pr, external_ref: e.target.value })} />}</Field>
            <Field label="(28) Dokumen yang wajib disertakan vendor" className="sm:col-span-2 lg:col-span-4">{(fid) => <div id={fid} className="flex flex-wrap gap-x-5 gap-y-1.5">{PO_DOCS.map((d) => (
              <label key={d} className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={pr.delivery_docs.includes(d)} onChange={(e) => setPr({ ...pr, delivery_docs: e.target.checked ? [...pr.delivery_docs, d] : pr.delivery_docs.filter((x) => x !== d) })} />{d}</label>))}</div>}</Field>
            <Field label="(29) Authorized Signature — nama" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={pr.signer_name} onChange={(e) => setPr({ ...pr, signer_name: e.target.value })} />}</Field>
            <Field label="(29) Jabatan" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={pr.signer_title} onChange={(e) => setPr({ ...pr, signer_title: e.target.value })} />}</Field>
          </div>
        </Card>

        <Card title="Isian tambahan (tidak dicetak)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="SQ No." hint="Hanya SQ yang sudah Approved." className="sm:col-span-2">{(fid) => <QuotationRefPicker id={fid} type="SQ" value={ex.sq_id} label={ex.sqLabel} onChange={(q) => setEx({ ...ex, sq_id: q?.id ?? null, sqLabel: q?.no })} />}</Field>
            <Field label="Project Name">{(fid) => <input id={fid} className="input" value={ex.project_name} onChange={(e) => setEx({ ...ex, project_name: e.target.value })} />}</Field>
            <Field label="Kode Project">{(fid) => <input id={fid} className="input" value={ex.project_code} onChange={(e) => setEx({ ...ex, project_code: e.target.value })} />}</Field>
            <Field label="Biaya PH & Storage (IDR)">{(fid) => <MoneyInput id={fid} value={ex.ph_storage_cost} onChange={(n) => setEx({ ...ex, ph_storage_cost: n })} />}</Field>
          </div>
        </Card>

        <Card title="Exim Impor & biaya IDR (tidak dicetak)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="PIB / CN">{(fid) => <input id={fid} className="input" value={ei.pib_cn} onChange={(e) => setEi({ ...ei, pib_cn: e.target.value })} />}</Field>
            <Field label="Shipper">{(fid) => <input id={fid} className="input" value={ei.imp_shipper} onChange={(e) => setEi({ ...ei, imp_shipper: e.target.value })} />}</Field>
            <Field label="Date of Shipment">{(fid) => <input id={fid} type="date" className="input" value={ei.imp_ship_date} onChange={(e) => setEi({ ...ei, imp_ship_date: e.target.value })} />}</Field>
            <Field label="No. AWB">{(fid) => <input id={fid} className="input" value={ei.imp_awb} onChange={(e) => setEi({ ...ei, imp_awb: e.target.value })} />}</Field>
            <Field label="Freight Cost (IDR)">{(fid) => <MoneyInput id={fid} value={ei.freight_cost} onChange={(n) => setEi({ ...ei, freight_cost: n })} />}</Field>
            <Field label="Duty Tax (IDR)">{(fid) => <MoneyInput id={fid} value={ei.duty_tax} onChange={(n) => setEi({ ...ei, duty_tax: n })} />}</Field>
            <Field label="Catatan Exim" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={ei.exim_note} onChange={(e) => setEi({ ...ei, exim_note: e.target.value })} />}</Field>
            {cur !== 'IDR' && <Field label={`Kurs biaya (Rp per 1 ${cur})`} hint="Kosong = kurs cetak (USD).">{(fid) => <MoneyInput id={fid} value={cost.cost_fx_rate} onChange={(n) => setCost({ ...cost, cost_fx_rate: n })} />}</Field>}
            <div className="space-y-2 sm:col-span-2 lg:col-span-4">
              <p className="text-[12px] font-semibold text-ink-600">Biaya lain-lain (IDR)</p>
              {cost.other_costs.map((c, i) => <div key={i} className="flex items-center gap-2">
                <input className="input" placeholder="Nama biaya" aria-label="Nama biaya" value={c.label} onChange={(e) => setCost({ ...cost, other_costs: cost.other_costs.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })} />
                <MoneyInput value={c.amount} onChange={(n) => setCost({ ...cost, other_costs: cost.other_costs.map((x, k) => (k === i ? { ...x, amount: n } : x)) })} />
                <Button size="sm" v="ghost" icon={Trash2} onClick={() => setCost({ ...cost, other_costs: cost.other_costs.filter((_, k) => k !== i) })}>Hapus</Button></div>)}
              <Button size="sm" v="secondary" icon={Plus} onClick={() => setCost({ ...cost, other_costs: [...cost.other_costs, { label: '', amount: 0 }] })}>Tambah biaya</Button>
            </div>
          </div>
        </Card>

        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(`/purchasing/po/${o.id}`)}>Batal</Button><Button icon={Save} busy={act.busy} onClick={() => void save()}>Simpan perubahan</Button></div>
      </PageBody>
    </>
  )
}
