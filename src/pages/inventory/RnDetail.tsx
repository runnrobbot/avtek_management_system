import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, ClipboardList, FileWarning } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc, uploadPnDocs } from '@/services/db'
import { PnDocsPicker } from '@/components/PnDocs'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import { shopLineLabel, type InspectionStatus, type PickList, type ReceivingNotice, type RnItem, type RnRevision, type UsComponent } from '@/lib/types'
import { PL_CATEGORIES } from '@/forms/dto'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail, PnPicker, TempStockTag } from '@/components/shared'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { RnRevisions } from '@/components/RnRevisions'
import { PrintButton } from '@/print/PrintPreview'
import { NumberInput } from '@/components/ui/NumberInput'

/** Barang customer (US): hasil inspeksi dicatat pada US Component, tidak menambah stok. */
const DECISION_INFO_US: Record<'Accepted' | 'Hold' | 'Rejected', string> = {
  Accepted: 'Barang/pesawat customer lolos inspeksi penerimaan. Tidak menambah stok; status tercatat di US Component.',
  Hold: 'Barang customer ditahan sampai customer melengkapi kekurangannya (mis. dokumen/kondisi); tanpa PDR. Keputusan lanjutan hanya dapat dilakukan satu kali.',
  Rejected: 'Barang customer ditolak saat inspeksi penerimaan dan dikembalikan ke customer.',
}
const DECISION_INFO: Record<'Accepted' | 'Hold' | 'Rejected', string> = {
  Accepted: 'Barang masuk stok tersedia (Available), tercatat di Stock Ledger, dan menambah qty diterima pada PO/MT.',
  Hold: 'Barang disimpan sebagai lot Hold — tidak dihitung sebagai stok tersedia — dan wajib dibuatkan PDR. RN belum selesai selama PDR Open. Keputusan lanjutan (Accepted/Rejected) hanya dapat dilakukan satu kali.',
  Rejected: 'Barang tidak masuk stok tersedia. Qty dibebaskan dari outstanding PO sehingga dapat dikirim ulang vendor.',
}

/** Sisa stok sementara per item RN RO (rpc rn_temp_stock, 0094). */
interface TempRow { rn_item_id: string; line_no: number; part_number_id: string; pn: string; description: string; sn: string; uom: string; qty_in_stock: number }

