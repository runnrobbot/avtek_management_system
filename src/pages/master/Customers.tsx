import { useState } from 'react'
import { Pencil, Plus, Power, Users } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import { canDo } from '@/lib/roles'
import type { Customer } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, Field, KV, KVGrid } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Drawer, useToast } from '@/components/ui/overlay'
import { AuditTrail } from '@/components/shared'
import { MasterIoButtons } from '@/components/MasterImport'
import { CUSTOMER_SPEC } from '@/lib/masterSheet'

type Form = Pick<Customer, 'code' | 'name' | 'address' | 'contact' | 'country' | 'city' | 'province' | 'phone' | 'email' | 'active'>
const EMPTY: Form = { code: '', name: '', address: '', contact: '', country: 'Indonesia', city: '', province: '', phone: '', email: '', active: true }
const StatusBadge = ({ active }: { active: boolean }) => <Badge tone={active ? 'green' : 'red'}>{active ? 'Active' : 'Deactive'}</Badge>

function CustomerForm({ initial, onSaved, onClose }: { initial?: Customer; onSaved: () => void; onClose: () => void }) {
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
    const { error } = initial ? await sb().from('customers').update(f).eq('id', initial.id) : await sb().from('customers').insert(f)
    setBusy(false)
    if (error) { const d = toDbError(error); return d.code === '23505' ? setErr({ name: 'Nama perusahaan atau kode sudah terdaftar.' }) : toast('error', d.message) }
    toast('success', 'Customer disimpan.'); onSaved()
  }
  return (
    <Drawer open onClose={onClose} title={initial ? `Ubah ${initial.name}` : 'Tambah customer'} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={busy} onClick={save}>Simpan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nama perusahaan" required error={err.name} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} aria-invalid={!!err.name} placeholder="mis. PT. Airfast Indonesia" />}</Field>
        <Field label="Nama PIC" hint="Contact person; dipakai sebagai Attn pada quotation.">{(id) => <input id={id} className="input" value={f.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
        <Field label="Kode" hint="Opsional, unik.">{(id) => <input id={id} className="input uppercase" value={f.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Alamat" className="sm:col-span-2" hint="Satu baris alamat per baris; dicetak pada RQ/SQ.">{(id) => <textarea id={id} className="input min-h-20" value={f.address} onChange={(e) => set('address', e.target.value)} />}</Field>
        <Field label="Kota">{(id) => <input id={id} className="input" value={f.city} onChange={(e) => set('city', e.target.value)} />}</Field>
        <Field label="Provinsi / State">{(id) => <input id={id} className="input" value={f.province} onChange={(e) => set('province', e.target.value)} />}</Field>
        <Field label="Negara">{(id) => <input id={id} className="input" value={f.country} onChange={(e) => set('country', e.target.value)} />}</Field>
        <Field label="Telepon">{(id) => <input id={id} className="input" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email" error={err.email} className="sm:col-span-2">{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Status" hint="Customer Deactive tidak muncul pada pilihan customer di halaman lain." className="sm:col-span-2">{(id) => <select id={id} className="input" value={f.active ? 'active' : 'deactive'} onChange={(e) => set('active', e.target.value === 'active')}><option value="active">Active</option><option value="deactive">Deactive</option></select>}</Field>
      </div>
    </Drawer>
  )
}

export default function Customers() {
  const { role } = useAuth(); const toast = useToast()
  const [st, setSt] = useState(''); const [edit, setEdit] = useState<Customer | 'new' | null>(null); const [view, setView] = useState<Customer | null>(null)
  const [toggle, setToggle] = useState<Customer | null>(null); const [busy, setBusy] = useState(false)
  const searchCols = ['name', 'code', 'contact', 'country']; const eq = { active: st === '' ? '' : st === 'Active' ? 'true' : 'false' }
  const t = useServerTable<Customer>({ table: 'customers', searchCols, eq, defaultSort: { col: 'name', asc: true } })
  const can = canDo(role, 'customer.manage')
  const doToggle = async () => {
    if (!toggle) return
    setBusy(true); const { error } = await sb().from('customers').update({ active: !toggle.active }).eq('id', toggle.id); setBusy(false)
    if (error) return toast('error', toDbError(error).message)
    toast('success', `${toggle.name} sekarang ${toggle.active ? 'Deactive' : 'Active'}.`); setToggle(null); setView(null); t.reload()
  }
  const cols: Column<Customer>[] = [
    { key: 'name', header: 'Nama perusahaan', sortKey: 'name', mobile: 'title', cell: (c) => <span className="font-medium">{c.name}</span> },
    { key: 'pic', header: 'PIC', cell: (c) => c.contact || '-' },
    { key: 'addr', header: 'Alamat', cell: (c) => <span className="line-clamp-2 max-w-72 whitespace-pre-line text-ink-600">{c.address || '-'}</span> },
    { key: 'country', header: 'Negara', sortKey: 'country', cell: (c) => c.country || '-' },
    { key: 'phone', header: 'Telepon', cell: (c) => c.phone || '-' },
    { key: 'st', header: 'Status', cell: (c) => <span className="inline-flex items-center gap-2"><StatusBadge active={c.active} />{can && <Button size="sm" v="ghost" icon={Power} onClick={(e) => { e.stopPropagation(); setToggle(c) }}>{c.active ? 'Deactive' : 'Active'}</Button>}</span> },
  ]
  return (
    <>
      <PageHeader title="Master Customer" crumbs={[{ label: 'Master Data' }, { label: 'Customer' }]} subtitle="Referensi RQ, SQ, dan US Component. Status dikelola Maintenance Manager; customer Deactive tidak dapat dipilih di halaman lain. RQ/SQ menyimpan snapshot data customer saat dibuat."
        actions={<><MasterIoButtons spec={CUSTOMER_SPEC} can={can} query={{ search: t.search, searchCols, eq }} onDone={t.reload} />
          {can && <Button icon={Plus} onClick={() => setEdit('new')}>Tambah customer</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari nama, PIC, kode, negara" /><FilterSelect label="Status" value={st} onChange={setSt} options={['Active', 'Deactive']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={setView}
            empty={<EmptyState icon={Users} title={t.search ? 'Tidak ada customer yang cocok' : 'Master Customer masih kosong'} action={can && !t.search && <Button icon={Plus} onClick={() => setEdit('new')}>Tambah customer</Button>}>{!can && 'Customer ditambahkan oleh Maintenance Manager atau Sales (dari form quotation).'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {edit && <CustomerForm initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setView(null); t.reload() }} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} footer={can && view && <><Button v="secondary" icon={Power} onClick={() => setToggle(view)}>{view.active ? 'Deactive' : 'Active'}</Button><Button icon={Pencil} onClick={() => setEdit(view)}>Ubah</Button></>}>
        {view && <div className="space-y-4">
          <KVGrid><KV k="Nama PIC" v={view.contact} /><KV k="Kode" v={view.code} /><KV k="Kota" v={view.city} /><KV k="Provinsi / State" v={view.province} /><KV k="Negara" v={view.country} /><KV k="Telepon" v={view.phone} /><KV k="Email" v={view.email} /><KV k="Status" v={<StatusBadge active={view.active} />} /></KVGrid>
          <div><p className="text-xs font-semibold text-ink-700">Alamat</p><p className="whitespace-pre-line text-[13px] text-ink-700">{view.address || '-'}</p></div>
          <AuditTrail docType="customer" docId={view.id} />
        </div>}
      </Drawer>
      <ConfirmDialog open={!!toggle} title={toggle?.active ? `Deactive ${toggle?.name}?` : `Aktifkan ${toggle?.name}?`} tone={toggle?.active ? 'danger' : 'primary'} busy={busy} onClose={() => setToggle(null)} onConfirm={() => void doToggle()}
        confirmLabel={toggle?.active ? 'Deactive' : 'Aktifkan'}>
        <p>{toggle?.active ? 'Customer tidak akan muncul lagi pada pilihan customer di RQ/SQ, Receiving Notice, dan halaman lain. Dokumen lama tetap tersimpan.' : 'Customer dapat dipilih kembali pada halaman lain.'}</p>
      </ConfirmDialog>
    </>
  )
}
