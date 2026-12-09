import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, Send, Split, Trash2, X } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney, fmtQty } from '@/lib/format'
import { poTotals, purchaseNeed, searchTerm } from '@/lib/rules'
import type { MaterialTicket, MtItem, Vendor } from '@/lib/types'
import { VendorPicker } from '@/components/shared'
import { vendorLines } from '@/lib/rules'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { PrintCurrencyFields, currencyPayload, type CurrencyState } from '@/components/PrintCurrencyFields'

/** Satu baris PO. vendor = null → vendor utama. Item dari vendor berbeda diterbitkan sebagai PO terpisah (satu PO per vendor); baris item MT yang sama dapat dipecah ke beberapa vendor. */
interface MtLine { key: number; mt: MaterialTicket; item: MtItem; qty: number; unit_price: number; condition: string; lead_time: string; use: boolean; vendor: Vendor | null }
let seq = 0
const MAIN = 'main'
const vkey = (l: MtLine, main: Vendor | null) => (l.vendor && l.vendor.id !== main?.id ? l.vendor.id : MAIN)
const commentsFor = (mts: MaterialTicket[], lines: MtLine[]) => mts.map((m) => [
  `MT ${m.no} (${m.source})`, `Priority: ${m.priority}${m.ecd ? ' · ECD: ' + m.ecd : ''}`,
  ...lines.filter((l) => l.mt.id === m.id && l.use && l.item.remarks).map((l) => `${l.item.pn}: ${l.item.remarks}`)].join('\n')).join('\n')

