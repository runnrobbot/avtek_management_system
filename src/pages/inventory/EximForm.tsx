import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, ChevronDown, PlaneLanding, PlaneTakeoff, Save, Trash2, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { listAll, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { cx, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field, Spinner } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { DocNo } from '@/components/shared'
import { NumberInput } from '@/components/ui/NumberInput'
import { EMPTY_SHIPMENT, EXIM_FREIGHT, EXIM_OTHER, EXIM_PIB, EXIM_SHIP, EXIM_TAX, EximFields, loadShipment, shipmentTotal, type EximDir, type EximShipItem, type ItemShip, type ShipmentData } from '@/components/EximPanel'

/* Isi / ubah data Exim (0105): satu isian Export atau Import untuk item PO/RO yang dipilih (boleh lintas PO/RO).
   Pengiriman boleh bertahap (0125): setiap item punya Qty dikirim dan tetap dapat dipilih selama masih ada sisa.
   Daftar item diambil dari Dashboard Exim (v_exim_items); biaya dibagi ke item sesuai nilai barang yang dikirim. */
interface Item extends EximShipItem { qty_received: number; stage: string; exp_shipments: ItemShip[]; imp_shipments: ItemShip[] }
const SEARCH = ['doc_no', 'vendor_name', 'pn', 'sn', 'description', 'imp_awb', 'exp_awb']
const NOT_CANCELLED = ['Belum ada data Exim', 'Dikirim ke vendor', 'Dalam pengiriman', 'Diterima sebagian', 'Diterima']

/** Satu bagian isian bersekat: nomor, judul, keterangan singkat. */
function Section({ n, title, hint, right, children }: { n: number; title: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <header className="flex flex-wrap items-center gap-3 border-b border-ink-200 bg-ink-50 px-4 py-2.5">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink-800 text-[12px] font-bold text-white">{n}</span>
        <div className="min-w-0 flex-1"><h2 className="text-[14px] font-bold text-ink-800">{title}</h2>{hint && <p className="text-xs text-ink-500">{hint}</p>}</div>
        {right && <div className="ml-auto">{right}</div>}
      </header>
      {children}
    </section>
  )
}
/** Kotak kecil di dalam bagian Biaya. */
function Box({ title, total, children }: { title: string; total?: number; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-ink-200 p-3">
      <div className="mb-3 flex items-baseline justify-between gap-2 border-b border-dashed border-ink-200 pb-2"><p className="text-[13px] font-semibold text-ink-700">{title}</p>{total !== undefined && <p className="text-xs text-ink-500">Subtotal <b className="tabular text-ink-800">{fmtMoney(total, 'IDR')}</b></p>}</div>
      <div className="grid gap-3 sm:grid-cols-3">{children}</div>
    </div>
  )
}
/** Enter pindah ke isian berikutnya (bukan pada textarea). */
const enterNext = (e: KeyboardEvent<HTMLDivElement>) => {
  if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
  e.preventDefault()
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled), textarea:not(:disabled)')]
  all[all.indexOf(e.target) + 1]?.focus()
}

