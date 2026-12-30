import { useState } from 'react'
import { Link } from 'react-router'
import { FilePlus2, Paperclip } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc, toDbError } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDateTime } from '@/lib/format'
import { MAT_CATEGORIES, type MatCategory, type PartNumber, type PnRequest } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field, Tabs } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, DocNo, PnPicker } from '@/components/shared'
import { UomSelect } from '@/components/Uom'
import { knownUoms, matchUom } from '@/lib/uom'

type Row = PnRequest & { requested_by?: string; quotations: { no: string; type: string } | null; rn_id?: string | null; receiving_notices?: { no: string } | null }

function Resolve({ r, onClose, onDone, onDocs }: { r: Row; onClose: () => void; onDone: () => void; onDocs: () => void }) {
  const toast = useToast(); const act = useAction()
  const [mode, setMode] = useState<'new' | 'existing' | 'reject'>('new')
  const [f, setF] = useState({ pn: r.pn, description: r.description, uom: matchUom(knownUoms(), r.uom) ?? r.uom, category: (r.category ?? 'CONSUMABLE') as MatCategory, manufacturer: r.manufacturer ?? '', remarks: r.request_note ?? '' })
  const [pick, setPick] = useState<PartNumber | null>(null); const [note, setNote] = useState(''); const [err, setErr] = useState<string | null>(null)
  const go = () => act.run(async () => {
    setErr(null)
    try {
      if (mode === 'new') {
        if (!f.pn.trim() || !f.description.trim()) return setErr('PN dan Description wajib diisi.')
        const { data, error } = await sb().from('part_numbers').insert(f).select('id').single()
        if (error) return setErr(toDbError(error).code === '23505' ? `PN ${f.pn} sudah terdaftar — gunakan opsi "PN yang sudah ada".` : toDbError(error).message)
        await rpc('pn_request_resolve', { p_id: r.id, p_action: 'register', p_part_number_id: (data as { id: string }).id, p_note: note })
      } else if (mode === 'existing') {
        if (!pick) return setErr('Pilih PN dari Master.')
        await rpc('pn_request_resolve', { p_id: r.id, p_action: 'register', p_part_number_id: pick.id, p_note: note })
      } else {
        if (!note.trim()) return setErr('Alasan penolakan wajib diisi.')
        await rpc('pn_request_resolve', { p_id: r.id, p_action: 'reject', p_part_number_id: null, p_note: note })
      }
      toast('success', 'Pengajuan PN diproses.'); onDone()
    } catch (e) { setErr((e as Error).message) }
  })
  return (
    <Modal open onClose={onClose} title={`Tindak lanjut PN ${r.pn}`} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button v={mode === 'reject' ? 'danger' : 'primary'} busy={act.busy} onClick={() => void go()}>{mode === 'reject' ? 'Tolak' : 'Simpan'}</Button></>}>
      <div className="space-y-4">
        <Tabs value={mode} onChange={setMode} tabs={[{ value: 'new', label: 'Daftarkan PN baru' }, { value: 'existing', label: 'PN yang sudah ada' }, { value: 'reject', label: 'Tolak' }]} />
        {r.request_note && <Alert kind="info" title={`Request Notes dari ${r.requested_by_name || 'pemohon'}`}><span className="whitespace-pre-line">{r.request_note}</span></Alert>}
        {mode === 'new' && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Part Number" required>{(id) => <input id={id} className="input font-mono" value={f.pn} onChange={(e) => setF({ ...f, pn: e.target.value })} />}</Field>
          <Field label="UOM" required>{(id) => <UomSelect id={id} value={f.uom} onChange={(v) => setF({ ...f, uom: v })} />}</Field>
          <Field label="Description" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
          <Field label="Material Category" required>{(id) => <select id={id} className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as MatCategory })}>{MAT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <Field label="Remarks" hint="Terisi dari catatan pemohon; tersimpan di Remarks Master Part Number dan dapat diubah." className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-16" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} />}</Field>
          <p className="self-end text-xs text-ink-500">Atribut lain dapat dilengkapi di Master Part Number.</p>
        </div>}
        {mode === 'existing' && <Field label="PN di Master">{(id) => <PnPicker id={id} value={pick?.id ?? null} label={pick?.pn} onChange={setPick} />}</Field>}
        <Field label={mode === 'reject' ? 'Alasan penolakan' : 'Catatan'} required={mode === 'reject'}>{(id) => <textarea id={id} className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <div className="space-y-2"><AttachmentsPanel docType="pn_request" docId={r.id} canUpload onUploaded={onDocs} />
          {mode !== 'reject' && <p className="text-xs text-ink-500">Dokumen ini ikut tersimpan di Dokumen pendukung Master Part Number setelah pengajuan disimpan.</p>}</div>
        {err && <Alert kind="error">{err}</Alert>}
      </div>
    </Modal>
  )
}

