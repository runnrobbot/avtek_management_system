import { useState } from 'react'
import { Link } from 'react-router'
import { useAsync } from '@/hooks/useAsync'
import { fmtDate, fmtMoney } from '@/lib/format'
import { Pencil, Plus, Power, Warehouse } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { must, toDbError } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import type { Vendor } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, ErrorState, Field, KV, KVGrid, Skeleton } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Drawer, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail } from '@/components/shared'
import { MasterIoButtons } from '@/components/MasterImport'
import { VENDOR_SPEC } from '@/lib/masterSheet'

type Form = Pick<Vendor, 'code' | 'name' | 'address' | 'contact' | 'country' | 'city' | 'province' | 'phone' | 'email' | 'active'>
const EMPTY: Form = { code: '', name: '', address: '', contact: '', country: 'Indonesia', city: '', province: '', phone: '', email: '', active: true }
const StatusBadge = ({ active }: { active: boolean }) => <Badge tone={active ? 'green' : 'red'}>{active ? 'Active' : 'Deactive'}</Badge>

function VendorForm({ initial, onSaved, onClose }: { initial?: Vendor; onSaved: () => void; onClose: () => void }) {
  const toast = useToast()
  const [f, setF] = useState<Form>(() => initial ? (Object.fromEntries((Object.keys(EMPTY) as (keyof Form)[]).map((k) => [k, initial[k] ?? ''])) as Form) : EMPTY)
  const [err, setErr] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    const e: Record<string, string> = {}
    if (!f.name.trim()) e.name = 'Nama perusahaan wajib diisi.'
    if (f.email && !/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Format email tidak valid.'
    setErr(e); if (Object.keys(e).length) return
    setBusy(true)
    const { error } = initial ? await sb().from('vendors').update(f).eq('id', initial.id) : await sb().from('vendors').insert(f)
    setBusy(false)
    if (error) { const d = toDbError(error); return d.code === '23505' ? setErr({ name: 'Nama perusahaan atau kode sudah terdaftar.' }) : toast('error', d.message) }
    toast('success', 'Vendor disimpan.'); onSaved()
  }
  return (
    <Drawer open onClose={onClose} title={initial ? `Ubah ${initial.name}` : 'Tambah vendor'} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={busy} onClick={save}>Simpan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nama perusahaan" required error={err.name} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} aria-invalid={!!err.name} placeholder="mis. PT. Dirgantara Supply" />}</Field>
        <Field label="Nama PIC" hint="Contact person; dipakai sebagai Attn pada PO/RO.">{(id) => <input id={id} className="input" value={f.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
        <Field label="Kode" hint="Opsional, unik.">{(id) => <input id={id} className="input uppercase" value={f.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Alamat" className="sm:col-span-2" hint="Satu baris alamat per baris; dicetak pada PO/RO.">{(id) => <textarea id={id} className="input min-h-20" value={f.address} onChange={(e) => set('address', e.target.value)} />}</Field>
        <Field label="Kota">{(id) => <input id={id} className="input" value={f.city} onChange={(e) => set('city', e.target.value)} />}</Field>
        <Field label="Provinsi / State">{(id) => <input id={id} className="input" value={f.province} onChange={(e) => set('province', e.target.value)} />}</Field>
        <Field label="Negara">{(id) => <input id={id} className="input" value={f.country} onChange={(e) => set('country', e.target.value)} />}</Field>
        <Field label="Telepon">{(id) => <input id={id} className="input" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email" error={err.email} className="sm:col-span-2">{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Status" hint="Vendor Deactive tidak muncul pada pilihan vendor di halaman lain." className="sm:col-span-2">{(id) => <select id={id} className="input" value={f.active ? 'active' : 'deactive'} onChange={(e) => set('active', e.target.value === 'active')}><option value="active">Active</option><option value="deactive">Deactive</option></select>}</Field>
      </div>
    </Drawer>
  )
}

interface DocRow { id: string; no: string; date: string; status: string; currency: string | null; total?: number | null }
/** Rekap PO dan RO yang tertaut ke vendor (hanya untuk divisi yang boleh melihat PO/RO). */
function VendorDocs({ vendorId }: { vendorId: string }) {
  const { role, pages } = useAuth()
  const po = canRead(role, 'po', pages); const ro = canRead(role, 'ro', pages)
  const { data, error, loading, reload } = useAsync(async () => ({
    // PO yang memuat item dari vendor ini (vendor dapat berbeda per item)
    pos: po ? await must<{ po_id: string }[]>(sb().from('po_items').select('po_id').eq('vendor_id', vendorId).limit(500)).then((r) => { const ids = [...new Set(r.map((x) => x.po_id))]; return ids.length ? must<DocRow[]>(sb().from('purchase_orders').select('id, no, date:po_date, status, currency').in('id', ids).order('created_at', { ascending: false }).limit(50)) : [] }) : [],
    ros: ro ? await must<DocRow[]>(sb().from('repair_orders').select('id, no, date:ro_date, status, currency').eq('vendor_id', vendorId).order('created_at', { ascending: false }).limit(50)) : [],
  }), [vendorId, po, ro])
  if (!po && !ro) return null
  const list = (title: string, rows: DocRow[], to: string) => <div><p className="mb-1 text-xs font-semibold text-ink-700">{title} ({rows.length})</p>
    {rows.length === 0 ? <p className="text-[13px] text-ink-500">Belum ada.</p> : <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">{rows.map((r) => <li key={r.id}><Link to={`${to}/${r.id}`} className="flex items-center gap-3 px-3 py-2 text-[13px] hover:bg-ink-50"><span className="font-mono font-semibold">{r.no}</span><span className="text-xs text-ink-500">{fmtDate(r.date)}</span><Badge className="ml-auto">{r.status}</Badge>{r.total != null && <span className="tabular text-xs">{fmtMoney(Number(r.total), r.currency || 'IDR')}</span>}</Link></li>)}</ul>}</div>
  return <div className="space-y-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Rekap dokumen vendor</p>
    {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : <>{po && list('Purchase Order', data!.pos, '/purchasing/po')}{ro && list('Repair Order', data!.ros, '/purchasing/ro')}</>}</div>
}

export default function Vendors() {
  const { role } = useAuth(); const toast = useToast()
  const [st, setSt] = useState(''); const [edit, setEdit] = useState<Vendor | 'new' | null>(null); const [view, setView] = useState<Vendor | null>(null)
  const [toggle, setToggle] = useState<Vendor | null>(null); const [busy, setBusy] = useState(false)
  const searchCols = ['name', 'code', 'contact', 'country']; const eq = { active: st === '' ? '' : st === 'Active' ? 'true' : 'false' }
  const t = useServerTable<Vendor>({ table: 'vendors', searchCols, eq, defaultSort: { col: 'name', asc: true } })
  const can = canDo(role, 'vendor.manage')
  const doToggle = async () => {
    if (!toggle) return
    setBusy(true); const { error } = await sb().from('vendors').update({ active: !toggle.active }).eq('id', toggle.id); setBusy(false)
    if (error) return toast('error', toDbError(error).message)
    toast('success', `${toggle.name} sekarang ${toggle.active ? 'Deactive' : 'Active'}.`); setToggle(null); setView(null); t.reload()
  }
  const cols: Column<Vendor>[] = [
    { key: 'name', header: 'Nama perusahaan', sortKey: 'name', mobile: 'title', cell: (c) => <span className="font-medium">{c.name}</span> },
    { key: 'pic', header: 'PIC', cell: (c) => c.contact || '-' },
    { key: 'addr', header: 'Alamat', cell: (c) => <span className="line-clamp-2 max-w-72 whitespace-pre-line text-ink-600">{c.address || '-'}</span> },
    { key: 'country', header: 'Negara', sortKey: 'country', cell: (c) => c.country || '-' },
    { key: 'phone', header: 'Telepon', cell: (c) => c.phone || '-' },
    { key: 'st', header: 'Status', cell: (c) => <span className="inline-flex items-center gap-2"><StatusBadge active={c.active} />{can && <Button size="sm" v="ghost" icon={Power} onClick={(e) => { e.stopPropagation(); setToggle(c) }}>{c.active ? 'Deactive' : 'Active'}</Button>}</span> },
  ]
  return (
    <>
      <PageHeader title="Master Vendor/Supplier" crumbs={[{ label: 'Master Data' }, { label: 'Vendor/Supplier' }]} subtitle="Referensi vendor dan supplier untuk Purchase Order dan Repair Order. Status dikelola Maintenance Manager; vendor Deactive tidak dapat dipilih di halaman lain. PO/RO menyimpan nama dan alamat vendor saat dibuat."
        actions={<><MasterIoButtons spec={VENDOR_SPEC} can={can} query={{ search: t.search, searchCols, eq }} onDone={t.reload} />
          {can && <Button icon={Plus} onClick={() => setEdit('new')}>Tambah vendor</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari nama, PIC, kode, negara" /><FilterSelect label="Status" value={st} onChange={setSt} options={['Active', 'Deactive']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={setView}
            empty={<EmptyState icon={Warehouse} title={t.search ? 'Tidak ada vendor yang cocok' : 'Master Vendor masih kosong'} action={can && !t.search && <Button icon={Plus} onClick={() => setEdit('new')}>Tambah vendor</Button>}>{!can && 'Vendor ditambahkan oleh Maintenance Manager atau Purchasing (dari form PO/RO).'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {edit && <VendorForm initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setView(null); t.reload() }} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} footer={can && view && <><Button v="secondary" icon={Power} onClick={() => setToggle(view)}>{view.active ? 'Deactive' : 'Active'}</Button><Button icon={Pencil} onClick={() => setEdit(view)}>Ubah</Button></>}>
        {view && <div className="space-y-4">
          <KVGrid><KV k="Nama PIC" v={view.contact} /><KV k="Kode" v={view.code} /><KV k="Kota" v={view.city} /><KV k="Provinsi / State" v={view.province} /><KV k="Negara" v={view.country} /><KV k="Telepon" v={view.phone} /><KV k="Email" v={view.email} /><KV k="Status" v={<StatusBadge active={view.active} />} /></KVGrid>
          <div><p className="text-xs font-semibold text-ink-700">Alamat</p><p className="whitespace-pre-line text-[13px] text-ink-700">{view.address || '-'}</p></div>
          <VendorDocs vendorId={view.id} />
          <AttachmentsPanel docType="vendor" docId={view.id} canUpload={can} />
          <AuditTrail docType="vendor" docId={view.id} />
        </div>}
      </Drawer>
      <ConfirmDialog open={!!toggle} title={toggle?.active ? `Deactive ${toggle?.name}?` : `Aktifkan ${toggle?.name}?`} tone={toggle?.active ? 'danger' : 'primary'} busy={busy} onClose={() => setToggle(null)} onConfirm={() => void doToggle()}
        confirmLabel={toggle?.active ? 'Deactive' : 'Aktifkan'}>
        <p>{toggle?.active ? 'Vendor tidak akan muncul lagi pada pilihan vendor di Purchase Order, Repair Order, dan halaman lain. Dokumen lama tetap tersimpan.' : 'Vendor dapat dipilih kembali pada halaman lain.'}</p>
      </ConfirmDialog>
    </>
  )
}
