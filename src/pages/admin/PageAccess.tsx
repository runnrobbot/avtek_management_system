import { useState } from 'react'
import { Briefcase, LayoutGrid, RotateCcw } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { must, rpc } from '@/services/db'
import { sb } from '@/lib/supabase'
import { ACCESS_PAGES, ROLE_LABEL, activeRoles } from '@/lib/roles'
import type { Role } from '@/lib/types'
import { Alert, Badge, Button, Card, ErrorState, Skeleton } from '@/components/ui/primitives'
import { ConfirmDialog, useToast } from '@/components/ui/overlay'
import { Switch } from '@/components/ui/Switch'

interface Cell { role: Role; page: string; enabled: boolean; is_default: boolean }

/** Saklar sementara Modul Sales (RQ/SQ), keputusan Pak Donny 17 Des 2026. Hanya Maintenance Manager. */
export function SalesModulePanel() {
  const toast = useToast(); const { pages, refreshProfile } = useAuth()
  const on = pages?.sales_module !== false
  const [busy, setBusy] = useState(false); const [ask, setAsk] = useState<boolean | null>(null)
  const apply = async (v: boolean) => {
    setBusy(true)
    try { await rpc('sales_module_set', { p_enabled: v }); await refreshProfile(); toast('success', `Modul Sales ${v ? 'diaktifkan' : 'dinonaktifkan'}.`); setAsk(null) }
    catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Card title={<span className="inline-flex items-center gap-2"><Briefcase size={15} />Modul Sales (RQ/SQ)</span>}
      subtitle="Saklar sementara untuk seluruh aplikasi. Data RQ/SQ lama tidak dihapus; menyalakan lagi mengembalikan semua alur seperti semula.">
      <div className="flex items-center gap-3 rounded-xl border border-ink-200 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium text-ink-900">Modul Sales {!on && <Badge tone="amber">nonaktif</Badge>}</p>
          <p className="text-xs text-ink-500">Saat OFF: role Sales tidak dapat membuka halaman atau menjalankan aksi; menu RQ/SQ dan Laporan Biaya per Proyek disembunyikan untuk semua divisi; MT tidak dapat bersumber SQ/RQ; DO komponen customer merujuk US Component langsung.</p>
        </div>
        <span className={`w-8 text-right text-xs font-semibold ${on ? 'text-brand-600' : 'text-ink-400'}`}>{on ? 'ON' : 'OFF'}</span>
        <Switch checked={on} disabled={busy} label="Modul Sales" onChange={(v) => setAsk(v)} />
      </div>
      <ConfirmDialog open={ask !== null} title={ask ? 'Aktifkan Modul Sales?' : 'Nonaktifkan Modul Sales?'} busy={busy} onClose={() => setAsk(null)} onConfirm={() => ask !== null && void apply(ask)}>
        <p>{ask ? 'Menu RQ/SQ, role Sales, MT sumber SQ/RQ, dan DO RQ/SQ kembali tersedia.' : 'Semua alur yang berkaitan dengan Sales disembunyikan sampai saklar dinyalakan lagi. Pengguna Sales tidak dapat bekerja selama modul nonaktif.'}</p>
      </ConfirmDialog>
    </Card>
  )
}

/** Pengaturan akses halaman per divisi (saklar on/off). Hanya Maintenance Manager. */
export function PageAccessPanel() {
  const toast = useToast(); const act = useAction(); const { refreshProfile, pages } = useAuth()
  const salesOff = pages?.sales_module === false
  const DIVISIONS = activeRoles().filter((r) => r !== 'maintenance_manager')
  const [div, setDiv] = useState<Role>('production')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [reset, setReset] = useState(false)
  const m = useAsync(() => must<Cell[]>(sb().rpc('role_access_matrix')), [])
  const cells = m.data?.filter((c) => c.role === div) ?? []
  const get = (page: string) => cells.find((c) => c.page === page)
  const changed = cells.filter((c) => !c.is_default).length

  const toggle = async (page: string, v: boolean) => {
    setBusyKey(page)
    try {
      await rpc('role_access_set', { p_role: div, p_page: page, p_enabled: v })
      m.reload(); void refreshProfile()
      toast('success', `${ACCESS_PAGES.find((p) => p.key === page)?.label}: ${v ? 'ON' : 'OFF'} untuk ${ROLE_LABEL[div]}.`)
    } catch (e) { toast('error', (e as Error).message) } finally { setBusyKey(null) }
  }
  const doReset = () => act.run(async () => {
    try { await rpc('role_access_reset', { p_role: div }); toast('success', `Akses ${ROLE_LABEL[div]} dikembalikan ke bawaan.`); setReset(false); m.reload(); void refreshProfile() }
    catch (e) { toast('error', (e as Error).message) }
  })

  return (
    <Card title={<span className="inline-flex items-center gap-2"><LayoutGrid size={15} />Akses halaman per divisi</span>}
      subtitle="Nyalakan atau matikan halaman yang dapat dibuka tiap divisi. Halaman yang dimatikan hilang dari menu dan datanya tidak dapat dibuka divisi tersebut. Hak membuat/menyetujui dokumen tetap mengikuti role."
      actions={changed > 0 && <Button size="sm" v="ghost" icon={RotateCcw} onClick={() => setReset(true)}>Kembalikan bawaan</Button>}>
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Divisi">
        {DIVISIONS.map((r) => (
          <button key={r} type="button" role="tab" aria-selected={div === r} onClick={() => setDiv(r)}
            className={`rounded-full border px-3 py-1.5 text-[13px] font-medium transition ${div === r ? 'border-brand-500 bg-brand-500 text-white' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-300 hover:text-brand-700'}`}>
            {ROLE_LABEL[r]}
          </button>
        ))}
      </div>
      {m.error ? <ErrorState error={m.error} retry={m.reload} /> : m.loading && !m.data ? <Skeleton rows={6} /> : (
        <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
          {ACCESS_PAGES.filter((p) => !salesOff || (p.key !== 'quotation' && p.key !== 'project_cost')).map((p) => {
            const c = get(p.key); const on = !!c?.enabled
            return (
              <li key={p.key} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-medium text-ink-900">{p.label} {c && !c.is_default && <Badge tone="brand">diubah</Badge>}</p>
                  {p.note && <p className="text-xs text-ink-500">{p.note}</p>}
                </div>
                <span className={`w-8 text-right text-xs font-semibold ${on ? 'text-brand-600' : 'text-ink-400'}`}>{on ? 'ON' : 'OFF'}</span>
                <Switch checked={on} disabled={!c || busyKey === p.key} label={`${p.label} untuk ${ROLE_LABEL[div]}`} onChange={(v) => void toggle(p.key, v)} />
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-3"><Alert kind="info">Dashboard, Audit Trail, dan Profil selalu tersedia. Akses Maintenance Manager tidak dapat diubah. Setiap perubahan tercatat di audit trail.</Alert></div>
      <ConfirmDialog open={reset} title={`Kembalikan akses ${ROLE_LABEL[div]} ke bawaan?`} busy={act.busy} onClose={() => setReset(false)} onConfirm={() => void doReset()}>
        <p>{changed} perubahan pada divisi ini akan dihapus dan akses kembali seperti pengaturan awal aplikasi.</p>
      </ConfirmDialog>
    </Card>
  )
}
