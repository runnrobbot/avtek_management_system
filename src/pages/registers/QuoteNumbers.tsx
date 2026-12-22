import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import { Hash, Pencil, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { must, toDbError } from '@/services/db'
import { useAsync } from '@/hooks/useAsync'
import { fmtDate, fmtDateTime } from '@/lib/format'
import type { QuoteNumber, QuoteNumberUse } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, Field, KV, KVGrid, Spinner } from '@/components/ui/primitives'
import { DataTable, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Drawer, useToast } from '@/components/ui/overlay'
import { AuditTrail, DocNo } from '@/components/shared'
import { MasterIoButtons } from '@/components/MasterImport'
import { quoteNumberSpec } from '@/lib/masterSheet'

type Kind = 'SQ' | 'RQ'
type Row = QuoteNumber & { quote_number_uses: { count: number }[] }
type Form = Pick<QuoteNumber, 'no' | 'doc_date' | 'customer' | 'description' | 'customer_wo' | 'note'>
const EMPTY: Form = { no: '', doc_date: null, customer: '', description: '', customer_wo: '', note: '' }

/** Nama dokumen & tautan halaman untuk detail penggunaan nomor. */
const USE_DOC: Record<QuoteNumberUse['doc_type'], { label: string; to: (id: string) => string }> = {
  po: { label: 'Purchase Order', to: (id) => `/purchasing/po/${id}` }, ro: { label: 'Repair Order', to: (id) => `/purchasing/ro/${id}` },
  rn: { label: 'Receiving Notice', to: (id) => `/receiving/${id}` }, jo: { label: 'Job Order', to: (id) => `/jo/${id}` },
  mt: { label: 'Material Ticket', to: (id) => `/mt/${id}` }, do: { label: 'Delivery Order', to: (id) => `/delivery/${id}` },
  pl: { label: 'Pick List', to: (id) => `/picklists/${id}` }, pdr: { label: 'PDR', to: (id) => `/pdr/${id}` }, us: { label: 'US Component', to: (id) => `/us/${id}` },
}

function NumberForm({ type, initial, used, onSaved, onClose }: { type: Kind; initial?: QuoteNumber; used: boolean; onSaved: () => void; onClose: () => void }) {
  const toast = useToast()
  const [f, setF] = useState<Form>(() => (initial ? { no: initial.no, doc_date: initial.doc_date, customer: initial.customer, description: initial.description, customer_wo: initial.customer_wo, note: initial.note } : EMPTY))
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    if (!f.no.trim()) return setErr(`Nomor ${type} wajib diisi.`)
    setBusy(true); setErr('')
    const data = { ...f, no: f.no.trim(), doc_date: f.doc_date || null }
    const { error } = initial ? await sb().from('quote_numbers').update(data).eq('id', initial.id) : await sb().from('quote_numbers').insert({ ...data, type })
    setBusy(false)
    if (error) { const d = toDbError(error); return setErr(d.code === '23505' ? `Nomor ${type} ${data.no} sudah terdaftar.` : d.message) }
    toast('success', `Nomor ${type} ${data.no} disimpan.`); onSaved()
  }
  return (
    <Drawer open onClose={onClose} title={initial ? `Ubah ${type} ${initial.no}` : `Tambah nomor ${type}`} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={busy} onClick={() => void save()}>Simpan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`Nomor ${type}`} required error={err || undefined} hint={used ? 'Nomor sudah dipakai dokumen lain sehingga tidak dapat diganti.' : `Apa adanya, mis. ${type}.0001/12/26 atau nomor eksternal / proyek militer.`} className="sm:col-span-2">
          {(id) => <input id={id} className="input font-mono" maxLength={100} disabled={used} value={f.no} onChange={(e) => set('no', e.target.value)} aria-invalid={!!err} />}</Field>
        <Field label="Tanggal">{(id) => <input id={id} type="date" className="input" value={f.doc_date ?? ''} onChange={(e) => set('doc_date', e.target.value || null)} />}</Field>
        <Field label="WO / PO customer">{(id) => <input id={id} className="input font-mono" maxLength={200} value={f.customer_wo} onChange={(e) => set('customer_wo', e.target.value)} />}</Field>
        <Field label="Customer" className="sm:col-span-2">{(id) => <input id={id} className="input" maxLength={300} value={f.customer} onChange={(e) => set('customer', e.target.value)} />}</Field>
        <Field label="Description" hint="Uraian pekerjaan / proyek." className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-20" maxLength={1000} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
        <Field label="Note" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-16" maxLength={1000} value={f.note} onChange={(e) => set('note', e.target.value)} />}</Field>
      </div>
    </Drawer>
  )
}

/** Detail penggunaan: dokumen / halaman yang memakai nomor ini. */
function Uses({ id }: { id: string }) {
  const { data, loading, error } = useAsync(() => must<QuoteNumberUse[]>(sb().from('quote_number_uses').select('*').eq('number_id', id).order('used_at')), [id])
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-ink-700">Dipakai di dokumen / halaman</p>
      {loading && !data ? <Spinner /> : error ? <p className="text-[13px] text-signal-700">{error.message}</p> : !data?.length
        ? <p className="text-[13px] text-ink-500">Belum dipakai dokumen mana pun. Daftar ini terisi otomatis setelah nomor ditarik dari halaman lain.</p>
        : <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">{data.map((u) => (
          <li key={u.id}><Link to={USE_DOC[u.doc_type].to(u.doc_id)} className="flex items-center gap-3 px-3 py-2 hover:bg-ink-50">
            <Badge>{USE_DOC[u.doc_type].label}</Badge><DocNo>{u.doc_no || '-'}</DocNo><span className="ml-auto text-xs text-ink-500">{fmtDateTime(u.used_at)}</span></Link></li>))}</ul>}
    </div>
  )
}

