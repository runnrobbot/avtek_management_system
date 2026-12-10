import { useCallback, useEffect, useState } from 'react'
import { ExtraFieldsPanel } from '@/components/ExtraFieldsPanel'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Ban, FileWarning, Pencil, PenLine, Plus, Save } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty, today } from '@/lib/format'
import { searchTerm } from '@/lib/rules'
import type { JobOrder, PartNumber, Pdr, PurchaseOrder, ReceivingNotice, RnItem, UsComponent } from '@/lib/types'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { SignaturePad } from '@/components/ui/SignaturePad'
import { AttachmentsPanel, AuditTrail, DocNo, PnPicker } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'

const REC = [['rec_retest', 'Retest (17)'], ['rec_rts', 'RTS (18)'], ['rec_scrap', 'Scrap (19)'], ['rec_cust_disp', 'Cust. Disp (20)'], ['rec_completed', 'Completed (21)']] as const
type RecKey = typeof REC[number][0]
const recText = (d: Pdr) => [...REC.filter(([k]) => d[k]).map(([, l]) => l.replace(/ \(\d+\)/, '')), d.routing_to && `Routing: ${d.routing_to}`].filter(Boolean).join(', ')

/* ------------------------------------------------ daftar ------------------------------------------------ */
function PdrList() {
  const nav = useNavigate(); const { role } = useAuth(); const [status, setStatus] = useState('')
  const t = useServerTable<Pdr>({ table: 'pdrs', searchCols: ['no', 'pn', 'part_name', 'sn', 'jo_no', 'wo_no', 'po_no', 'supplier', 'description'], eq: { status }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<Pdr>[] = [
    { key: 'no', header: 'No. PDR', sortKey: 'no', mobile: 'title', cell: (d) => <DocNo>{d.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'pdr_date', cell: (d) => fmtDate(d.pdr_date) },
    { key: 'part', header: 'Part', cell: (d) => <><span className="font-mono text-[12px]">{d.pn}</span><span className="block text-xs text-ink-500">{d.part_name}{d.sn && ` · SN ${d.sn}`}</span></> },
    { key: 'ref', header: 'JO / PO', cell: (d) => <span className="font-mono text-[12px]">{[d.jo_no, d.po_no].filter(Boolean).join(' · ') || '-'}</span> },
    { key: 'qty', header: 'Rejected / Received', align: 'right', cell: (d) => `${fmtQty(d.total_rejected)} / ${fmtQty(d.total_received)}` },
    { key: 'rec', header: 'Rekomendasi', cell: (d) => recText(d) || <span className="text-ink-400">Belum</span> },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (d) => <StatusBadge value={d.status} /> },
  ]
  return (
    <>
      <PageHeader title="Product Discrepancy Report (AT-059R1)" crumbs={[{ label: 'Quality System' }, { label: 'PDR' }]}
        subtitle="Laporan kondisi tidak normal yang ditemukan pada part. Diisi dan ditandatangani oleh Store (termasuk blok 24 yang menutup PDR); Quality hanya melihat rekap. Tidak mengubah stok."
        actions={canDo(role, 'pdr.manage') && <Button icon={Plus} onClick={() => nav('/pdr/new')}>Buat PDR</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No. PDR, PN, part, SN, JO, PO, supplier" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={['Open', 'Closed', 'Cancelled']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(d) => nav(`/pdr/${d.id}`)}
            empty={<EmptyState icon={FileWarning} title="Belum ada PDR">PDR dibuat dari item Receiving Notice (temuan di store) atau Job Order (temuan saat produksi).</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

/* ------------------------------------------------ form ------------------------------------------------ */
type RnPick = RnItem & { receiving_notices: Pick<ReceivingNotice, 'no' | 'supplier' | 'po_id' | 'our_ref' | 'rn_date'> | null }
const blank = {
  pdr_date: today(), us_component_id: '' as string, jo_id: '' as string, jo_no: '', wo_no: '', part_name: '', sn: '', part_req_no: '', supplier: '', buyer_code: '', po_no: '',
  total_received: '', total_rejected: '', inspection_stamp: '', area: '', description: '',
  rec_retest: false, rec_rts: false, rec_scrap: false, rec_cust_disp: false, rec_completed: false, routing_to: '',
  test_result: '', disposition: '', corrective_action: '',
}
type Form = typeof blank

function PdrForm() {
  const { id } = useParams(); const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [f, setF] = useState<Form>(blank)
  // Sumber PDR: RN (temuan di store) atau JO (temuan saat produksi). LEGACY hanya untuk PDR lama dari Master PN / NPN.
  const [src, setSrc] = useState<'RN' | 'JO' | 'LEGACY'>(sp.get('jo') ? 'JO' : 'RN')
  const [rn, setRn] = useState<RnPick | null>(null)
  const [pn, setPn] = useState<{ id: string | null; pn: string; npn: boolean }>({ id: null, pn: '', npn: false })
  const [pnText, setPnText] = useState('')
  const [jo, setJo] = useState<string | undefined>()
  const [err, setErr] = useState<string | null>(null); const [ready, setReady] = useState(!id && !sp.get('rn_item') && !sp.get('us') && !sp.get('jo'))
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }))

  const pickRn = useCallback(async (itemId: string, keep = false) => {
    const it = await must<RnPick>(sb().from('rn_items').select('*, receiving_notices(no, supplier, po_id, our_ref, rn_date)').eq('id', itemId).single())
    setRn(it); setPn({ id: it.part_number_id, pn: it.pn, npn: false })
    if (keep) return
    setPnText(it.pn)
    // Prefill dari RN/PO; PO hanya terbaca bila divisi memiliki akses PO (opsional). Nomor RN masuk ke (1) JO.
    const po = it.receiving_notices?.po_id ? await sb().from('purchase_orders').select('no, buyer, internal_ref').eq('id', it.receiving_notices.po_id).maybeSingle() : null
    const o = po?.data as Pick<PurchaseOrder, 'no' | 'buyer' | 'internal_ref'> | null | undefined
    set({ jo_id: '', jo_no: it.receiving_notices?.no ?? '', part_name: it.description, sn: it.sn, supplier: it.receiving_notices?.supplier ?? '', po_no: o?.no ?? it.receiving_notices?.our_ref ?? '', buyer_code: o?.buyer ?? '',
      part_req_no: o?.internal_ref ?? '', total_received: String(it.qty), total_rejected: it.inspection_status === 'Rejected' ? String(it.qty) : '',
      area: 'Receiving Inspection', description: it.inspection_note })
  }, [])
  /** JO: part, PN, SN, WO, customer, dan qty diterima (dari item RN komponen) terisi otomatis; tetap dapat diubah. */
  const pickJo = async (o: Option | null, keep = false) => {
    setRn(null)
    if (!o) { set({ jo_id: '', jo_no: '' }); setJo(undefined); return }
    const j = await must<JobOrder>(sb().from('job_orders').select('*').eq('id', o.value).single())
    setJo(j.jo_no)
    if (keep) return
    setPnText(j.pn)
    const c = j.us_component_id ? await must<UsComponent>(sb().from('us_components').select('*').eq('id', j.us_component_id).single()).catch(() => null) : null
    const it = c?.rn_item_id ? await must<RnItem>(sb().from('rn_items').select('*').eq('id', c.rn_item_id).single()).catch(() => null) : null
    setF((x) => ({ ...x, jo_id: j.id, jo_no: j.jo_no, wo_no: j.wo || j.cust_ro || x.wo_no, sn: j.sn || x.sn, part_name: j.part_description || x.part_name,
      supplier: j.customer_name || x.supplier, total_received: it ? String(it.qty) : x.total_received, area: x.area || c?.shop || '' }))
  }
  useEffect(() => {
    if (id) {
      void (async () => {
        const d = await must<Pdr>(sb().from('pdrs').select('*').eq('id', id).single())
        const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
        setF(Object.fromEntries(Object.keys(blank).map((k) => [k, typeof blank[k as keyof Form] === 'boolean' ? !!d[k as keyof Pdr] : s(d[k as keyof Pdr])])) as Form)
        setPnText(d.pn)
        if (d.rn_item_id) { setSrc('RN'); await pickRn(d.rn_item_id, true) }
        else if (d.jo_id) { setSrc('JO'); await pickJo({ value: d.jo_id, label: '' }, true) }
        else { setSrc('LEGACY'); setPn({ id: d.part_number_id, pn: d.pn, npn: d.pn === 'NPN' && !d.part_number_id }) }
        setReady(true)
      })().catch((e: Error) => setErr(e.message))
    } else if (sp.get('rn_item')) void pickRn(sp.get('rn_item')!).then(() => setReady(true)).catch((e: Error) => { setErr(e.message); setReady(true) })
    else if (sp.get('us')) void (async () => {
      // dari halaman US Component: JO komponen bila sudah ada, selain itu item RN-nya
      const c = await must<UsComponent>(sb().from('us_components').select('*').eq('id', sp.get('us')!).single())
      if (c.jo_id) { setSrc('JO'); await pickJo({ value: c.jo_id, label: '' }) } else if (c.rn_item_id) await pickRn(c.rn_item_id)
    })().then(() => setReady(true)).catch((e: Error) => { setErr(e.message); setReady(true) })
    else if (sp.get('jo')) void pickJo({ value: sp.get('jo')!, label: '' }).then(() => setReady(true)).catch((e: Error) => { setErr(e.message); setReady(true) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const searchRn = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('rn_items').select('id, pn, description, sn, qty, uom, inspection_status, receiving_notices!inner(no)').order('id', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`pn.ilike.*${s}*,description.ilike.*${s}*,sn.ilike.*${s}*`)
    const rows = await must<(RnItem & { receiving_notices: { no: string } })[]>(r)
    return rows.map((i) => ({ value: i.id, label: `${i.pn} · ${i.receiving_notices.no}`, sub: `${i.description} · ${fmtQty(i.qty)} ${i.uom} · ${i.inspection_status}` }))
  }, [])
  const searchJo = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('job_orders').select('id, jo_no, part_description, pn, sn, customer_name').order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`jo_no.ilike.*${s}*,pn.ilike.*${s}*,sn.ilike.*${s}*,customer_name.ilike.*${s}*`)
    return (await must<JobOrder[]>(r)).map((j) => ({ value: j.id, label: j.jo_no, sub: `${j.part_description} · ${j.pn} · SN ${j.sn || '-'} · ${j.customer_name}` }))
  }, [])
  const switchSrc = (v: 'RN' | 'JO') => { setSrc(v); setRn(null); setJo(undefined); setPnText(''); set({ jo_id: '', jo_no: '' }) }

  const save = () => act.run(async () => {
    setErr(null)
    if (src === 'RN' && !rn) return setErr('Pilih item Receiving Notice sebagai sumber PDR.')
    if (src === 'JO' && !f.jo_id) return setErr('Pilih Job Order sebagai sumber PDR.')
    if (src === 'LEGACY' && !pn.id && !pn.npn) return setErr('(4) Pilih Part Number dari Master atau centang NPN.')
    if (!f.part_name.trim()) return setErr('(3) Part Name wajib diisi.')
    if (!f.description.trim()) return setErr('(14) Description of Discrepancy wajib diisi.')
    const rec = f.total_received === '' ? null : Number(f.total_received); const rej = f.total_rejected === '' ? null : Number(f.total_rejected)
    if ((rec !== null && (Number.isNaN(rec) || rec < 0)) || (rej !== null && (Number.isNaN(rej) || rej < 0))) return setErr('(10)/(11) Qty harus angka ≥ 0.')
    if (rec !== null && rej !== null && rej > rec) return setErr('(11) Total Rejected tidak boleh melebihi (10) Total Received.')
    try {
      const legacy = src === 'LEGACY'
      const pid = await rpc<string>('pdr_save', { p_id: id ?? null, p: { ...f, us_component_id: f.us_component_id || null, jo_id: src === 'JO' ? f.jo_id || null : null, total_received: rec, total_rejected: rej,
        rn_item_id: src === 'RN' ? rn?.id ?? null : null, part_number_id: legacy ? pn.id : null, npn: legacy && pn.npn, pn: legacy ? '' : pnText } })
      toast('success', id ? 'PDR diperbarui.' : 'PDR dibuat.'); nav(`/pdr/${pid}`)
    } catch (e) { setErr((e as Error).message) }
  })
  if (!ready) return err ? <PageBody><ErrorState error={new Error(err)} /></PageBody> : <Spinner />

  const txt = (k: keyof Form, label: string, o: { mono?: boolean; hint?: string; cls?: string } = {}) => (
    <Field label={label} hint={o.hint} className={o.cls}>{(fid) => <input id={fid} className={`input ${o.mono ? 'font-mono' : ''}`} value={f[k] as string} onChange={(e) => set({ [k]: e.target.value })} />}</Field>
  )
  const area = (k: 'description' | 'test_result' | 'disposition' | 'corrective_action', label: string, req?: boolean) => (
    <Field label={label} required={req} className="sm:col-span-2 lg:col-span-4">{(fid) => <textarea id={fid} className="input min-h-24" value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />}</Field>
  )
  return (
    <>
      <PageHeader title={id ? 'Ubah PDR (AT-059R1)' : 'Buat Product Discrepancy Report (AT-059R1)'} crumbs={[{ label: 'Quality System' }, { label: 'PDR', to: '/pdr' }, { label: id ? 'Ubah' : 'Baru' }]}
        actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Alert kind="info">Isi sesuai Completion Guide. Tulis <b>N/R</b> (Not Required), <b>N/A</b> (Not Applicable), <b>NPN</b> (no Part Number), atau <b>NSN</b> (no Serial Number) bila perlu.</Alert>
        <Card title="Sumber PDR" subtitle="RN untuk temuan di store, JO untuk temuan saat produksi. Part Name, PN, SN, Supplier, Buyer Code, PO No., dan Total Received terisi otomatis dan tetap dapat diubah.">
          <div className="grid gap-4 sm:grid-cols-2">
            {src !== 'LEGACY' && <Field label="Sumber" required>{(fid) => <select id={fid} className="input" value={src} disabled={!!id} onChange={(e) => switchSrc(e.target.value as 'RN' | 'JO')}>
              <option value="RN">RN (temuan di store)</option><option value="JO">JO (temuan saat produksi)</option></select>}</Field>}
            {src === 'RN' && <Field label="Item Receiving Notice" required>{(fid) => <AsyncCombobox id={fid} value={rn?.id ?? null} label={rn ? `${rn.pn} · ${rn.receiving_notices?.no ?? ''}` : undefined} search={searchRn}
              onChange={(o) => o ? void pickRn(o.value).catch((e: Error) => setErr(e.message)) : (setRn(null), set({ jo_no: '' }))} placeholder="Cari PN / SN / deskripsi item RN…" />}</Field>}
            {src === 'JO' && <Field label="Job Order" required>{(fid) => <AsyncCombobox id={fid} value={f.jo_id || null} label={jo} search={searchJo} onChange={(o) => void pickJo(o).catch((e: Error) => setErr(e.message))} placeholder="Cari Job Order…" />}</Field>}
            {src === 'LEGACY' && <div className="space-y-2">
              <Field label="(4) Part Number (Master PN)" required>{(fid) => <PnPicker id={fid} value={pn.id} label={pn.id ? pn.pn : undefined} onChange={(p: PartNumber | null) => { setPn({ id: p?.id ?? null, pn: p?.pn ?? '', npn: false }); if (p) set({ part_name: f.part_name || p.description }) }} />}</Field>
              <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={pn.npn} onChange={(e) => setPn({ id: null, pn: e.target.checked ? 'NPN' : '', npn: e.target.checked })} />NPN — part tidak memiliki Part Number</label>
            </div>}
            {rn && <KVGrid><KV k="RN" v={rn.receiving_notices?.no} mono /><KV k="Inspeksi" v={<StatusBadge value={rn.inspection_status} />} /></KVGrid>}
          </div>
        </Card>
        <Card title="Blok (1)–(13)">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Tanggal PDR">{(fid) => <input id={fid} type="date" className="input" value={f.pdr_date} onChange={(e) => set({ pdr_date: e.target.value })} />}</Field>
            {src === 'JO' ? <Field label="(1) JO">{(fid) => <input id={fid} className="input font-mono" readOnly value={f.jo_no} />}</Field>
              : txt('jo_no', '(1) JO', { mono: true, hint: src === 'RN' ? 'Terisi nomor RN.' : undefined })}
            {txt('wo_no', '(2) WO / Customer Order', { mono: true })}
            {txt('part_name', '(3) Part Name', { cls: 'sm:col-span-2' })}
            {src !== 'LEGACY' && <Field label="(4) Part Number" hint="NPN bila tidak ada part number.">{(fid) => <input id={fid} className="input font-mono" value={pnText} onChange={(e) => setPnText(e.target.value)} />}</Field>}
            {txt('sn', '(5) Serial Number', { mono: true, hint: 'NSN bila tidak ada serial number.' })}
            {txt('part_req_no', '(6) Part Requisition Number', { mono: true, hint: 'Mis. nomor Material Ticket.' })}
            {txt('supplier', '(7) Supplier Name')}
            {txt('buyer_code', '(8) Buyer Code')}
            {txt('po_no', '(9) PO Number', { mono: true })}
            {txt('total_received', '(10) Total Received')}
            {txt('total_rejected', '(11) Total Rejected')}
            {txt('inspection_stamp', '(12) Inspection Stamp', { mono: true, hint: 'Nomor stamp inspector.' })}
            {txt('area', '(13) Area')}
          </div>
        </Card>
        <Card title="(14) Description of Discrepancy · rekomendasi & hasil">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {area('description', '(14) Description of Discrepancy', true)}
            <div className="sm:col-span-2 lg:col-span-4">
              <p className="mb-2 text-xs font-semibold text-ink-700">Quality and Safety Recommendation &amp; Routing (17)–(22)</p>
              <div className="flex flex-wrap gap-2">{REC.map(([k, l]) => (
                <label key={k} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f[k as RecKey]} onChange={(e) => set({ [k]: e.target.checked })} />{l}</label>))}
              </div>
            </div>
            {txt('routing_to', '(22) Routing To', { cls: 'sm:col-span-2', hint: 'Fungsi tujuan, mis. Engineering / Logistic / Vendor.' })}
            {area('test_result', '(21) Test and Inspection Result')}
            {area('disposition', '(22) Disposition')}
            {area('corrective_action', '(23) Corrective Action')}
          </div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Save} busy={act.busy} onClick={() => void save()}>Simpan PDR</Button></div>
      </PageBody>
    </>
  )
}

