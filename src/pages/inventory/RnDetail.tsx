import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, FileWarning } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate, fmtDateTime, fmtQty } from '@/lib/format'
import type { InspectionStatus, ReceivingNotice, RnItem, UsComponent } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, ErrorState, Field, KV, KVGrid, Spinner, StatusBadge } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail } from '@/components/shared'
import { CorrectionButton } from '@/components/CorrectionPanel'
import { ExtraFieldsPanel } from '@/components/ExtraFieldsPanel'
import { PrintButton } from '@/print/PrintPreview'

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

export default function RnDetail() {
  const { id = '' } = useParams(); const nav = useNavigate(); const toast = useToast(); const { role, pages } = useAuth(); const act = useAction()
  const { data, error, loading, reload } = useAsync(async () => {
    const r = await must<ReceivingNotice>(sb().from('receiving_notices').select('*').eq('id', id).single())
    const items = await must<RnItem[]>(sb().from('rn_items').select('*').eq('rn_id', id).order('line_no'))
    const comps = r.source === 'US' ? await must<UsComponent[]>(sb().from('us_components').select('*').eq('rn_id', id)) : []
    // PDR aktif per item (hanya bila divisi memiliki akses halaman PDR)
    const pdrs = canRead(role, 'pdr', pages) && items.length ? await must<{ id: string; no: string; rn_item_id: string; status: string }[]>(sb().from('pdrs').select('id, no, rn_item_id, status').eq('rn_id', id).neq('status', 'Cancelled')) : []
    return { r, items, comps, pdrs }
  }, [id, role, pages])
  const [ins, setIns] = useState<{ item: RnItem; d: 'Accepted' | 'Hold' | 'Rejected' } | null>(null)
  const [f, setF] = useState({ note: '', store: '', rack: '' })
  const [ex, setEx] = useState<{ item: RnItem; v: Record<string, string> } | null>(null)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('RN tidak ditemukan.')} retry={reload} /></PageBody>
  const { r, items, comps, pdrs } = data
  const pdrOf = (i: RnItem) => pdrs.find((p) => p.rn_item_id === i.id)
  // semua sumber RN (PO, RO, US) diinspeksi Store / Material Inspector
  const can = canDo(role, 'rn.inspect') && r.status !== 'Recorded'
  const open = (item: RnItem, d: 'Accepted' | 'Hold' | 'Rejected') => { setIns({ item, d }); setF({ note: '', store: '', rack: '' }) }
  const go = () => ins && act.run(async () => {
    try { await rpc('rn_inspect', { p_item_id: ins.item.id, p_decision: ins.d, p_note: f.note, p_store: f.store, p_rack: f.rack }); toast('success', `${ins.item.pn}: ${ins.d}.`); setIns(null); reload() }
    catch (e) { toast('error', (e as Error).message) }
  })
  const actions = (i: RnItem) => {
    if (!can) return null
    const opts: InspectionStatus[] = i.inspection_status === 'Pending' ? ['Accepted', 'Hold', 'Rejected'] : i.inspection_status === 'Hold' ? ['Accepted', 'Rejected'] : []
    return opts.length ? <div className="flex flex-wrap gap-1">{opts.map((d) => <Button key={d} size="sm" v={d === 'Accepted' ? 'success' : d === 'Rejected' ? 'danger' : 'secondary'} onClick={() => open(i, d as 'Accepted')}>{d === 'Accepted' ? 'Accept' : d}</Button>)}</div> : null
  }
  const cols: Column<RnItem>[] = [
    { key: 'no', header: 'No', mobile: 'hide', cell: (i) => i.line_no },
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (i) => <><span className="font-mono">{i.pn}</span><span className="block text-xs text-ink-500">{i.description}</span></> },
    { key: 'sn', header: 'Serial No', cell: (i) => i.sn || '-' },
    { key: 'qty', header: 'Qty', align: 'right', cell: (i) => `${fmtQty(i.qty)} ${i.uom}` },
    { key: 'conf', header: 'Conform', cell: (i) => <Badge tone={i.conform ? 'green' : 'red'}>{i.conform ? 'Yes' : 'No'}</Badge> },
    { key: 'loc', header: 'Location / Rack', cell: (i) => <span className="text-xs text-ink-600">{[i.location, i.location_rack].filter(Boolean).join(' · ') || '-'}{i.project_name && <span className="block">Project: {i.project_name}</span>}{canDo(role, 'rn.create') && <button type="button" className="ml-1 text-brand-600 hover:underline" onClick={() => setEx({ item: i, v: { location: i.location, location_rack: i.location_rack, condition: i.condition, expiry_date: i.expiry_date ?? '', project_name: i.project_name } })}>Ubah</button>}</span> },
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
          <CorrectionButton doc="rn" id={r.id} ownerId={r.received_by} title={`RN ${r.no}`} onSaved={reload} values={r as unknown as Record<string, unknown>}
            note="Koreksi oleh Store yang membuat RN, dengan alasan, tercatat di audit trail. S/N, Batch/Lot, kondisi, dan expiry ikut dikoreksi pada lot stok. Qty dan hasil inspeksi tidak dikoreksi di sini."
            fields={[{ key: 'supplier', label: 'Supplier', required: true }, { key: 'your_ref', label: 'Your Ref' }, { key: 'your_ref_date', label: 'Your Ref date', type: 'date' }, { key: 'our_ref', label: 'Our Ref' }, { key: 'our_ref_date', label: 'Our Ref date', type: 'date' },
              { key: 'nonconformity', label: 'Nonconformity', type: 'textarea' }, { key: 'suggestion', label: 'Suggestion', type: 'textarea' }, { key: 'others_note', label: 'Others', type: 'textarea' }]}
            itemFields={[{ key: 'description', label: 'Description' }, { key: 'sn', label: 'S/N' }, { key: 'batch_lot', label: 'Batch/Lot' }, { key: 'condition', label: 'Kondisi' }, { key: 'shelf_life', label: 'Shelf life' }, { key: 'expiry_date', label: 'Expiry', type: 'date' }]}
            items={items.map((i) => ({ id: i.id, label: `${i.line_no}. ${i.pn}`, values: i as unknown as Record<string, unknown> }))} /></>} />
      <PageBody>
        {r.status === 'Hold' && <Alert kind="warn" title="Ada item Hold">{r.source === 'US'
          ? 'Komponen customer ditahan sampai customer melengkapi kekurangannya, lalu Store memutuskan Accepted atau Rejected.'
          : `Item Hold tidak dihitung sebagai stok tersedia sampai Store memutuskan Accepted atau Rejected.${items.some((i) => i.inspection_status === 'Hold' && !pdrOf(i)) && canRead(role, 'pdr', pages) ? ' Item Hold yang belum punya PDR: buat PDR dari kolom PDR.' : ''}`}</Alert>}
        <Card title="Header (AT-008R1)">
          <KVGrid>
            <KV k="(1) No." v={r.no} mono /><KV k="Tanggal" v={fmtDate(r.rn_date)} /><KV k="(3) Supplier / Cust" v={r.supplier} />
            <KV k="(4) Your Ref" v={r.your_ref} /><KV k="(5) Date (Your Ref)" v={fmtDate(r.your_ref_date)} /><KV k="(6) Our Ref" v={r.po_id ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/po/${r.po_id}`}>{r.our_ref || 'PO'}</Link> : r.ro_id ? <Link className="font-mono text-brand-600 hover:underline" to={`/purchasing/ro/${r.ro_id}`}>{r.our_ref || 'RO'}</Link> : r.our_ref} /><KV k="(7) Tanggal RN diterbitkan" v={fmtDate(r.rn_date)} />
            <KV k="(10) Document Received" v={[r.docs_received.po && 'PO/RO/WO', r.docs_received.dn && 'Delivery Note', r.docs_received.tag && 'Unserviceable Tag', r.docs_received.other && 'Other'].filter(Boolean).join(', ') || '-'} />
            <KV k="(11) Non-Conformity" v={r.nonconformity} /><KV k="(12) Suggestion" v={r.suggestion} /><KV k="Received by" v={<span className="flex items-center gap-3">{r.received_by_name}{r.received_by_signature && <img src={r.received_by_signature} alt="" className="h-10" />}</span>} />
            <KV k="(9) Missing Item" v={r.missing_items.length ? r.missing_items.map((m) => `${m.desc} ${m.pn} ${m.qty}`).join('; ') : 'NIL'} />
          </KVGrid>
        </Card>
        <ExtraFieldsPanel canEdit={canDo(role, 'rn.create')} onSaved={reload} values={r} save={(v) => ({ fn: 'rn_set_extra', args: { p_id: r.id, p: v } })}
          fields={[{ key: 'others_note', label: 'Others — catatan', type: 'textarea', hint: 'Tersimpan di sistem, tidak dicetak.' }]} />
        <Card title="(8) Item & inspeksi" pad={false}><DataTable columns={cols} rows={items} /></Card>
        {comps.length > 0 && <Card title="US Component tercatat" pad={false}><ul className="divide-y divide-ink-100">{comps.map((c) => <li key={c.id}><Link to={`/us/${c.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50"><span className="font-medium">{c.description}</span><span className="font-mono text-xs">{c.pn} · SN {c.sn || '-'}</span><Badge className="ml-auto">{c.status}</Badge></Link></li>)}</ul></Card>}
        <AttachmentsPanel docType="rn" docId={r.id} canUpload={canDo(role, 'rn.create')} />
        <AuditTrail docType="rn" docId={r.id} />
      </PageBody>
      <Modal open={!!ins} onClose={() => setIns(null)} title={ins ? `${ins.d} — ${ins.item.pn} (${fmtQty(ins.item.qty)} ${ins.item.uom})` : ''}
        footer={<><Button v="secondary" onClick={() => setIns(null)}>Batal</Button><Button v={ins?.d === 'Accepted' ? 'success' : ins?.d === 'Rejected' ? 'danger' : 'primary'} busy={act.busy} disabled={ins?.d !== 'Accepted' && !f.note.trim()} onClick={() => void go()}>Simpan keputusan</Button></>}>
        {ins && <div className="space-y-3">
          <Alert kind={ins.d === 'Accepted' ? 'success' : ins.d === 'Hold' ? 'warn' : 'error'}>{(r.source === 'US' ? DECISION_INFO_US : DECISION_INFO)[ins.d]}</Alert>
          {ins.d !== 'Rejected' && <div className="grid grid-cols-2 gap-3">
            <Field label="Lokasi store">{(fid) => <input id={fid} className="input" value={f.store} onChange={(e) => setF({ ...f, store: e.target.value })} placeholder="BIZHUB" />}</Field>
            <Field label="Rack">{(fid) => <input id={fid} className="input" value={f.rack} onChange={(e) => setF({ ...f, rack: e.target.value })} placeholder="H2.4" />}</Field></div>}
          <Field label="Catatan inspeksi" required={ins.d !== 'Accepted'}>{(fid) => <textarea id={fid} className="input min-h-20" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
        </div>}
      </Modal>
      <Modal open={!!ex} onClose={() => setEx(null)} title={`Isian tambahan ${ex?.item.pn ?? ''}`}
        footer={<><Button v="secondary" onClick={() => setEx(null)}>Batal</Button><Button busy={act.busy} onClick={() => ex && void act.run(async () => {
          try { await rpc('rn_items_set_extra', { p_rn_id: r.id, p_lines: [{ id: ex.item.id, ...ex.v }] }); toast('success', 'Isian tambahan disimpan.'); setEx(null); reload() } catch (e) { toast('error', (e as Error).message) }
        })}>Simpan</Button></>}>
        {ex && <div className="grid gap-3 sm:grid-cols-2">
          <p className="text-[13px] text-ink-500 sm:col-span-2">Opsional dan tidak tercetak pada form AT-008R1.</p>
          {([['location', 'Location', 'text'], ['location_rack', 'Location Rack', 'text'], ['condition', 'Condition', 'text'], ['expiry_date', 'Expired Date', 'date'], ['project_name', 'Project Name', 'text']] as const).map(([key, label, type]) =>
            <Field key={key} label={label}>{(id) => <input id={id} type={type} className="input" value={ex.v[key]} onChange={(e) => setEx({ ...ex, v: { ...ex.v, [key]: e.target.value } })} />}</Field>)}
        </div>}
      </Modal>
    </>
  )
}