export default function PnRequests() {
  const { role, session } = useAuth()
  const [status, setStatus] = useState<'Open' | 'Registered' | 'Rejected'>('Open'); const [sel, setSel] = useState<Row | null>(null); const [docs, setDocs] = useState<Row | null>(null)
  const t = useServerTable<Row>({ table: 'pn_requests', select: '*, quotations(no, type), receiving_notices(no)', searchCols: ['pn', 'description'], eq: { status }, defaultSort: { col: 'requested_at', asc: false } })
  const can = canDo(role, 'pn.request.resolve')
  // jumlah dokumen pendukung per pengajuan yang tampil (0135)
  const ids = (t.rows ?? []).map((r) => r.id).join(',')
  const att = useAsync(async () => (ids ? must<{ doc_id: string }[]>(sb().from('attachments').select('doc_id').eq('doc_type', 'pn_request').in('doc_id', ids.split(','))) : []), [ids])
  const nDocs = (id: string) => att.data?.filter((a) => a.doc_id === id).length ?? 0
  const cols: Column<Row>[] = [
    { key: 'pn', header: 'PN diajukan', mobile: 'title', cell: (r) => <DocNo>{r.pn}</DocNo> },
    { key: 'desc', header: 'Description', cell: (r) => r.description },
    { key: 'q', header: 'Sumber', cell: (r) => r.source === 'rn' ? <span><Badge tone="gold">RN</Badge> {r.receiving_notices ? <Link className="font-mono text-brand-600 hover:underline" to={`/receiving/${r.rn_id}`} onClick={(e) => e.stopPropagation()}>{r.receiving_notices.no}</Link> : <span className="text-xs text-ink-500">{r.requested_by_name}</span>}</span> : r.quotation_id && !r.quotations ? <Badge tone="blue">RQ/SQ</Badge> : r.quotations ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${r.quotation_id}`} onClick={(e) => e.stopPropagation()}>{r.quotations.no}</Link> : <span><Badge tone="brand">MT</Badge> <span className="text-xs text-ink-500">{r.requested_by_name}</span></span> },
    { key: 'prop', header: 'Usulan', cell: (r) => <span className="text-xs">{[r.category, r.manufacturer].filter(Boolean).join(' · ') || '-'}</span> },
    { key: 'note', header: 'Request Notes', cell: (r) => <span className="whitespace-pre-line text-[13px]">{r.request_note || '-'}</span> },
    { key: 'docs', header: 'Dokumen pendukung', cell: (r) => <Button size="sm" v="ghost" icon={Paperclip} onClick={(e) => { e.stopPropagation(); setDocs(r) }}>{nDocs(r.id) ? `Lihat (${nDocs(r.id)})` : 'Belum ada'}</Button> },
    { key: 'at', header: 'Diajukan', sortKey: 'requested_at', cell: (r) => fmtDateTime(r.requested_at) },
    { key: 'st', header: 'Status', cell: (r) => <Badge>{r.status}</Badge> },
    { key: 'resp', header: 'Respon', cell: (r) => r.response_note || '-' },
  ]
  return (
    <>
      <PageHeader title="Pengajuan PN Baru" crumbs={[{ label: 'Master Data' }, { label: 'Pengajuan PN' }]} subtitle="PN baru yang diajukan requester Material Ticket, Store (Receiving Notice), atau berasal dari quotation. Engineering mereview, menetapkan kategori/type, lalu mendaftarkannya di Master Part Number." />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={status} onChange={setStatus} tabs={[{ value: 'Open', label: 'Open' }, { value: 'Registered', label: 'Registered' }, { value: 'Rejected', label: 'Rejected' }]} /><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN / description" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} onRowClick={can && status === 'Open' ? setSel : undefined}
            empty={<EmptyState icon={FilePlus2} title={status === 'Open' ? 'Tidak ada pengajuan terbuka' : 'Tidak ada data'} />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {sel && <Resolve r={sel} onClose={() => setSel(null)} onDone={() => { setSel(null); t.reload() }} onDocs={att.reload} />}
      <Modal open={!!docs} onClose={() => setDocs(null)} title={docs ? `Dokumen pendukung PN ${docs.pn}` : ''} footer={<Button v="secondary" onClick={() => setDocs(null)}>Tutup</Button>}>
        {docs && <AttachmentsPanel docType="pn_request" docId={docs.id} canUpload={docs.status === 'Open' && (can || docs.requested_by === session?.user.id)} onUploaded={att.reload} />}
      </Modal>
    </>
  )
}