/* ------------------------------------------------ detail ------------------------------------------------ */
type Block = 'qs' | 'logistic' | 'qa' | 'additional'
const BLOCK: Record<Block, { title: string; date?: boolean; who: string }> = {
  qs: { title: '(15) Quality & Safety', who: 'Inspection Personnel' },
  logistic: { title: '(16) Logistic In Charge', who: 'Logistic (Store)' },
  qa: { title: '(24)–(25) Quality & Safety stamp, name & signature', date: true, who: 'Dicatat Store atas nama Quality & Safety Manager — menutup PDR' },
  additional: { title: '(26)–(27) Additional Approval', date: true, who: 'Customer (dicatat Store)' },
}
function PdrDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role, profile } = useAuth(); const toast = useToast(); const act = useAction()
  const { data: d, error, loading, reload } = useAsync(() => must<Pdr>(sb().from('pdrs').select('*').eq('id', id).single()), [id])
  const [sign, setSign] = useState<Block | null>(null); const [s, setS] = useState({ name: '', sig: null as string | null, date: today() })
  const [cancel, setCancel] = useState(false)
  if (loading && !d) return <Spinner />
  if (error || !d) return <PageBody><ErrorState error={error ?? new Error('PDR tidak ditemukan.')} retry={reload} /></PageBody>
  const open = d.status === 'Open'
  const editable = open && !d.qa_date && canDo(role, 'pdr.manage')
  const canSign = (b: Block) => d.status !== 'Cancelled' && (b === 'additional' || open) &&
    (b === 'logistic' ? canDo(role, 'pdr.sign.logistic') : b === 'qa' ? canDo(role, 'pdr.sign.qa') : canDo(role, 'pdr.manage'))
  const startSign = (b: Block) => { setSign(b); setS({ name: b === 'additional' ? '' : profile?.full_name ?? '', sig: null, date: today() }) }
  const doSign = () => sign && act.run(async () => {
    try { await rpc('pdr_sign', { p_id: d.id, p_block: sign, p_name: s.name, p_signature: s.sig, p_date: BLOCK[sign].date ? s.date : null }); toast('success', `${BLOCK[sign].title} ditandatangani.`); setSign(null); reload() }
    catch (e) { toast('error', (e as Error).message) }
  })
  const signRow = (b: Block, name: string, sig: string | null, when: string | null) => (
    <div key={b} className="flex items-center gap-3 rounded-xl border border-ink-200 p-3">
      <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold text-ink-900">{BLOCK[b].title}</p><p className="text-xs text-ink-500">{BLOCK[b].who}</p>
        {name ? <p className="mt-1 text-[13px]">{name} <span className="text-xs text-ink-500">· {when}</span></p> : <p className="mt-1 text-xs text-ink-400">Belum ditandatangani</p>}</div>
      {sig && <img src={sig} alt="" className="h-10 max-w-28 object-contain" />}
      {canSign(b) && <Button size="sm" v={name ? 'ghost' : 'secondary'} icon={PenLine} onClick={() => startSign(b)}>{name ? 'Ulang' : 'Tanda tangan'}</Button>}
    </div>
  )
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Product Discrepancy Report {d.no}<StatusBadge value={d.status} /></span>} crumbs={[{ label: 'Quality System' }, { label: 'PDR', to: '/pdr' }, { label: d.no }]} subtitle={`${d.pn} · ${d.part_name}`}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/pdr')}>Daftar</Button><PrintButton kind="pdr" id={d.id} />
          {editable && <Button v="secondary" icon={Pencil} onClick={() => nav(`/pdr/${d.id}/edit`)}>Ubah</Button>}
          {open && canDo(role, 'pdr.cancel') && <Button v="ghost" icon={Ban} onClick={() => setCancel(true)}>Batalkan</Button>}</>} />
      <PageBody>
        {d.status === 'Cancelled' && <Alert kind="error" title="PDR dibatalkan">{d.cancel_reason}</Alert>}
        {open && d.qa_date === null && <Alert kind="info">PDR ditutup (Closed) saat Store mengisi tanda tangan blok (24) Quality &amp; Safety. Setelah itu isi PDR terkunci.</Alert>}
        <Card title="Blok (1)–(14)">
          <KVGrid>
            <KV k="Tanggal" v={fmtDate(d.pdr_date)} /><KV k="(1) JO" v={d.jo_no} mono /><KV k="(2) WO" v={d.wo_no} mono /><KV k="(3) Part Name" v={d.part_name} />
            <KV k="(4) Part Number" v={d.pn} mono /><KV k="(5) Serial Number" v={d.sn} mono /><KV k="(6) Part Requisition" v={d.part_req_no} mono /><KV k="(7) Supplier" v={d.supplier} />
            <KV k="(8) Buyer Code" v={d.buyer_code} /><KV k="(9) PO Number" v={d.po_id ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/po/${d.po_id}`}>{d.po_no}</Link> : d.po_no} />
            <KV k="(10) Total Received" v={fmtQty(d.total_received)} /><KV k="(11) Total Rejected" v={fmtQty(d.total_rejected)} /><KV k="(12) Inspection Stamp" v={d.inspection_stamp} mono /><KV k="(13) Area" v={d.area} />
            {d.rn_id && <KV k="Receiving Notice" v={<Link className="text-brand-600 hover:underline" to={`/receiving/${d.rn_id}`}>Lihat RN</Link>} />}
            {d.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${d.us_component_id}`}>Lihat komponen</Link>} />}
          </KVGrid>
          <div className="mt-4 rounded-lg bg-ink-50 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">(14) Description of Discrepancy</p><p className="mt-1 whitespace-pre-line text-[13px]">{d.description}</p></div>
        </Card>
        <Card title="Recommendation & Routing (17)–(22) · hasil">
          <div className="flex flex-wrap gap-2">{REC.map(([k, l]) => <Badge key={k} tone={d[k] ? 'brand' : 'neutral'}>{d[k] ? '√ ' : ''}{l}</Badge>)}<Badge tone={d.routing_to ? 'brand' : 'neutral'}>Routing To (22): {d.routing_to || '-'}</Badge></div>
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            {([['(21) Test & Inspection Result', d.test_result], ['(22) Disposition', d.disposition], ['(23) Corrective Action', d.corrective_action]] as const).map(([l, v]) => (
              <div key={l} className="rounded-lg bg-ink-50 p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">{l}</p><p className="mt-1 whitespace-pre-line text-[13px]">{v || '-'}</p></div>))}
          </div>
        </Card>
        <Card title="Tanda tangan">
          <div className="grid gap-3 lg:grid-cols-2">
            {signRow('qs', d.qs_name, d.qs_signature, d.qs_at && fmtDateTime(d.qs_at))}
            {signRow('logistic', d.logistic_name, d.logistic_signature, d.logistic_at && fmtDateTime(d.logistic_at))}
            {signRow('qa', d.qa_name, d.qa_signature, d.qa_date && fmtDate(d.qa_date))}
            {signRow('additional', d.add_name, d.add_signature, d.add_date && fmtDate(d.add_date))}
          </div>
        </Card>
        <ExtraFieldsPanel canEdit={canDo(role, 'pdr.manage')} onSaved={reload} values={d} save={(v) => ({ fn: 'pdr_set_extra', args: { p_id: d.id, p: v } })}
          fields={[{ key: 'pick_list_no', label: 'Number Pick List', hint: 'Nomor Pick List terkait, mis. PL.0014/02/26.' }]} />
        <AttachmentsPanel docType="pdr" docId={d.id} canUpload={canDo(role, 'pdr.manage')} />
        <AuditTrail docType="pdr" docId={d.id} />
      </PageBody>
      <Modal open={!!sign} onClose={() => setSign(null)} title={sign ? BLOCK[sign].title : ''}
        footer={<><Button v="secondary" onClick={() => setSign(null)}>Batal</Button><Button icon={PenLine} busy={act.busy} disabled={!s.name.trim()} onClick={() => void doSign()}>Simpan tanda tangan</Button></>}>
        {sign && <div className="space-y-3">
          {sign === 'qa' && <Alert kind="warn">Menandatangani blok (24) akan menutup PDR (Closed) dan mengunci isinya.</Alert>}
          <Field label="Nama" required>{(fid) => <input id={fid} className="input" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} />}</Field>
          {BLOCK[sign].date && <Field label="Tanggal">{(fid) => <input id={fid} type="date" className="input" value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} />}</Field>}
          <SignaturePad label="Tanda tangan digital" value={s.sig} onChange={(v) => setS({ ...s, sig: v })} />
        </div>}
      </Modal>
      <ConfirmDialog open={cancel} title="Batalkan PDR" tone="danger" busy={act.busy} note={{ label: 'Alasan pembatalan', required: true }} onClose={() => setCancel(false)}
        onConfirm={(r) => void act.run(async () => { try { await rpc('pdr_cancel', { p_id: d.id, p_reason: r }); toast('success', 'PDR dibatalkan.'); setCancel(false); reload() } catch (e) { toast('error', (e as Error).message) } })}>
        <p>PDR tetap tersimpan dengan status Cancelled. Item RN terkait dapat dibuatkan PDR baru.</p>
      </ConfirmDialog>
    </>
  )
}

export default function PdrPages() {
  return <Routes><Route index element={<PdrList />} /><Route path="new" element={<PdrForm />} /><Route path=":id" element={<PdrDetail />} /><Route path=":id/edit" element={<PdrForm />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
