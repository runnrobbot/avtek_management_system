import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowLeft, FilePlus2, Keyboard, ListChecks, Plus, Send, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { MT_KINDS_BY_SOURCE, canCreateMt, mtSources, salesOn } from '@/lib/roles'
import { fmtQty } from '@/lib/format'
import { MAT_CATEGORIES, MT_KINDS, MT_REQUIREMENTS, type MtKind, type JobOrder, type MatCategory, type MtRequirement, type MtSource, type PartNumber, type Quotation, type QuotationItem } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { JoPicker, PnPicker, QuotationPicker } from '@/components/shared'
import { MT_SOURCE_LABEL } from './MtList'
import { UomInput } from '@/components/Uom'
import { ItemImportButton, mergeImported, type ImportedItem } from '@/components/ItemImport'
import { NumberInput } from '@/components/ui/NumberInput'

interface NewPn { pn: string; description: string; uom: string; category: MatCategory | ''; manufacturer: string; note: string }
/** newPn terisi = PN belum ada di Master; diketik pemohon, baris MT berstatus PENDING sampai Engineering mendaftarkannya. */
interface Line { pn: PartNumber | null; newPn: NewPn | null; qty: number; sn: string; remarks: string; avail?: number; /** UOM baris (otomatis dari PN, dapat diganti). */ uom: string }
const blankPn = (): NewPn => ({ pn: '', description: '', uom: 'Each', category: '', manufacturer: '', note: '' })
const blank = (): Line => ({ pn: null, newPn: null, qty: 1, sn: '', remarks: '', uom: '' })
// Seri pada nomor MT (paling akhir): MT.0001/MM/YY/<SERI>, mis. BRK, PRP. MT pendukung (tools, test bench, dll.) ditandai lewat Jenis MT Support (MT.SUP.…), bukan seri SUP. Daftar seri diatur Maintenance Manager di menu Penomoran Dokumen;
// selama daftar belum diisi, kode diketik manual (2–5 huruf). Default per sumber hanya saran.
const UNIT_DEFAULT: Record<MtSource, string> = { FLOATING: '', PPIC_HANGAR: 'HGR', PPIC_WORKSHOP: '', PRODUCTION: '', SQ: '', RQ: '' }

