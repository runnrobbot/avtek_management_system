import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, Send, Split, Trash2, X } from 'lucide-react'
import { useAsync } from '@/hooks/useAsync'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { poTotals, purchaseNeed, searchTerm } from '@/lib/rules'
import type { MaterialTicket, MtItem, MtItemChange, Vendor } from '@/lib/types'
import { VendorPicker } from '@/components/shared'
import { vendorLines } from '@/lib/rules'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { PrintCurrencyFields, currencyPayload, type CurrencyState } from '@/components/PrintCurrencyFields'
import { PO_DEFAULTS, PO_DOCS } from '@/forms/dto'
import { UomInput } from '@/components/Uom'
import { CURRENCIES } from '@/lib/currency'

/** Satu baris PO. Tidak ada vendor utama: tiap item wajib memilih vendor. Item dari vendor berbeda diterbitkan sebagai PO terpisah
    (satu PO per vendor, nomor sendiri); beberapa MT dapat digabung ke satu PO bila vendornya sama; baris item MT dapat dipecah ke beberapa vendor. */
interface MtLine { key: number; mt: MaterialTicket; item: MtItem; qty: number; unit_price: number; condition: string; lead_time: string; use: boolean; vendor: Vendor | null; moq_note: string; remarks: string; /** UOM PO (otomatis dari MT, dapat diganti). */ uom: string }
/** Biaya per PO (AT-069): Disc mengurangi Sub Total; Shipping Cost, Bank fee, Misc/Hazmat menambah Grand Total. */
interface GSet { other?: number; vat_rate?: number; currency?: string; shipping_cost?: number; bank_fee?: number; misc_charges?: number }
const CHARGES = [['shipping_cost', 'Shipping Cost'], ['bank_fee', 'Bank fee'], ['misc_charges', 'Misc Charges / Hazmat Fee']] as const
let seq = 0
const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const NONE = 'none'
const vkey = (l: MtLine) => l.vendor?.id ?? NONE
/** Comments PO ringkas: nomor MT beserta nomor item PO-nya, mis. "MT MT.0001/12/26/BRK item 1, 2", lalu alasan MOQ per item bila qty PO melebihi kebutuhan MT. */
const commentsFor = (lines: MtLine[], ex: Map<number, number>) => {
  const by = new Map<string, { no: string; items: number[] }>()
  lines.forEach((l, i) => { const x = by.get(l.mt.id) ?? { no: l.mt.no, items: [] }; x.items.push(i + 1); by.set(l.mt.id, x) })
  const moq = lines.flatMap((l, i) => { const e = ex.get(l.key) ?? 0; return e > 0 ? [`MOQ item ${i + 1}: PO QTY ${fmtQty(l.qty)} (MT QTY ${fmtQty(l.qty - e)}) - ${l.moq_note.trim()}`] : [] })
  return [...[...by.values()].map((x) => `MT ${x.no} item ${x.items.join(', ')}`), ...moq].join('\n')
}
/** Kelebihan qty di atas kebutuhan MT (MOQ) per baris, dihitung seperti server: PO per vendor sesuai urutan, lalu urutan baris. */
const excessOf = (lines: MtLine[], order: string[]) => {
  const used = new Map<string, number>(); const ex = new Map<number, number>()
  for (const k of order) for (const l of lines) {
    if (!l.use || vkey(l) !== k) continue
    const u = used.get(l.item.id) ?? 0; const rest = Math.max(0, purchaseNeed(l.item) - u)
    ex.set(l.key, Math.max(0, l.qty - rest)); used.set(l.item.id, u + Math.min(l.qty, rest))
  }
  return ex
}
type PendingMt = Pick<MaterialTicket, 'id' | 'no' | 'mt_date' | 'requested_by_name' | 'header_customer'> & { mt_items: Pick<MtItem, 'qty_request' | 'qty_available' | 'qty_ordered'>[] }

