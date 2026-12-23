import { useState } from 'react'
import { KeyRound, ShieldCheck, UserCog } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { ROLE_LABEL, ROLES, activeRoles, salesOn } from '@/lib/roles'
import { fmtDateTime } from '@/lib/format'
import type { Profile, Role } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { PageAccessPanel, SalesModulePanel } from './PageAccess'
import { PasswordResetPanel, SetPasswordModal } from './Passwords'

export default function Users() {
  const { profile: me } = useAuth(); const toast = useToast(); const act = useAction()
  const [active, setActive] = useState(''); const [sel, setSel] = useState<Profile | null>(null)
  const [pwUser, setPwUser] = useState<Pick<Profile, 'id' | 'full_name' | 'email'> | null>(null)
  const [f, setF] = useState<{ role: Role | ''; active: boolean; title: string }>({ role: '', active: false, title: '' })
  const t = useServerTable<Profile>({ table: 'profiles', searchCols: ['email', 'full_name', 'title'], eq: { active: active === '' ? undefined : active === 'true' }, defaultSort: { col: 'created_at', asc: false } })
  const open = (p: Profile) => { setSel(p); setF({ role: p.role ?? '', active: p.active, title: p.title }) }
  const save = () => sel && act.run(async () => {
    try { await rpc('admin_set_user', { p_user: sel.id, p_role: f.role || null, p_active: f.active, p_title: f.title }); toast('success', 'Akses pengguna diperbarui.'); setSel(null); t.reload() }
    catch (e) { toast('error', (e as Error).message) }
  })
  const cols: Column<Profile>[] = [
    { key: 'name', header: 'Nama', mobile: 'title', cell: (p) => <>{p.full_name || '-'}<span className="block text-xs text-ink-500">{p.email}</span></> },
    { key: 'title', header: 'Jabatan', cell: (p) => p.title || '-' },
    { key: 'role', header: 'Role', cell: (p) => p.role ? ROLE_LABEL[p.role] : <span className="text-ink-400">Belum ada</span> },
    { key: 'st', header: 'Status', cell: (p) => <Badge tone={p.active ? 'green' : 'amber'}>{p.active ? 'Aktif' : 'Menunggu aktivasi'}</Badge> },
    { key: 'at', header: 'Terdaftar', sortKey: 'created_at', cell: (p) => fmtDateTime(p.created_at) },
  ]
  return (
    <>
      <PageHeader title="Pengguna & Role" crumbs={[{ label: 'Administrasi' }, { label: 'Pengguna' }]} subtitle="Pengguna mendaftar sendiri di halaman login, lalu Maintenance Manager mengaktifkan dan memberi satu role sesuai tugas. Perubahan dicatat di audit trail." />
      <PageBody>
        <Alert kind="info" title="Pengelola akses">Maintenance Manager mengaktifkan pengguna, memberi role (divisi), dan mengatur halaman yang dapat dibuka tiap divisi. Satu pengguna memiliki satu role.</Alert>
        <PasswordResetPanel onSetPassword={setPwUser} />
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="Nama, email, jabatan" /><FilterSelect label="Status" value={active} onChange={setActive} options={[{ value: 'false', label: 'Menunggu aktivasi' }, { value: 'true', label: 'Aktif' }]} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={open} empty={<EmptyState icon={UserCog} title="Belum ada pengguna" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
        <SalesModulePanel />
        <PageAccessPanel />
      </PageBody>
      <Modal open={!!sel} onClose={() => setSel(null)} title={`Akses: ${sel?.full_name || sel?.email}`}
        footer={<><Button v="secondary" onClick={() => setSel(null)}>Batal</Button><Button icon={ShieldCheck} busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-3">
          {sel?.id === me?.id && <Alert kind="warn">Anda tidak dapat menonaktifkan atau menurunkan role akun sendiri.</Alert>}
          <Field label="Role">{(id) => <select id={id} className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="">— Tanpa role —</option>{ROLES.filter((r) => activeRoles().includes(r) || r === sel?.role).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}{activeRoles().includes(r) ? '' : ' (modul nonaktif)'}</option>)}</select>}</Field>
          {sel?.role === 'sales' && !salesOn() && <Alert kind="warn">Modul Sales sedang nonaktif: pengguna Sales tidak dapat membuka halaman atau menjalankan aksi sampai modul dinyalakan lagi.</Alert>}
          <Field label="Jabatan">{(id) => <input id={id} className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Aktif</label>
          {sel && sel.id !== me?.id && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-3">
            <p className="text-[12.5px] text-ink-500">Pengguna lupa password?</p>
            <Button size="sm" v="secondary" icon={KeyRound} onClick={() => { setPwUser(sel); setSel(null) }}>Atur password baru</Button>
          </div>}
        </div>
      </Modal>
      <SetPasswordModal user={pwUser} onClose={() => setPwUser(null)} />
    </>
  )
}
