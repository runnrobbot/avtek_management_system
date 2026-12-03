import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Download, PackageCheck, Plus, Send, Trash2, Wrench } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { listAll, must, rpc } from '@/services/db'
import { downloadExcelCsv, toTsv, type CsvColumn } from '@/lib/csv'
import { EximPanel } from '@/components/EximPanel'
import { ExtraFieldsPanel, quotationNo } from '@/components/ExtraFieldsPanel'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { roTotals, searchTerm, vendorLines } from '@/lib/rules'
import type { PartNumber, RepairOrder, RoItem, UsComponent, Vendor } from '@/lib/types'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { CurrencyPanel, PrintCurrencyFields, currencyPayload, type CurrencyState } from '@/components/PrintCurrencyFields'
import { AttachmentsPanel, AuditTrail, DocNo, PnPicker, VendorPicker } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'

// Teks Bill To / Ship To diambil dari workbook FORM REPIR ORDER (AT-TBA) sebagai nilai awal yang dapat disunting.
const BILL = 'PT Avtek Transutama\nJl. Kemukus No 32 Blok A18\nJakarta 11110\nPhone : +6221 6900088\nAttn :  Accounting Dept.'
const SHIP = 'PT Avtek Transutama\nPergudangan Bizhub, Blok GJ3-5-6\nJl Raya Serpong, Gunung Sindur\nBogor, Jawa Barat, Indonesia - 16340\nPhone : +6221 75675007'

interface RekapRo {
  ro_id: string; ro_date: string; ro_no: string; vendor_name: string; line_no: number; description: string; pn: string; sn: string; qty: number; uom: string; scope: string; ro_status: string
  exp_shipper: string; exp_awb: string; exp_ship_date: string | null; imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  rn_date: string | null; rn_no: string | null; rn_qty: number | null; rn_uom: string | null; received_by_name: string | null; inspection_status: string | null
}
// Urutan kolom mengikuti sheet "REKAP RO" pada workbook US COMP-REKAP PO DAN RO.
const REKAP_RO: CsvColumn<RekapRo>[] = [
  { header: 'Date', value: (r) => r.ro_date }, { header: 'Repair Order', value: (r) => r.ro_no }, { header: 'Vendor', value: (r) => r.vendor_name },
  { header: 'Description', value: (r) => r.description }, { header: 'Part Number', value: (r) => r.pn }, { header: 'Serial Number', value: (r) => r.sn },
  { header: 'Qty', value: (r) => r.qty }, { header: 'UOM', value: (r) => r.uom }, { header: 'Scope', value: (r) => r.scope },
  { header: 'Shipper (Export)', value: (r) => r.exp_shipper }, { header: 'AWB (Export)', value: (r) => r.exp_awb }, { header: 'Date Shipment (Export)', value: (r) => r.exp_ship_date },
  { header: 'Shipper (Import)', value: (r) => r.imp_shipper }, { header: 'AWB (Import)', value: (r) => r.imp_awb }, { header: 'Date Shipment (Import)', value: (r) => r.imp_ship_date },
  { header: 'Catatan Exim', value: (r) => r.exim_note }, { header: 'Date Received (RN)', value: (r) => r.rn_date }, { header: 'Number Receiving Notice', value: (r) => r.rn_no },
  { header: 'Qty Received', value: (r) => r.rn_qty }, { header: 'UoM Received', value: (r) => r.rn_uom }, { header: 'Received By', value: (r) => r.received_by_name },
  { header: 'Inspection', value: (r) => r.inspection_status }, { header: 'Status RO', value: (r) => r.ro_status },
]

