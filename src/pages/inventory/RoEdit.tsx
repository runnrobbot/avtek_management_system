import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney, fmtQty } from '@/lib/format'
import { poDiscOf, roTotals, searchTerm, vendorLines } from '@/lib/rules'
import { DiscInput } from '@/components/PoCostFields'
import type { MaterialTicket, MtItem, OtherCost, RepairOrder, RoItem, Vendor } from '@/lib/types'
import { VendorPicker } from '@/components/shared'
import { QuotationRefPicker, quotationNo } from '@/components/ExtraFieldsPanel'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, ErrorState, Field, Spinner } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { NumberInput } from '@/components/ui/NumberInput'
import { PrintCurrencyFields, currencyError, currencyPayload, currencyState, emptyCurrency, type CurrencyState } from '@/components/PrintCurrencyFields'
import { UomInput } from '@/components/Uom'
import { EximFields, eximPayload, type EximData } from '@/components/EximPanel'
import { CURRENCIES } from '@/lib/currency'
import { salesOn } from '@/lib/roles'

/* Edit RO sekaligus (Firman 22 Des, seperti Edit PO): vendor & ketentuan, Bill/Ship To, Comments, Notes item, PPN, Discount (nominal / %),
   currency & kurs, item (S/N, description, qty, UOM, remarks, harga, rincian paket, hapus, tambah dari MT jenis RO), tanda tangan,
   RQ No., Exim, kurs & biaya IDR. Disimpan lewat satu RPC ro_update (satu transaksi, 0102).
   Setelah ada Receiving Notice: vendor, currency, qty, UOM, tambah/hapus item terkunci; harga tetap dapat diubah. */
type RoLine = RoItem & { material_tickets: { no: string } | null }
interface Line { key: number; id?: string; mt_item_id: string | null; mt_no: string; pn: string; description: string; sn: string; uom: string; qty: number; unit_price: number; remarks: string; detail: boolean; rest?: number }
let seq = 0
const split = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const roRest = (i: Pick<MtItem, 'qty_request' | 'qty_ordered'>) => Math.max(0, i.qty_request - i.qty_ordered)

async function load(id: string) {
  const r = await must<RepairOrder>(sb().from('repair_orders').select('*').eq('id', id).single())
  const items = await must<RoLine[]>(sb().from('ro_items').select('*, material_tickets(no)').eq('ro_id', id).order('line_no'))
  const rn = items.length ? await must<{ id: string }[]>(sb().from('rn_items').select('id').in('ro_item_id', items.map((i) => i.id)).limit(1)) : []
  return { r, items, hasRn: rn.length > 0, rqNo: await quotationNo('RQ', r.rq_id) }
}

