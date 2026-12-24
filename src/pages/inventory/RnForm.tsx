import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ArrowLeft, Copy, Plus, Send, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { listAll, must, rpc, uploadAttachment } from '@/services/db'
import { PendingFiles } from '@/components/FilePreview'
import { fmtQty, today } from '@/lib/format'
import { searchTerm } from '@/lib/rules'
import type { Customer, MissingItem, PartNumber, PurchaseOrder, RepairOrder, RoItem, ShopLine } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field, Tabs } from '@/components/ui/primitives'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { useToast } from '@/components/ui/overlay'
import { CustomerPicker, PnPicker } from '@/components/shared'
import { UomInput } from '@/components/Uom'
import { ItemImportButton, mergeImported, type ImportFull, type ImportedItem } from '@/components/ItemImport'
import { matchCustomer, MISSING_MAX, parseRnBook, RN_ITEM_FIELDS, rnItemSheets, rnTemplate } from '@/lib/rnImport'
import { pnKey } from '@/lib/stockImport'
import { NumberInput } from '@/components/ui/NumberInput'

type Source = 'PO' | 'RO' | 'US'
interface Outstanding { po_item_id: string; pn: string; description: string; qty: number; qty_outstanding: number; uom: string }
type Decision = '' | 'Accepted' | 'Hold' | 'Rejected'
/** isNew: PN belum ada di Master — diajukan ke Engineering saat RN disimpan (0096). */
interface Line { decision: Decision; inspection_note: string; ref: string; part_number_id: string | null; isNew?: boolean; pn: string; description: string; uom?: string; max: number; qty: number; sn: string; conform: boolean; batch_lot: string; condition: string; shelf_life: string; expiry_date: string; manufacturer: string; location: string; location_rack: string }
type Missing = MissingItem & { isNew?: boolean }
const NEW_PN_HINT = 'PN belum ada di Master: diajukan ke Engineering (menu Pengajuan PN) saat RN disimpan, lalu tertaut otomatis setelah didaftarkan.'
const blankUs = (): Line => ({ decision: '', inspection_note: '', ref: '', part_number_id: null, pn: '', description: '', max: Infinity, qty: 1, sn: '', conform: true, batch_lot: '', condition: '', shelf_life: '', expiry_date: '', manufacturer: '', location: '', location_rack: '' })

/** Hasil inspeksi per item, wajib saat RN dibuat (Pak Donny): Accept / Hold / Reject; catatan wajib untuk Hold & Reject. */
function DecisionPicker({ l, src, onChange }: { l: Line; src: Source; onChange: (p: Partial<Line>) => void }) {
  const opts: [Exclude<Decision, ''>, string, string][] = [['Accepted', 'Accept', 'border-emerald-500 bg-emerald-50 text-emerald-700'], ['Hold', 'Hold', 'border-amber-500 bg-amber-50 text-amber-700'], ['Rejected', 'Reject', 'border-signal-500 bg-signal-50 text-signal-600']]
  const hint = l.decision === 'Hold' ? (src === 'US' ? 'Komponen customer ditahan sampai customer melengkapi kekurangannya (tanpa PDR).' : 'Barang masuk lot Hold (tidak dihitung stok) dan wajib dibuatkan PDR dari halaman RN.')
    : l.decision === 'Rejected' ? (src === 'US' ? 'Komponen dikembalikan ke customer.' : 'Barang dikembalikan; tidak masuk stok.')
    : l.decision === 'Accepted' ? (src === 'US' ? 'Lolos inspeksi; tercatat di US Component (tidak menambah stok).' : src === 'RO' ? 'Diterima kembali dari vendor; Temporary Stock, tidak menambah stok.' : 'Masuk stok tersedia.') : ''
  return (
    <div className="grid gap-2 rounded-lg bg-ink-50 p-2 sm:col-span-6 lg:col-span-12 lg:grid-cols-12">
      <div className="lg:col-span-5">
        <p className="mb-1 text-xs font-semibold text-ink-700">Hasil inspeksi <span className="text-signal-500">*</span></p>
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Hasil inspeksi">{opts.map(([v, label, on]) => (
          <button key={v} type="button" role="radio" aria-checked={l.decision === v} onClick={() => onChange({ decision: v })}
            className={`min-h-9 rounded-lg border px-3 text-[13px] font-semibold ${l.decision === v ? on : 'border-ink-200 bg-white text-ink-600 hover:bg-ink-100'}`}>{label}</button>))}</div>
        {hint && <p className="mt-1 text-[11.5px] text-ink-600">{hint}</p>}
      </div>
      <Field label="Catatan inspeksi" required={l.decision === 'Hold' || l.decision === 'Rejected'} className="lg:col-span-7">{(id) => <input id={id} className="input" value={l.inspection_note} onChange={(e) => onChange({ inspection_note: e.target.value })} placeholder={l.decision === 'Accepted' || !l.decision ? 'Opsional' : 'mis. tanpa 8130-3, PN/SN tidak sesuai, cacat'} />}</Field>
    </div>
  )
}

