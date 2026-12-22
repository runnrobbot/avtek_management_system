import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Plus, Send, Trash2, Truck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead, salesOn } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { placeLine, searchTerm } from '@/lib/rules'
import type { DeliveryOrder, DoItem, JobOrder, LedgerRow, Quotation, RepairOrder, RoItem, UsComponent } from '@/lib/types'
import { DO_DOCS } from '@/forms/dto'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, DocNo } from '@/components/shared'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { PrintButton } from '@/print/PrintPreview'
import { quotationNo } from '@/components/ExtraFieldsPanel'
import { UomInput } from '@/components/Uom'
import { ItemImportButton, mergeImported } from '@/components/ItemImport'
import { NumberInput } from '@/components/ui/NumberInput'

function DoList() {
  const nav = useNavigate(); const { role } = useAuth()
  const t = useServerTable<DeliveryOrder & { quotations?: { type: string } | null }>({ table: 'delivery_orders', select: '*, quotations(type)', searchCols: ['no', 'deliver_to', 'your_ref', 'our_ref'], defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<DeliveryOrder & { quotations?: { type: string } | null }>[] = [
    { key: 'no', header: 'DO No', sortKey: 'no', mobile: 'title', cell: (d) => <DocNo>{d.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'do_date', cell: (d) => fmtDate(d.do_date) },
    { key: 'kind', header: 'Referensi', cell: (d) => d.ro_id ? <Badge>RO</Badge> : d.quotation_id ? <Badge tone="blue">{d.quotations?.type ?? (d.us_component_id ? 'RQ' : 'RQ/SQ')}</Badge> : d.us_component_id ? <Badge tone="blue">US Component</Badge> : '-' },
    { key: 'to', header: 'Deliver to', cell: (d) => d.deliver_to.split('\n')[0] },
    { key: 'ref', header: 'Your / Our ref', cell: (d) => `${d.your_ref || '-'} / ${d.our_ref || '-'}` },
    { key: 'by', header: 'Shipped by', cell: (d) => d.shipped_by_name },
  ]
  return (
    <>
      <PageHeader title="Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order' }]} subtitle={salesOn()
          ? 'DO wajib merujuk RQ, SQ, atau Repair Order. DO ke vendor (RO) untuk barang AVTEK mengurangi stok; DO RQ dan DO SQ tidak (barang SQ sudah keluar lewat Pick List).'
          : 'DO wajib merujuk US Component atau Repair Order. DO ke vendor (RO) untuk barang AVTEK mengurangi stok; DO US Component (barang customer) tidak.'}
        actions={canDo(role, 'do.create') && <Button icon={Plus} onClick={() => nav('/delivery/new')}>Buat DO</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="DO No, tujuan, referensi" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(d) => nav(`/delivery/${d.id}`)} empty={<EmptyState icon={Truck} title="Belum ada Delivery Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

/** Baris DO sesuai isian form AT-031: (8) Description, (9) Part Number, (10) Serial Number, (11) Qty / UoM, (12) Remarks. */
interface Line { part_number_id: string | null; us_component_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string }
const blank = (): Line => ({ part_number_id: null, us_component_id: null, pn: '', description: '', sn: '', qty: 1, uom: '', remarks: '' })
type RoRef = Pick<RepairOrder, 'id' | 'no' | 'ro_date' | 'reference' | 'vendor_name' | 'vendor_lines' | 'status'>
/** US = komponen US Component langsung, hanya saat Modul Sales OFF (0085); RQ/SQ hanya saat Modul Sales ON. */
type RefType = 'RQ' | 'SQ' | 'RO' | 'US'
interface QOpt { id: string; no: string; customer: string | null; subject: string; ready: number }
interface UsOpt { id: string; pn: string; sn: string; description: string; customer_name: string; customer_address: string; customer_city: string; customer_province: string; customer_country: string; customer_wo: string; jo_no: string | null }
type QLine = Omit<Line, 'remarks'>
const REF_HINT: Record<RefType, string> = {
  RQ: 'RQ Approved yang memiliki komponen US Component selesai (Completed) dan SVC.',
  SQ: 'SQ Approved yang barangnya sudah dikeluarkan lewat Pick List (MT dari SQ) dan belum seluruhnya di-DO.',
  RO: 'Repair Order: DO ke vendor.',
  US: 'Komponen US Component yang sudah selesai (Completed) dan SVC.',
}
const REF_LABEL: Record<RefType, string> = { RQ: 'RQ', SQ: 'SQ', RO: 'RO', US: 'US Component' }
function DoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const ros = useAsync(() => must<RoRef[]>(sb().from('repair_orders').select('id, no, ro_date, reference, vendor_name, vendor_lines, status').neq('status', 'Cancelled').order('created_at', { ascending: false }).limit(200)), [])
  const refTypes: RefType[] = salesOn() ? ['RQ', 'SQ', 'RO'] : ['US', 'RO']
  const [refType, setRefType] = useState<RefType>(salesOn() ? 'SQ' : 'US')
  const [roId, setRoId] = useState('')
  const [qRef, setQRef] = useState<{ id: string; no: string } | null>(null)
  const [usRef, setUsRef] = useState<{ id: string; no: string } | null>(null)
  const usCache = useRef(new Map<string, UsOpt>()).current
  // US Component (Modul Sales OFF): tujuan = customer komponen, (3) Ref Customer = WO customer, (5) Reff Internal = nomor JO; item = komponen itu sendiri
  const pickUs = (o: UsOpt | null) => {
    setErr(null); setUsRef(o ? { id: o.id, no: `${o.pn} / SN ${o.sn || '-'}` } : null)
    if (!o) { setLines([blank()]); return }
    const addr = o.customer_address.split('\n').map((x) => x.trim()).filter(Boolean)
    setH((x) => ({ ...x, deliver_to: [o.customer_name, ...addr, placeLine({ city: o.customer_city, province: o.customer_province, country: o.customer_country }, addr)].filter(Boolean).join('\n'),
      your_ref: o.customer_wo || x.your_ref, our_ref: o.jo_no || x.our_ref }))
    setLines([{ part_number_id: null, us_component_id: o.id, pn: o.pn, description: o.description, sn: o.sn, qty: 1, uom: 'Each', remarks: '' }])
  }
  const searchUs = useCallback(async (s: string): Promise<Option[]> => {
    const rows = await rpc<UsOpt[]>('do_us_options', { p_search: searchTerm(s) ?? '' })
    rows.forEach((r) => usCache.set(r.id, r))
    return rows.map((r) => ({ value: r.id, label: `${r.pn} / SN ${r.sn || '-'}`, sub: [r.customer_name, r.description, r.jo_no].filter(Boolean).join(' · ') }))
  }, [usCache])
  const { profile } = useAuth()
  const [h, setH] = useState({ deliver_to: '', your_ref: '', your_ref_date: '', our_ref: '', our_ref_date: '', received_by_name: '', received_date: '', comment: '', note: '', shipped_by_name: profile?.full_name ?? '' })
  const [docs, setDocs] = useState<Record<string, boolean>>({}); const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const [borrow, setBorrow] = useState<string | null>(null)
  const switchRef = (t: RefType) => { setRefType(t); setRoId(''); setQRef(null); setUsRef(null); setLines([blank()]); setErr(null) }
  // RO: tujuan = vendor RO, (3) Ref Customer = Reference RO, (5) Reff Internal = nomor RO, (6) tanggal RO, item dari RO
  const pickRo = async (rid: string) => {
    setRoId(rid); const r = ros.data?.find((x) => x.id === rid); if (!r) return
    setH((x) => ({ ...x, deliver_to: [r.vendor_name, ...r.vendor_lines].join('\n'), your_ref: r.reference || x.your_ref, our_ref: r.no, our_ref_date: r.ro_date }))
    try {
      const its = await must<RoItem[]>(sb().from('ro_items').select('*').eq('ro_id', rid).order('line_no'))
      if (its.length) setLines(its.map((i) => ({ part_number_id: i.part_number_id, us_component_id: null, pn: i.pn, description: i.description, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks })))
    } catch (e) { setErr((e as Error).message) }
  }
  // RQ / SQ: tujuan = customer, (3) Ref Customer = WO customer, (5) Reff Internal = nomor RQ/SQ; item = komponen siap kirim (RQ) / sisa Pick List (SQ)
  const pickQuote = async (qid: string | null, only?: string) => {
    setErr(null)
    if (!qid) { setQRef(null); setLines([blank()]); return }
    try {
      // kepala RQ/SQ lewat RPC (0083): Store tidak punya akses baca tabel quotation
      const q = (await rpc<Pick<Quotation, 'id' | 'no' | 'type' | 'customer_snapshot' | 'customer_approval_ref' | 'customer_approval_date'>[]>('do_quotation_head', { p_quotation: qid }))[0]
      if (!q) throw new Error('RQ/SQ tidak ditemukan atau belum disetujui customer.')
      setQRef({ id: q.id, no: q.no })
      const c = q.customer_snapshot
      setH((x) => ({ ...x, deliver_to: [c.name, c.address, placeLine({ city: c.city, province: c.province }, [c.address])].filter(Boolean).join('\n'),
        your_ref: q.customer_approval_ref || x.your_ref, your_ref_date: q.customer_approval_date ?? x.your_ref_date, our_ref: q.no }))
      const ls = await rpc<QLine[]>('do_quotation_lines', { p_quotation: q.id })
      const pick = only ? ls.filter((l) => l.us_component_id === only) : ls
      setLines(pick.length ? pick.map((l) => ({ ...l, sn: l.sn ?? '', remarks: '' })) : [blank()])
      if (!pick.length) setErr(q.type === 'RQ' ? `Belum ada komponen ${q.no} yang selesai (Completed) dan SVC.` : `Tidak ada barang Pick List ${q.no} yang belum di-DO.`)
    } catch (e) { setErr((e as Error).message) }
  }
  // dari halaman US Component: ?us=<id> → RQ komponen (langsung / lewat JO), hanya komponen tersebut
  useEffect(() => {
    const id = sp.get('us'); if (!id) return
    void (async () => {
      try {
        if (!salesOn()) {
          // Modul Sales OFF: DO langsung merujuk komponen ini
          setRefType('US')
          const c = await must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single())
          const o = (await rpc<UsOpt[]>('do_us_options', { p_search: c.sn || c.pn })).find((x) => x.id === id)
          if (!o) return setErr('Komponen belum selesai (Completed) dan SVC, atau sudah dikirim.')
          usCache.set(o.id, o); pickUs(o); return
        }
        const c = await must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single())
        const jo = c.jo_id ? await must<JobOrder>(sb().from('job_orders').select('*').eq('id', c.jo_id).single()).catch(() => null) : null
        const rq = c.quotation_id ?? jo?.quotation_id ?? null
        setRefType('RQ')
        if (!rq) return setErr(`Komponen ${c.pn} / SN ${c.sn || '-'} belum terhubung ke RQ. DO komponen customer wajib merujuk RQ: hubungkan RQ di halaman JO${jo ? ` ${jo.jo_no}` : ''} terlebih dahulu.`)
        await pickQuote(rq, c.id)
      } catch (e) { setErr((e as Error).message) }
    })() // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const cache = useRef(new Map<string, QOpt>()).current
  const searchQuote = useCallback(async (s: string): Promise<Option[]> => {
    if (refType === 'RO' || refType === 'US') return []
    const rows = await rpc<QOpt[]>('do_quotation_options', { p_type: refType, p_search: searchTerm(s) ?? '' })
    rows.forEach((r) => cache.set(r.id, r))
    return rows.map((r) => ({ value: r.id, label: r.no, sub: [r.customer, r.subject, refType === 'RQ' ? `${fmtQty(r.ready)} komponen siap kirim` : `sisa Pick List ${fmtQty(r.ready)}`].filter(Boolean).join(' · ') }))
  }, [refType, cache])
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // PN yang terdaftar di Master: Description dan UOM terisi otomatis (UOM tetap dapat diketik lain)
  const fillPn = async (i: number) => {
    const l = lines[i]; const pn = l?.pn.trim(); if (!pn || l.part_number_id) return
    const { data } = await sb().from('part_numbers').select('id, pn, description, uom').ilike('pn', pn.replace(/[%_\\]/g, (c) => '\\' + c)).limit(1)
    const mp = (data as { id: string; pn: string; description: string; uom: string }[] | null)?.[0]
    if (mp) setLines((x) => x.map((y, k) => (k === i && y.pn.trim().toUpperCase() === mp.pn.toUpperCase() ? { ...y, part_number_id: mp.id, pn: mp.pn, description: y.description.trim() || mp.description, uom: y.uom.trim() || mp.uom } : y)))
  }
  const fixed = refType !== 'RO'   // RQ/SQ: PN, S/N dari komponen / Pick List
  const submit = () => act.run(async () => {
    setErr(null)
    if (refType === 'RO' ? !roId : refType === 'US' ? !usRef : !qRef) return setErr(`Pilih referensi ${refType === 'RO' ? 'Repair Order' : REF_LABEL[refType]} terlebih dahulu.`)
    if (!h.deliver_to.trim()) return setErr('Address Destination wajib diisi.')
    if (lines.some((l) => !l.pn.trim() || !l.description.trim() || !(l.qty > 0))) return setErr('Setiap item wajib Description, Part Number, dan Qty > 0.')
    try {
      const id = await rpc<string>('do_create', { p: { kind: 'Material', ...h, ro_id: refType === 'RO' ? roId : null, quotation_id: refType === 'RO' || refType === 'US' ? null : qRef?.id ?? null,
        us_component_id: refType === 'US' ? usRef?.id ?? null : null, borrow_reason: borrow ?? '', docs_shipped: Object.fromEntries(Object.entries(docs).filter(([, v]) => v)) },
        p_items: lines.map((l) => ({ part_number_id: l.part_number_id, us_component_id: l.us_component_id, pn: l.pn.trim(), description: l.description.trim(), sn: l.sn, qty: l.qty, uom: l.uom, remarks: l.remarks })) })
      await rpc('do_set_print_fields', { p_id: id, p: { your_ref_date: h.your_ref_date, our_ref_date: h.our_ref_date, received_by_name: h.received_by_name, received_date: h.received_date, shipped_by_name: h.shipped_by_name, note: h.note } })
      toast('success', 'Delivery Order diterbitkan.'); nav(`/delivery/${id}`)
    } catch (e) { const m = (e as Error).message; setErr(m); if (/dicadangkan/.test(m) && borrow === null) setBorrow('') }
  })
  return (
    <>
      <PageHeader title="Buat Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="Delivery Order">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Referensi" required hint={REF_HINT[refType]}>{(id) => <div className="flex gap-1">
              <select aria-label="Jenis referensi" className={`input ${salesOn() ? 'w-20' : 'w-36'}`} value={refType} onChange={(e) => switchRef(e.target.value as RefType)}>{refTypes.map((t) => <option key={t} value={t}>{REF_LABEL[t]}</option>)}</select>
              <div className="flex-1">{refType === 'RO'
                ? <select id={id} className="input" value={roId} onChange={(e) => void pickRo(e.target.value)}><option value="">-</option>{ros.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {r.vendor_name}</option>)}</select>
                : refType === 'US'
                ? <AsyncCombobox key="US" id={id} value={usRef?.id ?? null} label={usRef?.no} search={searchUs} onChange={(o) => pickUs(o ? usCache.get(o.value) ?? null : null)} placeholder="Cari PN, SN, customer, WO, JO…"
                    emptyHint="Tidak ada komponen Completed & SVC yang belum dikirim." />
                : <AsyncCombobox key={refType} id={id} value={qRef?.id ?? null} label={qRef?.no} search={searchQuote} onChange={(o) => void pickQuote(o?.value ?? null)} placeholder={`Cari ${refType}…`}
                    emptyHint={refType === 'RQ' ? 'Tidak ada RQ dengan komponen siap kirim.' : 'Tidak ada SQ dengan barang Pick List yang belum di-DO.'} />}</div></div>}</Field>
            <Field label="2. Address Destination" required>{(id) => <textarea id={id} className="input min-h-20" value={h.deliver_to} onChange={(e) => setH({ ...h, deliver_to: e.target.value })} />}</Field>
            <div className="grid grid-cols-2 gap-3 sm:col-span-2">
              <Field label="3. Ref Customer">{(id) => <input id={id} className="input" value={h.your_ref} onChange={(e) => setH({ ...h, your_ref: e.target.value })} />}</Field>
              <Field label="4. Date Ref Customer">{(id) => <input id={id} type="date" className="input" value={h.your_ref_date} onChange={(e) => setH({ ...h, your_ref_date: e.target.value })} />}</Field>
              <Field label="5. Reff. Internal RO/PO">{(id) => <input id={id} className="input" value={h.our_ref} onChange={(e) => setH({ ...h, our_ref: e.target.value })} />}</Field>
              <Field label="6. Date Issued">{(id) => <input id={id} type="date" className="input" value={h.our_ref_date} onChange={(e) => setH({ ...h, our_ref_date: e.target.value })} />}</Field>
            </div>
          </div>
        </Card>
        <Card title="Item" actions={refType === 'RO' && <><ItemImportButton title="Delivery Order" fields={['pn', 'description', 'qty', 'uom', 'sn', 'remarks']} rule="free"
            onAdd={(its) => { setLines((x) => mergeImported(x, (l) => !l.pn.trim() && !l.description.trim(), its.map(({ row: r, pn: p }): Line => p
              ? { part_number_id: p.id, us_component_id: null, pn: p.pn, description: p.description, sn: r.sn, qty: r.qty, uom: r.uom || p.uom, remarks: r.remarks }
              : { part_number_id: null, us_component_id: null, pn: r.pn.trim(), description: r.description, sn: r.sn, qty: r.qty, uom: r.uom || 'Each', remarks: r.remarks })))
              toast('success', `${its.length} item ditambahkan dari Excel.`) }} />
          <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah</Button></>}>
          <Alert kind={refType === 'RO' ? 'warn' : 'info'}>{refType === 'US'
            ? 'DO US Component: komponen customer yang sudah selesai (Completed) dan SVC. Tidak mengubah stok; komponen otomatis berstatus Delivered.'
            : refType === 'RQ'
            ? 'DO RQ: komponen customer yang sudah selesai (Completed) dan SVC. Tidak mengubah stok; komponen otomatis berstatus Delivered.'
            : refType === 'SQ'
              ? 'DO SQ: hanya barang yang sudah dikeluarkan lewat Pick List. Tidak memotong stok lagi (stok sudah berkurang saat Pick List); qty paling banyak sisa Pick List yang belum di-DO.'
              : 'DO ke vendor: barang milik AVTEK mengurangi stok dan masuk lagi saat diterima kembali (RN RO Accepted). Barang yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal dengan referensi MT. Komponen customer (RO dari US Component) tidak mengubah stok.'}</Alert>
          <div className="mt-3 space-y-2">{lines.map((l, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <div className="text-[13px] font-semibold text-ink-600 sm:col-span-6 lg:col-span-12">7. No. Item {i + 1}</div>
              <Field label="8. Description Item" className="sm:col-span-6 lg:col-span-5">{(id) => <input id={id} className="input" value={l.description} onChange={(e) => setL(i, { description: e.target.value })} />}</Field>
              <Field label="9. Part Number Item" className="sm:col-span-3 lg:col-span-4" hint={fixed ? undefined : 'Terdaftar di Master: Description & UOM terisi otomatis (dapat diubah).'}>{(id) => <input id={id} className="input font-mono" readOnly={fixed} value={l.pn} onChange={(e) => setL(i, { pn: e.target.value, part_number_id: null })} onBlur={() => void fillPn(i)} />}</Field>
              <Field label="10. Serial Number" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input font-mono" readOnly={refType === 'RQ' || refType === 'US'} value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
              <Field label="11. Qty. Uom" className="sm:col-span-3 lg:col-span-3">{(id) => <div className="flex gap-1"><NumberInput id={id} className="min-w-20 flex-1" readOnly={refType === 'RQ' || refType === 'US'} value={l.qty} onChange={(n) => setL(i, { qty: n })} />{fixed ? <input aria-label="UOM" className="input w-24 shrink-0" readOnly value={l.uom} /> : <UomInput className="input w-24 shrink-0" value={l.uom} onChange={(v) => setL(i, { uom: v })} />}</div>}</Field>
              <Field label="12. Remarks" className="sm:col-span-6 lg:col-span-8">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
              <div className="flex justify-end sm:col-span-6 lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
            </div>))}</div>
        </Card>
        <Card>
          <Field label="Note">{(id) => <textarea id={id} className="input min-h-16" value={h.note} onChange={(e) => setH({ ...h, note: e.target.value })} />}</Field>
        </Card>
        <Card title="13. Put Tick On Appropriate Box">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{DO_DOCS.map((d) => <label key={d} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={!!docs[d]} onChange={(e) => setDocs({ ...docs, [d]: e.target.checked })} />{d}</label>)}</div>
        </Card>
        <Card>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="14. Customer Comment">{(id) => <input id={id} className="input" value={h.comment} onChange={(e) => setH({ ...h, comment: e.target.value })} />}</Field>
            <Field label="15. Sign of Shipper">{(id) => <input id={id} className="input" value={h.shipped_by_name} onChange={(e) => setH({ ...h, shipped_by_name: e.target.value })} />}</Field>
            <Field label="16. Sign of Receiver">{(id) => <input id={id} className="input" value={h.received_by_name} onChange={(e) => setH({ ...h, received_by_name: e.target.value })} />}</Field>
            <Field label="Date (diterima customer)" hint="Tercetak di Date : di atas Received by. Boleh diisi nanti lewat Koreksi.">{(id) => <input id={id} type="date" className="input" value={h.received_date} onChange={(e) => setH({ ...h, received_date: e.target.value })} />}</Field>
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        {borrow !== null && <Alert kind="warn" title="Pinjam stok cadangan project lain">
          <p className="mb-2">Isi alasan darurat lalu simpan ulang. Pinjaman tercatat pada stok dan terganti otomatis saat pembelian untuk RQ/SQ DO ini datang.</p>
          <input className="input" aria-label="Alasan pinjam" placeholder="Mis. AOG, customer menunggu" value={borrow} onChange={(e) => setBorrow(e.target.value)} /></Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Terbitkan DO</Button></div>
      </PageBody>
    </>
  )
}

function DoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const d = await must<DeliveryOrder>(sb().from('delivery_orders').select('*').eq('id', id).single())
    const items = await must<DoItem[]>(sb().from('do_items').select('*').eq('do_id', id).order('line_no'))
    const ro = d.ro_id ? await must<Pick<RepairOrder, 'id' | 'no'>>(sb().from('repair_orders').select('id, no').eq('id', d.ro_id).single()).catch(() => null) : null
    const moves = canRead(role, 'ledger') ? await must<LedgerRow[]>(sb().from('stock_ledger').select('*').eq('doc_type', 'do').eq('doc_id', id).order('id')).catch(() => []) : []
    const qno = d.quotation_id ? (await quotationNo('SQ', d.quotation_id)) ?? (await quotationNo('RQ', d.quotation_id)) : null
    return { d, items, ro, moves, qno }
  }, [id])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('DO tidak ditemukan.')} retry={reload} /></PageBody>
  const { d, items, ro, moves, qno } = data
  // DO ke vendor untuk barang AVTEK (dan DO barang stok lama tanpa referensi) mengurangi stok; DO RQ (komponen customer) & DO SQ (stok keluar di Pick List) tidak
  const stockOut = !d.us_component_id && (moves.length > 0 || (!d.ro_id && !d.quotation_id))
  const outOf = (i: DoItem) => moves.filter((m) => m.doc_line_id === i.id)
  const cols: Column<DoItem>[] = [
    { key: 'desc', header: 'Description Item', mobile: 'title', cell: (i) => i.description },
    { key: 'pn', header: 'Part Number Item', cell: (i) => <span className="font-mono">{i.pn}</span> },
    { key: 'sn', header: 'Serial Number', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty. Uom', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'rem', header: 'Remarks', cell: (i) => i.remarks || '-' },
    ...(stockOut && canRead(role, 'ledger') ? [{ key: 'stock', header: 'Stok keluar', align: 'right' as const, cell: (i: DoItem) => {
      const m = outOf(i); return m.length ? <Link className="tabular text-brand-600 hover:underline" to={`/stock/${i.part_number_id}`}>{fmtQty(m.reduce((n, x) => n - x.qty, 0))} {i.uom}</Link> : '-'
    } }] : []),
  ]
  return (
    <>
      <PageHeader title={`Delivery Order ${d.no}`} crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: d.no }]} subtitle={d.deliver_to.split('\n')[0]}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/delivery')}>Daftar</Button><PrintButton kind="do" id={d.id} />
          <CorrectionButton doc="do" id={d.id} ownerId={d.shipped_by} title={`DO ${d.no}`} onSaved={reload} values={d as unknown as Record<string, unknown>}
            fields={[{ key: 'deliver_to', label: '2. Address Destination', type: 'textarea', required: true }, { key: 'your_ref', label: '3. Ref Customer' }, { key: 'your_ref_date', label: '4. Date Ref Customer', type: 'date' },
              { key: 'our_ref', label: '5. Reff. Internal RO/PO' }, { key: 'our_ref_date', label: '6. Date Issued', type: 'date' }, { key: 'note', label: 'Note', type: 'textarea' },
              { key: 'docs_shipped', label: '13. Put Tick On Appropriate Box', type: 'checks', options: DO_DOCS }, { key: 'comment', label: '14. Customer Comment', type: 'textarea' },
              { key: 'shipped_by_name', label: '15. Sign of Shipper' }, { key: 'received_by_name', label: '16. Sign of Receiver' }, { key: 'received_date', label: 'Date (diterima customer)', type: 'date' }]}
            itemFields={[{ key: 'description', label: '8. Description Item' }, { key: 'sn', label: '10. Serial Number' }, { key: 'remarks', label: '12. Remarks' }]}
            items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn}`, values: i as unknown as Record<string, unknown> }))} /></>} />
      <PageBody>
        <Card title="Header (AT-031)">
          <KVGrid><KV k="Date" v={fmtDate(d.do_date)} /><KV k="2. Address Destination" v={<span className="whitespace-pre-line">{d.deliver_to}</span>} /><KV k="3. Ref Customer" v={d.your_ref} /><KV k="4. Date Ref Customer" v={fmtDate(d.your_ref_date)} /><KV k="5. Reff. Internal RO/PO" v={d.our_ref} /><KV k="6. Date Issued" v={fmtDate(d.our_ref_date)} />
            <KV k="15. Sign of Shipper" v={d.shipped_by_name} /><KV k="16. Sign of Receiver" v={d.received_by_name} /><KV k="Date (diterima customer)" v={fmtDate(d.received_date ?? null)} /><KV k="13. Put Tick On Appropriate Box" v={Object.keys(d.docs_shipped).filter((k) => d.docs_shipped[k]).join(', ') || '-'} />
            {d.quotation_id && <KV k="RQ / SQ" v={canRead(role, 'quotation') ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${d.quotation_id}`}>{qno ?? 'Lihat'}</Link> : <span className="font-mono">{qno ?? '-'}</span>} />}
            {d.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${d.us_component_id}`}>Lihat komponen</Link>} />}
            {d.ro_id && <KV k="Repair Order" v={ro ? (canRead(role, 'ro') ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${ro.id}`}>{ro.no}</Link> : <span className="font-mono">{ro.no}</span>) : 'Terhubung'} />}{d.note && <KV k="Note" v={<span className="whitespace-pre-line">{d.note}</span>} />}{d.comment && <KV k="14. Customer Comment" v={d.comment} />}</KVGrid>
        </Card>
        <Card title="Item" pad={false} actions={<Badge tone={stockOut && moves.length ? 'brand' : 'neutral'}>{stockOut ? (moves.length || !canRead(role, 'ledger') ? 'Mengurangi stok' : 'Tidak mengurangi stok (DO lama)') : 'Tidak mengubah stok'}</Badge>}><DataTable columns={cols} rows={items} /></Card>
        <AttachmentsPanel docType="do" docId={d.id} canUpload={canDo(role, 'do.create')} />
        <AuditTrail docType="do" docId={d.id} />
      </PageBody>
    </>
  )
}

export default function Delivery() {
  return <Routes><Route index element={<DoList />} /><Route path="new" element={<DoForm />} /><Route path=":id" element={<DoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
