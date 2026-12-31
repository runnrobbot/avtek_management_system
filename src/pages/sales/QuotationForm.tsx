import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, Calculator, ListPlus, Plus, Save, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtMoney } from '@/lib/format'
import { quoteTotals } from '@/lib/rules'
import { type Customer, type Quotation, type QuotationItem, type QuoteNote } from '@/lib/types'
import { CONDITION_TEMPLATES, quoteNo, quoteNotes, rqBullets } from '@/lib/quotation'
import { COMPANY_FIELDS, loadCompany } from '@/lib/company'
import { WORK_PACKAGE_FIELDS, type WorkPackage } from '@/forms/dto'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, ErrorState, Field, Spinner } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { PriceHistory } from '@/components/PriceHistory'
import { CustomerPicker, PnPicker } from '@/components/shared'
import { PrintCurrencyFields, currencyError, currencyPayload, currencyState, emptyCurrency, type CurrencyState } from '@/components/PrintCurrencyFields'
import { UomInput } from '@/components/Uom'
import { QuoteNotesField } from '@/components/QuoteNotes'
import { ItemImportButton, type ImportedItem } from '@/components/ItemImport'
import { CURRENCIES } from '@/lib/currency'
import { NumberInput } from '@/components/ui/NumberInput'

/** part_number_id null = PN diketik sendiri (RQ 0151, SQ 0152) atau kosong (hanya RQ, 0148). */
interface Line { part_number_id: string | null; pn: string; description: string; uom: string; qty: number; unit_price: number; tat: string; cond: string; note: string; section: string; cost_price: number; markup_pct: number; /** baris pertama sebuah header (0154); section = judul header */ start?: boolean; /** hanya di baris start: harga paket, satu harga di row pertama untuk seluruh header (0147) */ pkg?: boolean }
const blank = (): Line => ({ part_number_id: null, pn: '', description: '', uom: 'Each', qty: 1, unit_price: 0, tat: '', cond: '', note: '', section: '', cost_price: 0, markup_pct: 0 })
const blankHeader = (): Line => ({ ...blank(), start: true })
/** Indeks baris pertama header yang memuat baris i. */
const headOf = (ls: Line[], i: number) => { while (i > 0 && !ls[i].start) i--; return i }
/** Hapus baris; bila yang dihapus baris pertama header, judul dan ceklis paket pindah ke row berikutnya di header itu. */
const dropLines = (ls: Line[], drop: (l: Line, i: number) => boolean) => {
  const out: Line[] = []; let carry: Pick<Line, 'section' | 'pkg'> | null = null
  ls.forEach((l, i) => {
    if (l.start) carry = null
    if (drop(l, i)) { if (l.start) carry = { section: l.section, pkg: l.pkg }; return }
    out.push(carry ? { ...l, ...carry, start: true } : l); carry = null
  })
  return out
}
/** Kalimat pembuka bawaan template RQ.431 / SQ.151. */
const DEFAULT_INTRO = 'In response to your Request For Quote (RFQ), our offering is as follow:'