export default function RoEdit() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => load(id), [id])
  const [h, setH] = useState<Record<string, string> | null>(null)
  const [vendor, setVendor] = useState<{ id: string | null; name: string }>({ id: null, name: '' })
  const [lines, setLines] = useState<Line[]>([])
  const [disc, setDisc] = useState<{ disc_pct: number | null; other_amount: number }>({ disc_pct: null, other_amount: 0 })
  const [vat, setVat] = useState(0)
  const [cur, setCur] = useState('IDR'); const [cv, setCv] = useState<CurrencyState>(emptyCurrency)
  const [rq, setRq] = useState({ rq_id: null as string | null, label: undefined as string | undefined })
  const [ei, setEi] = useState<EximData>({ imp_awb: '', imp_ship_date: null, imp_shipper: '', exim_note: '' })
  const [cost, setCost] = useState({ cost_fx_rate: 0, other_costs: [] as OtherCost[] })
  const [notes, setNotes] = useState<string[]>([])
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    const { r, items, rqNo } = data
    setH({ vendor_name: r.vendor_name, vendor_lines: r.vendor_lines.join('\n'), bill_lines: r.bill_lines.join('\n'), ship_lines: r.ship_lines.join('\n'), reference: r.reference, eo_no: r.eo_no ?? '',
      buyer: r.buyer, ship_via: r.ship_via, method: r.method, terms: r.terms, fob: r.fob, comments: r.comments.join('\n'), signer_name: r.signer_name ?? '', signer_title: r.signer_title ?? '' })
    setVendor({ id: r.vendor_id, name: r.vendor_name })
    setNotes(r.item_notes?.length ? r.item_notes : r.item_note ? [r.item_note] : [])
    setLines(items.map((i) => ({ key: ++seq, id: i.id, mt_item_id: i.mt_item_id ?? null, mt_no: i.material_tickets?.no ?? '', pn: i.pn, description: i.description, sn: i.sn, uom: i.uom, qty: Number(i.qty),
      unit_price: Number(i.unit_price), remarks: i.remarks ?? '', detail: !!i.package_detail })))
    setDisc({ disc_pct: r.disc_pct === null || r.disc_pct === undefined ? null : Number(r.disc_pct), other_amount: Number(r.discount) })
    setVat(Number(r.vat_rate)); setCur(r.currency || 'IDR'); setCv(currencyState(r))
    setRq({ rq_id: r.rq_id, label: rqNo ?? undefined })
    setEi({ ...r, imp_ship_date: r.imp_ship_date ?? '', exp_ship_date: r.exp_ship_date ?? '', imp_pib_date: r.imp_pib_date ?? '' } as EximData)
    setCost({ cost_fx_rate: Number(r.cost_fx_rate ?? 0), other_costs: r.other_costs ?? [] })
  }, [data])

  // MT jenis RO yang disetujui MM dan masih punya qty yang belum dibuatkan RO
  const searchMt = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('material_tickets').select('id, no, requested_by_name, header_customer').eq('stage', 'Approved').eq('mt_kind', 'RO').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.ilike('no', `%${s}%`)
    return (await must<Pick<MaterialTicket, 'id' | 'no' | 'requested_by_name' | 'header_customer'>[]>(r)).map((m) => ({ value: m.id, label: m.no, sub: `${m.requested_by_name}${m.header_customer ? ` · ${m.header_customer}` : ''}` }))
  }, [])
  const addMt = async (mtId: string, mtNo: string) => {
    const items = await must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no'))
    const open = items.filter((i) => roRest(i) > 0 && !lines.some((l) => l.mt_item_id === i.id))
    if (!open.length) { setErr(`MT ${mtNo} tidak memiliki qty yang belum dibuatkan RO.`); return }
    setErr(null)
    setLines((x) => [...x, ...open.map((i) => ({ key: ++seq, mt_item_id: i.id, mt_no: mtNo, pn: i.pn, description: i.description, sn: i.sn ?? '', uom: i.uom, qty: roRest(i), unit_price: 0, remarks: i.remarks ?? '', detail: false, rest: roRest(i) }))])
  }

  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('RO tidak ditemukan.')} retry={reload} /></PageBody>
  if (!h) return <Spinner />
  const { r, hasRn } = data
  const tot = roTotals(lines.map((l) => ({ qty: l.qty, unit_price: l.detail ? 0 : l.unit_price })), vat, poDiscOf(lines.reduce((n, l) => n + l.qty * (l.detail ? 0 : l.unit_price), 0), disc.other_amount, disc.disc_pct))
  const setL = (k: number, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === k ? { ...l, ...p } : l)))
  const txt = (k: string, label: string, cls = '') => <Field label={label} className={cls}>{(fid) => <input id={fid} className="input" value={h[k] ?? ''} onChange={(e) => setH({ ...h, [k]: e.target.value })} />}</Field>
  const area = (k: string, label: string, cls = '', hint?: string) => <Field label={label} className={cls} hint={hint}>{(fid) => <textarea id={fid} className="input min-h-24 text-[12.5px]" value={h[k] ?? ''} onChange={(e) => setH({ ...h, [k]: e.target.value })} />}</Field>

  const save = () => act.run(async () => {
    setErr(null)
    if (!h.vendor_name.trim()) return setErr('Vendor wajib diisi.')
    if (!lines.length) return setErr('RO minimal berisi satu item.')
    if (lines[0].detail) return setErr('Item pertama RO tidak dapat menjadi rincian paket: rincian mengikuti harga item di atasnya.')
    const bad = lines.find((l) => !(l.qty > 0) || l.unit_price < 0 || (l.rest !== undefined && l.qty > l.rest))
    if (bad) return setErr(`${bad.pn}: qty harus > 0${bad.rest !== undefined ? ` dan ≤ sisa MT (${fmtQty(bad.rest)})` : ''}; harga ≥ 0.`)
    if (vat < 0 || vat > 100 || (disc.disc_pct !== null && (disc.disc_pct < 0 || disc.disc_pct > 100))) return setErr('PPN dan Discount (%) harus 0–100.')
    if (currencyError(cv, cur)) return setErr(currencyError(cv, cur))
    const { signer_name, signer_title, ...hh } = h
    try {
      await rpc('ro_update', { p_id: r.id,
        p_items: lines.map((l) => ({ id: l.id, mt_item_id: l.id ? undefined : l.mt_item_id, description: l.description, sn: l.sn, qty: l.qty, uom: l.uom, unit_price: l.detail ? 0 : l.unit_price, remarks: l.remarks, package_detail: l.detail })),
        p: { header: { ...hh, vendor_name: hh.vendor_name.trim(), vendor_id: vendor.id, vendor_lines: split(hh.vendor_lines), bill_lines: split(hh.bill_lines), ship_lines: split(hh.ship_lines), comments: split(hh.comments), item_notes: notes, vat_rate: vat, discount: tot.discount },
          disc: { pct: disc.disc_pct, amount: disc.disc_pct === null ? disc.other_amount : null },
          currency: { currency: cur, ...currencyPayload(cv, cur) }, print: { signer_name, signer_title },
          ...(salesOn() ? { extra: { rq_id: rq.rq_id ?? '' } } : {}), exim: eximPayload(ei),
          costs: { cost_fx_rate: cur === 'IDR' || !cost.cost_fx_rate ? null : cost.cost_fx_rate, other_costs: cost.other_costs } } })
      toast('success', `RO ${r.no} diperbarui.`); nav(`/purchasing/ro/${r.id}`)
    } catch (e) { setErr((e as Error).message) }
  })

  return (
    <>
      <PageHeader title={`Edit Repair Order ${r.no}`} crumbs={[{ label: 'Inventory' }, { label: 'Repair Order', to: '/purchasing/ro' }, { label: r.no, to: `/purchasing/ro/${r.id}` }, { label: 'Edit' }]}
        actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(`/purchasing/ro/${r.id}`)}>Kembali</Button>} />
      <PageBody>
        {hasRn && <Alert kind="info" title="RO sudah ada penerimaan barang (Receiving Notice)">Vendor, currency, qty, UOM, serta tambah/hapus item terkunci. Harga dan isian lain tetap dapat diubah.</Alert>}
        <Card title="Vendor & ketentuan (AT-107)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Master Vendor" className="sm:col-span-2" hint={hasRn ? undefined : 'Pilih dari Master Vendor; nama dan alamat terisi otomatis.'}>{(fid) => hasRn ? <input id={fid} className="input" value={vendor.name} disabled /> : <VendorPicker id={fid} allowCreate value={vendor.id} label={vendor.name}
              onChange={(v: Vendor | null) => { if (!v) return; setVendor({ id: v.id, name: v.name }); setH({ ...h, vendor_name: v.name, vendor_lines: vendorLines(v).join('\n') }) }} />}</Field>
            <Field label="Vendor *" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={h.vendor_name} disabled={hasRn} onChange={(e) => setH({ ...h, vendor_name: e.target.value })} />}</Field>
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">{area('vendor_lines', 'Vendor (alamat)')}{area('bill_lines', 'Bill To')}{area('ship_lines', 'Ship To')}</div>
            {txt('reference', 'Reference')}{txt('eo_no', 'No. EO (Engineering Order)')}{txt('buyer', 'Buyer')}{txt('ship_via', 'Ship Via')}
            {txt('method', 'Shipping Method')}{txt('terms', 'Terms')}{txt('fob', 'FOB')}
            <Field label="Currency">{(fid) => <select id={fid} className="input" value={cur} disabled={hasRn} onChange={(e) => { setCur(e.target.value); setCv({ ...cv, print_currency: '', fx_rate: 0 }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="repair_orders" currency={cur} value={cv} onChange={setCv} total={tot.grand} className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-4" />
          </div>
        </Card>

        <Card title="Item" subtitle={hasRn ? 'Qty dan UOM terkunci karena barang sudah diterima.' : 'Ubah item, hapus, atau tambah item dari MT jenis RO yang disetujui. Rincian paket: harga 0, ikut harga item di atasnya.'}>
          <div className="space-y-3">
            {lines.map((l, i) => (
              <div key={l.key} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
                <div className="sm:col-span-6 lg:col-span-3"><span className="text-xs text-ink-500">{i + 1}.</span> <span className="font-mono text-[13px]">{l.pn}</span>
                  <span className="block text-xs text-ink-500">{l.mt_no ? `MT ${l.mt_no}` : ''}{l.rest !== undefined ? ` · sisa ${fmtQty(l.rest)} ${l.uom}` : ''}{!l.id ? ' · item baru' : ''}</span></div>
                <Field label="Description" className="sm:col-span-3 lg:col-span-3">{(fid) => <input id={fid} className="input" value={l.description} onChange={(e) => setL(l.key, { description: e.target.value })} />}</Field>
                <Field label="Serial Number" className="sm:col-span-3 lg:col-span-2">{(fid) => <input id={fid} className="input" value={l.sn} onChange={(e) => setL(l.key, { sn: e.target.value })} />}</Field>
                <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(fid) => <NumberInput id={fid} disabled={hasRn} value={l.qty} onChange={(n) => setL(l.key, { qty: n })} />}</Field>
                <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(fid) => <UomInput id={fid} value={l.uom} disabled={hasRn} onChange={(v) => setL(l.key, { uom: v })} />}</Field>
                <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(fid) => <MoneyInput id={fid} value={l.detail ? 0 : l.unit_price} disabled={l.detail} onChange={(n) => setL(l.key, { unit_price: n })} />}</Field>
                <Field label="Remaks" className="sm:col-span-4 lg:col-span-7">{(fid) => <input id={fid} className="input" value={l.remarks} onChange={(e) => setL(l.key, { remarks: e.target.value })} />}</Field>
                <label className="flex items-center gap-2 pb-2 text-[12.5px] sm:col-span-2 lg:col-span-3" title="Harga paket: harga dicantumkan pada item utama di atasnya; item ini dicetak tanpa nomor dan tanpa harga.">
                  <input type="checkbox" className="size-4 accent-brand-500" checked={l.detail} disabled={i === 0} onChange={(e) => setL(l.key, { detail: e.target.checked, ...(e.target.checked ? { unit_price: 0 } : {}) })} />Rincian paket (harga ikut item di atasnya)</label>
                <div className="flex justify-end sm:col-span-6 lg:col-span-2">{!hasRn && <Button size="sm" v="ghost" icon={Trash2} disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}>Hapus</Button>}</div>
              </div>))}
            {!hasRn && <div className="flex items-center gap-2"><Plus size={15} className="text-ink-400" />
              <div className="w-full max-w-md"><AsyncCombobox value={null} search={searchMt} onChange={(op) => op && void addMt(op.value, op.label ?? '').catch((e: Error) => setErr(e.message))} placeholder="Tambah item dari MT jenis RO (cari nomor)…" emptyHint="Tidak ada MT jenis RO yang cocok." /></div></div>}
            <ItemNotesField value={notes} onChange={setNotes} />
          </div>
        </Card>

        <Card title="PPN, Discount & Grand Total">
          <div className="grid gap-6 lg:grid-cols-[1fr_minmax(16rem,20rem)]">
            <div className="grid content-start gap-4 sm:grid-cols-2">
              <Field label="PPN (%)">{(fid) => <NumberInput id={fid} value={vat} onChange={setVat} />}</Field>
              <Field label="Discount" hint={disc.disc_pct !== null ? `= ${fmtMoney(tot.discount, cur)} (${disc.disc_pct}% × Sub Total); ikut berubah bila item berubah.` : 'Mengurangi total sebelum PPN. Nominal; atau pilih % untuk persen dari Sub Total.'}>{(fid) =>
                <DiscInput id={fid} sub={tot.sub} cur={cur} pct={disc.disc_pct} amount={disc.other_amount} onChange={setDisc} />}</Field>
            </div>
            <dl className="w-full space-y-1 self-start rounded-xl bg-ink-50 p-3 text-[13px]">
              <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, cur)}</dd></div>
              <div className="flex justify-between text-ink-500"><dt>Discount{disc.disc_pct !== null ? ` (${disc.disc_pct}%)` : ''}</dt><dd className="tabular">{fmtMoney(tot.discount, cur)}</dd></div>
              <div className="flex justify-between"><dt>Total</dt><dd className="tabular">{fmtMoney(Math.round((tot.sub - tot.discount) * 100) / 100, cur)}</dd></div>
              <div className="flex justify-between"><dt>PPN ({vat}%)</dt><dd className="tabular">{fmtMoney(tot.ppn, cur)}</dd></div>
              <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.grand, cur)}</dd></div>
            </dl>
          </div>
        </Card>

        <Card title="Comments & tanda tangan">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2 lg:col-span-4">{area('comments', 'Comments or Special Instruction (satu per baris, dicetak)')}</div>
            {txt('signer_name', 'Authorized Signature — nama', 'sm:col-span-2')}{txt('signer_title', 'Jabatan', 'sm:col-span-2')}
            {salesOn() && <Field label="RQ No." hint="Hanya RQ yang sudah Approved. Dipakai bila RO tidak berasal dari MT/JO/US Component; yang berasal dari sana otomatis tertaut." className="sm:col-span-2">{(fid) =>
              <QuotationRefPicker id={fid} type="RQ" value={rq.rq_id} label={rq.label} onChange={(q) => setRq({ rq_id: q?.id ?? null, label: q?.no })} />}</Field>}
          </div>
        </Card>

        <Card title="Exim (Export / Import) — tidak dicetak" subtitle="Form isian Dashboard Exim: semua diisi manual dalam IDR.">
          <p className="mb-2 text-xs font-semibold text-ink-700">EXPORT</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><EximFields part="exp" value={ei} onChange={setEi} /></div>
          <p className="mb-2 mt-5 text-xs font-semibold text-ink-700">IMPORT</p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><EximFields part="imp" value={ei} onChange={setEi} />
            <Field label="Catatan Exim" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={ei.exim_note} onChange={(e) => setEi({ ...ei, exim_note: e.target.value })} />}</Field>
          </div>
        </Card>

        <Card title="Kurs & biaya IDR (tidak dicetak)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {cur !== 'IDR' && <Field label={`Kurs biaya (Rp per 1 ${cur})`} hint={`Kosong = kurs dokumen (Rp per 1 ${cur}) bila ada.`}>{(fid) => <MoneyInput id={fid} value={cost.cost_fx_rate} onChange={(n) => setCost({ ...cost, cost_fx_rate: n })} />}</Field>}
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
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(`/purchasing/ro/${r.id}`)}>Batal</Button><Button icon={Save} busy={act.busy} onClick={() => void save()}>Simpan perubahan</Button></div>
      </PageBody>
    </>
  )
}

/** Notes item RO (0103): beberapa notes; tiap notes dicetak satu baris tebal di bawah item terakhir (Full Description s.d. Remaks). */
export function ItemNotesField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const set = (k: number, s: string) => onChange(value.map((x, i) => (i === k ? s : x)))
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] font-medium text-ink-700">Notes item</p>
      <p className="text-[12px] text-ink-500">Tiap notes dicetak satu baris di tabel item, di bawah item terakhir (digabung Full Description s.d. Remaks, tebal); teks panjang turun baris.</p>
      {value.map((s, k) => (
        <div key={k} className="flex items-start gap-2">
          <span className="pt-2 text-xs text-ink-500">{k + 1}.</span>
          <textarea aria-label={`Notes item ${k + 1}`} className="input min-h-14 flex-1 text-[12.5px]" value={s} onChange={(e) => set(k, e.target.value)} />
          <Button size="sm" v="ghost" icon={Trash2} onClick={() => onChange(value.filter((_, i) => i !== k))}>Hapus</Button>
        </div>))}
      <Button size="sm" v="secondary" icon={Plus} disabled={value.length >= 20} onClick={() => onChange([...value, ''])}>Tambah notes</Button>
    </div>
  )
}
