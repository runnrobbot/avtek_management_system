import { useState } from 'react'
import { KeyRound, PenLine, Save } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { rpc } from '@/services/db'
import { ROLE_LABEL } from '@/lib/roles'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'
import { SignaturePad } from '@/components/ui/SignaturePad'
import { SignatureUpload } from '@/components/SignatureUpload'

export default function Profile() {
  const { profile, role, refreshProfile } = useAuth(); const toast = useToast(); const act = useAction()
  const [name, setName] = useState(profile?.full_name ?? ''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('')
  const [sig, setSig] = useState<string | null>(profile?.signature ?? null); const [padKey, setPadKey] = useState(0)
  const saveSig = async (v: string | null) => {
    try { await rpc('profile_set_signature', { p_signature: v }); await refreshProfile(); toast('success', v ? 'Tanda tangan disimpan.' : 'Tanda tangan dihapus.'); return true }
    catch (e) { toast('error', (e as Error).message); return false }
  }
  const confirmPhoto = async (png: string) => {
    let ok = false; await act.run(async () => { ok = await saveSig(png) })
    if (ok) { setSig(png); setPadKey((k) => k + 1) }   // tampilkan hasil tersimpan, bukan papan gores
    return ok
  }
  return (
    <>
      <PageHeader title="Profil saya" crumbs={[{ label: 'Profil' }]} />
      <PageBody>
        <Card title="Akun"><KVGrid><KV k="Email" v={profile?.email} /><KV k="Role" v={role ? ROLE_LABEL[role] : '-'} /><KV k="Jabatan" v={profile?.title} /></KVGrid></Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Nama">
            <Field label="Nama lengkap" required hint="Dicetak pada dokumen (mis. Requested by, Received by).">{(id) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <div className="mt-3 flex justify-end"><Button icon={Save} busy={act.busy} onClick={() => void act.run(async () => { try { await rpc('profile_update_me', { p_full_name: name }); await refreshProfile(); toast('success', 'Nama diperbarui.') } catch (e) { toast('error', (e as Error).message) } })}>Simpan</Button></div>
          </Card>
          <Card title="Tanda tangan digital" subtitle="Dicetak otomatis pada dokumen yang Anda tandatangani, mis. Received by pada Receiving Notice.">
            <SignaturePad key={padKey} value={sig} onChange={setSig} />
            <div className="mt-3 border-t border-ink-100 pt-3"><SignatureUpload name={name} busy={act.busy} onConfirm={confirmPhoto} /></div>
            <div className="mt-3 flex justify-end"><Button icon={PenLine} busy={act.busy} onClick={() => void act.run(async () => { await saveSig(sig) })}>Simpan tanda tangan</Button></div>
          </Card>
          <Card title="Ganti password">
            <div className="space-y-3">
              <Field label="Password baru" required>{(id) => <input id={id} type="password" autoComplete="new-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
              <Field label="Ulangi password" required>{(id) => <input id={id} type="password" autoComplete="new-password" className="input" value={pw2} onChange={(e) => setPw2(e.target.value)} />}</Field>
            </div>
            <div className="mt-3 flex justify-end"><Button icon={KeyRound} busy={act.busy} onClick={() => void act.run(async () => {
              if (pw.length < 8) return toast('error', 'Password minimal 8 karakter.')
              if (pw !== pw2) return toast('error', 'Konfirmasi password tidak sama.')
              const { error } = await sb().auth.updateUser({ password: pw }); if (error) return toast('error', error.message)
              setPw(''); setPw2(''); toast('success', 'Password diganti.')
            })}>Ganti password</Button></div>
          </Card>
        </div>
      </PageBody>
    </>
  )
}
