import { useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, CalendarClock, Lock, Plus, Send, Wrench } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canCreateMt, canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtQty, orNill, orUnk, today } from '@/lib/format'
import { JO_HANGAR_TYPES, JO_TYPES } from '@/lib/types'
import type { Customer, JobOrder, JoType, MaterialTicket, PickList, PickListItem, ReceivingNotice, RnItem, UsComponent } from '@/lib/types'

const joTypeLabel = (t: JoType | null) => JO_TYPES.find((x) => x.value === t)?.label ?? '-'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Skeleton, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, CustomerPicker, DocNo } from '@/components/shared'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { ProductionProgress } from '@/components/ProductionProgress'
import { ExtraFieldsPanel, type ExtraField } from '@/components/ExtraFieldsPanel'
import { JoOptionsButton, useJoOptions } from '@/components/JoOptions'
import { HangarMaterial } from '@/components/HangarMaterial'
import { RelatedPdr } from '@/components/RelatedPdr'
import { ComboInput } from '@/components/ui/ComboInput'
import { PrintButton } from '@/print/PrintPreview'

/** Pemakaian material per JO: issued − return terverifikasi, dari Pick List yang merujuk JO. */
export function MaterialUsage({ joId }: { joId: string }) {
  const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const mts = await must<Pick<MaterialTicket, 'id' | 'no' | 'stage'>[]>(sb().from('material_tickets').select('id, no, stage').eq('jo_id', joId))
    if (!canRead(role, 'pl')) return { mts, rows: [] as { pn: string; description: string; uom: string; issued: number; returned: number; pending: number }[] }
    const pls = await must<PickList[]>(sb().from('pick_lists').select('*').eq('jo_id', joId))
    const items = pls.length ? await must<PickListItem[]>(sb().from('pick_list_items').select('*').in('pick_list_id', pls.map((p) => p.id))) : []
    const m = new Map<string, { pn: string; description: string; uom: string; issued: number; returned: number; pending: number }>()
    items.forEach((i) => {
      const p = pls.find((x) => x.id === i.pick_list_id)!; const r = m.get(i.part_number_id) ?? { pn: i.pn, description: i.description, uom: i.uom, issued: 0, returned: 0, pending: 0 }
      if (p.kind === 'ISSUE') r.issued += i.qty; else if (p.status === 'Verified') r.returned += i.qty; else r.pending += i.qty
      m.set(i.part_number_id, r)
    })
    return { mts, rows: [...m.entries()].map(([id, v]) => ({ id, ...v })) }
  }, [joId, role])
  return (
    <Card title="Material usage by JO" subtitle="Net = issued − return terverifikasi. Return yang belum diverifikasi ditampilkan terpisah." pad={false}>
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : <>
        {data!.mts.length > 0 && <p className="border-b border-ink-100 px-4 py-2 text-[12.5px]">MT: {data!.mts.map((m) => <Link key={m.id} to={`/mt/${m.id}`} className="mr-3 font-mono text-brand-600 hover:underline">{m.no}</Link>)}</p>}
        {!canRead(role, 'pl') ? <p className="p-4 text-[13px] text-ink-500">Rincian Pick List tidak tersedia untuk role Anda.</p> :
          <DataTable columns={[
            { key: 'pn', header: 'PN', mobile: 'title', cell: (r) => <><span className="font-mono">{r.pn}</span><span className="block text-xs text-ink-500">{r.description}</span></> },
            { key: 'i', header: 'Issued', align: 'right', cell: (r) => fmtQty(r.issued) },
            { key: 'r', header: 'Returned (verified)', align: 'right', cell: (r) => fmtQty(r.returned) },
            { key: 'p', header: 'Return pending', align: 'right', cell: (r) => fmtQty(r.pending) },
            { key: 'n', header: 'Net usage', align: 'right', cell: (r) => <b>{fmtQty(r.issued - r.returned)} {r.uom}</b> },
          ]} rows={data!.rows.map((r) => ({ ...r, id: r.pn }))} empty={<p className="p-4 text-[13px] text-ink-500">Belum ada material dikeluarkan untuk JO ini.</p>} />}
      </>}
    </Card>
  )
}

