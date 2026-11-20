import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, Plus, Send, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { MT_SOURCE_BY_ROLE } from '@/lib/roles'
import { fmtQty } from '@/lib/format'
import type { JobOrder, MtSource, PartNumber, Quotation, QuotationItem } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'
import { JoPicker, PnPicker, QuotationPicker, Pending } from '@/components/shared'
import { MT_SOURCE_LABEL } from './MtList'

interface Line { pn: PartNumber | null; qty: number; sn: string; supplier: string; remarks: string; avail?: number }
const blank = (): Line => ({ pn: null, qty: 1, sn: '', supplier: '', remarks: '' })
// Kode unit pada nomor MT (contoh sumber: MT/BRK, MT/PRP). Default per sumber hanya saran; daftar resmi pending confirmation.
const UNIT_DEFAULT: Record<MtSource, string> = { FLOATING: 'STR', PPIC_HANGAR: 'HGR', PRODUCTION: 'PRD', SQ: '', RQ: '' }

export default function MtForm() {
  const { role } = useAuth(); const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const sources = role ? MT_SOURCE_BY_ROLE[role] ?? [] : []
  const [source, setSource] = useState<MtSource | ''>(() => { const s = sp.get('source') as MtSource | null; return s && sources.includes(s) ? s : sources[0] ?? '' })
  const [unit, setUnit] = useState(''); const [priority, setPriority] = useState<'Normal' | 'Urgent' | 'AOG'>('Normal'); const [ecd, setEcd] = useState(''); const [note, setNote] = useState('')
  const [quote, setQuote] = useState<Quotation | null>(null); const [jo, setJo] = useState<JobOrder | null>(null)
  const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (source) setUnit((u) => u || UNIT_DEFAULT[source]) }, [source])
  // dari halaman quotation: muat quotation & itemnya sebagai usulan baris MT (hanya PN yang sudah tertaut Master)
  useEffect(() => {
    const qid = sp.get('quotation'); if (!qid) return
    void (async () => {
      const q = await must<Quotation>(sb().from('quotations').select('*').eq('id', qid).single()); setQuote(q); await fillFromQuote(q)
    })().catch((e: Error) => setErr(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fillFromQuote = async (q: Quotation | null) => {
    if (!q) return
    const items = await must<(QuotationItem & { part_numbers: PartNumber | null })[]>(sb().from('quotation_items').select('*, part_numbers(*)').eq('quotation_id', q.id).order('line_no'))
    const ls = items.filter((i) => i.part_numbers).map((i) => ({ ...blank(), pn: i.part_numbers, qty: i.qty }))
    if (ls.length) setLines(ls)
    if (ls.length < items.length) setErr(`${items.length - ls.length} item quotation belum terdaftar di Master PN dan tidak dimasukkan.`)
  }
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const pickPn = async (i: number, p: PartNumber | null) => {
    setL(i, { pn: p, avail: undefined })
    if (p) { try { setL(i, { pn: p, avail: await rpc<number>('stock_available', { p_pn: p.id }) }) } catch { /* info stok opsional */ } }
  }
  const submit = () => act.run(async () => {
    setErr(null)
    if (!source) return setErr('Role Anda tidak dapat menerbitkan MT.')
    if (!/^[A-Z]{2,5}$/.test(unit)) return setErr('Kode unit wajib 2–5 huruf kapital.')
    if ((source === 'SQ' || source === 'RQ') && !quote) return setErr(`Pilih ${source} yang sudah disetujui customer.`)
    const bad = lines.findIndex((l) => !l.pn || !(l.qty > 0))
    if (bad >= 0) return setErr(`Baris ${bad + 1}: PN dan Qty > 0 wajib diisi.`)
    try {
      const id = await rpc<string>('mt_create', { p: { source, unit_code: unit, quotation_id: quote?.id ?? null, jo_id: jo?.id ?? null, priority, ecd: ecd || null, note },
        p_items: lines.map((l) => ({ part_number_id: l.pn!.id, qty: l.qty, sn: l.sn, supplier: l.supplier, remarks: l.remarks })) })
      toast('success', 'Material Ticket diterbitkan dan menunggu stock check Store.'); nav(`/mt/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Buat Material Ticket" crumbs={[{ label: 'Inventory' }, { label: 'Material Ticket', to: '/mt' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        {!sources.length && <Alert kind="warn">Role Anda tidak dapat menerbitkan Material Ticket.</Alert>}
        <Card title="Header">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Sumber permintaan" required>{(id) => <select id={id} className="input" value={source} onChange={(e) => { setSource(e.target.value as MtSource); setQuote(null) }}>{sources.map((s) => <option key={s} value={s}>{MT_SOURCE_LABEL[s]}</option>)}</select>}</Field>
            <Field label="Kode unit (nomor MT)" required hint={<Pending>daftar kode unit</Pending>}>{(id) => <input id={id} className="input uppercase" maxLength={5} value={unit} onChange={(e) => setUnit(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} placeholder="STR / PRD / BRK" />}</Field>
            <Field label="Priority">{(id) => <select id={id} className="input" value={priority} onChange={(e) => setPriority(e.target.value as 'Normal')}><option>Normal</option><option>Urgent</option><option>AOG</option></select>}</Field>
            <Field label="ECD">{(id) => <input id={id} type="date" className="input" value={ecd} onChange={(e) => setEcd(e.target.value)} />}</Field>
            {(source === 'SQ' || source === 'RQ') && <Field label={`Referensi ${source}`} required hint="Hanya quotation yang disetujui customer." className="sm:col-span-2">{(id) => <QuotationPicker id={id} type={source} value={quote?.id ?? null} label={quote?.no} onChange={(q) => { setQuote(q); void fillFromQuote(q).catch((e: Error) => setErr(e.message)) }} />}</Field>}
            <Field label="Job Order" hint={source === 'PRODUCTION' && !jo ? 'Disarankan: tanpa JO, pemakaian material tidak dapat ditelusuri ke pekerjaan.' : 'P/N & S/N header MT diambil dari JO.'} className="sm:col-span-2">{(id) => <JoPicker id={id} value={jo?.id ?? null} label={jo?.jo_no} onChange={setJo} />}</Field>
            <Field label="Catatan" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          </div>
        </Card>
        <Card title="Item material" subtitle="PN wajib dari Master Part Number. Ketersediaan stok ditampilkan sebagai informasi; pemeriksaan resmi dilakukan Store."
          actions={<Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah baris</Button>}>
          <div className="space-y-3">
            <AnimatePresence initial={false}>
              {lines.map((l, i) => (
                <motion.div key={i} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="grid gap-3 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
                    <Field label={`${i + 1}. Part Number`} required className="sm:col-span-6 lg:col-span-4">{(id) => <PnPicker id={id} value={l.pn?.id ?? null} label={l.pn?.pn} onChange={(p) => void pickPn(i, p)} />}</Field>
                    <div className="text-[12px] text-ink-600 sm:col-span-6 lg:col-span-3 lg:pt-6">{l.pn ? <><b>{l.pn.description}</b><br />Stok eligible: <b className={l.avail === 0 ? 'text-signal-500' : 'text-emerald-700'}>{l.avail === undefined ? '…' : `${fmtQty(l.avail)} ${l.pn.uom}`}</b></> : <span className="text-ink-400">Pilih PN</span>}</div>
                    <Field label="Qty request" required className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} type="number" min={0} step="any" inputMode="decimal" className="input" value={l.qty} onChange={(e) => setL(i, { qty: Number(e.target.value) })} />}</Field>
                    <Field label="S/N" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
                    <div className="flex items-end justify-end sm:col-span-2 lg:col-span-2">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))}>Hapus</Button>}</div>
                    <Field label="Supplier" className="sm:col-span-3 lg:col-span-4">{(id) => <input id={id} className="input" value={l.supplier} onChange={(e) => setL(i, { supplier: e.target.value })} />}</Field>
                    <Field label="Remarks" className="sm:col-span-3 lg:col-span-8">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} disabled={!sources.length} onClick={() => void submit()}>Terbitkan MT</Button></div>
      </PageBody>
    </>
  )
}
