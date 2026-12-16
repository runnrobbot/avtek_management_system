import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Plus, Send, Trash2, Truck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { placeLine, searchTerm } from '@/lib/rules'
import type { Customer, DeliveryOrder, DoItem, JobOrder, LedgerRow, PartNumber, RepairOrder, RoItem, UsComponent } from '@/lib/types'
import { PrintFieldsPanel } from '@/components/PrintFieldsPanel'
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
import { QuotationRefPicker, quotationNo } from '@/components/ExtraFieldsPanel'
import { UomInput } from '@/components/Uom'
import { ItemImportButton, mergeImported } from '@/components/ItemImport'

function DoList() {
  const nav = useNavigate(); const { role } = useAuth()
  const t = useServerTable<DeliveryOrder>({ table: 'delivery_orders', searchCols: ['no', 'deliver_to', 'your_ref', 'our_ref'], defaultSort: { col: 'created_at', asc: false } })
  const cols: Column<DeliveryOrder>[] = [
    { key: 'no', header: 'DO No', sortKey: 'no', mobile: 'title', cell: (d) => <DocNo>{d.no}</DocNo> },
    { key: 'date', header: 'Date', sortKey: 'do_date', cell: (d) => fmtDate(d.do_date) },
    { key: 'kind', header: 'Referensi', cell: (d) => d.ro_id ? <Badge>RO</Badge> : d.us_component_id ? <Badge tone="blue">US Component</Badge> : '-' },
    { key: 'to', header: 'Deliver to', cell: (d) => d.deliver_to.split('\n')[0] },
    { key: 'ref', header: 'Your / Our ref', cell: (d) => `${d.your_ref || '-'} / ${d.our_ref || '-'}` },
    { key: 'by', header: 'Shipped by', cell: (d) => d.shipped_by_name },
  ]
  return (
    <>
      <PageHeader title="Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order' }]} subtitle="DO barang stok mengurangi stok; DO dengan referensi Repair Order / US Component tidak mengubah stok."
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
interface Line { part_number_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string }
const blank = (): Line => ({ part_number_id: null, pn: '', description: '', sn: '', qty: 1, uom: '', remarks: '' })
type RoRef = Pick<RepairOrder, 'id' | 'no' | 'ro_date' | 'reference' | 'vendor_name' | 'vendor_lines' | 'status'>
function DoForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction()
  const [comp, setComp] = useState<UsComponent | null>(null)
  const ros = useAsync(() => must<RoRef[]>(sb().from('repair_orders').select('id, no, ro_date, reference, vendor_name, vendor_lines, status').neq('status', 'Cancelled').order('created_at', { ascending: false }).limit(200)), [])
  const [roId, setRoId] = useState('')
  const [qType, setQType] = useState<'SQ' | 'RQ'>('SQ'); const [qRef, setQRef] = useState<{ id: string; no: string } | null>(null)
  const { profile } = useAuth()
  const [h, setH] = useState({ deliver_to: '', your_ref: '', your_ref_date: '', our_ref: '', our_ref_date: '', received_by_name: '', comment: '', note: '', shipped_by_name: profile?.full_name ?? '' })
  const [docs, setDocs] = useState<Record<string, boolean>>({}); const [lines, setLines] = useState<Line[]>([blank()]); const [err, setErr] = useState<string | null>(null)
  const [borrow, setBorrow] = useState<string | null>(null)
  // RO: tujuan = vendor RO, (3) Ref Customer = Reference RO, (5) Reff Internal = nomor RO, (6) tanggal RO, item dari RO
  const pickRo = async (rid: string) => {
    setRoId(rid); setComp(null); if (rid) setQRef(null); const r = ros.data?.find((x) => x.id === rid); if (!r) return
    setH((x) => ({ ...x, deliver_to: [r.vendor_name, ...r.vendor_lines].join('\n'), your_ref: r.reference || x.your_ref, our_ref: r.no, our_ref_date: r.ro_date }))
    try {
      const its = await must<RoItem[]>(sb().from('ro_items').select('*').eq('ro_id', rid).order('line_no'))
      if (its.length) setLines(its.map((i) => ({ part_number_id: i.part_number_id, pn: i.pn, description: i.description, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks })))
    } catch (e) { setErr((e as Error).message) }
  }
  // US Component: tujuan = customer (nama & alamat), (3) Ref Customer = RO/WO customer, (5)/(6) = JO Avtek, item = komponen
  const cache = useRef(new Map<string, UsComponent>()).current
  const pick = async (c: UsComponent | null) => {
    setComp(c); if (!c) return
    setRoId('')
    const cust = c.customer_id ? await must<Customer>(sb().from('customers').select('*').eq('id', c.customer_id).single()).catch(() => null) : null
    const jo = c.jo_id ? await must<JobOrder>(sb().from('job_orders').select('*').eq('id', c.jo_id).single()).catch(() => null) : null
    const mp = c.pn ? (await must<PartNumber[]>(sb().from('part_numbers').select('*').eq('pn', c.pn).limit(1)).catch(() => []))[0] : undefined
    setH((x) => ({ ...x, deliver_to: [c.customer_name, cust?.address, cust && placeLine({ city: cust.city, province: cust.province }, [cust.address])].filter(Boolean).join('\n'), your_ref: c.customer_wo || x.your_ref, our_ref: jo?.jo_no ?? x.our_ref, our_ref_date: jo?.jo_date ?? x.our_ref_date }))
    setLines([{ part_number_id: mp?.id ?? null, pn: c.pn, description: c.description, sn: c.sn, qty: 1, uom: mp?.uom ?? 'Each', remarks: '' }])
  }
  useEffect(() => { const id = sp.get('us'); if (id) void must<UsComponent>(sb().from('us_components').select('*').eq('id', id).single()).then(pick, (e: Error) => setErr(e.message)) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const searchComp = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('us_components').select('*').eq('status', 'Completed').eq('svc', 'SVC').order('updated_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`pn.ilike.*${s}*,sn.ilike.*${s}*,customer_name.ilike.*${s}*`)
    const rows = await must<UsComponent[]>(r); rows.forEach((c) => cache.set(c.id, c))
    return rows.map((c) => ({ value: c.id, label: `${c.description} · SN ${c.sn || '-'}`, sub: `${c.pn} · ${c.customer_name}` }))
  }, [cache])
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  // PN yang terdaftar di Master: Description dan UOM terisi otomatis (UOM tetap dapat diketik lain)
  const fillPn = async (i: number) => {
    const l = lines[i]; const pn = l?.pn.trim(); if (!pn || l.part_number_id) return
    const { data } = await sb().from('part_numbers').select('id, pn, description, uom').ilike('pn', pn.replace(/[%_\\]/g, (c) => '\\' + c)).limit(1)
    const mp = (data as { id: string; pn: string; description: string; uom: string }[] | null)?.[0]
    if (mp) setLines((x) => x.map((y, k) => (k === i && y.pn.trim().toUpperCase() === mp.pn.toUpperCase() ? { ...y, part_number_id: mp.id, pn: mp.pn, description: y.description.trim() || mp.description, uom: y.uom.trim() || mp.uom } : y)))
  }
  const submit = () => act.run(async () => {
    setErr(null)
    if (!h.deliver_to.trim()) return setErr('Address Destination wajib diisi.')
    if (lines.some((l) => !l.pn.trim() || !l.description.trim() || !(l.qty > 0))) return setErr('Setiap item wajib Description, Part Number, dan Qty > 0.')
    try {
      const id = await rpc<string>('do_create', { p: { kind: 'Material', ...h, us_component_id: comp?.id ?? null, ro_id: roId || null, quotation_id: roId ? null : qRef?.id ?? null, borrow_reason: borrow ?? '', docs_shipped: Object.fromEntries(Object.entries(docs).filter(([, v]) => v)) },
        p_items: lines.map((l) => ({ part_number_id: l.part_number_id, pn: l.pn.trim(), description: l.description.trim(), sn: l.sn, qty: l.qty, uom: l.uom, remarks: l.remarks })) })
      await rpc('do_set_print_fields', { p_id: id, p: { your_ref_date: h.your_ref_date, our_ref_date: h.our_ref_date, received_by_name: h.received_by_name, shipped_by_name: h.shipped_by_name, note: h.note } })
      toast('success', 'Delivery Order diterbitkan.'); nav(`/delivery/${id}`)
    } catch (e) { const m = (e as Error).message; setErr(m); if (/dicadangkan/.test(m) && borrow === null) setBorrow('') }
  })
  return (
    <>
      <PageHeader title="Buat Delivery Order (AT-031)" crumbs={[{ label: 'Inventory' }, { label: 'Delivery Order', to: '/delivery' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card title="Delivery Order">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Repair Order">{(id) => <select id={id} className="input" value={roId} onChange={(e) => void pickRo(e.target.value)}><option value="">-</option>{ros.data?.map((r) => <option key={r.id} value={r.id}>{r.no} · {r.vendor_name}</option>)}</select>}</Field>
            <Field label="US Component">{(id) => <AsyncCombobox id={id} value={comp?.id ?? null} label={comp ? `${comp.description} · SN ${comp.sn}` : undefined} search={searchComp} onChange={(o) => void pick(o ? cache.get(o.value) ?? null : null)} placeholder="-" emptyHint="Tidak ada komponen SVC yang siap dikirim." />}</Field>
            {!roId && <Field label="RQ / SQ (opsional)" hint={comp ? 'Kosongkan untuk memakai RQ/SQ dari US Component (bila ada). RQ/SQ yang dipilih otomatis ditandai Selesai setelah DO terbit.' : 'Barang/komponen untuk RQ/SQ yang sudah Approved. Setelah DO terbit, RQ/SQ tersebut otomatis ditandai Selesai.'}>{(id) => <div className="flex gap-1">
              <select aria-label="Jenis quotation" className="input w-20" value={qType} onChange={(e) => { setQType(e.target.value as 'SQ'); setQRef(null) }}><option>SQ</option><option>RQ</option></select>
              <div className="flex-1"><QuotationRefPicker id={id} type={qType} value={qRef?.id ?? null} label={qRef?.no} onChange={(q) => setQRef(q ? { id: q.id, no: q.no } : null)} /></div></div>}</Field>}
            <Field label="2. Address Destination" required>{(id) => <textarea id={id} className="input min-h-20" value={h.deliver_to} onChange={(e) => setH({ ...h, deliver_to: e.target.value })} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="3. Ref Customer">{(id) => <input id={id} className="input" value={h.your_ref} onChange={(e) => setH({ ...h, your_ref: e.target.value })} />}</Field>
              <Field label="4. Date Ref Customer">{(id) => <input id={id} type="date" className="input" value={h.your_ref_date} onChange={(e) => setH({ ...h, your_ref_date: e.target.value })} />}</Field>
              <Field label="5. Reff. Internal RO/PO">{(id) => <input id={id} className="input" value={h.our_ref} onChange={(e) => setH({ ...h, our_ref: e.target.value })} />}</Field>
              <Field label="6. Date Issued">{(id) => <input id={id} type="date" className="input" value={h.our_ref_date} onChange={(e) => setH({ ...h, our_ref_date: e.target.value })} />}</Field>
            </div>
          </div>
        </Card>
        <Card title="Item" actions={<><ItemImportButton title="Delivery Order" fields={['pn', 'description', 'qty', 'uom', 'sn', 'remarks']} rule="free"
            onAdd={(its) => { setLines((x) => mergeImported(x, (l) => !l.pn.trim() && !l.description.trim(), its.map(({ row: r, pn: p }): Line => p
              ? { part_number_id: p.id, pn: p.pn, description: p.description, sn: r.sn, qty: r.qty, uom: r.uom || p.uom, remarks: r.remarks }
              : { part_number_id: null, pn: r.pn.trim(), description: r.description, sn: r.sn, qty: r.qty, uom: r.uom || 'Each', remarks: r.remarks })))
              toast('success', `${its.length} item ditambahkan dari Excel.`) }} />
          <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blank()])}>Tambah</Button></>}>
          <Alert kind={comp ? 'info' : 'warn'}>{comp
            ? 'DO US Component tidak mengubah stok (barang customer).'
            : roId
              ? 'DO ke vendor: barang milik AVTEK mengurangi stok dan masuk lagi saat diterima kembali (RN RO Accepted). Barang yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal dengan referensi MT. Komponen customer (RO dari US Component) tidak mengubah stok.'
              : 'DO ini mengurangi stok: Part Number wajib terdaftar di Master Part Number dan stok Available harus cukup (FEFO, lot dengan S/N yang sama didahulukan). Pick List hanya untuk pemakaian internal produksi; barang yang keluar Bizhub memakai DO.'}</Alert>
          <div className="mt-3 space-y-2">{lines.map((l, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              <div className="text-[13px] font-semibold text-ink-600 sm:col-span-6 lg:col-span-12">7. No. Item {i + 1}</div>
              <Field label="8. Description Item" className="sm:col-span-6 lg:col-span-4">{(id) => <input id={id} className="input" value={l.description} onChange={(e) => setL(i, { description: e.target.value })} />}</Field>
              <Field label="9. Part Number Item" className="sm:col-span-3 lg:col-span-3" hint="Terdaftar di Master: Description & UOM terisi otomatis (dapat diubah).">{(id) => <input id={id} className="input font-mono" value={l.pn} onChange={(e) => setL(i, { pn: e.target.value, part_number_id: null })} onBlur={() => void fillPn(i)} />}</Field>
              <Field label="10. Serial Number" className="sm:col-span-3 lg:col-span-2">{(id) => <input id={id} className="input font-mono" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
              <Field label="11. Qty. Uom" className="sm:col-span-3 lg:col-span-2">{(id) => <div className="flex gap-1"><input id={id} type="number" min={0} step="any" className="input" value={l.qty} onChange={(e) => setL(i, { qty: Number(e.target.value) })} /><UomInput className="input w-24" value={l.uom} onChange={(v) => setL(i, { uom: v })} /></div>}</Field>
              <div className="flex justify-end lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
              <Field label="12. Remarks" className="sm:col-span-6 lg:col-span-12">{(id) => <input id={id} className="input" value={l.remarks} onChange={(e) => setL(i, { remarks: e.target.value })} />}</Field>
            </div>))}</div>
        </Card>
        <Card>
          <Field label="Note">{(id) => <textarea id={id} className="input min-h-16" value={h.note} onChange={(e) => setH({ ...h, note: e.target.value })} />}</Field>
        </Card>
        <Card title="13. Put Tick On Appropriate Box">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{DO_DOCS.map((d) => <label key={d} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={!!docs[d]} onChange={(e) => setDocs({ ...docs, [d]: e.target.checked })} />{d}</label>)}</div>
        </Card>
        <Card>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="14. Customer Comment">{(id) => <input id={id} className="input" value={h.comment} onChange={(e) => setH({ ...h, comment: e.target.value })} />}</Field>
            <Field label="15. Sign of Shipper">{(id) => <input id={id} className="input" value={h.shipped_by_name} onChange={(e) => setH({ ...h, shipped_by_name: e.target.value })} />}</Field>
            <Field label="16. Sign of Receiver">{(id) => <input id={id} className="input" value={h.received_by_name} onChange={(e) => setH({ ...h, received_by_name: e.target.value })} />}</Field>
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
  // DO barang stok & DO ke vendor untuk barang AVTEK mengurangi stok; DO US Component tidak
  const stockOut = !d.us_component_id && (!d.ro_id || moves.length > 0)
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
            fields={[{ key: 'deliver_to', label: 'Address Destination', type: 'textarea', required: true }, { key: 'your_ref', label: 'Your Ref' }, { key: 'our_ref', label: 'Our Ref' }, { key: 'received_by_name', label: 'Received by' },
              { key: 'comment', label: 'Comment', type: 'textarea' }, { key: 'note', label: 'Catatan', type: 'textarea' }]}
            itemFields={[{ key: 'description', label: 'Description' }, { key: 'sn', label: 'Serial Number' }, { key: 'remarks', label: 'Remarks' }]}
            items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn}`, values: i as unknown as Record<string, unknown> }))} /></>} />
      <PageBody>
        <Card title="Header (AT-031)">
          <KVGrid><KV k="Date" v={fmtDate(d.do_date)} /><KV k="2. Address Destination" v={<span className="whitespace-pre-line">{d.deliver_to}</span>} /><KV k="3. Ref Customer" v={d.your_ref} /><KV k="5. Reff. Internal RO/PO" v={d.our_ref} />
            <KV k="15. Sign of Shipper" v={d.shipped_by_name} /><KV k="16. Sign of Receiver" v={d.received_by_name} /><KV k="13. Put Tick On Appropriate Box" v={Object.keys(d.docs_shipped).filter((k) => d.docs_shipped[k]).join(', ') || '-'} />
            {d.quotation_id && <KV k="RQ / SQ" v={canRead(role, 'quotation') ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${d.quotation_id}`}>{qno ?? 'Lihat'}</Link> : <span className="font-mono">{qno ?? '-'}</span>} />}
            {d.us_component_id && <KV k="US Component" v={<Link className="text-brand-600 hover:underline" to={`/us/${d.us_component_id}`}>Lihat komponen</Link>} />}
            {d.ro_id && <KV k="Repair Order" v={ro ? (canRead(role, 'ro') ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${ro.id}`}>{ro.no}</Link> : <span className="font-mono">{ro.no}</span>) : 'Terhubung'} />}{d.note && <KV k="Note" v={<span className="whitespace-pre-line">{d.note}</span>} />}{d.comment && <KV k="14. Customer Comment" v={d.comment} />}</KVGrid>
        </Card>
        <Card title="Item" pad={false} actions={<Badge tone={stockOut && moves.length ? 'brand' : 'neutral'}>{stockOut ? (moves.length || !canRead(role, 'ledger') ? 'Mengurangi stok' : 'Tidak mengurangi stok (DO lama)') : 'Tidak mengubah stok'}</Badge>}><DataTable columns={cols} rows={items} /></Card>
        <PrintFieldsPanel subtitle="Tercetak pada AT-031." canEdit={canDo(role, 'do.create')} onSaved={reload}
          fields={[{ key: 'your_ref_date', label: '4. Date Ref Customer', type: 'date' }, { key: 'our_ref_date', label: '6. Date Issued', type: 'date' }, { key: 'note', label: 'Note' }, { key: 'shipped_by_name', label: '15. Sign of Shipper' }, { key: 'received_by_name', label: '16. Sign of Receiver' }]}
          values={d} save={(v) => ({ fn: 'do_set_print_fields', args: { p_id: d.id, p: v } })} />
        <AttachmentsPanel docType="do" docId={d.id} canUpload={canDo(role, 'do.create')} />
        <AuditTrail docType="do" docId={d.id} />
      </PageBody>
    </>
  )
}

export default function Delivery() {
  return <Routes><Route index element={<DoList />} /><Route path="new" element={<DoForm />} /><Route path=":id" element={<DoDetail />} /><Route path="*" element={<StatusPage code={404} />} /></Routes>
}