export default function RnForm() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const toast = useToast(); const act = useAction(); const { session, profile } = useAuth()
  const [src, setSrc] = useState<Source>((sp.get('source') as Source) || 'PO')
  const [po, setPo] = useState<PurchaseOrder | null>(null); const [ro, setRo] = useState<RepairOrder | null>(null); const [cust, setCust] = useState<Customer | null>(null)
  const [lines, setLines] = useState<Line[]>(src === 'US' ? [blankUs()] : [])
  const [h, setH] = useState({ your_ref: '', your_ref_date: '', our_ref: '', our_ref_date: '', nonconformity: '', suggestion: '', shop_line: 'Workshop' as ShopLine })
  const [docs, setDocs] = useState({ po: false, dn: false, tag: false, other: false })
  const [others, setOthers] = useState('')
  const [missing, setMissing] = useState<Missing[]>([]); const [files, setFiles] = useState<File[]>([]); const [err, setErr] = useState<string | null>(null)

  const loadPo = useCallback(async (id: string) => {
    const o = await must<PurchaseOrder>(sb().from('purchase_orders').select('id, no, po_date, vendor_name, status').eq('id', id).single())   // tanpa harga (Store)
    const out = await must<Outstanding[]>(sb().from('v_po_outstanding').select('po_item_id, pn, description, qty, qty_outstanding, uom').eq('po_id', id))
    setPo(o); setH((x) => ({ ...x, our_ref: o.no, our_ref_date: o.po_date }))
    setLines(out.filter((i) => i.qty_outstanding > 0).map((i) => ({ ...blankUs(), ref: i.po_item_id, pn: i.pn, description: i.description, uom: i.uom, max: i.qty_outstanding, qty: i.qty_outstanding })))
  }, [])
  const loadRo = useCallback(async (id: string) => {
    const r = await must<RepairOrder>(sb().from('repair_orders').select('id, no, ro_date, vendor_name, status').eq('id', id).single())
    const items = await must<RoItem[]>(sb().from('ro_items').select('id, line_no, pn, description, sn, qty, uom, qty_received').eq('ro_id', id).order('line_no'))
    setRo(r); setH((x) => ({ ...x, our_ref: r.no, our_ref_date: r.ro_date }))
    setLines(items.filter((i) => i.qty_received < i.qty).map((i) => ({ ...blankUs(), ref: i.id, pn: i.pn, description: i.description, uom: i.uom, sn: i.sn, max: i.qty - i.qty_received, qty: i.qty - i.qty_received })))
  }, [])
  useEffect(() => {
    const p = sp.get('po'), r = sp.get('ro')
    if (p) void loadPo(p).catch((e: Error) => setErr(e.message)); else if (r) void loadRo(r).catch((e: Error) => setErr(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const switchSrc = (s: Source) => { setSrc(s); setPo(null); setRo(null); setCust(null); setLines(s === 'US' ? [blankUs()] : []); setH((x) => ({ ...x, our_ref: '', our_ref_date: '' })) }
  const searchPo = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('purchase_orders').select('id, no, vendor_name, status').in('status', ['Issued', 'Partially Received']).order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`no.ilike.*${s}*,vendor_name.ilike.*${s}*`)
    return (await must<Pick<PurchaseOrder, 'id' | 'no' | 'vendor_name' | 'status'>[]>(r)).map((o) => ({ value: o.id, label: o.no, sub: `${o.vendor_name} · ${o.status}` }))
  }, [])
  const searchRo = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('repair_orders').select('id, no, vendor_name, status').in('status', ['Issued', 'Partially Received']).order('created_at', { ascending: false }).limit(25)
    const s = searchTerm(q); if (s) r = r.or(`no.ilike.*${s}*,vendor_name.ilike.*${s}*`)
    return (await must<Pick<RepairOrder, 'id' | 'no' | 'vendor_name' | 'status'>[]>(r)).map((o) => ({ value: o.id, label: o.no, sub: `${o.vendor_name} · ${o.status}` }))
  }, [])
  const setM = (i: number, p: Partial<Missing>) => setMissing((x) => x.map((m, k) => (k === i ? { ...m, ...p } : m)))
  const setL = (i: number, p: Partial<Line>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)))
  /** Import satu RN lengkap: header, dokumen, missing item, dan customer (baru → Master Customer, sama seperti "Tambah customer baru"). */
  const full = useMemo<ImportFull>(() => ({
    template: rnTemplate, itemSheets: rnItemSheets,
    intro: ['Satu file untuk satu RN: sheet RN mengisi header, customer, dan dokumen; sheet Missing Item mengisi (9). Sel kosong tidak mengubah isian form.', 'Customer yang belum terdaftar disimpan ke Master Customer. Komponen dengan PN baru ditahan (belum dapat dibuatkan Job Order) sampai Engineering mendaftarkan PN-nya.'],
    check: async (book) => {
      const b = parseRnBook(book, today()); const errors = [...b.errors]
      const found = b.customer ? matchCustomer(await listAll<Customer>({ table: 'customers', select: '*', order: { col: 'name', asc: true } }), b.customer) : null
      if (found && !found.active) errors.push(`Customer ${found.name} berstatus Deactive. Hubungi Maintenance Manager untuk mengaktifkan.`)
      const codes = [...new Set(b.missing.flatMap((m) => [m.pn, pnKey(m.pn)]).filter(Boolean))]
      const pns = codes.length ? await must<PartNumber[]>(sb().from('part_numbers').select('*').in('pn', codes)) : []
      const add = b.missing.map((m): Missing => {
        const same = pns.filter((x) => pnKey(x.pn) === pnKey(m.pn)); const p = same.find((x) => x.active) ?? same[0]
        if (p && !p.active) errors.push(`Missing Item baris ${m.line}: PN ${p.pn} berstatus Inactive.`)
        if (p) return { part_number_id: p.id, pn: p.pn, desc: p.description, qty: m.qty }
        if (m.pn && !m.desc) errors.push(`Missing Item baris ${m.line}: PN ${m.pn} belum terdaftar, DESCRIPTION wajib diisi.`)
        return { part_number_id: null, isNew: true, pn: m.pn, desc: m.desc, qty: m.qty }
      })
      if (b.missing.length <= MISSING_MAX && missing.length + add.length > MISSING_MAX) errors.push(`Missing Item maksimal ${MISSING_MAX} baris; di form sudah ada ${missing.length}.`)
      const rows: [string, string][] = [['Customer', !b.customer ? 'Tidak ada di file, pilih di form' : found ? found.name : `${b.newCustomer.name} (customer baru, disimpan ke Master Customer)`],
        ['Jalur', b.head.shop_line ?? ''], ['(4) Your Ref', b.head.your_ref ?? ''], ['(5) Date', b.head.your_ref_date ?? ''], ['(6) Our Ref', b.head.our_ref ?? ''],
        ['(9) Missing Item', add.map((m) => `${m.pn} (${m.qty})${m.isNew ? ' PN baru' : ''}`).join(', ')],
        ['(10) Document Received', ([['po', 'PO/RO/WO'], ['dn', 'Delivery Note'], ['tag', 'Identification/Unserviceable Tag'], ['other', 'Other']] as const).filter(([k]) => b.docs[k]).map(([, l]) => l).join(', ')],
        ['Others', b.others], ['(11) Non-Conformity', b.head.nonconformity ?? ''], ['(12) Suggestion', b.head.suggestion ?? '']]
      return {
        errors, view: <dl className="grid gap-x-6 gap-y-1 rounded-lg bg-ink-50 p-3 sm:grid-cols-2">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-40 shrink-0 text-ink-500">{k}</dt><dd className="min-w-0 break-words font-medium">{v}</dd></div>)}</dl>,
        apply: async () => {
          if (b.customer) setCust(found ?? await must<Customer>(sb().from('customers').select('*').eq('id', await rpc<string>('customer_quick_create', { p: b.newCustomer })).single()))
          setH((x) => ({ ...x, ...b.head })); setDocs((x) => ({ ...x, ...b.docs })); if (b.others) setOthers(b.others)
          if (add.length) setMissing((x) => [...x, ...add])
        },
      }
    },
  }), [missing.length])
  const submit = () => act.run(async () => {
    setErr(null)
    if (src === 'PO' && !po) return setErr('Pilih PO yang diterima.')
    if (src === 'RO' && !ro) return setErr('Pilih RO yang diterima kembali.')
    if (src === 'US' && !cust) return setErr('Pilih customer pemilik komponen.')
    const used = lines.filter((l) => l.qty > 0)
    if (!used.length) return setErr('Isi qty diterima minimal satu item.')
    const badUs = src === 'US' ? used.findIndex((l) => !l.part_number_id && !(l.isNew && l.pn.trim() && l.description.trim())) : -1
    if (badUs >= 0) return setErr(`Komponen ${badUs + 1}: pilih Part Number dari Master, atau ajukan PN baru dengan Description.`)
    const badM = missing.findIndex((m) => (!m.part_number_id && !(m.isNew && m.pn.trim() && m.desc.trim())) || !m.qty.trim())
    if (badM >= 0) return setErr(`Missing item ${badM + 1}: pilih Part Number dari Master (atau ajukan PN baru dengan Description) dan isi Qty, atau hapus barisnya.`)
    const sum: Record<string, number> = {}; used.forEach((l) => { sum[l.ref] = (sum[l.ref] ?? 0) + l.qty })
    const over = used.find((l) => src !== 'US' && sum[l.ref] > l.max)
    if (over) return setErr(`Total qty ${over.pn} (${fmtQty(sum[over.ref])}) melebihi outstanding (${fmtQty(over.max)}).`)
    const noDec = used.findIndex((l) => !l.decision)
    if (noDec >= 0) return setErr(`Item ${noDec + 1}: pilih hasil inspeksi Accept, Hold, atau Reject.`)
    const noNote = used.findIndex((l) => l.decision !== 'Accepted' && !l.inspection_note.trim())
    if (noNote >= 0) return setErr(`Item ${noNote + 1}: catatan inspeksi wajib untuk Hold / Reject.`)
    try {
      const insp = (l: Line) => ({ decision: l.decision, inspection_note: l.inspection_note.trim(), location: l.location, location_rack: l.location_rack })
      const id = await rpc<string>('rn_create_inspected', {
        p: { source: src, po_id: po?.id ?? null, ro_id: ro?.id ?? null, customer_id: cust?.id ?? null, ...h, your_ref_date: h.your_ref_date || null, our_ref_date: null, docs_received: docs, missing_items: missing.filter((m) => m.part_number_id || m.isNew).map((m) => ({ desc: m.desc.trim(), pn: m.pn.trim(), qty: m.qty, part_number_id: m.part_number_id || null })) },
        p_items: used.map((l) => ({ ...insp(l), ...(src === 'PO' ? { po_item_id: l.ref, qty: l.qty, uom: l.uom, sn: l.sn, conform: l.conform, batch_lot: l.batch_lot, condition: l.condition, shelf_life: l.shelf_life, expiry_date: l.expiry_date || null }
          : src === 'RO' ? { ro_item_id: l.ref, qty: l.qty, uom: l.uom, sn: l.sn, conform: l.conform, condition: l.condition }
            : { part_number_id: l.part_number_id, ...(l.isNew ? { pn: l.pn.trim(), description: l.description.trim() } : {}), uom: l.uom, sn: l.sn, qty: l.qty, conform: l.conform, manufacturer: l.manufacturer }) })),
      })
      // isian tambahan per item (tidak dicetak): Location, Rack, Condition, Expired Date
      const extra = used.map((l, k) => ({ line_no: k + 1, location: l.location, location_rack: l.location_rack, ...(src === 'US' ? { condition: l.condition, expiry_date: l.expiry_date } : {}) }))
        .filter((x) => Object.entries(x).some(([key, v]) => key !== 'line_no' && String(v ?? '').trim() !== ''))
      let upErr = ''
      if (others.trim()) await rpc('rn_set_extra', { p_id: id, p: { others_note: others.trim() } }).catch((e: Error) => { upErr += ` Others: ${e.message}` })
      if (extra.length) await rpc('rn_items_set_extra', { p_rn_id: id, p_lines: extra }).catch((e: Error) => { upErr += ` Isian tambahan: ${e.message}` })
      for (const f of files) { try { await uploadAttachment('rn', id, f, session!.user.id) } catch (e) { upErr += ` ${(e as Error).message}` } }
      const hold = used.some((l) => l.decision === 'Hold')
      toast(upErr || (hold && src !== 'US') ? 'warning' : 'success', upErr ? `RN tersimpan, tetapi sebagian lampiran gagal:${upErr}`
        : hold ? (src === 'US' ? 'RN tersimpan. Item Hold menunggu customer melengkapi kekurangannya.' : 'RN tersimpan. Item Hold wajib dibuatkan PDR (tombol Buat PDR di halaman RN).')
          : src === 'US' ? 'RN dicatat; komponen masuk US Component Monitoring.' : 'RN dibuat dan hasil inspeksi tercatat.')
      nav(`/receiving/${id}`)
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Buat Receiving Notice (AT-008-R2)" crumbs={[{ label: 'Inventory' }, { label: 'Receiving Notice', to: '/receiving' }, { label: 'Baru' }]} actions={<Button v="secondary" icon={ArrowLeft} onClick={() => nav(-1)}>Kembali</Button>} />
      <PageBody>
        <Card>
          <Tabs value={src} onChange={switchSrc} tabs={[{ value: 'PO', label: 'Berdasarkan PO' }, { value: 'RO', label: 'Berdasarkan RO' }, { value: 'US', label: 'US Component (Customer)' }]} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {src === 'PO' && <Field label="Purchase Order" required className="sm:col-span-2">{(id) => <AsyncCombobox id={id} value={po?.id ?? null} label={po?.no} search={searchPo} onChange={(o) => o ? void loadPo(o.value).catch((e: Error) => setErr(e.message)) : (setPo(null), setLines([]))} placeholder="Cari PO outstanding…" />}</Field>}
            {src === 'RO' && <Field label="Repair Order" required className="sm:col-span-2">{(id) => <AsyncCombobox id={id} value={ro?.id ?? null} label={ro?.no} search={searchRo} onChange={(o) => o ? void loadRo(o.value).catch((e: Error) => setErr(e.message)) : (setRo(null), setLines([]))} placeholder="Cari RO aktif…" />}</Field>}
            {src === 'US' && <><Field label="(3) Supplier / Cust — customer" required className="sm:col-span-2" hint="Cari dari Master Customer. Bila belum ada, ketik namanya lalu pilih “Tambah customer baru”.">{(id) => <CustomerPicker id={id} allowCreate value={cust?.id ?? null} label={cust?.name} onChange={setCust} />}</Field>
              <Field label="Jalur">{(id) => <select id={id} className="input" value={h.shop_line} onChange={(e) => setH({ ...h, shop_line: e.target.value as ShopLine })}><option>Workshop</option><option>Hangar</option></select>}</Field></>}
            <Field label="(4) Your Ref">{(id) => <input id={id} className="input" value={h.your_ref} onChange={(e) => setH({ ...h, your_ref: e.target.value })} />}</Field>
            <Field label="(5) Date — dokumen Your Ref" hint="Tanggal dokumen referensi (4) / (3), mis. tanggal Delivery Note atau WO customer.">{(id) => <input id={id} type="date" max={today()} className="input" value={h.your_ref_date} onChange={(e) => setH({ ...h, your_ref_date: e.target.value })} />}</Field>
            <Field label="(6) Our Ref" hint={src === 'US' ? 'Boleh dikosongkan: otomatis terisi nomor JO setelah JO diterbitkan dari RN ini.' : undefined}>{(id) => <input id={id} className="input" value={h.our_ref} onChange={(e) => setH({ ...h, our_ref: e.target.value })} />}</Field>
            <Field label="Received by" hint={profile?.signature ? 'Tanda tangan digital Anda ikut tercetak.' : 'Belum ada tanda tangan digital — atur di halaman Profil.'}>{(id) => <input id={id} className="input" value={profile?.full_name ?? ''} disabled readOnly />}</Field>
            <Field label="(7) Tanggal RN diterbitkan" hint="Otomatis: tanggal RN dibuat.">{(id) => <input id={id} className="input" value={today()} disabled readOnly />}</Field>
          </div>
        </Card>
        <Card title="(8) Item diterima" subtitle={(src === 'US' ? 'Komponen customer dicatat di US Component Monitoring dan tidak menambah stok.' : src === 'RO' ? 'Barang RO dicatat sebagai Temporary Stock dan tidak menambah stok. Hanya RO lama yang stoknya sudah dipotong DO yang masuk stok lagi saat Accept.' : 'Qty tidak boleh melebihi outstanding (memperhitungkan penerimaan sebelumnya & barang yang masih diinspeksi/Hold). Data shelf life/expiry/kondisi disimpan internal dan tidak dicetak.') + ' Hasil inspeksi (Accept / Hold / Reject) wajib dipilih per item.'}
          actions={src === 'US' && <><ItemImportButton title="RN US Component" fields={RN_ITEM_FIELDS} rule="new" full={full} rowError={(r) => (Number.isInteger(r.qty) ? '' : 'Qty komponen harus bilangan bulat.')}
            onAdd={(its: ImportedItem[]) => { setLines((x) => mergeImported(x, (l) => !l.part_number_id && !l.pn, its.map(({ row: r, pn: p }): Line => ({ ...blankUs(), ...(p ? { part_number_id: p.id, pn: p.pn, description: p.description, uom: r.uom || p.uom } : { isNew: true, pn: r.pn.trim().toUpperCase(), description: r.description.trim().toUpperCase(), uom: r.uom || 'Each' }),
              conform: r.conform, decision: r.decision, inspection_note: r.insp_note.toUpperCase(),
              sn: r.sn, qty: r.qty, manufacturer: r.manufacturer || p?.manufacturer || '', condition: r.condition, expiry_date: r.expiry, location: r.store, location_rack: r.rack }))))
              toast('success', `${its.length} komponen ditambahkan dari Excel.${its.some((x) => !x.row.decision) ? ' Pilih hasil inspeksi per item.' : ' Periksa kembali, lalu simpan RN.'}`) }} />
            <Button size="sm" v="secondary" icon={Plus} onClick={() => setLines([...lines, blankUs()])}>Tambah komponen</Button></>}>
          {lines.length === 0 ? <p className="text-[13px] text-ink-500">{src === 'US' ? '' : 'Pilih dokumen sumber untuk menampilkan item outstanding.'}</p> : <div className="space-y-2">{lines.map((l, i) => (
            <div key={i} className="grid items-end gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-6 lg:grid-cols-12">
              {src === 'US' ? <>
                <Field label={l.isNew ? 'Part Number (PN baru)' : 'Part Number (Master PN)'} required className="sm:col-span-3 lg:col-span-3">{(id) => l.isNew
                  ? <div className="flex gap-1"><input id={id} className="input font-mono uppercase" value={l.pn} onChange={(e) => setL(i, { pn: e.target.value.toUpperCase() })} />
                    <Button v="ghost" size="sm" onClick={() => setL(i, { isNew: false, pn: '', description: '', uom: undefined })}>Batal</Button></div>
                  : <PnPicker id={id} value={l.part_number_id} label={l.pn || undefined} invalid={!!err && !l.part_number_id} onChange={(p) => setL(i, p ? { part_number_id: p.id, pn: p.pn, description: p.description, uom: p.uom, manufacturer: p.manufacturer || l.manufacturer } : { part_number_id: null, pn: '', description: '', uom: undefined })}
                    onRequestNew={(q) => setL(i, { isNew: true, part_number_id: null, pn: q.trim().toUpperCase(), description: '', uom: 'Each' })} />}</Field>
                <Field label="Description" required={l.isNew} className="sm:col-span-3 lg:col-span-2">{(id) => <input id={id} className="input" value={l.description} disabled={!l.isNew} readOnly={!l.isNew} onChange={(e) => setL(i, { description: e.target.value })} placeholder={l.isNew ? 'Wajib untuk PN baru' : 'Otomatis dari Master PN'} />}</Field>
                <Field label="Serial No" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
                <Field label="Manufacture" className="sm:col-span-2 lg:col-span-2" hint="Otomatis dari Master PN; dapat diubah.">{(id) => <input id={id} className="input" value={l.manufacturer} onChange={(e) => setL(i, { manufacturer: e.target.value })} />}</Field>
                <Field label="Qty" className="sm:col-span-1 lg:col-span-1">{(id) => <NumberInput id={id} integer value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
                <label className="flex min-h-10 items-center gap-2 text-[13px] sm:col-span-1 lg:col-span-1"><input type="checkbox" className="size-4 accent-brand-500" checked={l.conform} onChange={(e) => setL(i, { conform: e.target.checked })} />Conform</label>
                <div className="flex justify-end lg:col-span-1">{lines.length > 1 && <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />}</div>
                {l.isNew && <div className="grid items-end gap-2 rounded-lg bg-amber-50 p-2 sm:col-span-6 sm:grid-cols-6 lg:col-span-12 lg:grid-cols-12">
                  <Field label="UOM" className="sm:col-span-2 lg:col-span-2">{(id) => <UomInput id={id} value={l.uom ?? ''} onChange={(v) => setL(i, { uom: v })} />}</Field>
                  <p className="text-[12px] text-amber-800 sm:col-span-4 lg:col-span-10">{NEW_PN_HINT} {src === 'US' && 'Job Order belum dapat diterbitkan sampai PN terdaftar.'}</p>
                </div>}
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500 sm:col-span-6 lg:col-span-12">Isian tambahan (tidak dicetak)</p>
                <Field label="Location" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input" value={l.location} onChange={(e) => setL(i, { location: e.target.value })} placeholder="mis. Gudang A" />}</Field>
                <Field label="Location Rack" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input" value={l.location_rack} onChange={(e) => setL(i, { location_rack: e.target.value })} placeholder="mis. R-03" />}</Field>
                <Field label="Condition" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} className="input" value={l.condition} onChange={(e) => setL(i, { condition: e.target.value })} placeholder="mis. U/S, AR" />}</Field>
                <Field label="Expired Date" className="sm:col-span-3 lg:col-span-3">{(id) => <input id={id} type="date" className="input" value={l.expiry_date} onChange={(e) => setL(i, { expiry_date: e.target.value })} />}</Field>
              </> : <>
                <div className="sm:col-span-6 lg:col-span-3"><p className="font-mono text-[13px]">{l.pn}</p><p className="text-xs text-ink-500">{l.description} · outstanding {fmtQty(l.max)}</p></div>
                <Field label="Qty diterima" className="sm:col-span-2 lg:col-span-1">{(id) => <NumberInput id={id} value={l.qty} onChange={(n) => setL(i, { qty: n })} />}</Field>
                <Field label="UOM" className="sm:col-span-1 lg:col-span-1" hint="Stok masuk per PN + UOM.">{(id) => <UomInput id={id} value={l.uom ?? ''} onChange={(v) => setL(i, { uom: v })} />}</Field>
                <Field label="Serial No" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={l.sn} onChange={(e) => setL(i, { sn: e.target.value })} />}</Field>
                <label className="flex min-h-10 items-center gap-2 text-[13px] sm:col-span-2 lg:col-span-1"><input type="checkbox" className="size-4 accent-brand-500" checked={l.conform} onChange={(e) => setL(i, { conform: e.target.checked })} />Conform</label>
                {src === 'PO' && <>
                  <Field label="Batch / lot" className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} className="input" value={l.batch_lot} onChange={(e) => setL(i, { batch_lot: e.target.value })} />}</Field>
                  <Field label="Kondisi" className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} className="input" value={l.condition} onChange={(e) => setL(i, { condition: e.target.value })} placeholder="NEW" />}</Field>
                  <Field label="Shelf life" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} className="input" value={l.shelf_life} onChange={(e) => setL(i, { shelf_life: e.target.value })} />}</Field>
                  <Field label="Expiry" className="sm:col-span-1 lg:col-span-1">{(id) => <input id={id} type="date" className="input" value={l.expiry_date} onChange={(e) => setL(i, { expiry_date: e.target.value })} />}</Field>
                  {src === 'PO' && <>                  <Field label="Location" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.location} onChange={(e) => setL(i, { location: e.target.value })} />}</Field>
                  <Field label="Location Rack" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.location_rack} onChange={(e) => setL(i, { location_rack: e.target.value })} />}</Field></>}
                </>}
                {src === 'RO' && <>
                  <Field label="Kondisi" className="sm:col-span-2 lg:col-span-1" hint="mis. OH, Rep, SV">{(id) => <input id={id} className="input uppercase" value={l.condition} onChange={(e) => setL(i, { condition: e.target.value })} />}</Field>
                  <Field label="Location" className="sm:col-span-2 lg:col-span-2">{(id) => <input id={id} className="input" value={l.location} onChange={(e) => setL(i, { location: e.target.value })} />}</Field>
                  <Field label="Location Rack" className="sm:col-span-2 lg:col-span-1">{(id) => <input id={id} className="input" value={l.location_rack} onChange={(e) => setL(i, { location_rack: e.target.value })} />}</Field>
                </>}
                <div className="flex justify-end gap-1 lg:col-span-1">
                  <Button v="ghost" size="sm" icon={Copy} title="Pecah baris (mis. beberapa S/N)" onClick={() => setLines([...lines.slice(0, i + 1), { ...l, qty: 0, sn: '' }, ...lines.slice(i + 1)])} aria-label="Pecah baris" />
                  <Button v="ghost" size="sm" icon={Trash2} onClick={() => setLines(lines.filter((_, k) => k !== i))} aria-label="Hapus" />
                </div>
              </>}
            </div>))}</div>}
        </Card>
        <Card title="(9) Missing Item · (10) Document Received · (11)–(12)">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-ink-700">(9) Missing Item (maks. 6)</p>
              {missing.map((m, i) => (
                <div key={i} className="grid grid-cols-12 items-end gap-2 rounded-xl border border-ink-200 p-2">
                  <Field label={m.isNew ? 'Part Number (PN baru)' : 'Part Number (Master PN)'} className="col-span-12 sm:col-span-5">{(id) => m.isNew
                    ? <div className="flex gap-1"><input id={id} className="input font-mono uppercase" value={m.pn} onChange={(e) => setM(i, { pn: e.target.value.toUpperCase() })} />
                      <Button v="ghost" size="sm" onClick={() => setM(i, { isNew: false, pn: '', desc: '' })}>Batal</Button></div>
                    : <PnPicker id={id} value={m.part_number_id ?? null} label={m.pn || undefined} onChange={(p) => setM(i, p ? { part_number_id: p.id, pn: p.pn, desc: p.description } : { part_number_id: null, pn: '', desc: '' })}
                      onRequestNew={(q) => setM(i, { isNew: true, part_number_id: null, pn: q.trim().toUpperCase(), desc: '' })} />}</Field>
                  <Field label="Description" required={m.isNew} className="col-span-12 sm:col-span-4">{(id) => <input id={id} className="input" value={m.desc} disabled={!m.isNew} readOnly={!m.isNew} onChange={(e) => setM(i, { desc: e.target.value })} placeholder={m.isNew ? 'Wajib untuk PN baru' : undefined} />}</Field>
                  {m.isNew && <p className="col-span-12 text-[12px] text-amber-800">{NEW_PN_HINT}</p>}
                  <Field label="Qty" className="col-span-9 sm:col-span-2">{(id) => <input id={id} className="input" inputMode="decimal" value={m.qty} onChange={(e) => setM(i, { qty: e.target.value })} />}</Field>
                  <div className="col-span-3 flex justify-end sm:col-span-1"><Button v="ghost" size="sm" icon={Trash2} onClick={() => setMissing(missing.filter((_, k) => k !== i))} aria-label={`Hapus missing item ${i + 1}`} title="Hapus" /></div>
                </div>))}
              {missing.length < 6 && <Button size="sm" v="secondary" icon={Plus} onClick={() => setMissing([...missing, { desc: '', pn: '', qty: '', part_number_id: null }])}>Tambah missing item</Button>}
              {missing.length === 0 && <p className="text-xs text-ink-500">Kosong = NIL pada cetakan.</p>}
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">(10) Document Received</p>
              <div className="grid gap-2">{([['po', 'i.', 'PO/RO/WO'], ['dn', 'ii.', 'Delivery Note'], ['tag', 'iii.', 'Identification/Unserviceable Tag'], ['other', 'iv.', 'Other']] as const).map(([k, n, l]) => (
                <label key={k} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-ink-200 px-3 py-2 text-[13px] hover:bg-ink-50"><input type="checkbox" className="size-4 shrink-0 accent-brand-500" checked={docs[k]} onChange={(e) => setDocs({ ...docs, [k]: e.target.checked })} />
                  <span className="w-6 shrink-0 text-ink-500">{n}</span><span className="min-w-0 leading-snug">{l}</span></label>))}</div>
              <div className="mt-3"><Field label="Others — catatan" hint="Tercetak di iv: Others (catatan).">{(id) => <textarea id={id} className="input min-h-16" value={others} onChange={(e) => setOthers(e.target.value)} />}</Field></div>
            </div>
            <Field label="(11) Non-Conformity">{(id) => <textarea id={id} className="input min-h-20" value={h.nonconformity} onChange={(e) => setH({ ...h, nonconformity: e.target.value })} />}</Field>
            <Field label="(12) Suggestion">{(id) => <textarea id={id} className="input min-h-20" value={h.suggestion} onChange={(e) => setH({ ...h, suggestion: e.target.value })} />}</Field>
          </div>
        </Card>
        <Card title="Dokumen pendukung" subtitle="Diunggah setelah RN tersimpan (PDF, gambar, Excel, atau Word, maks. 10 MB).">
          <input type="file" multiple className="input" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.csv" onChange={(e) => { const add = Array.from(e.target.files ?? []); e.target.value = ''; setFiles((x) => [...x, ...add]) }} />
          {files.length > 0 && <div className="mt-2"><PendingFiles files={files} maxBytes={10 * 1024 * 1024} onRemove={(i) => setFiles((x) => x.filter((_, k) => k !== i))} /></div>}
        </Card>
        {lines.length > 0 && <Card title="Hasil inspeksi per item" subtitle="Wajib dipilih untuk setiap item di (8); catatan wajib untuk Hold / Reject.">
          <div className="space-y-3">{lines.map((l, i) => (
            <div key={i}>
              <p className="mb-1 text-[13px]"><b>Item {i + 1}</b> · <span className="font-mono">{l.pn || '-'}</span>{l.sn ? ` · S/N ${l.sn}` : ''}{l.description ? <span className="text-ink-500"> · {l.description}</span> : null}</p>
              <DecisionPicker l={l} src={src} onChange={(p) => setL(i, p)} />
            </div>))}</div>
        </Card>}
        {err && <Alert kind="error">{err}</Alert>}
        <div className="flex justify-end gap-2"><Button v="secondary" onClick={() => nav(-1)}>Batal</Button><Button icon={Send} busy={act.busy} onClick={() => void submit()}>Simpan RN</Button></div>
      </PageBody>
    </>
  )
}
