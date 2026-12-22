import { useEffect, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Download, PackageCheck, Plus, Send, Trash2, Wrench } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { listAll, must, rpc } from '@/services/db'
import { downloadExcelCsv, toTsv, type CsvColumn } from '@/lib/csv'
import { EximPanel } from '@/components/EximPanel'
import { CostPanel } from '@/components/CostPanel'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { ExtraFieldsPanel, quotationNo } from '@/components/ExtraFieldsPanel'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { poDiscOf, roTotals, vendorLines } from '@/lib/rules'
import { DiscInput } from '@/components/PoCostFields'
import type { MaterialTicket, MtItem, RepairOrder, RoItem, UsComponent, Vendor } from '@/lib/types'
import { StatusPage } from '@/components/ui/StatusPage'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { CurrencyPanel, PrintCurrencyFields, currencyError, currencyPayload, emptyCurrency, type CurrencyState } from '@/components/PrintCurrencyFields'
import { AttachmentsPanel, AuditTrail, DocNo, VendorPicker } from '@/components/shared'
import { PrintButton } from '@/print/PrintPreview'
import { UomInput } from '@/components/Uom'
import { CURRENCIES } from '@/lib/currency'
import { NumberInput } from '@/components/ui/NumberInput'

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
    { key: 'mt', header: 'MT / US Component', cell: (r) => r.mt_id || r.us_component_id ? <span className="flex gap-1">{r.mt_id && <Badge tone="brand">MT</Badge>}{r.us_component_id && <Badge tone="blue">US</Badge>}</span> : '-' },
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
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="RO No, vendor, AWB, catatan Exim" /><FilterSelect label="Status" value={status} onChange={setStatus} options={['Issued', 'Partially Received', 'Received', 'Cancelled']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => nav(`/purchasing/ro/${r.id}`)} empty={<EmptyState icon={Wrench} title="Belum ada Repair Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}

/** Baris RO dari item MT jenis RO. Qty dibatasi sisa MT yang belum dibuatkan RO. */
interface Line { key: string; mt: Pick<MaterialTicket, 'id' | 'no'>; item: MtItem; sn: string; qty: number; remarks: string; unit_price: number; use: boolean; /** UOM RO (otomatis dari MT, dapat diganti). */ uom: string; /** rincian paket: harga 0, ikut item di atasnya (0100) */ detail?: boolean }
type PendingRoMt = Pick<MaterialTicket, 'id' | 'no' | 'mt_date' | 'requested_by_name' | 'header_customer' | 'header_pn' | 'header_sn' | 'header_description'> & { mt_items: MtItem[] }
const roRest = (i: Pick<MtItem, 'qty_request' | 'qty_ordered'>) => Math.max(0, i.qty_request - i.qty_ordered)
function RoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [vendor, setVendor] = useState<Vendor | null>(null)
  const [h, setH] = useState({ vendor_name: '', vendor_lines: '', bill_lines: BILL, ship_lines: SHIP, reference: '', eo_no: '', buyer: '', ship_via: '', method: '', terms: '', fob: '', scope: '', comments: '', item_note: '', discount: 0, disc_pct: null as number | null, vat_rate: 0 })
  const [lines, setLines] = useState<Line[]>([]); const [err, setErr] = useState<string | null>(null)
  const [cur, setCur] = useState('IDR'); const [cv, setCv] = useState<CurrencyState>(emptyCurrency)
  // MT jenis RO yang disetujui MM dan masih punya qty yang belum dibuatkan RO
  const pending = useAsync(async () => (await must<PendingRoMt[]>(sb().from('material_tickets').select('id, no, mt_date, requested_by_name, header_customer, header_pn, header_sn, header_description, mt_items!mt_items_mt_id_fkey(*)')
    .eq('stage', 'Approved').eq('mt_kind', 'RO').order('mt_date', { ascending: true }).limit(200))).filter((m) => m.mt_items.some((i) => roRest(i) > 0)), [])
  // MT jenis RO yang belum dapat ditarik (PN baru menunggu Engineering / sedang diedit)
  const waiting = useAsync(async () => must<Pick<MaterialTicket, 'id' | 'no' | 'stage' | 'requested_by_name'>[]>(sb().from('material_tickets').select('id, no, stage, requested_by_name')
    .eq('mt_kind', 'RO').in('stage', ['Submitted', 'Pending Approval']).order('mt_date', { ascending: true }).limit(50)), [])
  const picked = [...new Set(lines.map((l) => l.mt.id))]
  const addMt = (m: PendingRoMt) => {
    const open = [...m.mt_items].sort((a, b) => a.line_no - b.line_no).filter((i) => roRest(i) > 0)
    // isian yang sama dengan MT terisi otomatis: PN, Description, UoM, Qty, Remarks, dan S/N (S/N item MT; bila kosong, S/N header MT untuk PN yang sama)
    const same = (a: string, b: string) => !!a && a.trim().toUpperCase() === b.trim().toUpperCase()
    const snOf = (i: MtItem) => i.sn || (same(m.header_pn, i.pn) || (!m.header_pn && open.length === 1) ? m.header_sn : '')
    setLines((x) => [...x, ...open.map((i) => ({ key: i.id, mt: m, item: i, sn: snOf(i), qty: roRest(i), remarks: i.remarks, unit_price: 0, use: true, uom: i.uom }))])
  }
  const dropMt = (id: string) => setLines((x) => x.filter((l) => l.mt.id !== id))
  useEffect(() => { const id = sp.get('mt'); const m = id && pending.data?.find((x) => x.id === id); if (m && !picked.includes(m.id)) addMt(m) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.data])
  const used = lines.filter((l) => l.use)
  const subNow = used.reduce((n, l) => n + l.qty * l.unit_price, 0)
  // Discount: nominal atau persen dari Sub Total (seperti Disc PO, 0099)
  const tot = roTotals(used, h.vat_rate, poDiscOf(subNow, h.discount, h.disc_pct))
  const setL = (k: string, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === k ? { ...l, ...p } : l)))
  const split = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean)
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.vendor_name.trim()) return setErr('Vendor wajib diisi.')
    if (!used.length) return setErr('RO minimal berisi satu item dari Material Ticket jenis RO yang disetujui.')
    const bad = used.find((l) => !(l.qty > 0) || l.qty > roRest(l.item) || l.unit_price < 0)
    if (bad) return setErr(`${bad.item.pn} (MT ${bad.mt.no}): qty harus > 0 dan ≤ sisa MT (${fmtQty(roRest(bad.item))}); harga ≥ 0.`)
    if (used[0].detail) return setErr('Item pertama RO tidak dapat menjadi rincian paket: rincian mengikuti harga item di atasnya.')
    if (currencyError(cv, cur)) return setErr(currencyError(cv, cur))
    try {
      const { disc_pct, item_note, ...hh } = h
      const id = await rpc<string>('ro_create', { p: { ...hh, discount: tot.discount, vendor_id: vendor?.id ?? null, vendor_lines: split(h.vendor_lines), bill_lines: split(h.bill_lines), ship_lines: split(h.ship_lines), comments: split(h.comments) },
        p_items: used.map((l) => ({ mt_item_id: l.item.id, sn: l.sn, qty: l.qty, uom: l.uom, remarks: l.remarks, unit_price: l.unit_price })) })
      if (used.some((l) => l.detail)) {
        // item RO bernomor urut sesuai urutan kiriman (line_no 1..n)
        const its = await must<{ id: string; line_no: number }[]>(sb().from('ro_items').select('id, line_no').eq('ro_id', id).order('line_no'))
        await rpc('ro_set_package', { p_id: id, p_detail: its.filter((_, k) => used[k]?.detail).map((x) => x.id) })
      }
      if (item_note.trim()) await rpc('ro_set_item_note', { p_id: id, p_note: item_note })
      if (disc_pct !== null) await rpc('ro_set_disc_pct', { p_id: id, p_pct: disc_pct, p_amount: null })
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
        <Card title="Material Ticket jenis RO" subtitle="MT jenis RO yang belum seluruhnya dibuatkan RO. Centang MT untuk menarik itemnya; MT otomatis Closed setelah seluruh item dibuatkan RO." pad={false}>
          {pending.error ? <p className="p-4 text-[13px] text-signal-600">{pending.error.message}</p> : !pending.data ? <p className="p-4 text-[13px] text-ink-500">Memuat MT…</p>
            : !pending.data.length ? <p className="p-4 text-[13px] text-ink-500">Tidak ada MT jenis RO yang menunggu Repair Order.</p>
            : <ul className="max-h-72 divide-y divide-ink-100 overflow-y-auto">{pending.data.map((m) => { const on = picked.includes(m.id); return (
              <li key={m.id}><label className="flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-ink-50">
                <input type="checkbox" className="size-4 accent-brand-500" checked={on} onChange={(e) => (e.target.checked ? addMt(m) : dropMt(m.id))} />
                <span className="font-mono text-[13px] font-semibold">{m.no}</span>
                <span className="text-[12px] text-ink-500">{fmtDate(m.mt_date)} · {m.requested_by_name}{m.header_customer ? ` · ${m.header_customer}` : ''}</span>
                <span className="ml-auto text-[12px] text-ink-600">{m.mt_items.filter((i) => roRest(i) > 0).length} item</span>
              </label></li>) })}</ul>}
          {!!waiting.data?.length && <div className="border-t border-ink-100 px-4 py-2 text-[12px] text-ink-500">Belum dapat ditarik (PN menunggu Engineering / sedang diedit): {waiting.data.map((m, k) => <span key={m.id}>{k > 0 && ', '}<Link className="font-mono text-brand-600 hover:underline" to={`/mt/${m.id}`}>{m.no}</Link></span>)}</div>}
        </Card>
        <Card title="Header">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Master Vendor" className="sm:col-span-2 lg:col-span-4" hint="Cari dari Master Vendor; nama dan alamat terisi otomatis. Bila belum ada, ketik namanya lalu pilih “Tambah vendor baru”.">{(id) => <VendorPicker id={id} allowCreate value={vendor?.id ?? null} label={vendor?.name} onChange={(v) => { setVendor(v); if (v) setH((x) => ({ ...x, vendor_name: v.name, vendor_lines: vendorLines(v).join('\n') })) }} />}</Field>
            {txt('vendor_name', 'Vendor *', 'sm:col-span-2')}{txt('reference', 'Reference')}{txt('eo_no', 'No. EO (Engineering Order)')}
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">{area('vendor_lines', 'Vendor (alamat)')}{area('bill_lines', 'Bill To')}{area('ship_lines', 'Ship To')}</div>
            {txt('buyer', 'Buyer')}{txt('ship_via', 'Ship Via')}{txt('method', 'Shipping Method')}{txt('terms', 'Terms')}{txt('fob', 'FOB')}
            <Field label="Currency">{(id) => <select id={id} className="input" value={cur} onChange={(e) => { setCur(e.target.value); setCv({ ...cv, print_currency: '', fx_rate: 0 }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
            <PrintCurrencyFields table="repair_orders" currency={cur} value={cv} onChange={setCv} total={tot.grand} className="grid gap-4 sm:col-span-2 sm:grid-cols-2 lg:col-span-3" />
            <Field label="PPN (%)">{(id) => <NumberInput id={id} value={h.vat_rate} onChange={(n) => setH({ ...h, vat_rate: n })} />}</Field>
            <Field label="Discount" hint={h.disc_pct !== null ? `= ${fmtMoney(tot.discount, cur)} (${h.disc_pct}% × Sub Total); ikut berubah bila item berubah.` : 'Mengurangi total sebelum PPN. Nominal; atau pilih % untuk persen dari Sub Total.'}>{(id) =>
              <DiscInput id={id} sub={subNow} cur={cur} pct={h.disc_pct} amount={h.discount} onChange={(d) => setH({ ...h, disc_pct: d.disc_pct, discount: d.other_amount })} />}</Field>
            <div className="sm:col-span-2 lg:col-span-3">{area('comments', 'Comments (satu per baris, dicetak)')}</div>
          </div>
        </Card>
        <Card title="Item (dari MT jenis RO)">
          {!lines.length ? <p className="text-[13px] text-ink-500">Centang MT jenis RO pada daftar di atas.</p> : <div className="space-y-2">{lines.map((l) => (
            <div key={l.key} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <label className="flex items-center gap-2 sm:col-span-6 lg:col-span-4"><input type="checkbox" className="size-4 accent-brand-500" checked={l.use} onChange={(e) => setL(l.key, { use: e.target.checked })} />
                <span><span className="font-mono text-[13px]">{l.item.pn}</span><span className="block text-xs text-ink-500">{l.item.description} · MT {l.mt.no} · sisa {fmtQty(roRest(l.item))} {l.item.uom}</span></span></label>
              <Field label="Serial Number" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.sn} disabled={!l.use} onChange={(e) => setL(l.key, { sn: e.target.value })} />}</Field>
              <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(id) => <NumberInput id={id} disabled={!l.use} value={l.qty} onChange={(n) => setL(l.key, { qty: n })} />}</Field>
              <Field label="UOM" className="sm:col-span-1 lg:col-span-1">{(id) => <UomInput id={id} value={l.uom} disabled={!l.use} onChange={(v) => setL(l.key, { uom: v })} />}</Field>
              <Field label="Unit price" className="sm:col-span-2 lg:col-span-2">{(id) => <MoneyInput id={id} value={l.detail ? 0 : l.unit_price} disabled={!l.use || l.detail} onChange={(n) => setL(l.key, { unit_price: n })} />}</Field>
              <div className="flex justify-end lg:col-span-2"><Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>Hapus</Button></div>
              <Field label="Remaks" className="sm:col-span-4 lg:col-span-9">{(id) => <input id={id} className="input" value={l.remarks} disabled={!l.use} onChange={(e) => setL(l.key, { remarks: e.target.value })} />}</Field>
              <label className="flex items-center gap-2 pb-2 text-[12.5px] sm:col-span-2 lg:col-span-3" title="Harga paket: harga dicantumkan pada item utama di atasnya; item ini dicetak tanpa nomor dan tanpa harga."><input type="checkbox" className="size-4 accent-brand-500" checked={!!l.detail} disabled={!l.use} onChange={(e) => setL(l.key, { detail: e.target.checked, ...(e.target.checked ? { unit_price: 0 } : {}) })} />Rincian paket (harga ikut item di atasnya)</label>
            </div>))}</div>}
          <Field label="Notes item" className="mt-4" hint="Dicetak satu baris di dalam tabel item, tepat di bawah item terakhir (kolom Full Description); teks panjang turun baris.">{(id) =>
            <textarea id={id} className="input min-h-16 text-[12.5px]" value={h.item_note} onChange={(e) => setH({ ...h, item_note: e.target.value })} />}</Field>
          <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd className="tabular">{fmtMoney(tot.sub, cur)}</dd></div>
            <div className="flex justify-between text-ink-500"><dt>Discount{h.disc_pct !== null ? ` (${h.disc_pct}%)` : ''}</dt><dd className="tabular">{fmtMoney(tot.discount, cur)}</dd></div>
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

/* Harga paket (0100): tandai item rincian paket — harga 0, dicetak tanpa nomor; harga item utama di atasnya digabung setinggi paket. */
function RoPackageEdit({ roId, items, onSaved }: { roId: string; items: RoItem[]; onSaved: () => void }) {
  const toast = useToast(); const act = useAction()
  const was = items.filter((i) => i.package_detail).map((i) => i.id)
  const [sel, setSel] = useState<string[]>(was)
  useEffect(() => { setSel(items.filter((i) => i.package_detail).map((i) => i.id)) }, [items])
  const dirty = sel.length !== was.length || sel.some((x) => !was.includes(x))
  const lost = items.filter((i) => sel.includes(i.id) && !i.package_detail && Number(i.unit_price) > 0)
  const save = () => act.run(async () => {
    await rpc('ro_set_package', { p_id: roId, p_detail: sel })
    toast('success', 'Rincian paket disimpan.'); onSaved()
  })
  return (
    <div className="border-t border-ink-100 px-4 py-3">
      <p className="text-[12.5px] font-medium">Harga paket</p>
      <p className="mb-2 text-[12px] text-ink-500">Centang item yang menjadi rincian paket: harganya 0 dan dicetak tanpa nomor; harga item utama di atasnya dicetak satu kali setinggi paket. Tambahkan keterangan paket di Comments.</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">{items.map((i, k) => (
        <label key={i.id} className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" className="size-4 accent-brand-500" disabled={k === 0} checked={sel.includes(i.id)}
          onChange={(e) => setSel(e.target.checked ? [...sel, i.id] : sel.filter((x) => x !== i.id))} /><span className="font-mono">{i.line_no}. {i.pn}</span></label>))}</div>
      {lost.length > 0 && <p className="mt-2 text-[12px] text-signal-600">{`Harga item ${lost.map((i) => i.line_no + '. ' + i.pn).join(', ')} akan menjadi 0.`}</p>}
      <div className="mt-2 flex justify-end"><Button v="secondary" busy={act.busy} disabled={!dirty} onClick={() => void save()}>Simpan rincian paket</Button></div>
    </div>
  )
}