export default function PoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [mts, setMts] = useState<MaterialTicket[]>([]); const [mtLines, setMtLines] = useState<MtLine[]>([])
  const [pf, setPf] = useState({ ship_attn: '', bill_lines: PO_DEFAULTS.bill_lines.join('\n'), ship_lines: PO_DEFAULTS.ship_lines.join('\n'), external_ref: PO_DEFAULTS.external_ref, delivery_docs: PO_DEFAULTS.delivery_docs })
  const [cv, setCv] = useState<CurrencyState>({ print_currency: '', fx_rate: 0 })
  const [h, setH] = useState({ reference: '', buyer: '', ship_via: '', method: '', terms: '', fob: '', currency: 'IDR', vat_rate: 0, other_amount: 0, shipping_cost: 0, bank_fee: 0, misc_charges: 0, comments: '', internal_note: '' })
  // isian per PO (bila terbit lebih dari satu PO): Other, Vat, dan currency dapat berbeda per vendor; nilai awal dari isian ketentuan
  const [gset, setGset] = useState<Record<string, GSet>>({})
  const setG = (k: string, p: GSet) => setGset((x) => ({ ...x, [k]: { ...x[k], ...p } }))
  const [commentsTouched, setCommentsTouched] = useState(false); const [err, setErr] = useState<string | null>(null)
  const addMt = useCallback(async (mtId: string) => {
    if (mts.some((m) => m.id === mtId)) return
    const m = await must<MaterialTicket>(sb().from('material_tickets').select('*').eq('id', mtId).single())
    if (m.stage !== 'Approved') { setErr(`MT ${m.no} belum disetujui (${m.stage}).`); return }
    if (m.mt_kind === 'RO') { setErr(`MT ${m.no} berjenis RO: buat Repair Order, bukan PO.`); return }
    const items = await must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no'))
    const open = items.filter((i) => purchaseNeed(i) > 0)
    if (!open.length) { setErr(`MT ${m.no} tidak memiliki kebutuhan pembelian yang belum dipesan.`); return }
    // MOQ yang disetujui MM (pengajuan perubahan item): qty dan alasannya langsung terisi
    const moq = Object.fromEntries((await must<Pick<MtItemChange, 'mt_item_id' | 'reason'>[]>(sb().from('mt_item_changes').select('mt_item_id, reason')
      .eq('mt_id', mtId).eq('status', 'Approved').not('po_qty', 'is', null).order('created_at'))).map((c) => [c.mt_item_id, c.reason]))
    setMts((x) => [...x, m]); setMtLines((x) => [...x, ...open.map((i) => ({ key: ++seq, mt: m, item: i, uom: i.uom, qty: purchaseNeed(i) + Number(i.moq_extra ?? 0), unit_price: 0, condition: 'NEW', lead_time: '', use: true, vendor: null, moq_note: Number(i.moq_extra ?? 0) > 0 ? moq[i.id] ?? '' : '', remarks: '' }))])
  }, [mts])
  const dropMt = (id: string) => { setMts((x) => x.filter((m) => m.id !== id)); setMtLines((x) => x.filter((l) => l.mt.id !== id)) }
  // daftar MT pending (Approved, masih ada kebutuhan pembelian) yang dapat dipilih sekaligus untuk digabung ke PO
  const pending = useAsync(async () => (await must<PendingMt[]>(sb().from('material_tickets').select('id, no, mt_date, requested_by_name, header_customer, mt_items(qty_request, qty_available, qty_ordered)')
    .eq('stage', 'Approved').neq('mt_kind', 'RO').order('mt_date', { ascending: true }).limit(200))).filter((m) => m.mt_items.some((i) => purchaseNeed(i) > 0)), [])
  useEffect(() => { const id = sp.get('mt'); if (id) void addMt(id).catch((e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const searchMt = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('material_tickets').select('id, no, source, requested_by_name').eq('stage', 'Approved').neq('mt_kind', 'RO').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.ilike('no', `%${s}%`)
    return (await must<Pick<MaterialTicket, 'id' | 'no' | 'source' | 'requested_by_name'>[]>(r)).map((m) => ({ value: m.id, label: m.no, sub: `${m.source} · ${m.requested_by_name}` }))
  }, [])
  // satu PO per vendor (tanpa vendor utama); item yang belum memilih vendor ditampilkan terpisah dan wajib dilengkapi
  const groups = [...new Map(mtLines.filter((l) => l.use).map((l) => [vkey(l), l.vendor] as const)).entries()]
  const poGroups = groups.filter(([k]) => k !== NONE)
  const groupName = (k: string, v: Vendor | null) => k === NONE ? 'Belum memilih vendor' : v!.name
  // hanya satu PO → isian ketentuan berlaku langsung
  const own = (k: string) => poGroups.length > 1 && k !== NONE
  const otherOf = (k: string) => (own(k) ? gset[k]?.other ?? 0 : h.other_amount)
  const vatOf = (k: string) => (own(k) ? gset[k]?.vat_rate ?? h.vat_rate : h.vat_rate)
  const curOf = (k: string) => (own(k) ? gset[k]?.currency ?? h.currency : h.currency)
  const chgOf = (k: string, c: (typeof CHARGES)[number][0]) => (own(k) ? gset[k]?.[c] ?? 0 : h[c])
  const groupLines = (k: string) => mtLines.filter((l) => l.use && vkey(l) === k)
  const totOf = (k: string) => poTotals(groupLines(k).map((l) => ({ qty: l.qty, unit_price: l.unit_price })), vatOf(k), otherOf(k), { shipping: chgOf(k, 'shipping_cost'), bank: chgOf(k, 'bank_fee'), misc: chgOf(k, 'misc_charges') })
  const sumKey = poGroups[0]?.[0] ?? NONE
  const tot = totOf(sumKey)
  const ex = excessOf(mtLines, groups.map(([k]) => k))
  const autoComments = poGroups.length === 1 ? commentsFor(groupLines(sumKey), ex) : ''
  // vendor yang sama untuk semua item yang belum memilih vendor
  const applyVendor = (v: Vendor | null) => v && setMtLines((x) => x.map((l) => (l.vendor ? l : { ...l, vendor: v })))
  const submit = () => act.run(async () => {
    setErr(null)
    const ml = mtLines.filter((l) => l.use)
    if (!ml.length) return setErr('PO minimal berisi satu item dari Material Ticket yang disetujui.')
    const noV = ml.find((l) => !l.vendor)
    if (noV) return setErr(`${noV.item.pn} (MT ${noV.mt.no}): pilih vendor untuk item ini.`)
    // MOQ: kelebihan qty di atas kebutuhan MT wajib sudah disetujui MM (pengajuan perubahan item di MT) dan beralasan;
    // baris yang kebutuhannya sudah habis oleh baris lain ditolak
    const done = ml.find((l) => l.qty > 0 && (ex.get(l.key) ?? 0) >= l.qty)
    if (done) return setErr(`${done.item.pn} (MT ${done.mt.no}): kebutuhan pembelian sudah tertutup baris lain; hapus baris ini atau kurangi qty baris lain.`)
    const over = ml.find((l) => { const e = ml.filter((o) => o.item.id === l.item.id).reduce((s, o) => s + (ex.get(o.key) ?? 0), 0); return e > Number(l.item.moq_extra ?? 0) })
    if (over) return setErr(`${over.item.pn} (MT ${over.mt.no}): qty melebihi kebutuhan MT. Kelebihan qty (MOQ) wajib diajukan lewat "Ajukan perubahan item" di MT dan disetujui Maintenance Manager (disetujui: ${fmtQty(Number(over.item.moq_extra ?? 0))} ${over.item.uom}).`)
    const noMoq = ml.find((l) => (ex.get(l.key) ?? 0) > 0 && !l.moq_note.trim())
    if (noMoq) return setErr(`${noMoq.item.pn} (MT ${noMoq.mt.no}): qty melebihi kebutuhan MT, isi alasan MOQ.`)
    const badMt = ml.find((l) => !(l.qty > 0) || l.unit_price < 0)
    if (poGroups.some(([k]) => otherOf(k) < 0 || CHARGES.some(([c]) => chgOf(k, c) < 0))) return setErr('Disc, Shipping Cost, Bank fee, dan Misc Charges / Hazmat Fee tidak boleh negatif.')
    if (cv.print_currency && cv.print_currency !== h.currency && !(cv.fx_rate > 0)) return setErr('Kurs (Rp per 1 USD) wajib diisi untuk mencetak dalam mata uang lain.')
    if (badMt) return setErr(`${badMt.item.pn}: qty harus > 0; harga ≥ 0.`)
    // satu PO per vendor: tiap PO punya nomor sendiri, satu vendor, dan hanya item vendor itu
    try {
      const p_groups = poGroups.map(([k, v]) => {
        const gl = groupLines(k)
        return {
          p: { ...h, vendor_name: v!.name, vendor_id: v!.id, vendor_lines: vendorLines(v!), other_amount: otherOf(k), vat_rate: vatOf(k), currency: curOf(k),
            shipping_cost: chgOf(k, 'shipping_cost'), bank_fee: chgOf(k, 'bank_fee'), misc_charges: chgOf(k, 'misc_charges'),
            comments: commentsTouched && h.comments.trim() ? h.comments : commentsFor(gl, ex) },
          items: gl.map((l) => ({ mt_item_id: l.item.id, qty: l.qty, uom: l.uom, unit_price: l.unit_price, condition: l.condition, lead_time: l.lead_time, remarks: l.remarks.trim(), moq_note: (ex.get(l.key) ?? 0) > 0 ? l.moq_note.trim() : '' })),
        }
      })
      const ids = await rpc<string[]>('po_create_many', { p_groups })
      // "Cetak dalam" + kurs diatur terhadap currency header; hanya berlaku untuk PO yang currency-nya sama (urutan ids = urutan groups)
      const cp = currencyPayload(cv, h.currency)
      for (const [i, id] of ids.entries()) {
        await rpc('po_ro_set_print_fields', { p_doc: 'po', p_id: id, p: { ...pf, bill_lines: lines(pf.bill_lines), ship_lines: lines(pf.ship_lines) } })
        if (cp.print_currency && curOf(poGroups[i][0]) === h.currency) await rpc('doc_set_currency', { p_doc: 'po', p_id: id, p: cp })
      }
      if (ids.length === 1) { toast('success', 'Purchase Order diterbitkan.'); nav(`/purchasing/po/${ids[0]}`); return }
      const nos = await must<{ no: string }[]>(sb().from('purchase_orders').select('no').in('id', ids).order('no'))
      toast('success', `${ids.length} Purchase Order diterbitkan: ${nos.map((x) => x.no).join(', ')}.`); nav('/purchasing/po')
    } catch (e) { setErr((e as Error).message) }
  })
  const setML = (i: number, p: Partial<MtLine>) => setMtLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // pecah baris ke vendor lain: salinan baris dengan qty sisa (0 bila sudah habis), vendor dipilih kemudian
  const splitML = (i: number) => setMtLines((x) => { const l = x[i]; const usedQty = x.filter((y) => y.item.id === l.item.id).reduce((n, y) => n + y.qty, 0); const rest = Math.max(0, purchaseNeed(l.item) - usedQty); return [...x.slice(0, i + 1), { ...l, key: ++seq, qty: rest, vendor: null, unit_price: 0, moq_note: '' }, ...x.slice(i + 1)] })
  const removeML = (i: number) => setMtLines((x) => x.filter((_, k) => k !== i))
  return (
    <>
      <PageHeader title="Buat Purchase Order (AT-069)" crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order', to: '/purchasing/po' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="MT pending" subtitle="MT yang disetujui Maintenance Manager dan masih memiliki kebutuhan pembelian. Centang beberapa MT untuk digabung ke PO; item dengan vendor yang sama masuk ke satu PO." pad={false}>
          {pending.error ? <p className="p-4 text-[13px] text-signal-600">{pending.error.message}</p> : !pending.data ? <p className="p-4 text-[13px] text-ink-500">Memuat MT pending…</p>
            : !pending.data.length ? <p className="p-4 text-[13px] text-ink-500">Tidak ada MT pending.</p>
            : <ul className="max-h-72 divide-y divide-ink-100 overflow-y-auto">{pending.data.map((m) => { const on = mts.some((x) => x.id === m.id); const n = m.mt_items.filter((i) => purchaseNeed(i) > 0).length; return (
              <li key={m.id}><label className="flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-ink-50">
                <input type="checkbox" className="size-4 accent-brand-500" checked={on} onChange={(e) => e.target.checked ? void addMt(m.id).catch((x: Error) => setErr(x.message)) : dropMt(m.id)} />
                <span className="font-mono text-[13px] font-semibold">{m.no}</span>
                <span className="text-[12px] text-ink-500">{fmtDate(m.mt_date)} · {m.requested_by_name}{m.header_customer ? ` · ${m.header_customer}` : ''}</span>
                <span className="ml-auto text-[12px] text-ink-600">{n} item perlu dibeli</span>
              </label></li>) })}</ul>}
        </Card>
        <Card title="Item PO per MT" subtitle="Pilih vendor untuk setiap item. Item dari vendor berbeda terbit sebagai PO terpisah dengan nomor sendiri.">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <AsyncCombobox value={null} search={searchMt} onChange={(o) => o && void addMt(o.value).catch((e: Error) => setErr(e.message))} placeholder="Tambah MT (cari nomor)…" emptyHint="Tidak ada MT Approved yang cocok." />
              {mtLines.some((l) => l.use && !l.vendor) && <VendorPicker allowCreate value={null} onChange={applyVendor} />}
            </div>
            {mtLines.some((l) => l.use && !l.vendor) && <p className="text-[12px] text-ink-500">Kotak kanan: pilih satu vendor untuk semua item yang belum memilih vendor.</p>}
            {!mts.length && <p className="text-[13px] text-ink-500">Centang MT pada daftar di atas atau cari nomor MT.</p>}
            {mts.map((m) => (
              <div key={m.id} className="rounded-xl border border-ink-200">
                <div className="flex items-center gap-2 border-b border-ink-100 px-3 py-2"><span className="font-mono text-[13px] font-semibold">{m.no}</span><span className="text-xs text-ink-500">{m.source}</span>
                  <button className="ml-auto rounded p-1 text-ink-400 hover:text-signal-500" onClick={() => dropMt(m.id)} aria-label="Lepas MT"><X size={15} /></button></div>
                <div className="divide-y divide-ink-100">
                  {mtLines.map((l, i) => l.mt.id === m.id && (
                    <div key={l.key} className="grid items-end gap-2 p-3 sm:grid-cols-6 lg:grid-cols-12">
                      <label className="flex items-center gap-2 sm:col-span-6 lg:col-span-4"><input type="checkbox" className="size-4 accent-brand-500" checked={l.use} onChange={(e) => setML(i, { use: e.target.checked })} />
                        <span><span className="font-mono text-[13px]">{l.item.pn}</span><span className="block text-xs text-ink-500">{l.item.description} · kebutuhan {fmtQty(purchaseNeed(l.item))} {l.item.uom}</span></span></label>
                      <Field label="Qty" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={l.qty} disabled={!l.use} onChange={(e) => setML(i, { qty: Number(e.target.value) })} />}</Field>
                      <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <MoneyInput id={id} decimals={4} value={l.unit_price} disabled={!l.use} onChange={(n) => setML(i, { unit_price: n })} />}</Field>
                      <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(id) => <UomInput id={id} value={l.uom} disabled={!l.use} onChange={(v) => setML(i, { uom: v })} />}</Field>
                      <Field label="Cond" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={l.condition} disabled={!l.use} onChange={(e) => setML(i, { condition: e.target.value })} />}</Field>
                      <Field label="Lead time" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={l.lead_time} disabled={!l.use} onChange={(e) => setML(i, { lead_time: e.target.value })} />}</Field>
                      <Field label="Vendor" required={l.use} className="sm:col-span-4 lg:col-span-8">{(id) => <VendorPicker id={id} allowCreate invalid={!!err && l.use && !l.vendor} value={l.vendor?.id ?? null} label={l.vendor?.name} onChange={(v) => setML(i, { vendor: v })} />}</Field>
                      <Field label="Keterangan item (dicetak di bawah description)" className="sm:col-span-6 lg:col-span-12">{(id) => <input id={id} className="input" value={l.remarks} disabled={!l.use} placeholder="Mis. Packed in 500 FT/ Roll" onChange={(e) => setML(i, { remarks: e.target.value })} />}</Field>
                      {(ex.get(l.key) ?? 0) > 0 && <Field label="Alasan MOQ (dicetak di Comments)" required hint={`Qty PO melebihi kebutuhan MT sebanyak ${fmtQty(ex.get(l.key) ?? 0)} ${l.item.uom}; disetujui Maintenance Manager: ${fmtQty(Number(l.item.moq_extra ?? 0))} ${l.item.uom}.`} className="sm:col-span-6 lg:col-span-12">{(id) =>
                        <input id={id} className="input" value={l.moq_note} placeholder="Mis. MOQ VENDOR 10 EA" onChange={(e) => setML(i, { moq_note: e.target.value })} />}</Field>}
                      <div className="flex flex-wrap items-end justify-end gap-1 sm:col-span-2 lg:col-span-4">
                        <Button size="sm" v="ghost" icon={Split} disabled={!l.use} onClick={() => splitML(i)}>Pecah ke vendor lain</Button>
                        {mtLines.filter((y) => y.item.id === l.item.id).length > 1 && <Button size="sm" v="ghost" icon={Trash2} onClick={() => removeML(i)}>Hapus baris</Button>}
                      </div>
                    </div>))}
                </div>
              </div>
            ))}
          </div>
        </Card>
        {(poGroups.length > 1 || groups.some(([k]) => k === NONE)) && <Alert kind={groups.some(([k]) => k === NONE) ? 'warn' : 'info'} title={poGroups.length > 1 ? `Akan terbit ${poGroups.length} PO terpisah, satu per vendor` : 'Ada item yang belum memilih vendor'}>
          <p className="mt-1">Tiap PO memiliki nomor sendiri, satu vendor, dan hanya item vendor tersebut. Isian pengiriman dipakai untuk semua PO. Currency, Vat, Disc, Shipping Cost, Bank fee, dan Hazmat diatur per PO.</p>
          <div className="mt-2 space-y-3">{groups.map(([k, v]) => { const gl = groupLines(k); const gt = totOf(k); const cur = curOf(k); return (
            <div key={k} className="grid items-end gap-2 border-t border-ink-100 pt-2 sm:grid-cols-2 lg:grid-cols-5">
              <div className="sm:col-span-2 lg:col-span-2"><b>{groupName(k, v)}</b>: {gl.length} item
                <span className="flex flex-wrap gap-x-3 text-[12px] text-ink-600">
                  <span>Sub Total <span className="tabular">{fmtMoney(gt.sub, cur)}</span></span>
                  <span>Disc <span className="tabular">{fmtMoney(gt.other, cur)}</span></span>
                  <span>Shipping <span className="tabular">{fmtMoney(gt.shipping, cur)}</span></span>
                  <span>Bank fee <span className="tabular">{fmtMoney(gt.bank, cur)}</span></span>
                  <span>Hazmat <span className="tabular">{fmtMoney(gt.misc, cur)}</span></span>
                  <span>Vat <span className="tabular">{`${vatOf(k)}% ${fmtMoney(gt.vat, cur)}`}</span></span>
                  <b>Grand Total <span className="tabular">{fmtMoney(gt.total, cur)}</span></b></span></div>
              {own(k) && <>
                <Field label="Currency PO ini">{(id) => <select id={id} className="input" value={cur} onChange={(e) => setG(k, { currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
                <Field label="Vat (%) PO ini">{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={vatOf(k)} onChange={(e) => setG(k, { vat_rate: Number(e.target.value) })} />}</Field>
                <Field label="Disc PO ini">{(id) => <MoneyInput id={id} value={otherOf(k)} onChange={(n) => setG(k, { other: n })} />}</Field>
                {CHARGES.map(([c, lbl]) => <Field key={c} label={`${lbl} PO ini`}>{(id) => <MoneyInput id={id} value={chgOf(k, c)} onChange={(n) => setG(k, { [c]: n })} />}</Field>)}
              </>}
            </div>) })}</div>
          {cv.print_currency && poGroups.some(([k]) => curOf(k) !== h.currency) && <p className="mt-2 text-[12px]">Pilihan “Cetak dalam” hanya diterapkan pada PO dengan currency yang sama seperti isian Currency; PO dengan currency lain dicetak dalam currency-nya sendiri.</p>}
        </Alert>}
        <Card title="Pengiriman & ketentuan" subtitle="Berlaku untuk semua PO yang terbit. Nama & alamat vendor diambil dari Master Vendor masing-masing item.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Reff" className="sm:col-span-2">{(id) => <input id={id} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            <Field label="Buyer">{(id) => <input id={id} className="input" value={h.buyer} onChange={(e) => setH({ ...h, buyer: e.target.value })} />}</Field>
            <Field label="Ship via" hint="Boleh beberapa baris, mis. DHL Import ACCT# …">{(id) => <textarea id={id} className="input min-h-16" value={h.ship_via} onChange={(e) => setH({ ...h, ship_via: e.target.value })} />}</Field>
            <Field label="Method">{(id) => <input id={id} className="input" value={h.method} onChange={(e) => setH({ ...h, method: e.target.value })} />}</Field>
            <Field label="Terms">{(id) => <input id={id} className="input" value={h.terms} onChange={(e) => setH({ ...h, terms: e.target.value })} />}</Field>
            <Field label="FOB">{(id) => <input id={id} className="input" value={h.fob} onChange={(e) => setH({ ...h, fob: e.target.value })} />}</Field>
            <Field label={poGroups.length > 1 ? 'Currency (nilai awal tiap PO)' : 'Currency'} >{(id) => <select id={id} className="input" value={h.currency} onChange={(e) => { setH({ ...h, currency: e.target.value }); setCv({ ...cv, print_currency: '' }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="purchase_orders" currency={h.currency} value={cv} onChange={setCv} total={tot.total} className="grid gap-4 sm:col-span-2 sm:grid-cols-2" />
            <Field label={poGroups.length > 1 ? 'Vat (%) (nilai awal tiap PO)' : 'Vat (%)'} >{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={h.vat_rate} onChange={(e) => setH({ ...h, vat_rate: Number(e.target.value) })} />}</Field>
            {poGroups.length <= 1 && <>
              <Field label="(23) Disc" hint="Mengurangi Sub Total sebelum Vat.">{(id) => <MoneyInput id={id} value={h.other_amount} onChange={(n) => setH({ ...h, other_amount: n })} />}</Field>
              {CHARGES.map(([c, lbl], i) => <Field key={c} label={`(${24 + i}) ${lbl}`} hint="Menambah Grand Total.">{(id) => <MoneyInput id={id} value={h[c]} onChange={(n) => setH({ ...h, [c]: n })} />}</Field>)}
            </>}
            <Field label="Comments or Special Instruction (dicetak)" hint={poGroups.length > 1 ? 'Kosong = otomatis per PO: nomor MT beserta nomor item PO-nya dan alasan MOQ. Isian di sini dipakai untuk semua PO.' : 'Otomatis: nomor MT beserta nomor item PO-nya dan alasan MOQ; dapat disunting.'} className="sm:col-span-2 lg:col-span-4">{(id) =>
              <textarea id={id} className="input min-h-24 font-mono text-[12.5px]" value={commentsTouched ? h.comments : autoComments} placeholder={poGroups.length > 1 ? 'MT … item 1, 2' : undefined} onChange={(e) => { setCommentsTouched(true); setH({ ...h, comments: e.target.value }) }} />}</Field>
            <Field label="(5) Bill To (per baris)" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-28" value={pf.bill_lines} onChange={(e) => setPf({ ...pf, bill_lines: e.target.value })} />}</Field>
            <Field label="(6) Ship To (per baris)" hint="Baris email (terakhir) dicetak setelah Attn." className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-28" value={pf.ship_lines} onChange={(e) => setPf({ ...pf, ship_lines: e.target.value })} />}</Field>
            <Field label="Attn — Ship To" hint="Nama penerima di gudang tujuan; kosongkan bila tidak ada." className="sm:col-span-2">{(id) => <input id={id} className="input" value={pf.ship_attn} onChange={(e) => setPf({ ...pf, ship_attn: e.target.value })} />}</Field>
            <Field label="External Ref" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-16" value={pf.external_ref} onChange={(e) => setPf({ ...pf, external_ref: e.target.value })} />}</Field>
            <Field label="(28) Dokumen yang wajib disertakan vendor" className="sm:col-span-2 lg:col-span-4">{(id) => <div id={id} className="flex flex-wrap gap-x-5 gap-y-1.5">{PO_DOCS.map((d) => (
              <label key={d} className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={pf.delivery_docs.includes(d)} onChange={(e) => setPf({ ...pf, delivery_docs: e.target.checked ? [...pf.delivery_docs, d] : pf.delivery_docs.filter((x) => x !== d) })} />{d}</label>))}</div>}</Field>
            <Field label="Catatan internal (tidak dicetak)" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={h.internal_note} onChange={(e) => setH({ ...h, internal_note: e.target.value })} />}</Field>
          </div>
          {poGroups.length > 1 ? <p className="mt-4 text-right text-[13px] text-ink-500">Total tiap PO ditampilkan pada ringkasan per vendor di atas.</p>
          : <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, curOf(sumKey))}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Disc</dt><dd className="tabular">{fmtMoney(tot.other, curOf(sumKey))}</dd></div>
            <div className="flex justify-between"><dt>Shipping Cost</dt><dd className="tabular">{fmtMoney(tot.shipping, curOf(sumKey))}</dd></div>
            <div className="flex justify-between"><dt>Bank fee</dt><dd className="tabular">{fmtMoney(tot.bank, curOf(sumKey))}</dd></div>
            <div className="flex justify-between"><dt>Misc Charges / Hazmat Fee</dt><dd className="tabular">{fmtMoney(tot.misc, curOf(sumKey))}</dd></div>
            {vatOf(sumKey) > 0 && <div className="flex justify-between"><dt>Vat ({vatOf(sumKey)}%)</dt><dd className="tabular">{fmtMoney(tot.vat, curOf(sumKey))}</dd></div>}
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.total, curOf(sumKey))}</dd></div>
          </dl>}
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>{poGroups.length > 1 ? `Terbitkan ${poGroups.length} PO` : 'Terbitkan PO'}</Button></div>
      </PageBody>
    </>
  )
}