export default function RnDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role, pages, session } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const r = await must<ReceivingNotice>(sb().from('receiving_notices').select('*').eq('id', id).single())
    const items = await must<RnItem[]>(sb().from('rn_items').select('*').eq('rn_id', id).order('line_no'))
    const comps = r.source === 'US' ? await must<UsComponent[]>(sb().from('us_components').select('*').eq('rn_id', id)) : []
    // PDR aktif per item (hanya bila divisi memiliki akses halaman PDR)
    const pdrs = canRead(role, 'pdr', pages) && items.length ? await must<{ id: string; no: string; rn_item_id: string; status: string }[]>(sb().from('pdrs').select('id, no, rn_item_id, status').eq('rn_id', id).neq('status', 'Cancelled')) : []
    // RN RO: sisa stok sementara (lot hasil RN ini) dan Pick List lanjutan yang sudah terbit (0094)
    const temp = r.source === 'RO' ? await rpc<TempRow[]>('rn_temp_stock', { p_rn: id }) : []
    const pls = r.source === 'RO' ? await must<Pick<PickList, 'id' | 'no' | 'pl_date' | 'name'>[]>(sb().from('pick_lists').select('id, no, pl_date, name').eq('rn_id', id).order('created_at')).catch(() => []) : []
    const revs = await must<RnRevision[]>(sb().from('rn_revisions').select('*').eq('rn_id', id).order('requested_at', { ascending: false }))
    return { r, items, comps, pdrs, temp, pls, revs }
  }, [id, role, pages])
  const [ins, setIns] = useState<{ item: RnItem; d: 'Accepted' | 'Hold' | 'Rejected' } | null>(null)
  const [f, setF] = useState({ store: '', rack: '' })
  // PN ditolak Engineering: Store mengganti PN item (0121)
  const [rep, setRep] = useState<{ item: RnItem; pnId: string | null; pn: string; description: string; isNew: boolean; pn_note?: string; docs?: File[] } | null>(null)
  const [pl, setPl] = useState<{ name: string; wo: string; categories: string[]; qty: Record<string, number> } | null>(null)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('RN tidak ditemukan.')} retry={reload} /></PageBody>
  const { r, items, comps, pdrs, temp, pls, revs } = data
  const pendingRev = revs.some((x) => x.status === 'Pending')
  const issueRn = () => pl && act.run(async () => {
    const lines = temp.filter((t) => (pl.qty[t.rn_item_id] ?? 0) > 0).map((t) => ({ rn_item_id: t.rn_item_id, qty: pl.qty[t.rn_item_id] }))
    if (!lines.length) { toast('error', 'Isi qty minimal satu item.'); return }
    try { const plId = await rpc<string>('pl_issue_rn', { p_rn_id: r.id, p: { name: pl.name, wo: pl.wo, categories: pl.categories }, p_lines: lines }); toast('success', 'Pick List lanjutan diterbitkan; stok sementara berkurang.'); nav(`/picklists/${plId}`) }
    catch (e) { toast('error', (e as Error).message) }
  })
  const pdrOf = (i: RnItem) => pdrs.find((p) => p.rn_item_id === i.id)
  // semua sumber RN (PO, RO, US) diinspeksi Store / Material Inspector
  const can = canDo(role, 'rn.inspect') && r.status !== 'Recorded'
  const open = (item: RnItem, d: 'Accepted' | 'Hold' | 'Rejected') => { setIns({ item, d }); setF({ store: '', rack: '' }) }
  const go = () => ins && act.run(async () => {
    try { await rpc('rn_inspect', { p_item_id: ins.item.id, p_decision: ins.d, p_store: f.store, p_rack: f.rack }); toast('success', `${ins.item.pn}: ${ins.d}.`); setIns(null); reload() }
    catch (e) { toast('error', (e as Error).message) }
  })
  const replacePn = () => rep && act.run(async () => {
    try {
      await rpc('rn_item_replace_pn', { p_item_id: rep.item.id, p: rep.isNew ? { pn: rep.pn.trim(), description: rep.description.trim(), uom: rep.item.uom, pn_note: rep.pn_note?.trim() ?? '' } : { part_number_id: rep.pnId } })
      toast('success', rep.isNew ? 'PN diajukan ke Engineering; komponen ditahan sampai PN terdaftar.' : 'PN item diganti.')
      const up = rep.isNew ? await uploadPnDocs([{ pn: rep.pn, files: rep.docs }], session!.user.id) : ''; if (up) toast('warning', up)
      setRep(null); reload()
    } catch (e) { toast('error', (e as Error).message) }
  })
  const heldPn = items.filter((i) => i.pn_status === 'Pending' || i.pn_status === 'Rejected')
  const actions = (i: RnItem) => {
    if (!can) return null
    const opts: InspectionStatus[] = i.inspection_status === 'Pending' ? ['Accepted', 'Hold', 'Rejected'] : i.inspection_status === 'Hold' ? ['Accepted', 'Rejected'] : []
    return opts.length ? <div className="flex flex-wrap gap-1">{opts.map((d) => <Button key={d} size="sm" v={d === 'Accepted' ? 'success' : d === 'Rejected' ? 'danger' : 'secondary'} onClick={() => open(i, d as 'Accepted')}>{d === 'Accepted' ? 'Accept' : d}</Button>)}</div> : null
  }
  const cols: Column<RnItem>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span>{r.source === 'RO' && !temp.length && !pls.length && <TempStockTag />}{i.pn_status === 'Pending' ? <Badge tone="amber" className="ml-1">PN menunggu Engineering</Badge> : i.pn_status === 'Rejected' ? <><Badge tone="red" className="ml-1">PN ditolak Engineering</Badge>{canDo(role, 'rn.create') && <Button size="sm" v="secondary" className="ml-1" onClick={() => setRep({ item: i, pnId: null, pn: '', description: '', isNew: false })}>Ganti PN</Button>}</> : null}<span className="block text-xs text-ink-500">{i.description}</span></> },
    { key: 'sn', header: 'Serial No', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'conf', header: 'Conform', cell: (i) => <Badge tone={i.conform ? 'green' : 'red'}>{i.conform ? 'Yes' : 'No'}</Badge> },
    { key: 'loc', header: 'Location / Rack', cell: (i) => <span className="text-xs text-ink-600">{[i.location, i.location_rack].filter(Boolean).join(' · ') || '-'}</span> },
    { key: 'int', header: 'Internal (tidak dicetak)', cell: (i) => <span className="text-xs text-ink-600">{[i.batch_lot && `Lot ${i.batch_lot}`, i.condition, i.shelf_life && `SL ${i.shelf_life}`, i.expiry_date && `Exp ${fmtDate(i.expiry_date)}`].filter(Boolean).join(' · ') || '-'}</span> },
    { key: 'ins', header: 'Inspeksi', cell: (i) => <><StatusBadge value={i.inspection_status} />{i.inspection_note && <span className="block text-xs text-ink-500">{i.inspection_note}</span>}{i.inspected_at && <span className="block text-[11px] text-ink-400">{fmtDateTime(i.inspected_at)}</span>}</> },
    ...(can ? [{ key: 'act', header: 'Aksi', cell: actions }] : []),
    ...(canRead(role, 'pdr', pages) ? [{ key: 'pdr', header: 'PDR (AT-059R1)', cell: (i: RnItem) => {
      const p = pdrOf(i)
      if (p) return <Link className="font-mono text-[12px] text-brand-600 hover:underline" to={`/pdr/${p.id}`}>{p.no}</Link>
      // PDR menempel pada RN: dibuat bila ada temuan saat receiving (beda qty, PN/SN tidak sesuai, cacat). Selama Open, item tidak dapat di-Accept.
      if (r.source === 'US') return <span className="text-ink-400" title="Komponen customer: tanpa PDR; customer melengkapi kekurangannya">-</span>
      return i.inspection_status !== 'Accepted' && i.inspection_status !== 'N/A' && canDo(role, 'pdr.manage')
        ? <Button size="sm" v="secondary" icon={FileWarning} onClick={() => nav(`/pdr/new?rn_item=${i.id}`)}>Buat PDR</Button> : <span className="text-ink-400">-</span>
    } }] : []),
  ]
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">Receiving Notice {r.no}<StatusBadge value={r.status} /></span>} crumbs={[{ label: 'Inventory' }, { label: 'Receiving Notice', to: '/receiving' }, { label: r.no }]} subtitle={`${r.source} · ${r.supplier}`}
        actions={<><Button v="ghost" icon={ArrowLeft} onClick={() => nav('/receiving')}>Daftar</Button><PrintButton kind="rn" id={r.id} />
          {/* Koreksi RN satu dialog: seluruh isian AT-008 + lokasi/rack per item + catatan Others (0086) */}
          {(role === 'maintenance_manager' || !pendingRev) && <CorrectionButton doc="rn" revision={role !== 'maintenance_manager'} id={r.id} ownerId={r.received_by} title={`RN ${r.no}`} onSaved={reload} values={r as unknown as Record<string, unknown>}
            note={role === 'maintenance_manager' ? 'Koreksi Maintenance Manager langsung berlaku. S/N, Batch/Lot, kondisi, dan expiry ikut berubah pada lot stok. RN US: Description, S/N, lokasi, dan Your Ref ikut memperbarui US Component dan JO. Qty, PN, dan hasil inspeksi tidak dapat diubah di sini.'
              : 'Revisi berlaku setelah disetujui Maintenance Manager. S/N, Batch/Lot, kondisi, dan expiry ikut berubah pada lot stok. RN US: Description, S/N, lokasi, dan Your Ref ikut memperbarui US Component dan JO. Qty, PN, dan hasil inspeksi tidak dapat diubah di sini.'}
            fields={[{ key: 'supplier', label: '(3) Supplier / Cust', required: true }, ...(r.source !== 'RO' ? [{ key: 'quote_ref', label: r.source === 'US' ? 'No. RQ' : 'No. SQ', required: r.source === 'US', hint: 'Tidak dicetak pada form RN.' }] : []), ...(r.source === 'PO' ? [{ key: 'shop_line', label: 'Jalur', type: 'select' as const, options: ['Workshop', 'Hangar'], labels: { Workshop: shopLineLabel('Workshop') }, hint: 'Tidak dicetak pada form RN.' }] : []), { key: 'your_ref', label: '(4) Your Ref' }, { key: 'your_ref_date', label: '(5) Date (Your Ref)', type: 'date' },
              { key: 'our_ref', label: '(6) Our Ref' }, { key: 'our_ref_date', label: 'Our Ref date', type: 'date' },
              { key: 'missing_items', label: '(9) Missing Item', type: 'rows', max: 6, columns: [{ key: 'pn', label: 'Part Number' }, { key: 'desc', label: 'Description (PN baru)' }, { key: 'qty', label: 'Qty' }], hint: 'Maks. 6 baris. PN dari Master (Description diambil dari Master); PN yang belum ada di Master diajukan ke Engineering dan wajib diisi Description. Kosong = NIL pada cetakan.' },
              { key: 'docs_received', label: '(10) Document Received', type: 'checks', options: ['po', 'dn', 'tag', 'other'], labels: { po: 'PO/RO/WO', dn: 'Delivery Note', tag: 'Identification/Unserviceable Tag', other: 'Other' } },
              { key: 'nonconformity', label: '(11) Non-Conformity', type: 'textarea' }, { key: 'suggestion', label: '(12) Suggestion', type: 'textarea' }, { key: 'others_note', label: 'Others — catatan', type: 'textarea', hint: 'Tercetak di iv: Others (catatan).' }]}
            itemFields={[{ key: 'description', label: 'Description' }, { key: 'sn', label: 'S/N' }, { key: 'conform', label: 'Conform', type: 'bool' }, { key: 'batch_lot', label: 'Batch/Lot' }, { key: 'condition', label: 'Kondisi' },
              { key: 'shelf_life', label: 'Shelf life' }, { key: 'expiry_date', label: 'Expiry', type: 'date' }, { key: 'location', label: 'Location' }, { key: 'location_rack', label: 'Location Rack' }]}
            items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn} (${fmtQty(i.qty)} ${i.uom})`, values: i as unknown as Record<string, unknown> }))} />}</>} />
      <PageBody>
        {r.status === 'Hold' && <Alert kind="warn" title="Ada item Hold">{r.source === 'US'
          ? 'Komponen customer ditahan sampai customer melengkapi kekurangannya, lalu Store memutuskan Accepted atau Rejected.'
          : `Item Hold tidak dihitung sebagai stok tersedia sampai Store memutuskan Accepted atau Rejected.${items.some((i) => i.inspection_status === 'Hold' && !pdrOf(i)) && canRead(role, 'pdr', pages) ? ' Item Hold yang belum punya PDR: buat PDR dari kolom PDR.' : ''}`}</Alert>}
        {heldPn.length > 0 && <Alert kind="warn" title="Komponen ditahan">{`Job Order belum dapat diterbitkan untuk ${heldPn.map((i) => i.pn).join(', ')} sampai Engineering mendaftarkan PN-nya. PN yang ditolak diganti Store lewat tombol Ganti PN.`}</Alert>}
        <RnRevisions rows={revs} source={r.source} onChanged={reload} />
        <Card title="Header (AT-008-R2)">
          <KVGrid>
            <KV k="(1) No." v={r.no} mono /><KV k="Tanggal" v={fmtDate(r.rn_date)} /><KV k="(3) Supplier / Cust" v={r.supplier} />{r.source !== 'RO' && <KV k={r.source === 'US' ? 'No. RQ (tidak dicetak)' : 'No. SQ (tidak dicetak)'} v={r.quote_ref || '-'} />}{r.source !== 'RO' && <KV k="Jalur (tidak dicetak)" v={shopLineLabel(r.shop_line)} />}
            <KV k="(4) Your Ref" v={r.your_ref} /><KV k="(5) Date (Your Ref)" v={fmtDate(r.your_ref_date)} /><KV k="(6) Our Ref" v={r.po_id ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/po/${r.po_id}`}>{r.our_ref || 'PO'}</Link> : r.ro_id ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${r.ro_id}`}>{r.our_ref || 'RO'}</Link> : r.our_ref} /><KV k="(7) Date RN" v={fmtDate(r.rn_date)} />
            <KV k="(10) Document Received" v={[r.docs_received.po && 'PO/RO/WO', r.docs_received.dn && 'Delivery Note', r.docs_received.tag && 'Identification/Unserviceable Tag', r.docs_received.other && 'Other'].filter(Boolean).join(', ') || '-'} />
            <KV k="(11) Non-Conformity" v={r.nonconformity} /><KV k="(12) Suggestion" v={r.suggestion} /><KV k="Received by" v={<span className="flex items-center gap-3">{r.received_by_name}{r.received_by_signature && <img src={r.received_by_signature} alt="" className="h-10" />}</span>} />
            <KV k="(9) Missing Item" v={r.missing_items.length ? r.missing_items.map((m) => `${m.desc} ${m.pn} ${m.qty}${m.pn_request_id ? ' (PN menunggu Engineering)' : ''}`).join('; ') : 'NIL'} />
            {r.others_note && <KV k="Others — catatan" v={<span className="whitespace-pre-line">{r.others_note}</span>} />}
            {r.corrected_at && <KV k="Koreksi terakhir" v={fmtDateTime(r.corrected_at)} />}
          </KVGrid>
        </Card>
        <Card title="(8) Item & inspeksi" pad={false}><DataTable columns={cols} rows={items} /></Card>
        {r.source === 'RO' && (temp.length > 0 || pls.length > 0) && <Card title="Stok sementara RO (Pick List lanjutan)" subtitle="Barang yang masuk stok kembali lewat RN RO ini. Untuk barang customer (stok sementara), keluarkan lewat Pick List lanjutan agar stok kembali 0. Barang milik AVTEK cukup dibiarkan di stok."
          actions={canDo(role, 'pl.rn') && temp.length > 0 ? <Button icon={ClipboardList} onClick={() => setPl({ name: '', wo: '', categories: [], qty: Object.fromEntries(temp.map((t) => [t.rn_item_id, Number(t.qty_in_stock)])) })}>Buat Pick List lanjutan</Button> : undefined}>
          {temp.length > 0 ? <ul className="divide-y divide-ink-100 text-[13px]">{temp.map((t) => <li key={t.rn_item_id} className="flex flex-wrap items-center gap-x-3 py-2"><span className="text-ink-500">{t.line_no}.</span><span className="font-mono">{t.pn}</span><span className="text-ink-500">{t.description}{t.sn ? ` · S/N ${t.sn}` : ''}</span><span className="ml-auto">Sisa di stok <b className="tabular">{fmtQty(Number(t.qty_in_stock))} {t.uom}</b></span></li>)}</ul>
            : <p className="text-[13px] text-ink-500">Stok dari RN ini sudah 0.</p>}
          {pls.length > 0 && <p className="mt-3 text-[13px]">Pick List lanjutan: {pls.map((x, k) => <span key={x.id}>{k > 0 && ', '}<Link className="font-mono text-brand-600 hover:underline" to={`/picklists/${x.id}`}>{x.no}</Link></span>)}</p>}
        </Card>}
        {comps.length > 0 && <Card title="US Component tercatat" pad={false}><ul className="divide-y divide-ink-100">{comps.map((c) => <li key={c.id}><Link to={`/us/${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-medium">{c.description}</span><span className="font-mono text-xs">{c.pn} · SN {c.sn || '-'}</span><Badge className="ml-auto">{c.status}</Badge></Link></li>)}</ul></Card>}
        <AttachmentsPanel docType="rn" docId={r.id} canUpload={canDo(role, 'rn.create')} />
        <AuditTrail docType="rn" docId={r.id} />
      </PageBody>
      <Modal open={!!pl} onClose={() => setPl(null)} size="lg" title={`Pick List lanjutan (AT-074) — RN ${r.no}`}
        footer={<><Button v="secondary" onClick={() => setPl(null)}>Batal</Button><Button busy={act.busy} disabled={!pl?.name.trim()} onClick={() => void issueRn()}>Keluarkan dari stok</Button></>}>
        {pl && <div className="space-y-4">
          <Alert kind="info">Hanya mengeluarkan barang yang masuk stok lewat RN ini (lot RN), maks. sisa stoknya. Tidak dapat dibuatkan Material Return.</Alert>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="NAME (pengambil)" required>{(fid) => <input id={fid} className="input" value={pl.name} onChange={(e) => setPl({ ...pl, name: e.target.value })} />}</Field>
            <Field label="W.O">{(fid) => <input id={fid} className="input" value={pl.wo} onChange={(e) => setPl({ ...pl, wo: e.target.value })} />}</Field>
          </div>
          <div className="flex flex-wrap gap-2">{PL_CATEGORIES.map((c) => <label key={c} className="flex min-h-9 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[12px]"><input type="checkbox" className="size-4 accent-brand-500" checked={pl.categories.includes(c)} onChange={(e) => setPl({ ...pl, categories: e.target.checked ? [...pl.categories, c] : pl.categories.filter((x) => x !== c) })} />{c}</label>)}</div>
          {temp.map((t) => <div key={t.rn_item_id} className="grid items-end gap-2 rounded-lg border border-ink-200 p-3 sm:grid-cols-3">
            <div className="sm:col-span-2"><p className="font-mono text-[13px]">{t.pn}</p><p className="text-xs text-ink-500">{t.description}{t.sn ? ` · S/N ${t.sn}` : ''} · sisa {fmtQty(Number(t.qty_in_stock))} {t.uom}</p></div>
            <Field label="Qty keluar">{(fid) => <NumberInput id={fid} value={pl.qty[t.rn_item_id] ?? 0} onChange={(n) => setPl({ ...pl, qty: { ...pl.qty, [t.rn_item_id]: n } })} />}</Field>
          </div>)}
        </div>}
      </Modal>
      <Modal open={!!rep} onClose={() => setRep(null)} title={rep ? `Ganti PN ${rep.item.pn}` : ''}
        footer={<><Button v="secondary" onClick={() => setRep(null)}>Batal</Button><Button busy={act.busy} disabled={!rep || (rep.isNew ? !rep.pn.trim() || !rep.description.trim() : !rep.pnId)} onClick={() => void replacePn()}>Simpan PN</Button></>}>
        {rep && <div className="space-y-3">
          <Field label={rep.isNew ? 'Part Number (PN baru)' : 'Part Number (Master PN)'} required>{(fid) => rep.isNew
            ? <div className="flex gap-1"><input id={fid} className="input font-mono uppercase" value={rep.pn} onChange={(e) => setRep({ ...rep, pn: e.target.value.toUpperCase() })} /><Button v="ghost" size="sm" onClick={() => setRep({ ...rep, isNew: false, pn: '', description: '', docs: [] })}>Batal</Button></div>
            : <PnPicker id={fid} value={rep.pnId} label={rep.pn || undefined} onChange={(p) => setRep({ ...rep, pnId: p?.id ?? null, pn: p?.pn ?? '', description: p?.description ?? '' })} onRequestNew={(q) => setRep({ ...rep, isNew: true, pnId: null, pn: q.trim().toUpperCase(), description: rep.item.description })} />}</Field>
          <Field label="Description" required={rep.isNew}>{(fid) => <input id={fid} className="input" value={rep.description} disabled={!rep.isNew} onChange={(e) => setRep({ ...rep, description: e.target.value })} />}</Field>
          {rep.isNew && <Field label="Catatan untuk Engineering" hint="Tampil di kolom Request Notes di Pengajuan PN.">{(fid) => <input id={fid} className="input" value={rep.pn_note ?? ''} onChange={(e) => setRep({ ...rep, pn_note: e.target.value })} />}</Field>}
          {rep.isNew && <PnDocsPicker files={rep.docs ?? []} onChange={(docs) => setRep({ ...rep, docs })} />}
        </div>}
      </Modal>
      <Modal open={!!ins} onClose={() => setIns(null)} title={ins ? `${ins.d} — ${ins.item.pn} (${fmtQty(ins.item.qty)} ${ins.item.uom})` : ''}
        footer={<><Button v="secondary" onClick={() => setIns(null)}>Batal</Button><Button v={ins?.d === 'Accepted' ? 'success' : ins?.d === 'Rejected' ? 'danger' : 'primary'} busy={act.busy} onClick={() => void go()}>Simpan keputusan</Button></>}>
        {ins && <div className="space-y-3">
          <Alert kind={ins.d === 'Accepted' ? 'success' : ins.d === 'Hold' ? 'warn' : 'error'}>{(r.source === 'US' ? DECISION_INFO_US : DECISION_INFO)[ins.d]}</Alert>
          {ins.d !== 'Rejected' && <div className="grid grid-cols-2 gap-3">
            <Field label="Lokasi store">{(fid) => <input id={fid} className="input" value={f.store} onChange={(e) => setF({ ...f, store: e.target.value })} placeholder="BIZHUB" />}</Field>
            <Field label="Rack">{(fid) => <input id={fid} className="input" value={f.rack} onChange={(e) => setF({ ...f, rack: e.target.value })} placeholder="H2.4" />}</Field></div>}
        </div>}
      </Modal>
    </>
  )
}