/* Notes item RO (0101): satu baris di bawah item terakhir pada cetakan AT-107, kolom Full Description. */
function RoNoteEdit({ r, onSaved }: { r: RepairOrder; onSaved: () => void }) {
  const toast = useToast(); const act = useAction(); const was = r.item_note ?? ''
  const [v, setV] = useState(was)
  useEffect(() => { setV(was) }, [was])
  const save = () => act.run(async () => { await rpc('ro_set_item_note', { p_id: r.id, p_note: v }); toast('success', 'Notes item disimpan.'); onSaved() })
  return (
    <div className="flex flex-wrap items-end gap-2 border-t border-ink-100 px-4 py-3">
      <Field label="Notes item" className="min-w-64 flex-1" hint="Dicetak satu baris di dalam tabel item, tepat di bawah item terakhir (kolom Full Description); teks panjang turun baris.">{(id) =>
        <textarea id={id} className="input min-h-16 text-[12.5px]" value={v} onChange={(e) => setV(e.target.value)} />}</Field>
      <Button v="secondary" busy={act.busy} disabled={v.trim() === was.trim()} onClick={() => void save()}>Simpan notes</Button>
    </div>
  )
}

/* Ubah Discount RO setelah terbit: nominal atau persen dari Sub Total (0099, ro_set_disc_pct). */
function RoDiscEdit({ r, sub, onSaved }: { r: RepairOrder; sub: number; onSaved: () => void }) {
  const toast = useToast(); const act = useAction(); const cur = r.currency || 'IDR'
  const was = r.disc_pct === null || r.disc_pct === undefined ? null : Number(r.disc_pct)
  const [d, setD] = useState({ disc_pct: was, other_amount: Number(r.discount) })
  useEffect(() => { setD({ disc_pct: was, other_amount: Number(r.discount) }) }, [was, r.discount])
  const dirty = d.disc_pct !== was || (d.disc_pct === null && d.other_amount !== Number(r.discount))
  const save = () => act.run(async () => {
    if (d.disc_pct !== null && (d.disc_pct < 0 || d.disc_pct > 100)) return toast('error', 'Discount (%) harus 0–100.')
    await rpc('ro_set_disc_pct', { p_id: r.id, p_pct: d.disc_pct, p_amount: d.disc_pct === null ? d.other_amount : null })
    toast('success', 'Discount RO disimpan.'); onSaved()
  })
  return (
    <div className="flex flex-wrap items-end justify-end gap-2 border-t border-ink-100 px-4 py-3">
      <Field label="Ubah Discount" className="w-full max-w-xs" hint={d.disc_pct !== null ? `= ${fmtMoney(poDiscOf(sub, d.other_amount, d.disc_pct), cur)} (${d.disc_pct}% × Sub Total)` : undefined}>{(id) =>
        <DiscInput id={id} sub={sub} cur={cur} pct={d.disc_pct} amount={d.other_amount} onChange={setD} />}</Field>
      <Button v="secondary" busy={act.busy} disabled={!dirty} onClick={() => void save()}>Simpan Discount</Button>
    </div>
  )
}

function RoDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const r = await must<RepairOrder>(sb().from('repair_orders').select('*').eq('id', id).single())
    const items = await must<RoItem[]>(sb().from('ro_items').select('*').eq('ro_id', id).order('line_no'))
    const comp = r.us_component_id ? await must<UsComponent>(sb().from('us_components').select('*').eq('id', r.us_component_id).single()) : null
    const mts = await must<{ mt_id: string; material_tickets: { no: string } | null }[]>(sb().from('ro_items').select('mt_id, material_tickets(no)').eq('ro_id', id).not('mt_id', 'is', null))
    const dos = canRead(role, 'do') ? await must<{ id: string; no: string; do_date: string }[]>(sb().from('delivery_orders').select('id, no, do_date').eq('ro_id', id).order('created_at')) : null
    const rqNo = await quotationNo('RQ', r.rq_id)
    return { r, items, comp, dos, rqNo, mts: [...new Map(mts.map((x) => [x.mt_id, x.material_tickets?.no ?? '-'])).entries()] }
  }, [id, role])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('RO tidak ditemukan.')} retry={reload} /></PageBody>
  const { r, items, comp, dos, rqNo, mts } = data
  const tot = roTotals(items, r.vat_rate, r.discount)
  const cols: Column<RoItem>[] = [
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span><span className="block text-xs text-ink-500">{i.description}</span></> },
    { key: 'sn', header: 'Serial Number', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty/UOM', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'rem', header: 'Remaks', cell: (i) => i.remarks || '-' },
    { key: 'price', header: 'Unit price', align: 'right', cell: (i) => (i.package_detail ? <span className="text-xs text-ink-500">Rincian paket</span> : fmtMoney(i.unit_price, r.currency || 'IDR')) },
    { key: 'rcv', header: 'Diterima', align: 'right', cell: (i) => fmtQty(i.qty_received) },
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Repair Order {r.no}<StatusBadge value={r.status} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Repair Order', to: '/purchasing/ro' }, { label: r.no }]} subtitle={r.vendor_name}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/ro')}>Daftar</Button><PrintButton kind="ro" id={r.id} />
          {r.status !== 'Cancelled' && <CorrectionButton doc="ro" id={r.id} ownerId={r.created_by} title={`RO ${r.no}`} onSaved={reload} values={r as unknown as Record<string, unknown>}
            fields={[{ key: 'reference', label: 'Reference' }, { key: 'buyer', label: 'Buyer' }, { key: 'ship_via', label: 'Ship via' }, { key: 'method', label: 'Method' }, { key: 'terms', label: 'Terms' }, { key: 'fob', label: 'FOB' },
              { key: 'vat_rate', label: 'PPN (%)', type: 'number' },
              { key: 'vendor_lines', label: 'Vendor (per baris)', type: 'lines' }, { key: 'bill_lines', label: 'Bill To (per baris)', type: 'lines' }, { key: 'ship_lines', label: 'Ship To (per baris)', type: 'lines' }, { key: 'comments', label: 'Comments (per baris)', type: 'lines' }]}
            itemFields={[{ key: 'description', label: 'Description' }, { key: 'sn', label: 'Serial Number' }, { key: 'remarks', label: 'Remaks' }, { key: 'unit_price', label: 'Unit price', type: 'money' }]}
            items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn}`, values: i as unknown as Record<string, unknown> }))} />}
          {canDo(role, 'rn.create') && (r.status === 'Issued' || r.status === 'Partially Received') && <Button icon={PackageCheck} onClick={() => nav(`/receiving/new?source=RO&ro=${r.id}`)}>Terima kembali (RN)</Button>}</>} />
      <PageBody>
        <Card title="Header">
          <KVGrid><KV k="Date" v={fmtDate(r.ro_date)} /><KV k="Reference" v={r.reference} /><KV k="No. EO" v={r.eo_no || '-'} mono />{r.scope && <KV k="Scope (data lama)" v={r.scope} />}<KV k="Buyer" v={r.buyer} /><KV k="Ship via / method" v={`${r.ship_via || '-'} / ${r.method || '-'}`} /><KV k="Terms / FOB" v={`${r.terms || '-'} / ${r.fob || '-'}`} />
            <KV k="Material Ticket" v={mts.length ? <span className="flex flex-wrap gap-2">{mts.map(([mid, no]) => <Link key={mid} className="font-mono text-[12px] text-brand-600 hover:underline" to={`/mt/${mid}`}>{no}</Link>)}</span> : '-'} />
            <KV k="US Component" v={comp ? <Link className="text-brand-600 hover:underline" to={`/us/${comp.id}`}>{comp.description} · SN {comp.sn}</Link> : '-'} /></KVGrid>
          {r.comments.length > 0 && <p className="mt-3 whitespace-pre-line rounded-lg bg-ink-50 p-3 text-[12.5px]">{r.comments.join('\n')}</p>}
        </Card>
        <Card title="Item" pad={false}>
          <DataTable columns={cols} rows={items} />
          <dl className="ml-auto w-full max-w-xs space-y-1 px-4 py-3 text-[13px]">
            <div className="flex justify-between"><dt>Sub Total</dt><dd>{fmtMoney(tot.sub, r.currency || 'IDR')}</dd></div><div className="flex justify-between text-ink-500"><dt>Discount{r.disc_pct !== null && r.disc_pct !== undefined ? ` (${Number(r.disc_pct)}%)` : ''}</dt><dd>{fmtMoney(tot.discount, r.currency || 'IDR')}</dd></div>
            <div className="flex justify-between"><dt>PPN ({r.vat_rate}%)</dt><dd>{fmtMoney(tot.ppn, r.currency || 'IDR')}</dd></div><div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd>{fmtMoney(tot.grand, r.currency || 'IDR')}</dd></div>
          </dl>
          {canDo(role, 'ro.create') && r.status !== 'Cancelled' ? <RoNoteEdit r={r} onSaved={reload} /> : r.item_note ? <p className="whitespace-pre-line border-t border-ink-100 px-4 py-3 text-[12.5px]"><span className="text-ink-500">Notes item: </span>{r.item_note}</p> : null}
          {canDo(role, 'ro.create') && r.status !== 'Cancelled' && <RoDiscEdit r={r} sub={tot.sub} onSaved={reload} />}
          {canDo(role, 'ro.create') && r.status !== 'Cancelled' && items.length > 1 && <RoPackageEdit roId={r.id} items={items} onSaved={reload} />}
        </Card>
        <CurrencyPanel doc="ro" id={r.id} currency={r.currency || 'IDR'} printCur={r.print_currency} rate={r.fx_rate} printRate={r.print_fx_rate} total={tot.grand} canEdit={canDo(role, 'ro.create') && r.status !== 'Cancelled'} editCurrency onSaved={reload} />
        {dos && <Card title="DO ke vendor" pad={false}>{dos.length === 0 ? <p className="p-4 text-[13px] text-ink-500">Belum ada DO yang merujuk RO ini.</p>
          : <ul className="divide-y divide-ink-100">{dos.map((d) => <li key={d.id}><Link to={`/delivery/${d.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-mono text-[13px] font-semibold">{d.no}</span><span className="ml-auto text-xs text-ink-500">{fmtDate(d.do_date)}</span></Link></li>)}</ul>}</Card>}
        <EximPanel doc="ro" id={r.id} data={r} onSaved={reload} />
        <CostPanel doc="ro" id={r.id} currency={r.currency || 'IDR'} rate={r.cost_fx_rate} otherCosts={r.other_costs ?? []} stamp={r} canEdit={r.status !== 'Cancelled'} />
        <ExtraFieldsPanel canEdit={canDo(role, 'ro.create')} onSaved={reload} values={r} currency={r.currency || 'IDR'} save={(v) => ({ fn: 'po_ro_set_extra', args: { p_doc: 'ro', p_id: r.id, p: v } })} fields={[
          { key: 'rq_id', label: 'RQ No.', type: 'quotation', qtype: 'RQ', qlabel: rqNo, hint: 'Hanya RQ yang sudah Approved. Dipakai bila RO tidak berasal dari MT/JO/US Component; yang berasal dari sana otomatis tertaut.' },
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