export default function EximForm() {
  const { id } = useParams(); const [sp] = useSearchParams(); const nav = useNavigate(); const toast = useToast()
  const { role } = useAuth(); const canEdit = canDo(role, 'po.create')
  const act = useAction(); const del = useAction()
  const [dir, setDir] = useState<EximDir>(sp.get('dir') === 'export' ? 'export' : 'import')
  const [f, setF] = useState<ShipmentData>(EMPTY_SHIPMENT)
  const [sel, setSel] = useState<Map<string, Item>>(new Map())
  const [err, setErr] = useState<string | null>(null)
  const [askDel, setAskDel] = useState(false)
  const [doc, setDoc] = useState(''); const [freeOnly, setFreeOnly] = useState('free')
  const [pickOpen, setPickOpen] = useState(!id && !sp.get('doc'))   // daftar item ditutup bila itemnya sudah terisi dari awal

  // data awal: isian yang diubah, atau item satu PO/RO dari tombol "Isi data Exim" di detail PO/RO
  // pengiriman lain untuk item ini, dan qty paling banyak untuk isian ini (qty item dikurangi pengiriman lain)
  const others = (r: Item, d: EximDir = dir) => (d === 'export' ? r.exp_shipments : r.imp_shipments).filter((x) => x.id !== id)
  const maxOf = (r: Item, d: EximDir = dir) => Math.max(0, Math.round((Number(r.qty) - others(r, d).reduce((n, x) => n + Number(x.qty), 0)) * 1000) / 1000)
  const init = useAsync(async () => {
    if (id) {
      return loadShipment<Item>(id)
    }
    const d = sp.get('doc'), docId = sp.get('id')
    if (d && docId) {
      const items = await listAll<Item>({ table: 'v_exim_items', eq: { doc: d.toUpperCase(), doc_id: docId }, order: { col: 'line_no', asc: true } })
      return { s: null, items: items.filter((r) => r.stage !== 'Dibatalkan') }
    }
    return { s: null, items: [] as Item[] }
  }, [id], { live: false })
  useEffect(() => {
    if (!init.data) return
    const { s, items } = init.data
    if (s) {
      setDir(s.direction)
      setF({ ...EMPTY_SHIPMENT, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ''])) } as ShipmentData)
      setSel(new Map(items.map((r) => [r.id, r])))
    } else setSel(new Map(items.filter((r) => maxOf(r) > 0).map((r) => [r.id, { ...r, ship_qty: maxOf(r) }])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [init.data])

  const open = dir === 'export' ? 'exp_open' : 'imp_open'
  const t = useServerTable<Item>({ table: 'v_exim_items', searchCols: SEARCH, eq: { doc, ...(freeOnly === 'free' ? { [open]: true } : {}) }, inValues: { stage: NOT_CANCELLED }, defaultSort: { col: 'doc_date', asc: false }, pageSize: 15 }, [open, freeOnly])
  const taken = (r: Item) => maxOf(r) <= 0
  const toggle = (r: Item) => {
    if (taken(r)) return toast('warning', `${r.doc_no} line ${r.line_no}: seluruh qty sudah ada di data ${dir === 'export' ? 'Export' : 'Import'} lain.`)
    setSel((m) => { const n = new Map(m); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, { ...r, ship_qty: maxOf(r) }); return n })
  }
  const setQty = (rid: string, q: number) => setSel((m) => new Map(m).set(rid, { ...m.get(rid)!, ship_qty: q }))
  // ganti jenis: item yang sudah dipilih tetap (qty = sisa jenis itu), kecuali yang sudah dikirim semua
  const changeDir = (v: EximDir) => {
    if (v === dir) return
    const next = new Map([...(init.data?.items ?? []), ...sel.values()].filter((r) => maxOf(r, v) > 0).map((r) => [r.id, { ...r, ship_qty: maxOf(r, v) }]))
    const lost = [...sel.values()].filter((r) => maxOf(r, v) <= 0).length
    if (lost) toast('warning', `${lost} item dilepas karena seluruh qty sudah ada di data ${v === 'export' ? 'Export' : 'Import'} lain.`)
    setDir(v); setSel(next); setErr(null)
  }
  const free = (t.rows ?? []).filter((r) => !taken(r)); const allOn = free.length > 0 && free.every((r) => sel.has(r.id))
  const togglePage = () => setSel((m) => { const n = new Map(m); free.forEach((r) => (allOn ? n.delete(r.id) : n.has(r.id) || n.set(r.id, { ...r, ship_qty: maxOf(r) }))); return n })
  const picked = useMemo(() => [...sel.values()].sort((a, b) => a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no), [sel])

  const save = () => act.run(async () => {
    setErr(null)
    if (!picked.length) { setPickOpen(true); return setErr('Pilih minimal satu item PO/RO.') }
    const bad = picked.find((r) => !(r.ship_qty > 0) || r.ship_qty > maxOf(r))
    if (bad) return setErr(`${bad.doc_no} line ${bad.line_no}: Qty dikirim harus lebih dari 0 dan paling banyak ${fmtQty(maxOf(bad))} ${bad.uom}.`)
    try {
      const p = { direction: dir, ...Object.fromEntries(Object.keys(EMPTY_SHIPMENT).map((k) => [k, f[k as keyof ShipmentData] ?? ''])) }
      const saved = await rpc<string>('exim_shipment_save', { p_id: id ?? null, p, p_items: picked.map((r) => ({ doc: r.doc.toLowerCase(), id: r.id, qty: r.ship_qty })) })
      toast('success', `Data ${dir === 'export' ? 'Export' : 'Import'} disimpan untuk ${picked.length} item.`)
      nav(`/purchasing/exim/${saved}`)
    } catch (e) { setErr((e as Error).message) }
  })
  const remove = () => del.run(async () => {
    try { await rpc('exim_shipment_delete', { p_id: id }); toast('success', 'Data Exim dihapus.'); nav('/purchasing/exim?tab=data') } catch (e) { toast('error', (e as Error).message) }
  })

  const cols: Column<Item>[] = [
    { key: 'pick', header: '', cell: (r) => <input type="checkbox" aria-label={`Pilih ${r.doc_no} line ${r.line_no}`} className="size-4 accent-brand-500" checked={sel.has(r.id)} disabled={!canEdit || taken(r)} onChange={() => toggle(r)} onClick={(e) => e.stopPropagation()} /> },
    { key: 'no', header: 'Dokumen', sortKey: 'doc_no', mobile: 'title', cell: (r) => <span className="flex items-center gap-2"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo><span className="whitespace-nowrap text-xs text-ink-500">line {r.line_no}</span></span> },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (r) => <span className="text-[12px]">{r.vendor_name}</span> },
    { key: 'item', header: 'Item', cell: (r) => <span><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<br /><span className="text-xs text-ink-500">{r.description}</span></span> },
    { key: 'left', header: 'Sisa / Qty', cell: (r) => <span className={cx('tabular whitespace-nowrap', maxOf(r) > 0 ? 'font-semibold' : 'text-ink-400')}>{fmtQty(maxOf(r))} / {fmtQty(r.qty)} {r.uom}</span> },
    { key: 'cur', header: dir === 'export' ? 'Sudah di Export lain' : 'Sudah di Import lain', cell: (r) => { const o = others(r)
      return !o.length ? <span className="text-ink-400">-</span> : <span className="text-[12px] text-ink-500">{o.map((x) => <span key={x.id} className="block">{fmtQty(x.qty)} {r.uom}{x.awb ? ` · AWB ${x.awb}` : ''}</span>)}</span> } },
  ]

  if (id && init.loading && !init.data) return <Spinner />
  if (init.error) return <PageBody><Alert kind="error">{init.error.message}</Alert></PageBody>
  const imp = dir === 'import'; const dirName = imp ? 'Import' : 'Export'
  const title = id ? `Ubah data ${dirName}` : 'Isi data Exim'
  const total = shipmentTotal(f, dir); const tax = Number(f.bm) + Number(f.ppn) + Number(f.pph)
  const fields = { value: f, onChange: setF, disabled: !canEdit }
  const costs: [string, number][] = imp ? [['Freight Cost', Number(f.freight_cost)], ['BM + PPN + PPH', tax], ['Duty Tax', Number(f.duty_tax)], ['Biaya PH & Storage', Number(f.ph_storage_cost)]] : [['Freight Cost', Number(f.freight_cost)]]
  return (
    <>
      <PageHeader title={title} crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim', to: '/purchasing/exim' }, { label: title }]}
        subtitle="Satu isian untuk item PO/RO yang dipilih (boleh lintas PO/RO). Semua biaya manual dalam IDR dan dibagi ke item sesuai nilai barang. Setelah disimpan, datanya dapat disimpan sebagai PDF."
        actions={<div className="flex gap-2">
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav(id ? `/purchasing/exim/${id}` : '/purchasing/exim')}>Kembali</Button>
          {id && canEdit && <Button v="danger" icon={Trash2} onClick={() => setAskDel(true)}>Hapus</Button>}
        </div>} />
      <PageBody>
        {!canEdit && <Alert kind="warn">Hanya Purchasing yang dapat mengisi data Exim.</Alert>}
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-4" onKeyDown={enterNext}>
            {!id && <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Jenis pengiriman">
              {([['import', 'Import', 'Barang masuk ke AVTEK', PlaneLanding], ['export', 'Export', 'Barang dikirim ke vendor', PlaneTakeoff]] as const).map(([v, label, desc, Icon]) => (
                <button key={v} type="button" role="radio" aria-checked={dir === v} onClick={() => changeDir(v)}
                  className={cx('flex items-center gap-3 rounded-xl border bg-white px-4 py-3 text-left transition', dir === v ? 'border-brand-500 ring-1 ring-brand-500' : 'border-ink-200 hover:border-ink-400')}>
                  <Icon size={20} className={dir === v ? 'text-brand-600' : 'text-ink-400'} />
                  <span><span className="block text-[14px] font-bold text-ink-800">{label}</span><span className="block text-xs text-ink-500">{desc}</span></span>
                </button>))}
            </div>}

            <Section n={1} title="Item PO/RO" hint="Isi Qty dikirim. Item dengan sisa qty dapat dipilih lagi untuk pengiriman berikutnya."
              right={canEdit && <Button size="sm" v="secondary" aria-expanded={pickOpen} onClick={() => setPickOpen(!pickOpen)}>{pickOpen ? 'Tutup daftar' : 'Tambah / ubah item'}<ChevronDown size={14} className={cx('transition-transform', pickOpen && 'rotate-180')} /></Button>}>
              <div className="px-4 py-3">
                {!picked.length ? <p className="text-[13px] text-ink-500">Belum ada item. Centang item pada daftar di bawah.</p> : (
                  <ul className="max-h-80 divide-y divide-ink-100 overflow-y-auto">
                    {picked.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-[12.5px]">
                        <span className="min-w-52 flex-1"><DocNo>{r.doc_no}</DocNo> <span className="text-ink-500">line {r.line_no}</span> <span className="font-mono">{r.pn}</span><span className="block text-xs text-ink-500">{r.description}</span></span>
                        <span className="flex items-center gap-2"><NumberInput label={`Qty dikirim ${r.doc_no} line ${r.line_no}`} className="w-24" disabled={!canEdit} invalid={!(r.ship_qty > 0) || r.ship_qty > maxOf(r)} value={r.ship_qty} onChange={(q) => setQty(r.id, q)} />
                          <span className="tabular min-w-20 whitespace-nowrap text-ink-500">/ {fmtQty(maxOf(r))} {r.uom}</span></span>
                        {canEdit && <button type="button" aria-label={`Lepas ${r.doc_no} line ${r.line_no}`} className="rounded p-1 text-ink-400 hover:bg-ink-200 hover:text-ink-700" onClick={() => toggle(r)}><X size={14} /></button>}
                      </li>))}
                  </ul>)}
              </div>
              {canEdit && pickOpen && <div className="border-t border-ink-200" onKeyDown={(e) => { if (e.key === 'Enter') e.stopPropagation() }}>
                <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="No. PO/RO, vendor, PN, S/N, AWB" />
                  <FilterSelect label="Dokumen" value={doc} onChange={setDoc} options={['PO', 'RO']} />
                  <FilterSelect label="Item" value={freeOnly} onChange={setFreeOnly} options={[{ value: 'free', label: 'Masih ada sisa qty' }, { value: 'all', label: 'Semua item' }]} /></Toolbar>
                <div className="px-3 pb-2"><Button size="sm" v="ghost" disabled={!free.length} onClick={togglePage}>{allOn ? 'Lepas semua di halaman ini' : 'Pilih semua di halaman ini'}</Button></div>
                <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={toggle}
                  empty={<EmptyState title="Tidak ada item PO/RO pada filter ini" />} />
                <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
              </div>}
            </Section>

            <Section n={2} title="Pengiriman" hint="Sesuai AWB.">
              <div className="grid gap-4 p-4 sm:grid-cols-3"><EximFields defs={EXIM_SHIP[dir]} {...fields} /></div>
            </Section>

            {imp && <Section n={3} title="Dokumen PIB" hint="Sesuai dokumen bea cukai.">
              <div className="grid gap-4 p-4 sm:grid-cols-2"><EximFields defs={EXIM_PIB} {...fields} /></div>
            </Section>}

            <Section n={imp ? 4 : 3} title="Biaya" hint="Semua dalam IDR. Kosongkan bila tidak ada.">
              <div className="space-y-3 p-4">
                <Box title="Ongkos kirim"><EximFields defs={EXIM_FREIGHT} {...fields} /></Box>
                {imp && <><Box title="Pajak impor" total={tax}><EximFields defs={EXIM_TAX} {...fields} /></Box>
                  <Box title="Biaya lain"><EximFields defs={EXIM_OTHER} {...fields} /></Box></>}
              </div>
            </Section>

            <Section n={imp ? 5 : 4} title="Catatan">
              <div className="p-4"><Field label="Catatan Exim" hint="Mis. forwarder, status bea cukai.">{(fid) => <textarea id={fid} className="input min-h-16" disabled={!canEdit} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field></div>
            </Section>
          </div>

          <div className="xl:sticky xl:top-20">
            <Card title={`Ringkasan ${dirName}`}>
              <dl className="space-y-2 text-[13px]">
                <div className="flex justify-between gap-3"><dt className="text-ink-500">Item terpilih</dt><dd className="font-semibold tabular">{picked.length}</dd></div>
                <div className="flex justify-between gap-3 border-b border-ink-200 pb-2"><dt className="text-ink-500">No. AWB</dt><dd className="min-w-0 break-all text-right font-mono text-[12px]">{f.awb || '-'}</dd></div>
                {costs.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-ink-500">{k}</dt><dd className="tabular">{v ? fmtMoney(v, 'IDR') : '-'}</dd></div>)}
                <div className="flex flex-wrap justify-between gap-x-3 border-t border-ink-200 pt-2 text-[14px] font-bold"><dt>Total biaya</dt><dd className="tabular">{fmtMoney(total, 'IDR')}</dd></div>
              </dl>
              <p className="mt-2 text-xs text-ink-500">Dibagi ke item terpilih sesuai nilai barang yang dikirim.{imp && ' Nilai FOB PIB tidak dijumlahkan.'}</p>
              {err && <div className="mt-3"><Alert kind="error">{err}</Alert></div>}
              {canEdit && <Button className="mt-4 w-full" icon={Save} busy={act.busy} onClick={() => void save()}>Simpan</Button>}
            </Card>
          </div>
        </div>
      </PageBody>
      <ConfirmDialog open={askDel} title="Hapus data Exim?" tone="danger" confirmLabel="Hapus" busy={del.busy} onClose={() => setAskDel(false)} onConfirm={() => void remove()}>
        Data {dir === 'export' ? 'Export' : 'Import'} ini dilepas dari {picked.length} item dan biayanya tidak lagi dihitung ke Total biaya PO/RO. Tercatat di audit trail.
      </ConfirmDialog>
    </>
  )
}