export default function MtForm() {
  const { role } = useAuth(); const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const { pages } = useAuth()
  const sources = canCreateMt(role, pages) ? mtSources() : []   // SQ/RQ tersembunyi saat Modul Sales OFF
  const [source, setSource] = useState<MtSource | ''>(() => { const s = sp.get('source') as MtSource | null; return s && sources.includes(s) ? s : sources[0] ?? '' })
  // Jenis MT wajib dipilih oleh semua role; tidak ada nilai bawaan
  const [kind, setKind] = useState<MtKind | ''>('')
  const lock = MT_KINDS.find((k) => k.value === kind)?.lock
  // Priority diganti Requirement (Repair / Support / RO / Inspection / Sales / Others); kolom Notes dihapus — catatan per item lewat Remarks
  const [unit, setUnit] = useState(''); const [reqOther, setReqOther] = useState(''); const [ecd, setEcd] = useState('')
  const [quote, setQuote] = useState<Quotation | null>(null); const [jo, setJo] = useState<JobOrder | null>(null)
  // AT-011R2: (3) Requirement, (5) Customer, (6) Description, (7) P/N / S/N — terisi otomatis dari JO / quotation, tetap dapat diubah
  const [requirement, setRequirement] = useState<MtRequirement | ''>('')
  const [hd, setHd] = useState({ customer: '', description: '', header_pn: '', header_sn: '', header_wo: '' })
  const pickJo = (j: JobOrder | null) => { setJo(j); if (j) setHd({ customer: j.customer_name || hd.customer, description: j.part_description, header_pn: j.pn, header_sn: j.sn, header_wo: j.cust_ro || hd.header_wo }) }
  const pickQuote = (q: Quotation | null) => { setQuote(q); if (q) setHd((x) => ({ ...x, customer: x.customer || (q.customer_snapshot?.name ?? ''), header_wo: x.header_wo || (q.customer_approval_ref ?? '') })) }
  const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const series = useAsync(() => must<{ code: string; label: string }[]>(sb().from('number_series').select('code, label').eq('doc_type', 'mt').eq('active', true).neq('code', 'SUP').order('code')).catch(() => []), [])
  const hasSeries = (series.data?.length ?? 0) > 0
  const [pnReq, setPnReq] = useState<null | { pn: string; description: string; uom: string; category: MatCategory | ''; manufacturer: string; note: string }>(null)
  const [pnErr, setPnErr] = useState<string | null>(null)
  const submitPn = () => pnReq && act.run(async () => {
    setPnErr(null)
    try { await rpc('pn_request_create', { p: pnReq }); toast('success', `PN ${pnReq.pn} diajukan ke Engineering. Setelah didaftarkan, PN dapat dipilih dari Master.`); setPnReq(null) }
    catch (e) { setPnErr((e as Error).message) }
  })
  useEffect(() => { if (source && !hasSeries) setUnit(UNIT_DEFAULT[source]) }, [source, hasSeries])
  // dari halaman quotation: muat quotation & itemnya sebagai usulan baris MT (PN di luar Master masuk sebagai PN baru / PENDING)
  useEffect(() => {
    const qid = sp.get('quotation'); if (!qid || !salesOn()) return
    void (async () => {
      // lewat RPC (0083): Store / Production tidak punya akses baca tabel quotation
      const one = async (t: 'RQ' | 'SQ') => (await rpc<Quotation[]>('mt_quote_options', { p_type: t, p_search: '', p_id: qid }))[0]
      const q = (await one('SQ')) ?? (await one('RQ'))
      if (!q) throw new Error('Quotation tidak ditemukan atau belum disetujui customer.')
      pickQuote(q); await fillFromQuote(q)
    })().catch((e: Error) => setErr(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fillFromQuote = async (q: Quotation | null) => {
    if (!q) return
    // baris quotation tanpa harga lewat RPC (0083); data Master PN dibaca terpisah (semua role boleh membaca Master PN)
    const raw = await rpc<Pick<QuotationItem, 'part_number_id' | 'pn' | 'description' | 'qty' | 'uom'>[]>('mt_quote_lines', { p_id: q.id })
    const ids = [...new Set(raw.map((i) => i.part_number_id).filter((x): x is string => !!x))]
    const pns = new Map((ids.length ? await must<PartNumber[]>(sb().from('part_numbers').select('*').in('id', ids)) : []).map((p) => [p.id, p]))
    const items = raw.map((i) => ({ ...i, qty: Number(i.qty), part_numbers: i.part_number_id ? pns.get(i.part_number_id) ?? null : null }))
    const ls = items.filter((i) => i.part_numbers || i.pn.trim()).map((i) => i.part_numbers
      ? { ...blank(), pn: i.part_numbers, uom: i.uom || i.part_numbers.uom, qty: i.qty }
      : { ...blank(), newPn: { ...blankPn(), pn: i.pn.trim(), description: i.description, uom: i.uom || 'Each' }, qty: i.qty })
    if (ls.length) setLines(ls)
    const nNew = ls.filter((l) => l.newPn).length
    if (nNew) setErr(`${nNew} item quotation belum terdaftar di Master PN; baris tersebut akan berstatus PENDING sampai diverifikasi Engineering.`)
  }
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // stok bebas per PN + UOM = stok fisik − dikunci MT lain − cadangan RQ/SQ lain (UOM otomatis dari PN, dapat diganti)
  const loadAvail = async (i: number, p: PartNumber, uom: string) => { try { const a = await rpc<number>('stock_free', { p_pn: p.id, p_uom: uom || p.uom, p_quotation: quote?.id ?? jo?.quotation_id ?? null }); setLines((x) => x.map((l, k) => (k === i && l.pn?.id === p.id && (l.uom || p.uom) === (uom || p.uom) ? { ...l, avail: a } : l))) } catch { /* info stok opsional */ } }
  const pickPn = async (i: number, p: PartNumber | null) => {
    setL(i, { pn: p, uom: p?.uom ?? '', avail: undefined })
    if (p) await loadAvail(i, p, p.uom)
  }
  // Import Excel: PN terdaftar → baris Master (stok eligible dimuat); PN belum terdaftar → PN baru (PENDING Engineering)
  const addImported = (its: ImportedItem[]) => {
    const added = its.map(({ row: r, pn: p }): Line => p
      ? { ...blank(), pn: p, uom: r.uom || p.uom, qty: r.qty, sn: r.sn, remarks: r.remarks }
      : { ...blank(), newPn: { ...blankPn(), pn: r.pn.trim().toUpperCase(), description: r.description, uom: r.uom || 'Each', category: r.category, manufacturer: r.manufacturer }, qty: r.qty, sn: r.sn, remarks: r.remarks })
    const next = mergeImported(lines, (l) => !l.pn && !l.newPn, added)
    setLines(next)
    next.forEach((l, i) => { if (l.pn && l.avail === undefined) void loadAvail(i, l.pn, l.uom) })
    const nNew = added.filter((l) => l.newPn).length
    toast(nNew ? 'warning' : 'success', `${added.length} item ditambahkan dari Excel${nNew ? `; ${nNew} PN baru berstatus PENDING sampai diverifikasi Engineering` : ''}.`)
  }
  const submit = () => act.run(async () => {
    setErr(null)
    if (!source) return setErr('Role Anda tidak dapat menerbitkan MT.')
    if (!kind) return setErr('Pilih Jenis MT terlebih dahulu.')
    if (!requirement) return setErr('Pilih Requirement terlebih dahulu.')
    if (requirement === 'Others' && !reqOther.trim()) return setErr('Requirement Others wajib diisi keterangannya.')
    if (!lock && !/^[A-Z]{2,5}$/.test(unit)) return setErr(hasSeries ? 'Pilih seri / kode unit MT terlebih dahulu.' : 'Kode unit wajib 2–5 huruf kapital.')
    if (!lock && unit === 'SUP') return setErr('Seri SUP tidak dipakai lagi. Untuk MT pendukung pilih Jenis MT Support, lalu isi seri unitnya.')
    if ((source === 'SQ' || source === 'RQ') && !quote) return setErr(`Pilih ${source} yang sudah disetujui customer.`)
    const bad = lines.findIndex((l) => (l.newPn ? !l.newPn.pn.trim() || !l.newPn.description.trim() : !l.pn) || !(l.qty > 0))
    if (bad >= 0) return setErr(`Baris ${bad + 1}: PN (atau PN baru beserta Description) dan Qty > 0 wajib diisi.`)
    try {
      const id = await rpc<string>('mt_create', { p: { source, mt_kind: kind, requirement, requirement_other: requirement === 'Others' ? reqOther.trim() : '', ...hd, unit_code: lock ?? unit, quotation_id: quote?.id ?? null, jo_id: jo?.id ?? null, ecd: ecd || null },
        p_items: lines.map((l) => ({ ...(l.newPn ? { new_pn: { ...l.newPn, category: l.newPn.category || null } } : { part_number_id: l.pn!.id, uom: l.uom || l.pn!.uom }), qty: l.qty, sn: l.sn.trim(), remarks: l.remarks })) })
      toast('success', lines.some((l) => l.newPn) ? 'MT diterbitkan. Baris PN baru berstatus PENDING sampai diverifikasi Engineering.' : 'Material Ticket diterbitkan dan menunggu stock check Store.'); nav(`/mt/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Buat Material Ticket" crumbs={[{ label: 'Inventory' }, { label: 'Material Ticket', to: '/mt' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        {!sources.length && <Alert kind="warn">Role Anda tidak dapat menerbitkan Material Ticket.</Alert>}
        {/* Referensi Job Order di paling atas, seperti referensi MT pada form PO */}
        <Card title="Referensi Job Order" subtitle="Pilih JO terlebih dahulu; data referensi order pada header terisi otomatis.">
          <Field label="Job Order" hint={source === 'PRODUCTION' && !jo ? 'Disarankan: tanpa JO, pemakaian material tidak dapat ditelusuri ke pekerjaan.' : 'Customer, Description, Part Number, dan SN terisi otomatis dari JO.'} className="max-w-xl">{(id) => <JoPicker id={id} value={jo?.id ?? null} label={jo?.jo_no} onChange={pickJo} />}</Field>
        </Card>
        <Card title="Header">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Sumber permintaan" required>{(id) => <select id={id} className="input" value={source} onChange={(e) => { const s = e.target.value as MtSource; setSource(s); setQuote(null); if (kind && !MT_KINDS_BY_SOURCE[s].includes(kind)) setKind('') }}>{sources.map((s) => <option key={s} value={s}>{MT_SOURCE_LABEL[s]}</option>)}</select>}</Field>
            <Field label="Jenis MT" required hint={kind === 'Support' ? 'Tools, test bench, pendukung produksi. Nomor: MT.SUP.0001/MM/YY/<SERI>' : kind === 'RO' ? 'Barang transit untuk diservis vendor: tanpa stock check dan approval MM, langsung dapat ditarik ke Repair Order. Nomor: MT.0001/MM/YY/RO' : lock ? `Nomor: MT.0001/MM/YY/${lock}` : kind === 'Repair' ? 'Nomor: MT.0001/MM/YY/<SERI>' : 'Wajib dipilih sebelum melanjutkan.'}>{(id) => <select id={id} className="input" value={kind} onChange={(e) => setKind(e.target.value as MtKind | '')}><option value="">Pilih jenis MT…</option>{MT_KINDS.filter((k) => source && MT_KINDS_BY_SOURCE[source].includes(k.value)).map((k) => <option key={k.value} value={k.value}>{k.value}</option>)}</select>}</Field>
            <Field label="Seri MT (kode unit)" required hint={lock ? `Dikunci otomatis untuk jenis ${kind}.` : hasSeries ? 'Pilih seri sebelum melanjutkan.' : 'Kode unit 2–5 huruf, mis. PRP, BRK, AVI.'}>{(id) => lock
              ? <input id={id} className="input font-mono" value={lock} disabled readOnly />
              : hasSeries
              ? <select id={id} className="input" value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">Pilih seri…</option>{series.data!.map((x) => <option key={x.code} value={x.code}>MT {x.code}{x.label ? ` — ${x.label}` : ''}</option>)}</select>
              : <input id={id} className="input uppercase" maxLength={5} value={unit} onChange={(e) => setUnit(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} placeholder="PRP / BRK / AVI" />}</Field>
            <Field label="3. Requirement" required hint={requirement ? undefined : 'Wajib dipilih sebelum melanjutkan.'}>{(id) => <select id={id} className="input" value={requirement} onChange={(e) => setRequirement(e.target.value as MtRequirement | '')}><option value="">Pilih requirement…</option>{MT_REQUIREMENTS.filter((r) => r !== 'Sales' || salesOn() || requirement === 'Sales').map((r) => <option key={r} value={r}>{r}</option>)}</select>}</Field>
            {requirement === 'Others' && <Field label="Keterangan Others" required hint="Diketik manual, ikut tercetak.">{(id) => <input id={id} className="input" maxLength={100} value={reqOther} onChange={(e) => setReqOther(e.target.value)} placeholder="mis. KALIBRASI" />}</Field>}
            {(source === 'SQ' || source === 'RQ') && <Field label={`Referensi ${source}`} required hint={source === 'SQ' ? 'Hanya SQ yang disetujui customer dan belum dipakai MT aktif lain (satu SQ untuk satu MT).' : 'Hanya quotation yang disetujui customer.'} className="sm:col-span-2">{(id) => <QuotationPicker id={id} type={source} forMt value={quote?.id ?? null} label={quote?.no} onChange={(q) => { pickQuote(q); void fillFromQuote(q).catch((e: Error) => setErr(e.message)) }} />}</Field>}
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500 sm:col-span-2 lg:col-span-4">Referensi order — terisi otomatis dari JO</p>
            <Field label="WO" hint="WO customer, terisi otomatis dari Customer RO/WO JO (atau WO customer SQ/RQ). Tercetak di samping nomor JO (4. JO / WO)." className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input font-mono" maxLength={200} value={hd.header_wo} onChange={(e) => setHd({ ...hd, header_wo: e.target.value })} />}</Field>
            <Field label="5. Customer" hint="Terisi otomatis dari JO / quotation." className="sm:col-span-2">{(id) => <input id={id} className="input" value={hd.customer} onChange={(e) => setHd({ ...hd, customer: e.target.value })} />}</Field>
            <Field label="6. Description" hint="Terisi otomatis dari JO." className="sm:col-span-2">{(id) => <input id={id} className="input" value={hd.description} onChange={(e) => setHd({ ...hd, description: e.target.value })} />}</Field>
            <Field label="7. Part Number" hint="Terisi otomatis dari JO." className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input font-mono" value={hd.header_pn} onChange={(e) => setHd({ ...hd, header_pn: e.target.value })} />}</Field>
            <Field label="7. SN" className="sm:col-span-1 lg:col-span-2">{(id) => <input id={id} className="input font-mono" value={hd.header_sn} onChange={(e) => setHd({ ...hd, header_sn: e.target.value })} />}</Field>
            <Field label="8. ECD" className="sm:col-span-2">{(id) => <input id={id} type="date" className="input" value={ecd} onChange={(e) => setEcd(e.target.value)} />}</Field>
          </div>
        </Card>
        <Card title="Item material" subtitle="Pilih PN dari Master Part Number. Bila PN belum terdaftar, klik «PN baru» lalu ketik PN-nya; baris tersebut PENDING sampai diverifikasi Engineering. Ketersediaan stok hanya informasi; pemeriksaan resmi oleh Store."
          actions={<><Button size="sm" v="ghost" icon={FilePlus2} onClick={() => { setPnErr(null); setPnReq({ pn: '', description: '', uom: 'Each', category: '', manufacturer: '', note: '' }) }}>Ajukan PN baru</Button>
            <ItemImportButton title="Material Ticket" fields={['pn', 'description', 'qty', 'uom', 'sn', 'remarks', 'category', 'manufacturer']} rule="new" onAdd={addImported} />
            <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah baris</Button></>}>
          <div className="space-y-3">
            <AnimatePresence initial={false}>
              {lines.map((l, i) => (
                <motion.div key={i} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="grid gap-3 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
                    {l.newPn ? <>
                      <Field label={`${i + 1}. PN baru`} required hint="Belum ada di Master; diverifikasi Engineering" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input font-mono" value={l.newPn!.pn} onChange={(e) => setL(i, { newPn: { ...l.newPn!, pn: e.target.value } })} />}</Field>
                      <Field label="Description" required className="sm:col-span-3 lg:col-span-5">{(id) => <input id={id} className="input" value={l.newPn!.description} onChange={(e) => setL(i, { newPn: { ...l.newPn!, description: e.target.value } })} />}</Field>
                      <Field label="UOM" className="sm:col-span-2 lg:col-span-1">{(id) => <UomInput id={id} value={l.newPn!.uom} onChange={(v) => setL(i, { newPn: { ...l.newPn!, uom: v } })} />}</Field>
                    </> : <>
                      <Field label={`${i + 1}. Part Number`} required className="sm:col-span-6 lg:col-span-5">{(id) => <PnPicker id={id} value={l.pn?.id ?? null} label={l.pn?.pn} onChange={(p) => void pickPn(i, p)} onRequestNew={(q) => setL(i, { pn: null, avail: undefined, newPn: { ...blankPn(), pn: q.trim().toUpperCase() } })} />}</Field>
                      <div className="text-[12px] text-ink-600 sm:col-span-4 lg:col-span-3 lg:pt-6">{l.pn ? <><b>{l.pn.description}</b><br />Stok bebas: <b className={l.avail === 0 ? 'text-signal-500' : 'text-emerald-700'}>{l.avail === undefined ? '…' : `${fmtQty(l.avail)} ${l.uom || l.pn.uom}`}</b></> : <span className="text-ink-400">Pilih PN</span>}</div>
                      <Field label="UOM" className="sm:col-span-2 lg:col-span-1">{(id) => <UomInput id={id} value={l.uom} disabled={!l.pn} onChange={(v) => { setL(i, { uom: v, avail: undefined }); if (l.pn) void loadAvail(i, l.pn, v) }} />}</Field>
                    </>}
                    <Field label="Qty request" required className="sm:col-span-2 lg:col-span-1">{(id) => <NumberInput id={id} value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
                    <div className="flex flex-wrap items-end justify-end gap-1 sm:col-span-2 lg:col-span-2">
                      {l.newPn ? <Button v="ghost" size="sm" icon={ListChecks} onClick={() => setL(i, { newPn: null })}>Pilih dari Master</Button>
                        : <Button v="ghost" size="sm" icon={Keyboard} onClick={() => setL(i, { pn: null, avail: undefined, newPn: blankPn() })}>PN baru</Button>}
                      {lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))}>Hapus</Button>}</div>
                    <Field label="13. S/N" hint="Opsional" className="sm:col-span-2 lg:col-span-3">{(id) => <input id={id} className="input font-mono" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
                    <Field label="17. Remarks" className="sm:col-span-4 lg:col-span-9">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
                    {l.newPn && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800 sm:col-span-6 lg:col-span-12">PENDING: PN ini diajukan otomatis ke Engineering. Stock check Store baru bisa dilakukan setelah Engineering mendaftarkan PN ke Master.</p>}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} disabled={!sources.length || !kind || !requirement || (!lock && hasSeries && !unit)} onClick={() => void submit()}>Terbitkan MT</Button></div>
      </PageBody>
      <Modal open={!!pnReq} onClose={() => setPnReq(null)} title="Ajukan PN baru ke Engineering"
        footer={<><Button v="secondary" onClick={() => setPnReq(null)}>Batal</Button><Button icon={FilePlus2} busy={act.busy} onClick={() => void submitPn()}>Ajukan</Button></>}>
        {pnReq && <div className="grid gap-3 sm:grid-cols-2">
          <p className="text-[13px] text-ink-500 sm:col-span-2">Engineering mereview pengajuan lalu mendaftarkan PN ke Master Part Number (termasuk menetapkan kategori/type). Setelah terdaftar, PN dapat dipilih pada MT.</p>
          <Field label="Part Number" required>{(id) => <input id={id} className="input font-mono" value={pnReq.pn} onChange={(e) => setPnReq({ ...pnReq, pn: e.target.value })} />}</Field>
          <Field label="UOM">{(id) => <UomInput id={id} value={pnReq.uom} onChange={(v) => setPnReq({ ...pnReq, uom: v })} />}</Field>
          <Field label="Description" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={pnReq.description} onChange={(e) => setPnReq({ ...pnReq, description: e.target.value })} />}</Field>
          <Field label="Kategori (usulan)">{(id) => <select id={id} className="input" value={pnReq.category} onChange={(e) => setPnReq({ ...pnReq, category: e.target.value as MatCategory })}><option value="">— ditentukan Engineering —</option>{MAT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <Field label="Manufacturer">{(id) => <input id={id} className="input" value={pnReq.manufacturer} onChange={(e) => setPnReq({ ...pnReq, manufacturer: e.target.value })} />}</Field>
          <Field label="Catatan untuk Engineering" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-20" value={pnReq.note} onChange={(e) => setPnReq({ ...pnReq, note: e.target.value })} />}</Field>
          {pnErr && <div className="sm:col-span-2"><Alert kind="error">{pnErr}</Alert></div>}
        </div>}
      </Modal>
    </>
  )
}