export default function QuoteNumbers() {
  const { type: raw } = useParams(); const type = (raw ?? '').toUpperCase() as Kind
  if (type !== 'SQ' && type !== 'RQ') return <Navigate to="/qnum/sq" replace />
  return <Register key={type} type={type} />
}

function Register({ type }: { type: Kind }) {
  const { role } = useAuth(); const toast = useToast()
  const spec = quoteNumberSpec(type)
  const searchCols = ['no', 'customer', 'description', 'customer_wo', 'note']; const eq = { type }
  const t = useServerTable<Row>({ table: 'quote_numbers', select: '*, quote_number_uses(count)', searchCols, eq, defaultSort: { col: 'doc_date', asc: false } })
  const [edit, setEdit] = useState<Row | 'new' | null>(null); const [view, setView] = useState<Row | null>(null)
  const [del, setDel] = useState<Row | null>(null); const [busy, setBusy] = useState(false)
  const isMM = role === 'maintenance_manager'
  const usedN = (r: Row) => r.quote_number_uses?.[0]?.count ?? 0
  const doDelete = async () => {
    if (!del) return
    setBusy(true); const { error, count } = await sb().from('quote_numbers').delete({ count: 'exact' }).eq('id', del.id); setBusy(false)
    if (error) return toast('error', toDbError(error).message)
    if (!count) return toast('error', `Nomor ${type} ${del.no} tidak dapat dihapus karena sudah dipakai dokumen lain.`)
    toast('success', `Nomor ${type} ${del.no} dihapus.`); setDel(null); setView(null); t.reload()
  }
  const cols: Column<Row>[] = [
    { key: 'no', header: `Nomor ${type}`, sortKey: 'no', mobile: 'title', cell: (r) => <DocNo>{r.no}</DocNo> },
    { key: 'date', header: 'Tanggal', sortKey: 'doc_date', cell: (r) => fmtDate(r.doc_date) },
    { key: 'cust', header: 'Customer', sortKey: 'customer', cell: (r) => r.customer || '-' },
    { key: 'desc', header: 'Description', cell: (r) => <span className="line-clamp-2 max-w-80 text-ink-600">{r.description || '-'}</span> },
    { key: 'wo', header: 'WO / PO customer', cell: (r) => <span className="font-mono text-[12px]">{r.customer_wo || '-'}</span> },
    { key: 'use', header: 'Dipakai', align: 'right', cell: (r) => (usedN(r) ? <Badge tone="blue">{`${usedN(r)} dokumen`}</Badge> : <span className="text-ink-400">-</span>) },
  ]
  return (
    <>
      <PageHeader title={`Register Nomor ${type}`} crumbs={[{ label: 'Register Nomor' }, { label: type }]}
        subtitle={`Pencatatan nomor ${type} secara manual atau impor Excel, terpisah dari modul Sales. Detail tiap nomor menampilkan dokumen / halaman yang memakainya. Akses diatur Maintenance Manager di Pengguna & Role.`}
        actions={<><MasterIoButtons spec={spec} can query={{ search: t.search, searchCols, eq }} onDone={t.reload} />
          <Button icon={Plus} onClick={() => setEdit('new')}>{`Tambah nomor ${type}`}</Button></>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari nomor, customer, description, WO" /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={setView}
            empty={<EmptyState icon={Hash} title={t.search ? `Tidak ada nomor ${type} yang cocok` : `Register Nomor ${type} masih kosong`} action={!t.search && <Button icon={Plus} onClick={() => setEdit('new')}>{`Tambah nomor ${type}`}</Button>}>{!t.search && 'Tambahkan satu per satu atau impor dari Excel.'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {edit && <NumberForm type={type} initial={edit === 'new' ? undefined : edit} used={edit !== 'new' && usedN(edit) > 0} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setView(null); t.reload() }} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view ? `${type} ${view.no}` : ''}
        footer={view && <>{isMM && usedN(view) === 0 && <Button v="secondary" icon={Trash2} onClick={() => setDel(view)}>Hapus</Button>}<Button icon={Pencil} onClick={() => setEdit(view)}>Ubah</Button></>}>
        {view && <div className="space-y-4">
          <KVGrid><KV k={`Nomor ${type}`} v={view.no} mono /><KV k="Tanggal" v={fmtDate(view.doc_date)} /><KV k="Customer" v={view.customer} /><KV k="WO / PO customer" v={view.customer_wo} mono /></KVGrid>
          <div><p className="text-xs font-semibold text-ink-700">Description</p><p className="whitespace-pre-line text-[13px] text-ink-700">{view.description || '-'}</p></div>
          {view.note && <div><p className="text-xs font-semibold text-ink-700">Note</p><p className="whitespace-pre-line text-[13px] text-ink-700">{view.note}</p></div>}
          <Uses id={view.id} />
          <AuditTrail docType="qnum" docId={view.id} />
        </div>}
      </Drawer>
      <ConfirmDialog open={!!del} title={`Hapus nomor ${type} ${del?.no ?? ''}?`} tone="danger" busy={busy} onClose={() => setDel(null)} onConfirm={() => void doDelete()} confirmLabel="Hapus">
        <p>Nomor yang belum dipakai dokumen mana pun dapat dihapus oleh Maintenance Manager. Penghapusan tercatat di audit trail.</p>
      </ConfirmDialog>
    </>
  )
}
