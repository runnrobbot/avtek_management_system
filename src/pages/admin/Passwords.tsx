import { useEffect, useState } from 'react'
import { Eye, EyeOff, KeyRound, X } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { ROLE_LABEL } from '@/lib/roles'
import { fmtDateTime } from '@/lib/format'
import type { Profile } from '@/lib/types'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

interface ResetRow { id: string; code: string; requested_at: string; expires_at: string; attempts: number; user: Pick<Profile, 'id' | 'full_name' | 'email' | 'role'> }
const MAX_ATTEMPTS = 5

/** Permintaan lupa password (0115): kode dibacakan / dikirim MM ke pengguna yang meminta. */
export function PasswordResetPanel({ onSetPassword }: { onSetPassword: (p: ResetRow['user']) => void }) {
  const toast = useToast(); const act = useAction(); const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t) }, [])
  const { data, reload } = useAsync(() => must<ResetRow[]>(sb().from('password_resets')
    .select('id, code, requested_at, expires_at, attempts, user:profiles(id, full_name, email, role)').is('closed_at', null).gt('expires_at', new Date().toISOString()).order('requested_at')), [], { live: ['password_resets'] })
  const rows = (data ?? []).filter((r) => new Date(r.expires_at).getTime() > Date.now())
  if (!rows.length) return null
  const dismiss = (r: ResetRow) => act.run(async () => {
    try { await rpc('password_reset_dismiss', { p_id: r.id }); toast('success', 'Permintaan ditolak; kode tidak berlaku lagi.'); reload() } catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Card title={`Permintaan lupa password (${rows.length})`} subtitle="Pastikan yang meminta memang pengguna tersebut (telepon atau bertemu langsung), lalu berikan kodenya. Pengguna mengisi kode dan password baru di halaman login.">
      <ul className="divide-y divide-ink-100">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-52 text-[13px]"><p className="font-semibold text-ink-900">{r.user.full_name || r.user.email}</p><p className="break-all text-xs text-ink-500">{r.user.email}{r.user.role && ` · ${ROLE_LABEL[r.user.role]}`}</p></div>
            {r.attempts >= MAX_ATTEMPTS ? <p className="max-w-xs text-[12.5px] text-signal-700">Kode terkunci: 5 kali salah. Atur password langsung.</p>
              : <div><p className="font-mono text-2xl font-bold tracking-widest text-ink-900">{r.code.slice(0, 4)} {r.code.slice(4)}</p>
                <p className="text-xs text-ink-500">Berlaku sampai {fmtDateTime(r.expires_at)}</p></div>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" v="secondary" icon={KeyRound} onClick={() => onSetPassword(r.user)}>Atur password</Button>
              <Button size="sm" v="ghost" icon={X} busy={act.busy} onClick={() => void dismiss(r)}>Tolak</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** MM menetapkan password baru untuk pengguna lain. */
export function SetPasswordModal({ user, onClose }: { user: Pick<Profile, 'id' | 'full_name' | 'email'> | null; onClose: () => void }) {
  const toast = useToast(); const act = useAction()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [show, setShow] = useState(false); const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setPw(''); setPw2(''); setShow(false); setErr(null) }, [user?.id])
  const save = () => user && act.run(async () => {
    setErr(null)
    if (pw.length < 8) return setErr('Password minimal 8 karakter.')
    if (pw !== pw2) return setErr('Konfirmasi password tidak sama.')
    try { await rpc('admin_set_password', { p_user: user.id, p_password: pw }); toast('success', `Password ${user.full_name || user.email} diganti.`); onClose() } catch (e) { setErr((e as Error).message) }
  })
  return (
    <Modal open={!!user} onClose={onClose} title={`Atur password: ${user?.full_name || user?.email || ''}`}
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={KeyRound} busy={act.busy} onClick={() => void save()}>Simpan password</Button></>}>
      <div className="space-y-3" data-keep-case>
        <Alert kind="info">Berikan password ini ke pengguna, lalu minta diganti lewat Profil saya setelah masuk. Pengguna harus login ulang di semua perangkat.</Alert>
        <Field label="Password baru" required hint="Minimal 8 karakter; huruf besar dan kecil dibedakan.">{(id) => <input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
        <Field label="Ulangi password" required>{(id) => <input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" className="input" value={pw2} onChange={(e) => setPw2(e.target.value)} />}</Field>
        <Button size="sm" v="ghost" icon={show ? EyeOff : Eye} onClick={() => setShow(!show)}>{show ? 'Sembunyikan password' : 'Tampilkan password'}</Button>
        {err && <Alert kind="error">{err}</Alert>}
      </div>
    </Modal>
  )
}
