import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, Plus, Send, Trash2, X } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney, fmtQty } from '@/lib/format'
import { poTotals, purchaseNeed, searchTerm } from '@/lib/rules'
import type { MaterialTicket, MtItem, PartNumber } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { PnPicker } from '@/components/shared'

interface MtLine { mt: MaterialTicket; item: MtItem; qty: number; unit_price: number; condition: string; lead_time: string; use: boolean }
interface FreeLine { pn: PartNumber | null; qty: number; unit_price: number; condition: string; lead_time: string }
const commentsFor = (mts: MaterialTicket[], lines: MtLine[]) => mts.map((m) => [
  `MT ${m.no} (${m.source})`, `Priority: ${m.priority}${m.ecd ? ' · ECD: ' + m.ecd : ''}`,
  ...lines.filter((l) => l.mt.id === m.id && l.use && l.item.remarks).map((l) => `${l.item.pn}: ${l.item.remarks}`)].join('\n')).join('\n')

export default function PoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [mts, setMts] = useState<MaterialTicket[]>([]); const [mtLines, setMtLines] = useState<MtLine[]>([]); const [free, setFree] = useState<FreeLine[]>([])
  const [pf, setPf] = useState({ ship_attn: '', ...{ signer_name: 'Harjady Halim', signer_title: 'Director' } })
  const [h, setH] = useState({ vendor_name: '', vendor_lines: '', reference: '', buyer: '', ship_via: '', method: '', terms: '', fob: '', currency: 'IDR', vat_rate: 0, other_amount: 0, comments: '', internal_note: '' })
  const [commentsTouched, setCommentsTouched] = useState(false); const [err, setErr] = useState<string | null>(null)
  const addMt = useCallback(async (mtId: string) => {
    if (mts.some((m) => m.id === mtId)) return
    const m = await must<MaterialTicket>(sb().from('material_tickets').select('*').eq('id', mtId).single())
    if (m.stage !== 'Approved') { setErr(`MT ${m.no} belum disetujui (${m.stage}).`); return }
    const items = await must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no'))
    const open = items.filter((i) => purchaseNeed(i) > 0)
    if (!open.length) { setErr(`MT ${m.no} tidak memiliki kebutuhan pembelian yang belum dipesan.`); return }
    setMts((x) => [...x, m]); setMtLines((x) => [...x, ...open.map((i) => ({ mt: m, item: i, qty: purchaseNeed(i), unit_price: 0, condition: 'NEW', lead_time: '', use: true }))])
  }, [mts])
  useEffect(() => { const id = sp.get('mt'); if (id) void addMt(id).catch((e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (!commentsTouched) setH((x) => ({ ...x, comments: commentsFor(mts, mtLines) })) }, [mts, mtLines, commentsTouched])
  const searchMt = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('material_tickets').select('id, no, source, requested_by_name').eq('stage', 'Approved').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.ilike('no', `%${s}%`)
    return (await must<Pick<MaterialTicket, 'id' | 'no' | 'source' | 'requested_by_name'>[]>(r)).map((m) => ({ value: m.id, label: m.no, sub: `${m.source} · ${m.requested_by_name}` }))
  }, [])
  const used = [...mtLines.filter((l) => l.use).map((l) => ({ qty: l.qty, unit_price: l.unit_price })), ...free.map((f) => ({ qty: f.qty, unit_price: f.unit_price }))]
  const tot = poTotals(used, h.vat_rate, h.other_amount)
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.vendor_name.trim()) return setErr('Vendor wajib diisi.')
    const ml = mtLines.filter((l) => l.use)
    if (!ml.length && !free.length) return setErr('PO minimal berisi satu item.')
    const badMt = ml.find((l) => !(l.qty > 0) || l.qty > purchaseNeed(l.item) || l.unit_price < 0)
    if (badMt) return setErr(`${badMt.item.pn}: qty harus > 0 dan ≤ kebutuhan pembelian (${fmtQty(purchaseNeed(badMt.item))}); harga ≥ 0.`)
    const badFree = free.findIndex((f) => !f.pn || !(f.qty > 0) || f.unit_price < 0)
    if (badFree >= 0) return setErr(`Item tambahan ${badFree + 1}: PN, qty > 0, harga ≥ 0 wajib.`)
    try {
      const id = await rpc<string>('po_create', {
        p: { ...h, vendor_lines: h.vendor_lines.split('\n').map((x) => x.trim()).filter(Boolean) },
        p_items: [...ml.map((l) => ({ mt_item_id: l.item.id, qty: l.qty, unit_price: l.unit_price, condition: l.condition, lead_time: l.lead_time })),
          ...free.map((f) => ({ part_number_id: f.pn!.id, qty: f.qty, unit_price: f.unit_price, condition: f.condition, lead_time: f.lead_time }))],
      })
      await rpc('po_ro_set_print_fields', { p_doc: 'po', p_id: id, p: pf })
      toast('success', 'Purchase Order diterbitkan.'); nav(`/purchasing/po/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  const setML = (i: number, p: Partial<MtLine>) => setMtLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const setF = (i: number, p: Partial<FreeLine>) => setFree((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  return (
    <>
      <PageHeader title="Buat Purchase Order (AT-069)" crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order', to: '/purchasing/po' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="Referensi Material Ticket" subtitle="Hanya MT yang disetujui Maintenance Manager dan masih memiliki kebutuhan pembelian.">
          <div className="space-y-3">
            <div className="max-w-md"><AsyncCombobox value={null} search={searchMt} onChange={(o) => o && void addMt(o.value).catch((e: Error) => setErr(e.message))} placeholder="Tambah MT (cari nomor)…" emptyHint="Tidak ada MT Approved yang cocok." /></div>
            {mts.map((m) => (
              <div key={m.id} className="rounded-xl border border-ink-200">
                <div className="flex items-center gap-2 border-b border-ink-100 px-3 py-2"><span className="font-mono text-[13px] font-semibold">{m.no}</span><span className="text-xs text-ink-500">{m.source}</span>
                  <button className="ml-auto rounded p-1 text-ink-400 hover:text-signal-500" onClick={() => { setMts(mts.filter((x) => x.id !== m.id)); setMtLines(mtLines.filter((l) => l.mt.id !== m.id)) }} aria-label="Lepas MT"><X size={15} /></button></div>
                <div className="divide-y divide-ink-100">
                  {mtLines.map((l, i) => l.mt.id === m.id && (
                    <div key={l.item.id} className="grid items-end gap-2 p-3 sm:grid-cols-6 lg:grid-cols-12">
                      <label className="flex items-center gap-2 sm:col-span-6 lg:col-span-4"><input type="checkbox" className="size-4 accent-brand-500" checked={l.use} onChange={(e) => setML(i, { use: e.target.checked })} />
                        <span><span className="font-mono text-[13px]">{l.item.pn}</span><span className="block text-xs text-ink-500">{l.item.description} · kebutuhan {fmtQty(purchaseNeed(l.item))} {l.item.uom}</span></span></label>
                      <Field label="Qty" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} max={purchaseNeed(l.item)} step="any" className="input" value={l.qty} disabled={!l.use} onChange={(e) => setML(i, { qty: Number(e.target.value) })} />}</Field>
                      <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={l.unit_price} disabled={!l.use} onChange={(e) => setML(i, { unit_price: Number(e.target.value) })} />}</Field>
                      <Field label="Cond" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={l.condition} disabled={!l.use} onChange={(e) => setML(i, { condition: e.target.value })} />}</Field>
                      <Field label="Lead time" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={l.lead_time} disabled={!l.use} onChange={(e) => setML(i, { lead_time: e.target.value })} />}</Field>
                    </div>))}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Item tanpa MT" subtitle="Opsional. Kebijakan PO tanpa MT menunggu konfirmasi; gunakan seperlunya." actions={<Button size="sm" v="secondary" icon={Plus} onClick={() => setFree([...free, { pn: null, qty: 1, unit_price: 0, condition: 'NEW', lead_time: '' }])}>Tambah</Button>}>
          {free.length === 0 ? <p className="text-[13px] text-ink-500">Tidak ada.</p> : <div className="space-y-2">{free.map((f, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <Field label="PN" className="sm:col-span-6 lg:col-span-4">{(id) => <PnPicker id={id} value={f.pn?.id ?? null} label={f.pn?.pn} onChange={(p) => setF(i, { pn: p })} />}</Field>
              <Field label="Qty" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={f.qty} onChange={(e) => setF(i, { qty: Number(e.target.value) })} />}</Field>
              <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={f.unit_price} onChange={(e) => setF(i, { unit_price: Number(e.target.value) })} />}</Field>
              <Field label="Cond" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={f.condition} onChange={(e) => setF(i, { condition: e.target.value })} />}</Field>
              <Field label="Lead" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={f.lead_time} onChange={(e) => setF(i, { lead_time: e.target.value })} />}</Field>
              <div className="flex justify-end lg:col-span-1"><Button v="ghost" size="sm" icon={Trash2} onClick={() => setFree(free.filter((_, k) => k !== i))} aria-label="Hapus" /></div>
            </div>))}</div>}
        </Card>
        <Card title="Vendor & pengiriman">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Vendor" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={h.vendor_name} onChange={(e) => setH({ ...h, vendor_name: e.target.value })} />}</Field>
            <Field label="Reff" className="sm:col-span-2">{(id) => <input id={id} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            <Field label="Alamat vendor (dicetak, maks. 5 baris)" className="sm:col-span-2 lg:col-span-4">{(id) => <textarea id={id} className="input min-h-20" value={h.vendor_lines} onChange={(e) => setH({ ...h, vendor_lines: e.target.value })} placeholder={'Nama vendor\nAlamat\nKota, Negara\nAttn : ...'} />}</Field>
            <Field label="Buyer">{(id) => <input id={id} className="input" value={h.buyer} onChange={(e) => setH({ ...h, buyer: e.target.value })} />}</Field>
            <Field label="Ship via">{(id) => <input id={id} className="input" value={h.ship_via} onChange={(e) => setH({ ...h, ship_via: e.target.value })} />}</Field>
            <Field label="Method">{(id) => <input id={id} className="input" value={h.method} onChange={(e) => setH({ ...h, method: e.target.value })} />}</Field>
            <Field label="Terms">{(id) => <input id={id} className="input" value={h.terms} onChange={(e) => setH({ ...h, terms: e.target.value })} />}</Field>
            <Field label="FOB">{(id) => <input id={id} className="input" value={h.fob} onChange={(e) => setH({ ...h, fob: e.target.value })} />}</Field>
            <Field label="Currency">{(id) => <select id={id} className="input" value={h.currency} onChange={(e) => setH({ ...h, currency: e.target.value })}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <Field label="Vat (%)">{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={h.vat_rate} onChange={(e) => setH({ ...h, vat_rate: Number(e.target.value) })} />}</Field>
            <Field label="Other" hint="Ditampilkan, tidak dijumlahkan ke Total (rumus sampel).">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={h.other_amount} onChange={(e) => setH({ ...h, other_amount: Number(e.target.value) })} />}</Field>
            <Field label="Comments or Special Instruction (dicetak)" hint="Terisi otomatis dari MT; dapat disunting." className="sm:col-span-2 lg:col-span-4">{(id) => <textarea id={id} className="input min-h-24 font-mono text-[12.5px]" value={h.comments} onChange={(e) => { setCommentsTouched(true); setH({ ...h, comments: e.target.value }) }} />}</Field>
            <Field label="(3) Attn — Ship To" hint="Nama penerima di gudang tujuan; kosongkan bila tidak ada." className="sm:col-span-2">{(id) => <input id={id} className="input" value={pf.ship_attn} onChange={(e) => setPf({ ...pf, ship_attn: e.target.value })} />}</Field>
            <Field label="(25) Penanda tangan (Authorized Signature)">{(id) => <input id={id} className="input" value={pf.signer_name} onChange={(e) => setPf({ ...pf, signer_name: e.target.value })} />}</Field>
            <Field label="Jabatan penanda tangan">{(id) => <input id={id} className="input" value={pf.signer_title} onChange={(e) => setPf({ ...pf, signer_title: e.target.value })} />}</Field>
            <Field label="Catatan internal (tidak dicetak)" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={h.internal_note} onChange={(e) => setH({ ...h, internal_note: e.target.value })} />}</Field>
          </div>
          <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, h.currency)}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Other</dt><dd className="tabular">{fmtMoney(tot.other, h.currency)}</dd></div>
            <div className="flex justify-between"><dt>Vat ({h.vat_rate}%)</dt><dd className="tabular">{fmtMoney(tot.vat, h.currency)}</dd></div>
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Total</dt><dd className="tabular">{fmtMoney(tot.total, h.currency)}</dd></div>
          </dl>
          {h.other_amount > 0 && <div className="mt-3"><Alert kind="warn">Nilai Other tidak masuk Total mengikuti sel workbook AT-069; perlakuan resmi menunggu konfirmasi.</Alert></div>}
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Terbitkan PO</Button></div>
      </PageBody>
    </>
  )
}