function RoList() {
  const nav = useNavigate(); const { role } = useAuth(); const [status, setStatus] = useState(''); const toast = useToast(); const exp = useAction()
  const t = useServerTable<RepairOrder>({ table: 'repair_orders', searchCols: ['no', 'vendor_name', 'reference', 'eo_no', 'scope', 'exp_awb', 'imp_awb', 'exim_note'], eq: { status }, defaultSort: { col: 'created_at', asc: false } })
  const exportRekap = () => exp.run(async () => {
    try {
      const rows = await listAll<RekapRo>({ table: 'v_rekap_ro', search: t.search, searchCols: ['ro_no', 'vendor_name', 'scope', 'exp_awb', 'imp_awb', 'exim_note', 'pn', 'sn'],
        eq: { ro_status: status }, order: { col: 'ro_date', asc: true } })
      if (!rows.length) return toast('warning', 'Tidak ada data RO untuk diekspor.')
      rows.sort((a, b) => a.ro_date.localeCompare(b.ro_date) || a.ro_no.localeCompare(b.ro_no) || a.line_no - b.line_no || (a.rn_no ?? '').localeCompare(b.rn_no ?? ''))
      downloadExcelCsv(`Rekap RO ${new Date().toISOString().slice(0, 10)}.csv`, toTsv(rows, REKAP_RO))
      toast('success', `Rekap RO diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) }
  })
  const cols: Column<RepairOrder>[] = [
    { key: 'no', header: 'RO No', sortKey: 'no', mobile: 'title', cell: (r) => <DocNo>{r.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'ro_date', cell: (r) => fmtDate(r.ro_date) },
    { key: 'vendor', header: 'Vendor', cell: (r) => r.vendor_name },
    { key: 'scope', header: 'Scope', cell: (r) => r.scope || '-' },
    { key: 'us', header: 'US Component', cell: (r) => r.us_component_id ? <Badge tone="blue">Terhubung</Badge> : '-' },
    { key: 'awb', header: 'AWB Exp / Imp', cell: (r) => <span className="font-mono text-[12px]">{r.exp_awb || '-'} / {r.imp_awb || '-'}</span> },
    { key: 'st', header: 'Status', cell: (r) => <Badge>{r.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Repair Order (AT-107)" crumbs={[{ label: 'Inventory' }, { label: 'Repair Order' }]} subtitle="Sub-kontrak perbaikan ke vendor (barang customer atau milik AVTEK). Penerimaan kembali tidak menambah stok."
        actions={<><Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportRekap()}>Ekspor rekap</Button>
          {canDo(role, 'ro.create') && <Button icon={Plus} onClick={() => nav('/purchasing/ro/new')}>Buat RO</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="RO No, vendor, scope, AWB, catatan Exim" /><FilterSelect label="Status" value={status} onChange={setStatus} options={['Issued', 'Partially Received', 'Received', 'Cancelled']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => nav(`/purchasing/ro/${r.id}`)} empty={<EmptyState icon={Wrench} title="Belum ada Repair Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

interface Line { part_number_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string; unit_price: number }
const blankLine = (): Line => ({ part_number_id: null, pn: '', description: '', sn: '', qty: 1, uom: 'EA', remarks: '', unit_price: 0 })
const fromMaster = (p: PartNumber | null): Partial<Line> => p ? { part_number_id: p.id, pn: p.pn, description: p.description, uom: p.uom } : { part_number_id: null, pn: '', description: '', uom: 'EA' }
function RoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [comp, setComp] = useState<UsComponent | null>(null)
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [h, setH] = useState({ vendor_name: '', vendor_lines: '', bill_lines: BILL, ship_lines: SHIP, reference: '', eo_no: '', buyer: '', ship_via: '', method: '', terms: '', fob: '', scope: '', comments: '', discount: 0, vat_rate: 0 })
  const [lines, setLines] = useState<Line[]>([blankLine()]); const [err, setErr] = useState<string | null>(null)
  const [cur, setCur] = useState('IDR'); const [cv, setCv] = useState<CurrencyState>({ print_currency: '', fx_rate: 0 })
  const pickComp = (c: UsComponent | null) => {
    setComp(c); if (!c) return
    setLines([{ ...blankLine(), sn: c.sn, remarks: c.scope }])
    // PN komponen dicocokkan ke Master Part Number; bila belum terdaftar, user memilih dari master secara manual.
    void must<PartNumber[]>(sb().from('part_numbers').select('*').eq('pn', c.pn).eq('active', true).limit(1)).then((r) => { if (r[0]) setLines((x) => x.map((l, k) => (k === 0 && !l.part_number_id ? { ...l, ...fromMaster(r[0]) } : l))) })
  }
  useEffect(() => { const id = sp.get('us'); if (id) void must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single()).then(pickComp, (e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const cache = useRef(new Map<string, UsComponent>()).current
  const searchComp = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('us_components').select('*').in('status', ['At Store', 'At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage']).order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`pn.ilike.*${s}*,sn.ilike.*${s}*,description.ilike.*${s}*,customer_name.ilike.*${s}*`)
    const rows = await must<UsComponent[]>(r); rows.forEach((c) => cache.set(c.id, c))
    return rows.map((c) => ({ value: c.id, label: `${c.description} · SN ${c.sn || '-'}`, sub: `${c.pn} · ${c.customer_name} · ${c.status}` }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const tot = roTotals(lines, h.vat_rate, h.discount)
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const split = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.vendor_name.trim()) return setErr('Vendor wajib diisi.')
    const bad = lines.findIndex((l) => !l.part_number_id || !(l.qty > 0) || l.unit_price < 0)
    if (bad >= 0) return setErr(`Baris ${bad + 1}: PN, Description, Qty > 0, harga ≥ 0 wajib.`)
    if (cv.print_currency && cv.print_currency !== cur && !(cv.fx_rate > 0)) return setErr('Kurs (Rp per 1 USD) wajib diisi untuk mencetak dalam mata uang lain.')
    try {
      const id = await rpc<string>('ro_create', { p: { ...h, vendor_id: vendor?.id ?? null, vendor_lines: split(h.vendor_lines), bill_lines: split(h.bill_lines), ship_lines: split(h.ship_lines), comments: split(h.comments), us_component_id: comp?.id ?? null }, p_items: lines })
      const cp = currencyPayload(cv, cur); if (cur !== 'IDR' || cp.print_currency) await rpc('doc_set_currency', { p_doc: 'ro', p_id: id, p: { currency: cur, ...cp } })
      toast('success', 'Repair Order diterbitkan.'); nav(`/purchasing/ro/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  const txt = (k: keyof typeof h, label: string, cls = '') => <Field label={label} className={cls}>{(id) => <input id={id} className="input" value={h[k] as string} onChange={(e) => setH({ ...h, [k]: e.target.value })} />}</Field>
  const area = (k: keyof typeof h, label: string) => <Field label={label}>{(id) => <textarea id={id} className="input min-h-24 text-[12.5px]" value={h[k] as string} onChange={(e) => setH({ ...h, [k]: e.target.value })} />}</Field>
  return (
    <>
      <PageHeader title="Buat Repair Order" crumbs={[{ label: 'Inventory' }, { label: 'Repair Order', to: '/purchasing/ro' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="US Component (opsional)" subtitle="Bila diisi, status komponen menjadi At Vendor sampai RO diterima kembali melalui Receiving Notice.">
          <div className="max-w-xl"><AsyncCombobox value={comp?.id ?? null} label={comp ? `${comp.description} · SN ${comp.sn}` : undefined} search={searchComp} onChange={(o) => pickComp(o ? cache.get(o.value) ?? null : null)} placeholder="Cari komponen (PN/SN/customer)…" /></div>
        </Card>
        <Card title="Header">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Master Vendor" className="sm:col-span-2 lg:col-span-4" hint="Cari dari Master Vendor; nama dan alamat terisi otomatis. Bila belum ada, ketik namanya lalu pilih “Tambah vendor baru”.">{(id) => <VendorPicker id={id} allowCreate value={vendor?.id ?? null} label={vendor?.name} onChange={(v) => { setVendor(v); if (v) setH((x) => ({ ...x, vendor_name: v.name, vendor_lines: vendorLines(v).join('\n') })) }} />}</Field>
            {txt('vendor_name', 'Vendor *', 'sm:col-span-2')}{txt('reference', 'Reference')}{txt('eo_no', 'No. EO (Engineering Order)')}
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">{area('vendor_lines', 'Vendor (alamat)')}{area('bill_lines', 'Bill To')}{area('ship_lines', 'Ship To')}</div>
            {txt('buyer', 'Buyer')}{txt('ship_via', 'Ship Via')}{txt('method', 'Shipping Method')}{txt('terms', 'Terms')}{txt('fob', 'FOB')}{txt('scope', 'Scope', 'sm:col-span-2')}
            <Field label="Currency">{(id) => <select id={id} className="input" value={cur} onChange={(e) => { setCur(e.target.value); setCv({ ...cv, print_currency: '' }) }}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="repair_orders" currency={cur} value={cv} onChange={setCv} total={tot.grand} className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3" />
            <Field label="PPN (%)">{(id) => <input id={id} type="number" min={0} max={100} step="0.01" className="input" value={h.vat_rate} onChange={(e) => setH({ ...h, vat_rate: Number(e.target.value) })} />}</Field>
            <Field label="Discount" hint="Mengurangi total sebelum PPN.">{(id) => <MoneyInput id={id} value={h.discount} onChange={(n) => setH({ ...h, discount: n })} />}</Field>
            <div className="sm:col-span-2 lg:col-span-3">{area('comments', 'Comments (satu per baris, dicetak)')}</div>
          </div>
        </Card>
        <Card title="Item" actions={<Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blankLine()])}>Tambah</Button>}>
          <div className="space-y-2">{lines.map((l, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <Field label="Part Number" required hint="Dari Master Part Number" className="sm:col-span-3 lg:col-span-3">{(id) => <PnPicker id={id} value={l.part_number_id} label={l.pn || undefined} invalid={!!err && !l.part_number_id} onChange={(p) => setL(i, fromMaster(p))} />}</Field>
              <Field label="Description" className="sm:col-span-3 lg:col-span-2">{(id) => <input id={id} className="input" value={l.description} disabled readOnly />}</Field>
              <Field label="Serial Number" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
              <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} type="number" min={0} step="any" className="input" value={l.qty} onChange={(e) => setL(i, { qty: Number(e.target.value) })} />}</Field>
              <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input uppercase" value={l.uom} disabled readOnly />}</Field>
              <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <MoneyInput id={id} value={l.unit_price} onChange={(n) => setL(i, { unit_price: n })} />}</Field>
              <div className="flex justify-end lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
              <Field label="Remaks" className="sm:col-span-6 lg:col-span-12">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
            </div>))}</div>
          <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, cur)}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Discount</dt><dd className="tabular">{fmtMoney(tot.discount, cur)}</dd></div>
            <div className="flex justify-between"><dt>PPN ({h.vat_rate}%)</dt><dd className="tabular">{fmtMoney(tot.ppn, cur)}</dd></div>
            <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{fmtMoney(tot.grand, cur)}</dd></div>
          </dl>
        </Card>
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Terbitkan RO</Button></div>
      </PageBody>
    </>
  )
}

function RoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const r = await must<RepairOrder>(sb().from('repair_orders').select('*').eq('id', id).single())
    const items = await must<RoItem[]>(sb().from('ro_items').select('*').eq('ro_id', id).order('line_no'))
    const comp = r.us_component_id ? await must<UsComponent>(sb().from('us_components').select('*').eq('id', r.us_component_id).single()) : null
    const dos = canRead(role, 'do') ? await must<{ id: string; no: string; do_date: string }[]>(sb().from('delivery_orders').select('id, no, do_date').eq('ro_id', id).order('created_at')) : null
    const rqNo = await quotationNo('RQ', r.rq_id)
    return { r, items, comp, dos, rqNo }
  }, [id, role])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('RO tidak ditemukan.')} retry={reload} /></PageBody>
  const { r, items, comp, dos, rqNo } = data
  const tot = roTotals(items, r.vat_rate, r.discount)
  const cols: Column<RoItem>[] = [
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span><span className="block text-xs text-ink-500">{i.description}</span></> },
    { key: 'sn', header: 'Serial Number', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty/UOM', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'rem', header: 'Remaks', cell: (i) => i.remarks || '-' },
    { key: 'price', header: 'Unit price', align: 'right', cell: (i) => fmtMoney(i.unit_price, r.currency || 'IDR') },
    { key: 'rcv', header: 'Diterima', align: 'right', cell: (i) => fmtQty(i.qty_received) },
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Repair Order {r.no}<StatusBadge value={r.status} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Repair Order', to: '/purchasing/ro' }, { label: r.no }]} subtitle={r.vendor_name}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/ro')}>Daftar</Button><PrintButton kind="ro" id={r.id} />
          {canDo(role, 'rn.create') && (r.status === 'Issued' || r.status === 'Partially Received') && <Button icon={PackageCheck} onClick={() => nav(`/receiving/new?source=RO&ro=${r.id}`)}>Terima kembali (RN)</Button>}</>} />
      <PageBody>
        <Card title="Header">
          <KVGrid><KV k="Date" v={fmtDate(r.ro_date)} /><KV k="Reference" v={r.reference} /><KV k="No. EO" v={r.eo_no || '-'} mono /><KV k="Scope" v={r.scope} /><KV k="Buyer" v={r.buyer} /><KV k="Ship via / method" v={`${r.ship_via || '-'} / ${r.method || '-'}`} /><KV k="Terms / FOB" v={`${r.terms || '-'} / ${r.fob || '-'}`} />
            <KV k="US Component" v={comp ? <Link className="text-brand-600 hover:underline" to={`/us/${comp.id}`}>{comp.description} · SN {comp.sn}</Link> : '-'} /></KVGrid>
          {r.comments.length > 0 && <p className="mt-3 whitespace-pre-line rounded-lg bg-ink-50 p-3 text-[12.5px]">{r.comments.join('\n')}</p>}
        </Card>
        <Card title="Item" pad={false}>
          <DataTable columns={cols} rows={items} />
          <dl className="ml-auto w-full max-w-xs space-y-1 px-4 py-3 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd>{fmtMoney(tot.sub, r.currency || 'IDR')}</dd></div><div className="flex justify-between text-ink-500"><dt>Discount</dt><dd>{fmtMoney(tot.discount, r.currency || 'IDR')}</dd></div>
            <div className="flex justify-between"><dt>PPN ({r.vat_rate}%)</dt><dd>{fmtMoney(tot.ppn, r.currency || 'IDR')}</dd></div><div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd>{fmtMoney(tot.grand, r.currency || 'IDR')}</dd></div>
          </dl>
        </Card>
        <CurrencyPanel doc="ro" id={r.id} currency={r.currency || 'IDR'} printCur={r.print_currency} rate={r.fx_rate} total={tot.grand} canEdit={canDo(role, 'ro.create') && r.status !== 'Cancelled'} editCurrency onSaved={reload} />
        {dos && <Card title="DO ke vendor" pad={false}>{dos.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada DO yang merujuk RO ini.</p>
          : <ul className="divide-y divide-ink-100">{dos.map((d) => <li key={d.id}><Link to={`/delivery/${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-mono text-[13px] font-semibold">{d.no}</span><span className="ml-auto text-xs text-ink-500">{fmtDate(d.do_date)}</span></Link></li>)}</ul>}</Card>}
        <EximPanel doc="ro" id={r.id} data={r} onSaved={reload} />
        <ExtraFieldsPanel canEdit={canDo(role, 'ro.create')} onSaved={reload} values={r} currency={r.currency || 'IDR'} save={(v) => ({ fn: 'po_ro_set_extra', args: { p_doc: 'ro', p_id: r.id, p: v } })} fields={[
          { key: 'rq_id', label: 'RQ No.', type: 'quotation', qtype: 'RQ', qlabel: rqNo, hint: 'Agar dari RQ terlihat RO apa saja yang sudah direpair.' },
          { key: 'pib_cn', label: 'PIB / CN' }, { key: 'ph_storage_cost', label: 'Biaya PH & Storage', type: 'money' },
        ]} />
        <AttachmentsPanel docType="ro" docId={r.id} canUpload={canDo(role, 'ro.create')} />
        <AuditTrail docType="ro" docId={r.id} />
      </PageBody>
    </>
  )
}

export default function RepairOrders() {
  return <Routes><Route index element={<RoList />} /><Route path="new" element={<RoForm />} /><Route path=":id" element={<RoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