export default function PoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [mts, setMts] = useState<MaterialTicket[]>([]); const [mtLines, setMtLines] = useState<MtLine[]>([])
  const [pf, setPf] = useState({ ship_attn: '' })
  const [cv, setCv] = useState<CurrencyState>({ print_currency: '', fx_rate: 0 })
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [h, setH] = useState({ vendor_name: '', vendor_lines: '', reference: '', buyer: '', ship_via: '', method: '', terms: '', fob: '', currency: 'IDR', vat_rate: 0, other_amount: 0, comments: '', internal_note: '' })
  // isian per PO vendor lain (vendor utama memakai isian header): Other, Vat, dan currency dapat berbeda per vendor
  const [gset, setGset] = useState<Record<string, { other?: number; vat_rate?: number; currency?: string }>>({})
  const setG = (k: string, p: { other?: number; vat_rate?: number; currency?: string }) => setGset((x) => ({ ...x, [k]: { ...x[k], ...p } }))
  const [commentsTouched, setCommentsTouched] = useState(false); const [err, setErr] = useState<string | null>(null)
  const addMt = useCallback(async (mtId: string) => {
    if (mts.some((m) => m.id === mtId)) return
    const m = await must<MaterialTicket>(sb().from('material_tickets').select('*').eq('id', mtId).single())
    if (m.stage !== 'Approved') { setErr(`MT ${m.no} belum disetujui (${m.stage}).`); return }
    const items = await must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no'))
    const open = items.filter((i) => purchaseNeed(i) > 0)
    if (!open.length) { setErr(`MT ${m.no} tidak memiliki kebutuhan pembelian yang belum dipesan.`); return }
    setMts((x) => [...x, m]); setMtLines((x) => [...x, ...open.map((i) => ({ key: ++seq, mt: m, item: i, qty: purchaseNeed(i), unit_price: 0, condition: 'NEW', lead_time: '', use: true, vendor: null }))])
  }, [mts])
  useEffect(() => { const id = sp.get('mt'); if (id) void addMt(id).catch((e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (!commentsTouched) setH((x) => ({ ...x, comments: commentsFor(mts, mtLines) })) }, [mts, mtLines, commentsTouched])
  const searchMt = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('material_tickets').select('id, no, source, requested_by_name').eq('stage', 'Approved').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.ilike('no', `%${s}%`)
    return (await must<Pick<MaterialTicket, 'id' | 'no' | 'source' | 'requested_by_name'>[]>(r)).map((m) => ({ value: m.id, label: m.no, sub: `${m.source} · ${m.requested_by_name}` }))
  }, [])
  // satu PO per vendor: item vendor utama = satu PO, tiap vendor lain = PO sendiri
  const groups = [...new Map(mtLines.filter((l) => l.use).map((l) => [vkey(l, vendor), l.vendor] as const)).entries()]
  const groupName = (k: string, v: Vendor | null) => k === MAIN ? (h.vendor_name.trim() || 'Vendor utama') : v!.name
  // hanya satu PO → isian header berlaku, meski vendornya dipilih per item
  const own = (k: string) => k !== MAIN && groups.length > 1
  const otherOf = (k: string) => (own(k) ? gset[k]?.other ?? 0 : h.other_amount)
  const vatOf = (k: string) => (own(k) ? gset[k]?.vat_rate ?? h.vat_rate : h.vat_rate)
  const curOf = (k: string) => (own(k) ? gset[k]?.currency ?? h.currency : h.currency)
  const groupLines = (k: string) => mtLines.filter((l) => l.use && vkey(l, vendor) === k)
  const totOf = (k: string) => poTotals(groupLines(k).map((l) => ({ qty: l.qty, unit_price: l.unit_price })), vatOf(k), otherOf(k))
  // ringkasan di bawah form: PO vendor utama (atau satu-satunya PO bila semua item memilih vendor yang sama)
  const sumKey = groups.length === 1 ? groups[0][0] : MAIN
  const tot = totOf(sumKey)
  const submit = () => act.run(async () => {
    setErr(null)
    const ml = mtLines.filter((l) => l.use)
    if (!ml.length) return setErr('PO minimal berisi satu item dari Material Ticket yang disetujui.')
    if (ml.some((l) => !l.vendor) && !h.vendor_name.trim()) return setErr('Vendor utama wajib diisi untuk item yang tidak memilih vendor lain.')
    const sumBy = new Map<string, number>(); ml.forEach((l) => sumBy.set(l.item.id, (sumBy.get(l.item.id) ?? 0) + l.qty))
    const over = ml.find((l) => (sumBy.get(l.item.id) ?? 0) > purchaseNeed(l.item))
    if (over) return setErr(`${over.item.pn}: total qty semua vendor (${fmtQty(sumBy.get(over.item.id) ?? 0)}) melebihi kebutuhan pembelian (${fmtQty(purchaseNeed(over.item))}).`)
    const badMt = ml.find((l) => !(l.qty > 0) || l.qty > purchaseNeed(l.item) || l.unit_price < 0)
    if (cv.print_currency && cv.print_currency !== h.currency && !(cv.fx_rate > 0)) return setErr('Kurs (Rp per 1 USD) wajib diisi untuk mencetak dalam mata uang lain.')
    if (badMt) return setErr(`${badMt.item.pn}: qty harus > 0 dan ≤ kebutuhan pembelian (${fmtQty(purchaseNeed(badMt.item))}); harga ≥ 0.`)
    // satu PO per vendor: tiap PO punya nomor sendiri, satu vendor, dan hanya item vendor itu
    try {
      const split = (t: string) => t.split('\n').map((x) => x.trim()).filter(Boolean)
      const p_groups = groups.map(([k, v]) => {
        const gl = groupLines(k); const main = k === MAIN
        return {
          p: { ...h, vendor_name: main ? h.vendor_name : v!.name, vendor_id: main ? vendor?.id ?? null : v!.id,
            vendor_lines: main ? split(h.vendor_lines) : vendorLines(v!), other_amount: otherOf(k), vat_rate: vatOf(k), currency: curOf(k),
            comments: commentsTouched ? h.comments : commentsFor(mts.filter((m) => gl.some((l) => l.mt.id === m.id)), gl) },
          items: gl.map((l) => ({ mt_item_id: l.item.id, qty: l.qty, unit_price: l.unit_price, condition: l.condition, lead_time: l.lead_time })),
        }
      })
      const ids = await rpc<string[]>('po_create_many', { p_groups })
      // "Cetak dalam" + kurs diatur terhadap currency header; hanya berlaku untuk PO yang currency-nya sama (urutan ids = urutan groups)
      const cp = currencyPayload(cv, h.currency)
      for (const [i, id] of ids.entries()) {
        await rpc('po_ro_set_print_fields', { p_doc: 'po', p_id: id, p: pf })
        if (cp.print_currency && curOf(groups[i][0]) === h.currency) await rpc('doc_set_currency', { p_doc: 'po', p_id: id, p: cp })
      }
      if (ids.length === 1) { toast('success', 'Purchase Order diterbitkan.'); nav(`/purchasing/po/${ids[0]}`); return }
      const nos = await must<{ no: string }[]>(sb().from('purchase_orders').select('no').in('id', ids).order('no'))
      toast('success', `${ids.length} Purchase Order diterbitkan: ${nos.map((x) => x.no).join(', ')}.`); nav('/purchasing/po')
    } catch (e) { setErr((e as Error).message) }
  })
  const setML = (i: number, p: Partial<MtLine>) => setMtLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // pecah baris ke vendor lain: salinan baris dengan qty sisa (0 bila sudah habis), vendor dipilih kemudian
  const splitML = (i: number) => setMtLines((x) => { const l = x[i]; const usedQty = x.filter((y) => y.item.id === l.item.id).reduce((n, y) => n + y.qty, 0); const rest = Math.max(0, purchaseNeed(l.item) - usedQty); return [...x.slice(0, i + 1), { ...l, key: ++seq, qty: rest, vendor: null, unit_price: 0 }, ...x.slice(i + 1)] })
  const removeML = (i: number) => setMtLines((x) => x.filter((_, k) => k !== i))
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
                    <div key={l.key} className="grid items-end gap-2 p-3 sm:grid-cols-6 lg:grid-cols-12">
                      <label className="flex items-center gap-2 sm:col-span-6 lg:col-span-4"><input type="checkbox" className="size-4 accent-brand-500" checked={l.use} onChange={(e) => setML(i, { use: e.target.checked })} />
                        <span><span className="font-mono text-[13px]">{l.item.pn}</span><span className="block text-xs text-ink-500">{l.item.description} · kebutuhan {fmtQty(purchaseNeed(l.item))} {l.item.uom}</span></span></label>
                      <Field label="Qty" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} type="number" min={0} max={purchaseNeed(l.item)} step="any" className="input" value={l.qty} disabled={!l.use} onChange={(e) => setML(i, { qty: Number(e.target.value) })} />}</Field>
                      <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <MoneyInput id={id} value={l.unit_price} disabled={!l.use} onChange={(n) => setML(i, { unit_price: n })} />}</Field>
                      <Field label="Cond" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={l.condition} disabled={!l.use} onChange={(e) => setML(i, { condition: e.target.value })} />}</Field>
                      <Field label="Lead time" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input" value={l.lead_time} disabled={!l.use} onChange={(e) => setML(i, { lead_time: e.target.value })} />}</Field>
                      <Field label="Vendor item ini" hint={l.vendor ? 'Item ini dibeli dari vendor ini.' : 'Kosong = vendor utama di bawah.'} className="sm:col-span-4 lg:col-span-8">{(id) => <VendorPicker id={id} allowCreate value={l.vendor?.id ?? null} label={l.vendor?.name} onChange={(v) => setML(i, { vendor: v })} />}</Field>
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
        {groups.length > 1 && <Alert kind="info" title={`Akan terbit ${groups.length} PO terpisah, satu per vendor`}>
          <p className="mt-1">Tiap PO memiliki nomor sendiri, satu vendor, dan hanya item vendor tersebut. Isian pengiriman dipakai untuk semua PO. Currency, Vat, dan Other dapat diatur per vendor; PO vendor utama memakai isian di kartu “Vendor utama & pengiriman”.</p>
          <div className="mt-2 space-y-3">{groups.map(([k, v]) => { const gl = groupLines(k); const gt = totOf(k); const cur = curOf(k); return (
            <div key={k} className="grid items-end gap-2 border-t border-ink-100 pt-2 sm:grid-cols-2 lg:grid-cols-5">
              <div className="sm:col-span-2 lg:col-span-2"><b>{groupName(k, v)}</b>: {gl.length} item
                <span className="flex flex-wrap gap-x-3 text-[12px] text-ink-600">
                  <span>Sub Total <span className="tabular">{fmtMoney(gt.sub, cur)}</span></span>
                  <span>Other <span className="tabular">{fmtMoney(gt.other, cur)}</span></span>
                  <span>Vat <span className="tabular">{`${vatOf(k)}% ${fmtMoney(gt.vat, cur)}`}</span></span>
                  <b>Total <span className="tabular">{fmtMoney(gt.total, cur)}</span></b></span></div>
              {k !== MAIN && <>
                <Field label="Currency PO ini">{(id) => <select id={id} className="input" value={cur} onChange={(e) => setG(k, { currency: e.target.value })}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
                <Field label="Vat (%) PO ini">{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={vatOf(k)} onChange={(e) => setG(k, { vat_rate: Number(e.target.value) })} />}</Field>
                <Field label="Other (potongan) PO ini">{(id) => <MoneyInput id={id} value={otherOf(k)} onChange={(n) => setG(k, { other: n })} />}</Field>
              </>}
            </div>) })}</div>
          {cv.print_currency && groups.some(([k]) => curOf(k) !== h.currency) && <p className="mt-2 text-[12px]">Pilihan “Cetak dalam” hanya diterapkan pada PO dengan currency yang sama seperti PO vendor utama; PO dengan currency lain dicetak dalam currency-nya sendiri.</p>}
        </Alert>}
        <Card title="Vendor utama & pengiriman" subtitle="Vendor utama dipakai untuk item yang tidak memilih vendor lain (boleh kosong bila semua item memilih vendor). Pilih dari Master Vendor; nama dan alamat terisi otomatis dan tetap dapat diubah.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Master Vendor" className="sm:col-span-2 lg:col-span-4" hint="Cari dari Master Vendor. Bila belum ada, ketik namanya lalu pilih “Tambah vendor baru”.">{(id) => <VendorPicker id={id} allowCreate value={vendor?.id ?? null} label={vendor?.name} onChange={(v) => { setVendor(v); if (v) setH((x) => ({ ...x, vendor_name: v.name, vendor_lines: vendorLines(v).join('\n') })) }} />}</Field>
            <Field label="Vendor" required={mtLines.some((l) => l.use && !l.vendor)} className="sm:col-span-2">{(id) => <input id={id} className="input" value={h.vendor_name} onChange={(e) => setH({ ...h, vendor_name: e.target.value })} />}</Field>
            <Field label="Reff" className="sm:col-span-2">{(id) => <input id={id} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            <Field label="Alamat vendor (dicetak, maks. 5 baris)" className="sm:col-span-2 lg:col-span-4">{(id) => <textarea id={id} className="input min-h-20" value={h.vendor_lines} onChange={(e) => setH({ ...h, vendor_lines: e.target.value })} placeholder={'Nama vendor\nAlamat\nKota, Negara\nAttn : ...'} />}</Field>
            <Field label="Buyer">{(id) => <input id={id} className="input" value={h.buyer} onChange={(e) => setH({ ...h, buyer: e.target.value })} />}</Field>
            <Field label="Ship via">{(id) => <input id={id} className="input" value={h.ship_via} onChange={(e) => setH({ ...h, ship_via: e.target.value })} />}</Field>
            <Field label="Method">{(id) => <input id={id} className="input" value={h.method} onChange={(e) => setH({ ...h, method: e.target.value })} />}</Field>
            <Field label="Terms">{(id) => <input id={id} className="input" value={h.terms} onChange={(e) => setH({ ...h, terms: e.target.value })} />}</Field>
            <Field label="FOB">{(id) => <input id={id} className="input" value={h.fob} onChange={(e) => setH({ ...h, fob: e.target.value })} />}</Field>
            <Field label={groups.length > 1 ? 'Currency PO vendor utama' : 'Currency'} hint={groups.length > 1 ? 'Juga menjadi nilai awal PO vendor lain.' : undefined}>{(id) => <select id={id} className="input" value={h.currency} onChange={(e) => { setH({ ...h, currency: e.target.value }); setCv({ ...cv, print_currency: '' }) }}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="purchase_orders" currency={h.currency} value={cv} onChange={setCv} total={tot.total} className="grid gap-4 sm:col-span-2 sm:grid-cols-2" />
            <Field label={groups.length > 1 ? 'Vat (%) PO vendor utama' : 'Vat (%)'} hint={groups.length > 1 ? 'Juga menjadi nilai awal PO vendor lain.' : undefined}>{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={h.vat_rate} onChange={(e) => setH({ ...h, vat_rate: Number(e.target.value) })} />}</Field>
            <Field label={groups.length > 1 ? 'Other (potongan) PO vendor utama' : 'Other (potongan)'} hint="Mengurangi total sebelum Vat.">{(id) => <MoneyInput id={id} value={h.other_amount} onChange={(n) => setH({ ...h, other_amount: n })} />}</Field>
            <Field label="Comments or Special Instruction (dicetak)" hint="Terisi otomatis dari MT; dapat disunting." className="sm:col-span-2 lg:col-span-4">{(id) => <textarea id={id} className="input min-h-24 font-mono text-[12.5px]" value={h.comments} onChange={(e) => { setCommentsTouched(true); setH({ ...h, comments: e.target.value }) }} />}</Field>
            <Field label="(3) Attn — Ship To" hint="Nama penerima di gudang tujuan; kosongkan bila tidak ada." className="sm:col-span-2">{(id) => <input id={id} className="input" value={pf.ship_attn} onChange={(e) => setPf({ ...pf, ship_attn: e.target.value })} />}</Field>
            <Field label="Catatan internal (tidak dicetak)" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={h.internal_note} onChange={(e) => setH({ ...h, internal_note: e.target.value })} />}</Field>
          </div>
          {groups.length > 1 ? <p className="mt-4 text-right text-[13px] text-ink-500">Total tiap PO ditampilkan pada ringkasan per vendor di atas.</p>
          : <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, curOf(sumKey))}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Other</dt><dd className="tabular">{fmtMoney(tot.other, curOf(sumKey))}</dd></div>
            <div className="flex justify-between"><dt>Vat ({vatOf(sumKey)}%)</dt><dd className="tabular">{fmtMoney(tot.vat, curOf(sumKey))}</dd></div>
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Total</dt><dd className="tabular">{fmtMoney(tot.total, curOf(sumKey))}</dd></div>
          </dl>}
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>{groups.length > 1 ? `Terbitkan ${groups.length} PO` : 'Terbitkan PO'}</Button></div>
      </PageBody>
    </>
  )
}