function JoList() {
  const nav = useNavigate(); const { role } = useAuth(); const [status, setStatus] = useState('')
  const t = useServerTable<JobOrder>({ table: 'job_orders', searchCols: ['jo_no', 'customer_name', 'part_description', 'pn', 'sn'], eq: { status }, defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<JobOrder>[] = [
    { key: 'no', header: 'JO No.', sortKey: 'jo_no', mobile: 'title', cell: (j) => <><DocNo>{j.jo_no}</DocNo>{j.jo_type && <span className="block text-[11.5px] text-ink-500">{joTypeLabel(j.jo_type)}</span>}</> },
    { key: 'date', header: 'Date', sortKey: 'jo_date', cell: (j) => fmtDate(j.jo_date) },
    { key: 'cust', header: 'Customer', cell: (j) => j.customer_name },
    { key: 'part', header: 'Part', cell: (j) => <>{j.part_description}<span className="block font-mono text-[11.5px] text-ink-500">{j.pn} {j.sn && `· SN ${j.sn}`}</span></> },
    { key: 'shop', header: 'Jalur', cell: (j) => j.shop },
    { key: 'ecd', header: 'ECD', sortKey: 'ecd', cell: (j) => fmtDate(j.ecd) },
    { key: 'st', header: 'Status', cell: (j) => <Badge>{j.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Job Order (AT-009)" crumbs={[{ label: 'US Component' }, { label: 'Job Order' }]} subtitle="Diterbitkan PPIC Bizhub / Hangar dari RN penerimaan barang/pesawat customer. Material yang dipakai ditelusuri ke JO melalui MT dan Pick List."
        actions={canDo(role, 'jo.create') && <Button icon={Plus} onClick={() => nav('/jo/new')}>Terbitkan JO</Button>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="JO No., customer, part, PN, SN" /><FilterSelect label="Status" value={status} onChange={setStatus} options={['Open', 'Closed']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(j) => nav(`/jo/${j.id}`)} empty={<EmptyState icon={Wrench} title="Belum ada Job Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

type RnHead = Pick<ReceivingNotice, 'id' | 'no' | 'rn_date' | 'supplier' | 'customer_id' | 'your_ref' | 'your_ref_date'>
type RnLine = Pick<RnItem, 'id' | 'line_no' | 'part_number_id' | 'pn' | 'description' | 'sn' | 'qty' | 'uom' | 'inspection_status' | 'pn_status'> & { part_numbers: { cap_civil: boolean; cap_military: boolean } | null }
type RnComp = Pick<UsComponent, 'id' | 'rn_item_id' | 'description' | 'pn' | 'sn' | 'customer_name' | 'customer_wo' | 'scope' | 'jo_id' | 'status' | 'manufacturer' | 'capability' | 'manual_ref' | 'shop' | 'mh_plan' | 'mh_actual'>
/** ADD. ISIAN FIELD JO (tidak dicetak). */
const joExtra = (labels: ReturnType<typeof useJoOptions>['labels']): ExtraField[] => [
  { key: 'pic_sales', label: 'PIC Sales', hint: 'Tampil di daftar US Component & Production Monitoring.' }, { key: 'pic_shop', label: 'PIC Shop', hint: 'Tampil di daftar US Component & Production Monitoring.' },
  { key: 'capability', label: 'Capability', type: 'combo', options: labels('capability'), hint: 'Terisi otomatis dari Master PN sesuai jenis JO; pilih dari daftar atau ketik bila PN belum ditandai.' },
  // Capability & Shop: daftar jo_options, dikelola PPIC Workshop / MM (0146), tetap dapat diketik
  { key: 'shop_name', label: 'Shop', type: 'combo', required: true, options: labels('shop'), hint: 'Pilih dari daftar atau ketik bila kategori belum ada.' }, { key: 'scope', label: 'Scope' },
  { key: 'mh_plan', label: 'Mhrs Plan', type: 'number' }, { key: 'mh_actual', label: 'Mhrs Actual', type: 'number' },
]
/** Isian yang dikosongkan: 10. A/C Reg dan 12. A/C Hrs tersimpan "UNK", 11. MSN tersimpan "NILL" (Firman, 30 Des). */
const withDefaults = <T extends Record<string, string>>(v: T): T => ({ ...v, ac_reg: orUnk(v.ac_reg), msn: orNill(v.msn), ac_hours: orUnk(v.ac_hours) })
/** Capability otomatis: JO sipil (CS/CN) → Cap Civil, JO militer (MC) → Cap Military, bila PN ditandai di Master PN. */
const autoCap = (t: JoType | '', pn: { cap_civil: boolean; cap_military: boolean } | null | undefined) =>
  !pn || !t ? '' : (t === 'CS' || t === 'CN' || t === 'HS' || t === 'HH') ? (pn.cap_civil ? 'Cap Civil' : '') : (t === 'MC' || t === 'HM') ? (pn.cap_military ? 'Cap Military' : '') : ''

/* JO diterbitkan dari RN (penerimaan barang/pesawat customer). Data yang sama diambil otomatis dari RN:
   customer, part, P/N, S/N, qty, Customer RO/WO, dan scope komponen. */
/** Main work JO dibatasi 1000 kata (juga dicek di database). */
const MAX_WORDS = 1000
const words = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0)
const limitWords = (t: string) => { const m = t.match(/\S+\s*/g); return m && m.length > MAX_WORDS ? m.slice(0, MAX_WORDS).join('').trimEnd() : t }

function JoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction(); const { role } = useAuth()
  // RN yang sudah diterbitkan JO (semua komponen ber-JO, atau JO langsung ke RN) tidak muncul lagi (0106)
  const rns = useAsync(() => must<RnHead[]>(sb().from('v_rn_us_jo').select('id, no, rn_date, supplier, customer_id, your_ref, your_ref_date').eq('jo_full', false).order('created_at', { ascending: false }).limit(300)), [])
  const [rnId, setRnId] = useState(''); const [itemId, setItemId] = useState('')
  const [part, setPart] = useState({ part_description: '', pn: '', sn: '' })
  const [f, setF] = useState({ jo_type: '' as JoType | '', jo_date: today(), ecd: '', main_work: '', additional_work: '', cust_ro: '', amendment: '', qty_text: '' })   // isian W.O dihapus (duplikat Customer RO/WO; Firman 18 Des)
  // Jalur JO (hanya di sistem, tidak dicetak): Workshop → JO.[M|N|I]0001/DD/MM/YY per jenis · Hangar → JO-HR.0001/<LOKASI>/<REG>/MM/YY
  const [shop, setShop] = useState<'Workshop' | 'Hangar'>(role === 'ppic_hangar' ? 'Hangar' : 'Workshop')
  const [loc, setLoc] = useState('')
  const isHangar = shop === 'Hangar'
  const isH = f.jo_type === 'HH'   // JO.H (0146): tanpa kode lokasi; RN dan A/C Reg opsional
  const options = useJoOptions(); const extra = joExtra(options.labels)
  const types = JO_TYPES.filter((t) => JO_HANGAR_TYPES.includes(t.value) === isHangar)
  const [err, setErr] = useState<string | null>(null)
  const [ac, setAc] = useState({ ac_reg: '', msn: '', ac_hours: '' })
  const [ex, setEx] = useState<Record<string, string>>({ pic_sales: '', pic_shop: '', capability: '', shop_name: '', scope: '', mh_plan: '', mh_actual: '' })
  // item & komponen RN terpilih
  const rnData = useAsync(async () => {
    if (!rnId) return null
    const [items, comps] = await Promise.all([
      must<RnLine[]>(sb().from('rn_items').select('id, line_no, part_number_id, pn, description, sn, qty, uom, inspection_status, pn_status, part_numbers(cap_civil, cap_military)').eq('rn_id', rnId).order('line_no')),
      must<RnComp[]>(sb().from('us_components').select('id, rn_item_id, description, pn, sn, customer_name, customer_wo, scope, jo_id, status, manufacturer, capability, manual_ref, shop, mh_plan, mh_actual').eq('rn_id', rnId)),
    ])
    return { items, comps }
  }, [rnId], { live: false })
  const rn = rns.data?.find((r) => r.id === rnId) ?? null
  const hasJo = (i: RnLine) => !!rnData.data?.comps.find((c) => c.rn_item_id === i.id)?.jo_id
  const lines = rnData.data?.items.filter((i) => !hasJo(i)) ?? []
  const item = lines.find((i) => i.id === itemId) ?? null
  const comp = item ? rnData.data?.comps.find((c) => c.rn_item_id === item.id) ?? null : null
  const compFree = comp && !comp.jo_id && comp.status !== 'Delivered' ? comp : null
  // RN wajib untuk semua jenis JO, kecuali JO Internal (0088) dan JO.H (0146): tanpa RN, customer dipilih dari Master Customer
  const rnRequired = f.jo_type !== 'INT' && !isH
  const [cust, setCust] = useState<Customer | null>(null)
  const pickCustomer = !rnRequired && !rnId
  const customerName = comp?.customer_name || rn?.supplier || (pickCustomer ? cust?.name : '') || ''

  // dari halaman US Component: ?us=<id> → RN & item komponen terpilih otomatis
  useEffect(() => {
    const us = sp.get('us'); if (!us) return
    void must<Pick<UsComponent, 'rn_id' | 'rn_item_id' | 'jo_id'>>(sb().from('us_components').select('rn_id, rn_item_id, jo_id').eq('id', us).single())
      .then((c) => { if (c.jo_id) return setErr('Komponen ini sudah memiliki JO dan tidak dapat di-issue JO lagi.'); setRnId(c.rn_id); setItemId(c.rn_item_id) }, (e: Error) => setErr(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // satu item → langsung terpilih
  const inspected = (i: RnLine) => i.inspection_status === 'Accepted' || i.inspection_status === 'N/A'
  const pnHold = (i: RnLine) => (i.pn_status === 'Pending' ? 'PN menunggu Engineering' : i.pn_status === 'Rejected' ? 'PN ditolak Engineering' : '')   // 0121
  const okItem = (i: RnLine) => inspected(i) && !pnHold(i)
  useEffect(() => { const its = rnData.data?.items.filter((i) => okItem(i) && !hasJo(i)); if (its && its.length === 1 && !itemId) setItemId(its[0].id) }, [rnData.data, itemId])   // eslint-disable-line react-hooks/exhaustive-deps
  // isi otomatis field yang sama dari RN / komponen (tetap dapat diubah)
  useEffect(() => {
    if (!rn) return
    setF((x) => ({ ...x, cust_ro: comp?.customer_wo || rn.your_ref || x.cust_ro }))
    if (!item) return
    setPart({ part_description: comp?.description || item.description, pn: comp?.pn || item.pn, sn: comp?.sn || item.sn })
    setF((x) => ({ ...x, qty_text: `${fmtQty(item.qty)} ${item.uom}`, main_work: x.main_work || comp?.scope || '' }))
    if (comp) setEx((x) => ({ ...x, shop_name: x.shop_name || comp.shop, scope: x.scope || comp.scope,
      mh_plan: x.mh_plan || (comp.mh_plan ? String(comp.mh_plan) : ''), mh_actual: x.mh_actual || (comp.mh_actual ? String(comp.mh_actual) : '') }))
  }, [rn, item, comp])
  // Capability otomatis bila PN & jenis JO diketahui; pilihan manual PPIC tidak ditimpa
  const lastAuto = useRef('')
  useEffect(() => {
    const v = autoCap(f.jo_type, item?.part_numbers)
    setEx((x) => (x.capability === '' || x.capability === lastAuto.current ? { ...x, capability: v } : x)); lastAuto.current = v
  }, [f.jo_type, item])
  const pickRn = (id: string) => { setRnId(id); setItemId(''); setPart({ part_description: '', pn: '', sn: '' }) }

  const submit = () => act.run(async () => {
    setErr(null)
    if (!f.jo_type) return setErr('Pilih jenis JO terlebih dahulu.')
    if (rnRequired && !rnId) return setErr(role === 'ppic_hangar' ? 'JO Hangar wajib merujuk RN saat pesawat/komponen masuk hangar.' : 'JO wajib merujuk RN (RN US saat barang/pesawat customer diterima).')
    if (pickCustomer && !cust) return setErr('JO tanpa RN: pilih customer dari Master Customer.')
    if (rnId && lines.length > 1 && !itemId) return setErr('Pilih item / komponen RN yang dikerjakan JO ini.')
    const held = item ?? (lines.length === 1 ? lines[0] : null)
    if (held && inspected(held) && pnHold(held)) return setErr(`${pnHold(held)} (${held.pn}). Job Order dapat diterbitkan setelah PN terdaftar di Master.`)
    if (item && !okItem(item)) return setErr('Item RN belum lolos inspeksi Store (harus Accepted).')
    if (comp && comp.jo_id) return setErr('Komponen ini sudah memiliki JO. Pilih item lain atau buka JO yang sudah ada.')
    if (isHangar && !isH && !/^[A-Za-z0-9]{3}$/.test(loc.trim())) return setErr('Kode lokasi JO Hangar wajib 3 karakter (mis. CGK).')
    if (isHangar && !isH && !ac.ac_reg.trim()) return setErr('Register pesawat JO Hangar wajib diisi (mis. PK-ABC).')
    if (!f.main_work.trim()) return setErr('Main work wajib diisi.')
    if (words(f.main_work) > MAX_WORDS) return setErr(`Main work maksimal ${MAX_WORDS} kata (saat ini ${words(f.main_work)}).`)
    if (!ex.shop_name.trim()) return setErr('Isian tambahan: Shop wajib diisi.')
    const acv = withDefaults(ac)
    try {
      const id = await rpc<string>('jo_create', { p: { ...f, amendment: orNill(f.amendment), additional_work: orNill(f.additional_work), ecd: f.ecd || null, ...part, shop, location_code: isH ? '' : loc, ac_reg: acv.ac_reg, us_component_id: compFree?.id ?? null, rn_id: rnId || null, customer_id: pickCustomer ? cust?.id ?? null : null } })
      const extraVals = Object.fromEntries(Object.entries({ msn: acv.msn, ac_hours: acv.ac_hours, ...ex }).filter(([, v]) => v.trim() !== ''))
      if (Object.keys(extraVals).length) await rpc('jo_set_extra', { p_id: id, p: extraVals }).catch((e: Error) => toast('error', `JO terbit, tetapi isian tambahan belum tersimpan: ${e.message}`))
      toast('success', 'JO diterbitkan dengan nomor otomatis.'); nav(`/jo/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Terbitkan Job Order (AT-009)" crumbs={[{ label: 'US Component' }, { label: 'Job Order', to: '/jo' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        {!canDo(role, 'jo.create') && <Alert kind="warn">JO diterbitkan oleh PPIC Workshop / PPIC Hangar.</Alert>}
        <Card title="Referensi RN" subtitle="Pilih RN penerimaan barang/pesawat customer. Customer, part, P/N, S/N, qty, dan Customer RO/WO terisi otomatis dari RN. JO Internal dan JO.Civil Caplist Hide boleh tanpa RN.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="RN (Receiving Notice)" required={rnRequired} hint={rns.error ? rns.error.message : rnRequired ? (role === 'ppic_hangar' ? 'Wajib: RN yang dibuat Store saat pesawat/komponen masuk hangar.' : 'Wajib: RN US saat komponen/pesawat customer diterima.') : 'Opsional untuk jenis JO ini.'}>{(id) =>
              <select id={id} className="input" value={rnId} onChange={(e) => pickRn(e.target.value)}><option value="">{rns.loading ? 'Memuat RN…' : rnRequired ? 'Pilih RN…' : 'Tanpa RN'}</option>{rns.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {fmtDate(r.rn_date)} · {r.supplier}</option>)}</select>}</Field>
            {rnId && <Field label="Item / komponen RN" required={lines.length > 1} hint="Item yang sudah memiliki JO tidak ditampilkan.">{(id) =>
              <select id={id} className="input" value={itemId} onChange={(e) => setItemId(e.target.value)} disabled={!rnData.data}><option value="">{rnData.loading ? 'Memuat item…' : 'Pilih item…'}</option>
                {lines.map((i) => <option key={i.id} value={i.id} disabled={!okItem(i)}>{i.line_no}. {i.pn} · {i.description}{i.sn ? ` · SN ${i.sn}` : ''}{!inspected(i) ? ` (inspeksi: ${i.inspection_status})` : pnHold(i) ? ` (${pnHold(i)})` : ''}</option>)}</select>}</Field>}
          </div>
          {rn && <div className="mt-4 grid gap-x-6 gap-y-2 rounded-xl bg-ink-50 p-3 text-[13px] sm:grid-cols-4">
            <div><p className="text-[11px] uppercase text-ink-500">Customer</p><p className="font-medium">{customerName || '-'}</p></div>
            <div><p className="text-[11px] uppercase text-ink-500">Tanggal RN</p><p>{fmtDate(rn.rn_date)}</p></div>
            <div><p className="text-[11px] uppercase text-ink-500">Your Ref (WO customer)</p><p>{rn.your_ref || '-'}</p></div>
            <div><p className="text-[11px] uppercase text-ink-500">Komponen</p><p>{comp ? comp.status : item ? 'Tidak tercatat' : '-'}</p></div>
          </div>}
          {rnData.data && rnData.data.items.length > 0 && !rnData.data.items.some(inspected) && <div className="mt-3"><Alert kind="warn" title="RN belum lolos inspeksi">JO dapat diterbitkan setelah Store / Material Inspector meng-Accept item RN ini.</Alert></div>}
          {lines.some((i) => inspected(i) && pnHold(i)) && <div className="mt-3"><Alert kind="warn" title="Komponen ditahan">{`Job Order dapat diterbitkan setelah PN terdaftar di Master: ${lines.filter((i) => inspected(i) && pnHold(i)).map((i) => `${i.pn} (${pnHold(i)})`).join(', ')}.`}</Alert></div>}
        </Card>
        <Card title="Data JO" subtitle={compFree ? 'Part, P/N, dan S/N mengikuti komponen pada RN.' : undefined}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Jalur JO" hint="Hanya di sistem, tidak tercetak.">{(id) => <select id={id} className="input" value={shop} onChange={(e) => { setShop(e.target.value as 'Workshop' | 'Hangar'); setF({ ...f, jo_type: '' }) }}><option value="Workshop">Workshop</option><option value="Hangar">Hangar</option></select>}</Field>
            <Field label="1. Jenis JO" required hint={isH ? 'Nomor otomatis: JO.H0001/DD/MM/YY' : isHangar ? 'Nomor otomatis: JO-HR.0001/<LOKASI>/<REG>/MM/YY' : 'Nomor otomatis per jenis: JO.0001 · JO.M0001 · JO.N0001 · JO.I0001 /DD/MM/YY'}>{(id) => <select id={id} className="input" value={f.jo_type} onChange={(e) => setF({ ...f, jo_type: e.target.value as JoType })}><option value="">Pilih jenis…</option>{types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select>}</Field>
            <Field label="Date">{(id) => <input id={id} type="date" className="input" value={f.jo_date} onChange={(e) => setF({ ...f, jo_date: e.target.value })} />}</Field>
            <Field label="2. ECD" hint="Opsional; dapat diubah kemudian di halaman JO.">{(id) => <input id={id} type="date" className="input" value={f.ecd} onChange={(e) => setF({ ...f, ecd: e.target.value })} />}</Field>
            {isHangar && !isH && <Field label="Kode lokasi" required hint="3 karakter, diisi manual, mis. CGK / HLP.">{(id) => <input id={id} className="input font-mono" maxLength={3} value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="CGK" />}</Field>}
            {pickCustomer
              ? <Field label="3. Customer" required hint="JO tanpa RN: pilih dari Master Customer.">{(id) => <CustomerPicker id={id} value={cust?.id ?? null} label={cust?.name} onChange={setCust} />}</Field>
              : <Field label="3. Customer">{(id) => <input id={id} className="input" readOnly value={customerName} placeholder="Dari RN / Master Customer" />}</Field>}
            <Field label="Part / pesawat" className="sm:col-span-2">{(id) => <input id={id} className="input" value={part.part_description} disabled={!!compFree} onChange={(e) => setPart({ ...part, part_description: e.target.value })} placeholder="mis. Brake Assy / CN-235" />}</Field>
            <Field label="P/N">{(id) => <input id={id} className="input font-mono" value={part.pn} disabled={!!compFree} onChange={(e) => setPart({ ...part, pn: e.target.value })} />}</Field>
            <Field label="4. S/N / Reg.">{(id) => <input id={id} className="input font-mono" value={part.sn} disabled={!!compFree} onChange={(e) => setPart({ ...part, sn: e.target.value })} />}</Field>
            <Field label="Qty">{(id) => <input id={id} className="input" value={f.qty_text} onChange={(e) => setF({ ...f, qty_text: e.target.value })} placeholder="1 EA" />}</Field>
            <Field label="Customer RO/WO">{(id) => <input id={id} className="input" value={f.cust_ro} onChange={(e) => setF({ ...f, cust_ro: e.target.value })} />}</Field>
            <Field label="Amendment">{(id) => <input id={id} className="input" value={f.amendment} onChange={(e) => setF({ ...f, amendment: e.target.value })} placeholder="NILL" />}</Field>
            <Field label="A/C Reg." required={isHangar && !isH} hint={isHangar && !isH ? 'Sipil mis. PK-ABC; militer mis. HR3604360.' : 'Bila kosong terisi UNK.'}>{(id) => <input id={id} className="input font-mono" value={ac.ac_reg} onChange={(e) => setAc({ ...ac, ac_reg: e.target.value })} placeholder="mis. PK-ABC" />}</Field>
            <Field label="MSN" hint="Bila kosong terisi NILL.">{(id) => <input id={id} className="input font-mono" value={ac.msn} onChange={(e) => setAc({ ...ac, msn: e.target.value })} />}</Field>
            <Field label="A/C Hours" hint="Bila kosong terisi UNK.">{(id) => <input id={id} className="input" value={ac.ac_hours} onChange={(e) => setAc({ ...ac, ac_hours: e.target.value })} placeholder="mis. 1500 FH" />}</Field>
            <Field label="Main work" required className="sm:col-span-2 lg:col-span-4" hint={`${words(f.main_work)} / ${MAX_WORDS} kata`} error={words(f.main_work) > MAX_WORDS ? `Maksimal ${MAX_WORDS} kata.` : undefined}>{(id) => <textarea id={id} className="input min-h-28" value={f.main_work} onChange={(e) => setF({ ...f, main_work: limitWords(e.target.value) })} placeholder="mis. Repair / Overhaul / Inspection" />}</Field>
            <Field label="Additional request" className="sm:col-span-2 lg:col-span-4">{(id) => <input id={id} className="input" value={f.additional_work} onChange={(e) => setF({ ...f, additional_work: e.target.value })} placeholder="NILL" />}</Field>
          </div>
        </Card>
        <Card title="Isian tambahan" subtitle="Shop wajib diisi, isian lainnya opsional. Tidak tercetak pada form AT-009. Terisi dari data komponen bila ada; dapat dilengkapi kemudian di halaman JO." actions={<JoOptionsButton options={options} />}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{extra.map((x) => <Field key={x.key} label={x.label} required={x.required} hint={x.hint} className={x.type === 'textarea' ? 'sm:col-span-2 lg:col-span-4' : undefined}>{(id) =>
            x.type === 'select' ? <select id={id} className="input" value={ex[x.key]} onChange={(e) => setEx({ ...ex, [x.key]: e.target.value })}><option value="">—</option>{x.options!.map((o) => <option key={o}>{o}</option>)}</select>
            : x.type === 'combo' ? <ComboInput id={id} value={ex[x.key]} onChange={(v) => setEx({ ...ex, [x.key]: v })} options={x.options ?? []} label={`Pilih ${x.label}`} />
            : x.type === 'textarea' ? <textarea id={id} className="input min-h-16" value={ex[x.key]} onChange={(e) => setEx({ ...ex, [x.key]: e.target.value })} />
            : <input id={id} type={x.type === 'number' ? 'number' : 'text'} min={0} step="any" className="input" value={ex[x.key]} onChange={(e) => setEx({ ...ex, [x.key]: e.target.value })} />}</Field>)}</div>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} disabled={!canDo(role, 'jo.create')} onClick={() => void submit()}>Terbitkan JO</Button></div>
      </PageBody>
    </>
  )
}

function JoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role, pages } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const j = await must<JobOrder>(sb().from('job_orders').select('*').eq('id', id).single())
    const rn = j.rn_id ? await must<Pick<ReceivingNotice, 'id' | 'no'>>(sb().from('receiving_notices').select('id, no').eq('id', j.rn_id).single()).catch(() => null) : null
    return { j, rn }
  }, [id, role])
  const options = useJoOptions()
  const [close, setClose] = useState(false); const [doneDate, setDoneDate] = useState(today())
  const [ecdOpen, setEcdOpen] = useState(false); const [ecd, setEcd] = useState('')
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('JO tidak ditemukan.')} retry={reload} /></PageBody>
  const { j, rn } = data
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Job Order {j.jo_no}<StatusBadge value={j.status} /></span>} crumbs={[{ label: 'US Component' }, { label: 'Job Order', to: '/jo' }, { label: j.jo_no }]} subtitle={`${j.customer_name} · ${j.part_description}`}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/jo')}>Daftar</Button><PrintButton kind="jo" id={j.id} />
          <CorrectionButton doc="jo" id={j.id} ownerId={j.created_by} title={`JO ${j.jo_no}`} onSaved={reload} values={j as unknown as Record<string, unknown>}
            fields={[{ key: 'cust_ro', label: 'Cust. RO' }, { key: 'amendment', label: 'Amendment' }, { key: 'part_description', label: 'Part Description' }, { key: 'pn', label: 'P/N' }, { key: 'sn', label: 'S/N' },
              { key: 'qty_text', label: 'Qty' }, { key: 'location_code', label: 'Location code' }, { key: 'main_work', label: 'Main Work', type: 'textarea', required: true }, { key: 'additional_work', label: 'Additional Work', type: 'textarea' }]} />
          {canCreateMt(role, pages) && j.status === 'Open' && <Button v="secondary" onClick={() => nav('/mt/new')}>Buat MT</Button>}
          {canDo(role, 'jo.create') && j.status === 'Open' && <Button v="ghost" icon={CalendarClock} onClick={() => { setEcd(j.ecd ?? ''); setEcdOpen(true) }}>Ubah ECD</Button>}
          {canDo(role, 'jo.create') && j.status === 'Open' && <Button v="ghost" icon={Lock} onClick={() => { setDoneDate(today()); setClose(true) }}>Tutup JO</Button>}</>} />
      <PageBody>
        <Card title="AT-009">
          <KVGrid>
            <KV k="1. JO No." v={j.jo_no} mono /><KV k="Jenis JO" v={joTypeLabel(j.jo_type)} /><KV k="2. ECD" v={fmtDate(j.ecd)} /><KV k="3. Customer" v={j.customer_name} /><KV k="4. S/N" v={j.sn} /><KV k="Qty" v={j.qty_text} />
            <KV k="Customer RO/WO" v={j.cust_ro} /><KV k="Amendment" v={orNill(j.amendment)} /><KV k="Part" v={j.part_description} /><KV k="P/N" v={j.pn} mono />
            <KV k="Main work" v={j.main_work} /><KV k="Additional request" v={orNill(j.additional_work)} /><KV k="Date" v={fmtDate(j.jo_date)} />
            <KV k="Jalur" v={j.shop} />{j.wo && <KV k="W.O (data lama)" v={j.wo} />}{j.manual_ref && <KV k="Manual (data lama)" v={j.manual_ref} />}{j.location_code && <KV k="Kode lokasi" v={j.location_code} mono />}
            <KV k="RN" v={rn ? (canRead(role, 'rn') ? <Link className="font-mono text-brand-600 hover:underline" to={`/receiving/${rn.id}`}>{rn.no}</Link> : <span className="font-mono">{rn.no}</span>) : '-'} />
            {j.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${j.us_component_id}`}>Lihat komponen</Link>} />}
          </KVGrid>
        </Card>
        <ExtraFieldsPanel subtitle="A/C Reg., MSN, dan A/C Hours tercetak pada form AT-009; isian lainnya tidak tercetak. Dapat dilengkapi kapan saja; perubahan tercatat di audit trail." canEdit={canDo(role, 'jo.create')} onSaved={reload} values={{ ...j, ac_reg: j.ac_reg && orUnk(j.ac_reg), ac_hours: j.ac_hours && orUnk(j.ac_hours) }} save={(v) => ({ fn: 'jo_set_extra', args: { p_id: j.id, p: withDefaults(v) } })}
          fields={[{ key: 'ac_reg', label: 'A/C Reg.' }, { key: 'msn', label: 'MSN' }, { key: 'ac_hours', label: 'A/C Hours' }, ...joExtra(options.labels)]} actions={<JoOptionsButton options={options} />} />
        {j.shop === 'Hangar' && <HangarMaterial jo={j} />}
        <ProductionProgress id={j.id} />
        <MaterialUsage joId={j.id} />
        <RelatedPdr by="jo" id={j.id} />
        <AttachmentsPanel docType="jo" docId={j.id} canUpload={canDo(role, 'jo.create')} />
        <AuditTrail docType="jo" docId={j.id} />
      </PageBody>
      <ConfirmDialog open={close} title="Tutup Job Order" busy={act.busy} note={{ label: 'Catatan' }} onClose={() => setClose(false)}
        onConfirm={(note) => void act.run(async () => { try { await rpc('jo_close', { p_id: j.id, p_note: note, p_date: doneDate || null }); toast('success', 'JO ditutup.'); setClose(false); reload() } catch (e) { toast('error', (e as Error).message) } })}>
        <p>JO tidak dapat ditutup bila masih ada MT aktif atau komponen yang belum selesai.</p>
        <div className="mt-3"><Field label="Tanggal selesai aktual" hint="Disimpan sebagai ECD (tanggal close aktual).">{(fid) => <input id={fid} type="date" className="input" value={doneDate} onChange={(e) => setDoneDate(e.target.value)} />}</Field></div>
      </ConfirmDialog>
      <ConfirmDialog open={ecdOpen} title="Ubah ECD" busy={act.busy} onClose={() => setEcdOpen(false)}
        onConfirm={() => void act.run(async () => { try { await rpc('jo_set_ecd', { p_id: j.id, p_ecd: ecd || null }); toast('success', 'ECD diperbarui.'); setEcdOpen(false); reload() } catch (e) { toast('error', (e as Error).message) } })}>
        <Field label="ECD" hint="Kosongkan bila belum ditentukan.">{(fid) => <input id={fid} type="date" className="input" value={ecd} onChange={(e) => setEcd(e.target.value)} />}</Field>
      </ConfirmDialog>
    </>
  )
}

export default function JobOrders() {
  return <Routes><Route index element={<JoList />} /><Route path="new" element={<JoForm />} /><Route path=":id" element={<JoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