export default function QuotationForm() {
  const { type: t0, id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role, profile } = useAuth(); const act = useAction()
  const existing = useAsync(async () => {
    if (!id) return null
    const [q, items] = await Promise.all([
      must<Quotation>(sb().from('quotations').select('*').eq('id', id).single()),
      must<QuotationItem[]>(sb().from('quotation_items').select('*').eq('quotation_id', id).order('line_no')),
    ])
    return { q, items }
  }, [id], { live: false })
  const [type, setType] = useState<'RQ' | 'SQ'>(t0 === 'sq' ? 'SQ' : 'RQ')
  const [cust, setCust] = useState<{ id: string; name: string } | null>(null)
  const [h, setH] = useState({ no: '', quote_date: '', subject: '', reference: '', valid_until: '', attention: '', payment_terms: '', currency: 'IDR' as string, tax_rate: 0, conditions: '', prepared_by_name: '', prepared_by_title: '' })
  const company = useAsync(loadCompany, [], { live: false })   // hanya ditampilkan; diubah MM di Administrasi > Company Address (0150)
  const [cv, setCv] = useState<CurrencyState>(emptyCurrency)
  const [wp, setWp] = useState<WorkPackage>({})
  const [intro, setIntro] = useState(DEFAULT_INTRO)
  const [closing, setClosing] = useState('')
  const [lines, setLines] = useState<Line[]>([blankHeader()])
  const [notes, setNotes] = useState<QuoteNote[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const d = existing.data; if (!d) return
    setType(d.q.type); setCust({ id: d.q.customer_id, name: d.q.customer_snapshot.name })
    setH({ no: d.q.no, quote_date: d.q.quote_date, subject: d.q.subject, reference: d.q.reference, valid_until: d.q.valid_until ?? '', attention: d.q.attention, payment_terms: d.q.payment_terms, currency: d.q.currency, tax_rate: d.q.tax_rate, conditions: (d.q.type === 'RQ' ? rqBullets(d.q.conditions) : d.q.conditions).join('\n'), prepared_by_name: d.q.prepared_by_name, prepared_by_title: d.q.prepared_by_title ?? '' })
    setCv(currencyState(d.q)); setWp(d.q.work_package ?? {}); setIntro(d.q.intro ?? ''); setClosing(d.q.closing ?? ''); setNotes(quoteNotes(d.q))
    setLines(d.items.map((i, k) => ({ part_number_id: i.part_number_id, pn: i.pn, description: i.description, uom: i.uom, qty: i.qty, unit_price: i.unit_price, tat: i.tat, cond: i.cond ?? '', note: i.note ?? '', section: i.section ?? '', cost_price: Number(i.cost_price ?? 0), markup_pct: Number(i.markup_pct ?? 0), start: k === 0 || !!i.header_start, pkg: !!d.items[k + 1]?.package_detail })))
  }, [existing.data])
  // Quotation baru: Prepared By mengikuti akun yang login (nama & jabatan dari Profil), tetap dapat diubah
  useEffect(() => { if (!id && profile) setH((x) => ({ ...x, prepared_by_name: x.prepared_by_name || profile.full_name, prepared_by_title: x.prepared_by_title || profile.title || '' })) }, [id, profile])
  if (existing.loading && id) return <Spinner />
  if (existing.error) return <PageBody><ErrorState error={existing.error} retry={existing.reload} /></PageBody>
  if (existing.data && existing.data.q.status !== 'Draft') return <PageBody><Alert kind="warn" title="Quotation tidak dapat diubah">Hanya quotation berstatus Draft yang dapat diubah. Kembalikan ke Draft (revisi) dari halaman detail.</Alert></PageBody>
  const condLines = h.conditions.split('\n').map((x) => x.trim()).filter(Boolean)
  const toggleCond = (c: string) => setH((x) => { const ls = x.conditions.split('\n').map((y) => y.trim()).filter(Boolean); return { ...x, conditions: (ls.includes(c) ? ls.filter((y) => y !== c) : [...ls, c]).join('\n') } })
  const applyTpl = (ls: string[]) => setH((x) => { const cur = x.conditions.split('\n').map((y) => y.trim()).filter(Boolean); return { ...x, conditions: [...cur, ...ls.filter((l) => !cur.includes(l))].join('\n') } })
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  /** Harga jual = Harga modal (IDR) × (1 + Markup %), dikonversi ke mata uang quotation memakai kurs dokumen (Rp per 1 mata uang harga). */
  const sellPrice = (cost: number, m: number) => {
    const idr = cost * (1 + (m || 0) / 100)
    if (h.currency !== 'IDR') return cv.fx_rate > 0 ? Math.round((idr / cv.fx_rate) * 100) / 100 : null
    return Math.round(idr * 100) / 100
  }
  const setCost = (i: number, p: Partial<Pick<Line, 'cost_price' | 'markup_pct'>>) => {
    const l = { ...lines[i], ...p }; const sp = l.cost_price > 0 ? sellPrice(l.cost_price, l.markup_pct) : null
    setL(i, sp == null ? p : { ...p, unit_price: sp })
  }
  /** Row selain yang pertama pada header paket: harganya ikut row pertama. */
  const isDetail = (i: number) => !lines[i].start && !!lines[headOf(lines, i)].pkg
  const priceOf = (i: number) => (isDetail(i) ? 0 : lines[i].unit_price || 0)
  const heads = lines.flatMap((l, i) => (l.start ? [i] : []))
  const endOf = (g: number) => heads[g + 1] ?? lines.length
  const addRow = (g: number) => setLines([...lines.slice(0, endOf(g)), blank(), ...lines.slice(endOf(g))])
  const at = (i: number) => { const h0 = headOf(lines, i); return `Header ${heads.indexOf(h0) + 1}, row ${i - h0 + 1}` }
  // Import Excel: PN terdaftar → dari Master; belum terdaftar → dipakai sesuai ketikan. Unit price kosong + harga modal → dihitung dari markup.
  const addImported = (its: ImportedItem[]) => {
    // JUDUL KELOMPOK di Excel memulai header baru; baris di bawahnya (kosong / judul sama) menjadi row header itu
    const added = its.map(({ row: r, pn: p }, k): Line => {
      const title = r.section.trim(); const prev = its.slice(0, k).reverse().find((x) => x.row.section.trim())?.row.section.trim() ?? ''
      const start = k === 0 || (!!title && title !== prev)
      const base = { ...blank(), start, qty: r.qty, tat: r.tat, cond: r.cond, note: r.remarks, section: start ? title : '', cost_price: r.cost_price ?? 0, markup_pct: r.markup_pct ?? 0 }
      const unit_price = r.unit_price ?? (base.cost_price > 0 ? sellPrice(base.cost_price, base.markup_pct) ?? 0 : 0)
      return p ? { ...base, unit_price, part_number_id: p.id, pn: p.pn, description: p.description, uom: r.uom || p.uom }
        : { ...base, unit_price, pn: r.pn.trim().toUpperCase(), description: r.description, uom: r.uom || 'Each' }
    })
    setLines((x) => [...dropLines(x, (l) => !l.part_number_id && !l.pn.trim() && !l.description.trim() && !l.section.trim() && !l.unit_price), ...added])
    toast('success', `${added.length} item ditambahkan dari Excel.`)
  }
  const loadCost = (i: number) => act.run(async () => {
    const l = lines[i]; if (!l.part_number_id) return
    try {
      const [c] = await rpc<{ avg_cost: number | null; last_cost: number | null }[]>('pn_costs', { p_ids: [l.part_number_id] })
      const v = Number(c?.avg_cost ?? c?.last_cost ?? 0)
      if (!v) return toast('warning', `Harga modal ${l.pn} belum tersedia (belum ada lot dari PO / harga manual).`)
      setCost(i, { cost_price: v }); toast('success', `Harga modal ${l.pn}: ${fmtMoney(v, 'IDR')}${c?.avg_cost ? ' (rata-rata stok)' : ' (terakhir)'}`)
    } catch (e) { toast('error', (e as Error).message) }
  })
  const tot = quoteTotals([...lines.map((l, i) => ({ qty: l.qty || 0, unit_price: priceOf(i) })), ...notes.map((l) => ({ qty: l.qty || 0, unit_price: l.unit_price || 0 }))], h.tax_rate)
  const save = () => act.run(async () => {
    setErr(null)
    if (!cust) return setErr('Pilih customer dari Master Customer.')
    if (type === 'SQ' && !h.subject.trim()) return setErr('Perihal wajib diisi.')
    if (!h.prepared_by_name.trim()) return setErr('Prepared By wajib diisi.')
    if (currencyError(cv, h.currency)) return setErr(currencyError(cv, h.currency))
    // PN dipilih dari Master atau diketik bebas (0151, 0152); hanya RQ yang boleh tanpa PN (0148); Description tidak wajib (0154)
    const noPn = type === 'SQ' ? lines.findIndex((l) => !l.pn.trim()) : -1
    if (noPn >= 0) return setErr(`${at(noPn)}: Part Number wajib diisi.`)
    const empty = lines.findIndex((l) => !l.pn.trim() && !l.description.trim() && !l.section.trim())
    if (empty >= 0) return setErr(`${at(empty)} masih kosong. Isi Part Number, Description, atau judul header, atau hapus row-nya.`)
    const bad = lines.findIndex((l, i) => !(l.qty > 0) || priceOf(i) < 0)
    if (bad >= 0) return setErr(`${at(bad)}: Qty > 0 dan harga ≥ 0 wajib diisi.`)
    const usedNotes = notes.filter((n) => n.text.trim() || n.uom.trim() || n.qty || n.unit_price)
    const badNote = usedNotes.findIndex((n) => !n.text.trim() || n.qty < 0 || n.unit_price < 0 || (n.unit_price > 0 && !(n.qty > 0)))
    if (badNote >= 0) return setErr(`Notes item ${badNote + 1}: teks wajib diisi, dan Qty wajib diisi bila Unit price diisi.`)
    try {
      const qid = await rpc<string>('quotation_save', {
        p_id: id ?? null,
        p: { type, no: h.no.trim() || null, quote_date: h.quote_date || null, prepared_by_name: h.prepared_by_name, prepared_by_title: h.prepared_by_title, prepared_signature: profile?.signature ?? null, customer_id: cust.id, subject: type === 'SQ' ? h.subject : '',  reference: h.reference, valid_until: h.valid_until || null, attention: h.attention, payment_terms: h.payment_terms, currency: h.currency, tax_rate: h.tax_rate, conditions: h.conditions.split('\n').map((x) => x.trimEnd()).filter((x) => x.trim()), work_package: type === 'RQ' ? wp : {}, intro, closing },
        p_items: lines.map((l, i) => ({ part_number_id: l.part_number_id, pn: l.pn, description: l.description, uom: l.uom, qty: l.qty, unit_price: priceOf(i), package_detail: isDetail(i), header_start: !!l.start, tat: l.tat, cond: type === 'SQ' ? l.cond : '', note: l.note, section: l.start ? l.section : '', cost_price: l.cost_price > 0 ? l.cost_price : null, markup_pct: l.cost_price > 0 ? l.markup_pct : null })),
      })
      const cp = currencyPayload(cv, h.currency)
      if (cp.print_currency || cp.fx_rate || existing.data?.q.print_currency) await rpc('doc_set_currency', { p_doc: 'quotation', p_id: qid, p: cp })
      if (usedNotes.length || existing.data?.q.item_notes?.length) await rpc('quotation_set_item_notes', { p_id: qid, p_notes: usedNotes })
      toast('success', id ? 'Draft quotation diperbarui.' : 'Quotation dibuat sebagai Draft.')
      nav(`/sales/q/${qid}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title={id ? `Ubah ${existing.data ? quoteNo(existing.data.q) : ''}` : `Buat ${type === 'RQ' ? 'Repair Quotation' : 'Sales Quotation'}`} crumbs={[{ label: 'Sales' }, { label: type, to: `/sales/${type.toLowerCase()}` }, { label: id ? 'Ubah' : 'Baru' }]}
        actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        {!canDo(role, 'quotation.manage') && <Alert kind="warn">Quotation hanya dapat dibuat oleh Sales.</Alert>}
        {!!existing.data?.q.rev && <Alert kind="info" title={`Menyusun revisi ${quoteNo(existing.data.q)}`}>Nomor quotation tetap; cetakan memakai akhiran R{existing.data.q.rev}. Isi sebelum revisi tersimpan sebagai arsip dan dapat dilihat/dicetak dari halaman detail.</Alert>}
        <Card title="Nomor & perusahaan penerbit" subtitle="Blok PT dan nomor dokumen yang tercetak di kiri/kanan atas form. Data perusahaan hanya ditampilkan; perubahan dilakukan Maintenance Manager di halaman Company Address.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={type === 'SQ' ? 'Quote # (nomor SQ)' : 'Quote # (nomor RQ)'} hint={`Kosongkan untuk nomor otomatis (${type}.0001/MM/YY).`}>{(fid) => <input id={fid} className="input font-mono" placeholder="Otomatis" value={h.no} onChange={(e) => setH({ ...h, no: e.target.value })} />}</Field>
            <Field label="Date">{(fid) => <input id={fid} type="date" className="input" value={h.quote_date} onChange={(e) => setH({ ...h, quote_date: e.target.value })} />}</Field>
            {COMPANY_FIELDS.map((f) => <Field key={f.key} label={f.label} className={f.wide ? 'sm:col-span-2' : undefined}>{(fid) => <input id={fid} className="input" disabled value={company.data?.[f.key] ?? ''} />}</Field>)}
            {company.error && <div className="sm:col-span-2 lg:col-span-4"><ErrorState error={company.error} retry={company.reload} /></div>}
          </div>
        </Card>
        <Card title="Header">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Customer" required hint="Cari dari Master Customer. Bila belum ada, ketik namanya lalu pilih “Tambah customer baru”.">{(fid) => <CustomerPicker id={fid} allowCreate value={cust?.id ?? null} label={cust?.name} onChange={(c: Customer | null) => { setCust(c ? { id: c.id, name: c.name } : null); if (c && !h.attention) setH((x) => ({ ...x, attention: c.contact })) }} />}</Field>
            {type === 'SQ' && <Field label="Perihal" required className="lg:col-span-2">{(fid) => <input id={fid} className="input" value={h.subject} onChange={(e) => setH({ ...h, subject: e.target.value })} />}</Field>}
            <Field label="Reference" hint="No. RFQ / WO customer">{(fid) => <input id={fid} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            <Field label="Valid until">{(fid) => <input id={fid} type="date" className="input" value={h.valid_until} onChange={(e) => setH({ ...h, valid_until: e.target.value })} />}</Field>
            <Field label="Attention">{(fid) => <input id={fid} className="input" value={h.attention} onChange={(e) => setH({ ...h, attention: e.target.value })} />}</Field>
            <Field label="Payment terms">{(fid) => <input id={fid} className="input" value={h.payment_terms} onChange={(e) => setH({ ...h, payment_terms: e.target.value })} />}</Field>
            <Field label="Mata uang">{(fid) => <select id={fid} className="input" value={h.currency} onChange={(e) => { setH({ ...h, currency: e.target.value }); setCv({ ...cv, print_currency: '', fx_rate: 0 }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <Field label="Vat (%)" hint="Tarif PPN dalam persen, mis. 11.">{(fid) => <NumberInput id={fid} value={h.tax_rate} onChange={(n) => setH({ ...h, tax_rate: n })} />}</Field>
            <PrintCurrencyFields table="quotations" showPriceRate currency={h.currency} value={cv} onChange={setCv} total={tot.grand} className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3" />
          </div>
        </Card>
        {type === 'RQ' && <Card title="Work Package" subtitle="Tercetak di bawah blok customer (contoh RQ.459). Kosongkan bila tidak dipakai.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {WORK_PACKAGE_FIELDS.map((f) => <Field key={f.key} label={f.label}>{(fid) => <input id={fid} className="input" value={wp[f.key] ?? ''} onChange={(e) => setWp({ ...wp, [f.key]: e.target.value })} />}</Field>)}
          </div>
        </Card>}
        <Card title="Subject / Narasi" subtitle="Teks bebas di atas tabel item, mis. pengantar penawaran, data pesawat, atau uraian pekerjaan overhaul. Tercetak tebal. Bila dikosongkan, tercetak kalimat bawaan template.">
          <Field label="Subject / Narasi">{(fid) => <textarea id={fid} className="input min-h-24" value={intro} onChange={(e) => setIntro(e.target.value)} placeholder={DEFAULT_INTRO} />}</Field>
        </Card>
        <Card title="Item" subtitle={type === 'RQ' ? 'Tiap header berisi satu atau lebih row part. PN dipilih dari Master, diketik sendiri, atau dikosongkan; PN yang tidak terdaftar tidak diajukan ke Engineering.' : 'Tiap header berisi satu atau lebih row part. PN dipilih dari Master atau diketik sendiri; PN yang tidak terdaftar tidak diajukan ke Engineering.'}
          actions={<><ItemImportButton title={type} rule="typed" pnOptional={type === 'RQ'} onAdd={addImported}
            fields={['pn', 'description', 'qty', 'uom', 'unit_price', ...(type === 'SQ' ? ['cond' as const] : []), 'tat', 'remarks', 'section', 'cost_price', 'markup_pct']} />
            <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blankHeader()])}>Tambah header</Button></>}>
          <div className="space-y-3">
            <AnimatePresence initial={false}>
              {heads.map((s0, g) => (
                <motion.div key={g} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <section aria-label={`Header ${g + 1}`} className="space-y-3 rounded-xl border border-ink-300 bg-ink-50 p-3">
                    <div className="flex items-end gap-3"><span className="mb-1.5 grid size-7 shrink-0 place-items-center rounded-md bg-ink-800 text-xs font-bold text-white">{g + 1}</span>
                      <Field label="Judul header (opsional)" className="min-w-0 flex-1">{(fid) => <input id={fid} className="input" value={lines[s0].section} onChange={(e) => setL(s0, { section: e.target.value })} placeholder="Mis. Inspection & Maintenance PI 4Y+1Y" />}</Field>
                      {heads.length > 1 && <button className="mb-1 rounded-lg p-1.5 text-ink-400 hover:bg-signal-50 hover:text-signal-500" onClick={() => setLines(lines.filter((_, k) => k < s0 || k >= endOf(g)))} aria-label={`Hapus header ${g + 1}`}><Trash2 size={16} /></button>}</div>
                    <label className="flex items-center gap-2 text-[12.5px]" title="Satu harga untuk semua row di header ini. Harganya diisi di row pertama dan dicetak digabung."><input type="checkbox" className="size-4 accent-brand-500" checked={!!lines[s0].pkg} onChange={(e) => setL(s0, { pkg: e.target.checked })} />Harga paket (satu harga untuk semua row di header ini)</label>
                    {lines.slice(s0, endOf(g)).map((l, r) => { const i = s0 + r; const detail = isDetail(i); return (
                  <div key={r} className="grid gap-3 rounded-lg border border-ink-200 bg-white p-3 sm:grid-cols-6 lg:grid-cols-12">
                    <div className="flex items-center gap-2 sm:col-span-6 lg:col-span-12"><span className="text-xs font-bold text-ink-800">Row {r + 1}</span>
                      {l.part_number_id ? <span className="text-xs text-ink-500">PN dari Master</span>
                        : <span className="text-xs text-ink-500">{l.pn.trim() ? 'PN diketik manual, tidak diajukan ke Engineering' : type === 'RQ' ? 'PN boleh dikosongkan' : 'Pilih PN dari Master, atau ketik PN sendiri'}</span>}
                      {lines.length > 1 && <button className="ml-auto rounded-lg p-1.5 text-ink-400 hover:bg-signal-50 hover:text-signal-500" onClick={() => setLines(dropLines(lines, (_, k) => k === i))} aria-label="Hapus row"><Trash2 size={15} /></button>}</div>
                      <Field label="Part Number" required={type === 'SQ'} hint={type === 'RQ' ? 'Opsional. Pilih dari daftar Master, atau ketik PN sendiri.' : 'Pilih dari daftar Master, atau ketik PN sendiri.'} className="sm:col-span-6 lg:col-span-5">{(fid) => <PnPicker id={fid} value={l.part_number_id} label={l.pn}
                        onChange={(p) => setL(i, p ? { part_number_id: p.id, pn: p.pn, description: p.description, uom: p.uom } : { part_number_id: null, pn: '', description: '' })}
                        onFree={(pn) => setL(i, { part_number_id: null, pn })} />}</Field>
                      {!l.part_number_id ? <Field label="Description" className="sm:col-span-2 lg:col-span-3">{(fid) => <input id={fid} className="input" value={l.description} onChange={(e) => setL(i, { description: e.target.value })} />}</Field>
                      : <div className="text-[12px] text-ink-600 sm:col-span-2 lg:col-span-3 lg:pt-6"><b>{l.description}</b></div>}
                      <Field label="UOM" hint="Otomatis dari PN; dapat diganti." className="sm:col-span-2 lg:col-span-2">{(fid) => <UomInput id={fid} value={l.uom} onChange={(v) => setL(i, { uom: v })} />}</Field>
                    <Field label="Qty" required className="sm:col-span-2 lg:col-span-2">{(fid) => <NumberInput id={fid} value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
                    <Field label={l.start && l.pkg ? 'Harga paket' : 'Unit price'} hint={detail ? 'Ikut harga paket di row 1.' : undefined} className="sm:col-span-2 lg:col-span-3">{(fid) => <MoneyInput id={fid} value={detail ? 0 : l.unit_price} disabled={detail} onChange={(n) => setL(i, { unit_price: n })} />}</Field>
                    {type === 'SQ' && <Field label="Cond" hint="mis. NE, OH, SV" className="sm:col-span-2 lg:col-span-2">{(fid) => <input id={fid} className="input uppercase" value={l.cond} onChange={(e) => setL(i, { cond: e.target.value })} />}</Field>}
                    <Field label={type === 'SQ' ? 'Lead Time' : 'TAT'} className={type === 'SQ' ? 'sm:col-span-3 lg:col-span-2' : 'sm:col-span-3 lg:col-span-3'}>{(fid) => <input id={fid} className="input" value={l.tat} onChange={(e) => setL(i, { tat: e.target.value })} />}</Field>
                    <Field label="Remarks" hint="Tercetak di kolom Remarks." className="sm:col-span-6 lg:col-span-12">{(fid) => <input id={fid} className="input" value={l.note} onChange={(e) => setL(i, { note: e.target.value })} />}</Field>
                    <div className="grid items-end gap-3 rounded-lg bg-ink-50 p-2.5 sm:col-span-6 sm:grid-cols-6 lg:col-span-12 lg:grid-cols-12">
                      <Field label="Harga modal / unit (IDR)" hint="Internal, tidak dicetak." className="sm:col-span-2 lg:col-span-3">{(fid) => <MoneyInput id={fid} value={l.cost_price} onChange={(n) => setCost(i, { cost_price: n })} />}</Field>
                      <Field label="Markup %" className="sm:col-span-2 lg:col-span-2">{(fid) => <NumberInput id={fid} negative value={l.markup_pct} onChange={(n) => setCost(i, { markup_pct: n })} />}</Field>
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px] sm:col-span-2 lg:col-span-7">
                        {l.part_number_id && <Button size="sm" v="secondary" icon={Calculator} busy={act.busy} onClick={() => void loadCost(i)}>Ambil harga modal stok</Button>}
                        {l.cost_price > 0 && !detail && (h.currency !== 'IDR' && !(cv.fx_rate > 0) ? <span className="text-amber-700">Isi Kurs (Rp per 1 {h.currency}) pada Header agar harga jual dihitung.</span>
                          : <span className="text-ink-500">Harga jual = {fmtMoney(l.cost_price, 'IDR')} × {1 + (l.markup_pct || 0) / 100}{h.currency !== 'IDR' ? ` ÷ ${cv.fx_rate}` : ''} → Unit price</span>)}
                      </div>
                    </div>
                    <div className="sm:col-span-6 lg:col-span-12"><PriceHistory key={`${l.part_number_id ?? ''}|${l.pn}`} pn={l.pn} partNumberId={l.part_number_id} excludeQuotationId={id} onUse={(n) => { if (!detail) setL(i, { unit_price: n }) }} /></div>
                    <div className={`flex items-end justify-end text-[13px] sm:col-span-3 ${type === 'SQ' ? 'lg:col-span-3' : 'lg:col-span-4'}`}>{detail ? <span className="text-ink-500">Rincian paket</span> : <><span className="text-ink-500">Amount&nbsp;</span><b className="tabular">{fmtMoney((l.qty || 0) * (l.unit_price || 0), h.currency)}</b></>}</div>
                  </div>) })}
                    <Button size="sm" v="secondary" icon={Plus} onClick={() => addRow(g)}>Tambah row</Button>
                  </section>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div className="mt-4"><QuoteNotesField value={notes} onChange={setNotes} currency={h.currency} /></div>
          <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, h.currency)}</dd></div>
            <div className="flex justify-between"><dt>Vat ({h.tax_rate}%)</dt><dd className="tabular">{fmtMoney(tot.tax, h.currency)}</dd></div>
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.grand, h.currency)}</dd></div>
          </dl>
        </Card>
        <Card title="Standard Conditions" subtitle="Pilih dari template atau tulis sendiri. Satu poin per baris; tidak ada batas jumlah baris. Bila panjang, kotak catatan di cetakan ikut memanjang atau berlanjut ke halaman berikut.">
          <div className="space-y-3">
            {CONDITION_TEMPLATES[type].map((t) => (
              <div key={t.name} className="rounded-xl border border-ink-200 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-ink-700">Template: {t.name}</p><Button size="sm" v="secondary" icon={ListPlus} onClick={() => applyTpl(t.lines)}>Pakai semua</Button></div>
                <div className="flex flex-wrap gap-2">{t.lines.map((c) => <label key={c} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-ink-200 px-3 text-[12.5px] hover:bg-ink-50"><input type="checkbox" className="size-4 accent-brand-500" checked={condLines.includes(c)} onChange={() => toggleCond(c)} />{c}</label>)}</div>
              </div>))}
            <Field label="Standard conditions (dapat diedit manual)">{(fid) => <textarea id={fid} className="input min-h-28" value={h.conditions} onChange={(e) => setH({ ...h, conditions: e.target.value })} placeholder={type === 'RQ' ? 'Contoh:\nNOTE :\n• Estimate Turn Around Time (TAT) is 15 working days.\nTERM OF PAYMENT :\n• ...' : 'Contoh:\nNOTE :\n1. Estimate Turn Around Time (TAT) is 15 working days.\nTERM OF PAYMENT :\na) ...'} />}</Field>
            <p className="text-xs text-ink-500">Judul berhuruf kapital (mis. NOTE :, TERM OF PAYMENT :) dicetak tebal. Baris berbulatan (•) atau bernomor dan kalimat yang diakhiri titik dua dicetak apa adanya; baris lain diberi tanda "-".</p>
          </div>
        </Card>
        <Card title="Narasi penutup" subtitle="Teks bebas di bawah Standard Conditions (opsional), mis. ucapan terima kasih, kontak, atau catatan khusus proyek. Tercetak seperti diketik.">
          <Field label="Narasi penutup">{(fid) => <textarea id={fid} className="input min-h-20" value={closing} onChange={(e) => setClosing(e.target.value)} placeholder="Contoh: Demikian penawaran ini kami sampaikan. Atas perhatian dan kerja samanya kami ucapkan terima kasih." />}</Field>
        </Card>
        <Card title="Prepared By & Authorized Signature" subtitle="Nama dan jabatan tercetak pada kolom Authorized Signature; tanda tangan diambil dari Profil akun yang menyimpan quotation.">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="grid content-start gap-4 sm:grid-cols-2">
              <Field label="Prepared By" required>{(fid) => <input id={fid} className="input" value={h.prepared_by_name} onChange={(e) => setH({ ...h, prepared_by_name: e.target.value })} placeholder="Nama penyusun" />}</Field>
              <Field label="Jabatan">{(fid) => <input id={fid} className="input" value={h.prepared_by_title} onChange={(e) => setH({ ...h, prepared_by_title: e.target.value })} placeholder="mis. Account Manager" />}</Field>
            </div>
            <div><p className="mb-1 text-xs font-semibold text-ink-700">Tanda tangan digital</p>
              {profile?.signature ? <img src={profile.signature} alt="Tanda tangan" className="h-20 max-w-60 rounded-lg border border-ink-200 object-contain p-1" /> : <p className="text-[12.5px] text-ink-500">Belum ada tanda tangan digital — atur di halaman Profil.</p>}
              <p className="mt-1 text-[11px] text-ink-500">Tanda tangan dari halaman Profil ikut tersimpan saat quotation disimpan.</p></div>
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Save} busy={act.busy} onClick={() => void save()}>Simpan Draft</Button></div>
      </PageBody>
    </>
  )
}
