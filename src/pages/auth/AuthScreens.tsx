import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Clock3, KeyRound, LogIn, LogOut, RefreshCw, Settings2, UserPlus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Alert, Button, Field } from '@/components/ui/primitives'
import type { PlanePhase } from '@/components/three/PlaneScene'
import logo from '@/assets/avtek-logo.png'

// Three.js dimuat terpisah (lazy) supaya tidak membebani bundle utama aplikasi.
const PlaneScene = lazy(() => import('@/components/three/PlaneScene'))

/** Motif garis diagonal oranye dari company profile AVTEK, versi terang (putih + oranye). */
function Stripes({ className = '' }: { className?: string }) {
  return (
    <div className={`pointer-events-none absolute ${className}`} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <motion.div key={i} className="absolute inset-y-0"
          style={{ skewX: -28, left: `${20 + i * 22}%`, width: i === 1 ? 12 : 30, background: i === 1 ? 'var(--color-brand-300)' : 'var(--color-brand-500)' }}
          initial={{ y: '-15%', opacity: 0 }} animate={{ y: 0, opacity: i === 1 ? 0.5 : 0.85 }} transition={{ delay: 0.1 + i * 0.12, duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} />
      ))}
    </div>
  )
}

/** Layar loading: pesawat 3D terbang berputar dengan jejak oranye. */
export function PlaneLoader({ label }: { label?: string }) {
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden bg-gradient-to-br from-white via-white to-brand-50" role="status" aria-live="polite">
      <div className="flex flex-col items-center">
        <Suspense fallback={<div className="grid size-72 place-items-center"><span className="size-10 animate-spin rounded-full border-4 border-brand-100 border-t-brand-500" /></div>}>
          <PlaneScene mode="loader" className="h-64 w-80 max-w-[90vw] sm:h-72 sm:w-[26rem]" />
        </Suspense>
        <div className="-mt-4 flex items-center gap-2"><img src={logo} alt="" className="size-7" /><span className="font-display text-sm font-extrabold tracking-[0.3em] text-brand-600">AVTEK</span></div>
        <p className="mt-2 text-[13px] text-ink-500">{label ?? 'Memuat…'}</p>
      </div>
    </div>
  )
}

function Frame({ children, phase = 'idle', onTakeoffEnd }: { children: ReactNode; phase?: PlanePhase; onTakeoffEnd?: () => void }) {
  return (
    <div className="relative grid min-h-dvh grid-rows-[auto_1fr] bg-white lg:grid-cols-[1.15fr_1fr] lg:grid-rows-1">
      <div className="relative h-60 overflow-hidden bg-gradient-to-br from-white via-brand-50 to-brand-100 sm:h-72 lg:h-auto">
        <Stripes className="right-0 top-0 h-full w-48 sm:w-64 lg:top-auto lg:bottom-0 lg:h-1/2 lg:w-3/5" />
        <div className="absolute inset-0">
          <Suspense fallback={null}>
            <PlaneScene mode="hero" phase={phase} onTakeoffEnd={onTakeoffEnd} className="size-full" />
          </Suspense>
        </div>
        <div className="pointer-events-none relative flex h-full flex-col p-5 sm:p-8 lg:p-12">
          <div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-white p-1.5 shadow-sm shadow-brand-500/20 lg:size-12"><img src={logo} alt="" /></span><span className="font-display text-base font-extrabold tracking-[0.3em] text-brand-600 lg:text-lg">AVTEK</span></div>
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }} className="mt-14 hidden lg:block">
            <p className="font-display text-4xl font-light leading-tight text-brand-700">Internal<br /><span className="font-extrabold text-brand-500">Management System</span></p>
            <p className="mt-4 max-w-sm text-sm text-ink-500">Material, receiving, purchasing, US component, dan dokumen form AT dalam satu alur yang dapat ditelusuri.</p>
          </motion.div>
          <p className="mt-auto hidden text-xs text-brand-700/70 lg:block">PT Avtek Transutama · penggunaan internal</p>
        </div>
      </div>
      <div className="relative flex items-start justify-center bg-white px-4 py-8 sm:py-10 lg:items-center">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }} className="w-full max-w-md">
          <p className="mb-4 font-display text-lg font-light text-brand-700 lg:hidden">Internal <span className="font-extrabold text-brand-500">Management System</span></p>
          {children}
          <p className="mt-6 text-center text-xs text-ink-400 lg:hidden">PT Avtek Transutama · penggunaan internal</p>
        </motion.div>
      </div>
    </div>
  )
}

const CARD = 'rounded-2xl border border-brand-100 border-t-4 border-t-brand-500 bg-white p-6 shadow-lg shadow-brand-500/10'

export function ConfigMissing({ problem }: { problem: string }) {
  return (
    <Frame>
      <div className={CARD}>
        <div className="mb-3 grid size-11 place-items-center rounded-xl bg-amber-50 text-amber-700"><Settings2 size={22} /></div>
        <h1 className="font-display text-lg font-bold">Konfigurasi Supabase belum tersedia</h1>
        <p className="mt-1 text-[13px] text-ink-600">{problem} Aplikasi tidak menampilkan data apa pun tanpa koneksi database.</p>
        <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-[13px] text-ink-700">
          <li>Salin <code className="rounded bg-ink-100 px-1">.env.example</code> menjadi <code className="rounded bg-ink-100 px-1">.env.local</code>.</li>
          <li>Isi <code className="rounded bg-ink-100 px-1">VITE_SUPABASE_URL</code> dan <code className="rounded bg-ink-100 px-1">VITE_SUPABASE_PUBLISHABLE_KEY</code> (sb_publishable_…) dari Supabase Dashboard → Project Settings → API Keys. Jangan memakai secret key.</li>
          <li>Jalankan migration di <code className="rounded bg-ink-100 px-1">supabase/migrations</code>, lalu restart <code className="rounded bg-ink-100 px-1">npm run dev</code>.</li>
        </ol>
      </div>
    </Frame>
  )
}

export function LoginScreen() {
  const { signIn, signUp, resetPassword, launching, finishLaunch } = useAuth()
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in')
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null)
  // Pesawat: taxi saat kredensial diperiksa, takeoff setelah login berhasil, lalu aplikasi terbuka.
  const phase: PlanePhase = launching && !busy ? 'takeoff' : busy && mode === 'in' ? 'taxi' : 'idle'
  useEffect(() => {
    if (phase !== 'takeoff') return
    const t = setTimeout(finishLaunch, 3500)   // pengaman bila animasi tidak berjalan (mis. modul 3D belum termuat)
    return () => clearTimeout(t)
  }, [phase, finishLaunch])
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk(null)
    if (!/^\S+@\S+\.\S+$/.test(email)) return setErr('Format email tidak valid.')
    if (mode !== 'reset' && password.length < 8) return setErr('Password minimal 8 karakter.')
    if (mode === 'up' && !name.trim()) return setErr('Nama lengkap wajib diisi.')
    setBusy(true)
    try {
      if (mode === 'in') await signIn(email, password)
      else if (mode === 'up') { const r = await signUp(email, password, name); setOk(r === 'confirm' ? 'Pendaftaran berhasil. Konfirmasi email Anda, lalu tunggu aktivasi role oleh Maintenance Manager.' : 'Pendaftaran berhasil. Akun menunggu aktivasi role oleh Maintenance Manager.') }
      else { await resetPassword(email); setOk('Jika email terdaftar, tautan reset password telah dikirim.') }
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return (
    <Frame phase={phase} onTakeoffEnd={finishLaunch}>
      <form onSubmit={submit} className={CARD} noValidate>
        <h1 className="font-display text-xl font-bold text-brand-700">{mode === 'in' ? 'Masuk' : mode === 'up' ? 'Daftar akun' : 'Reset password'}</h1>
        <p className="mt-1 text-[13px] text-ink-500">{mode === 'up' ? 'Akun baru belum memiliki akses sampai role diaktifkan Maintenance Manager.' : 'Gunakan akun Supabase Auth perusahaan Anda.'}</p>
        <div className="mt-5 space-y-3">
          {mode === 'up' && <Field label="Nama lengkap" required>{(id) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}</Field>}
          <Field label="Email" required>{(id) => <input id={id} type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" />}</Field>
          {mode !== 'reset' && <Field label="Password" required>{(id) => <input id={id} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />}</Field>}
          {err && <Alert kind="error">{err}</Alert>}
          {ok && <Alert kind="success">{ok}</Alert>}
          <Button type="submit" busy={busy || phase === 'takeoff'} icon={mode === 'in' ? LogIn : mode === 'up' ? UserPlus : KeyRound} className="w-full">{mode === 'in' ? 'Masuk' : mode === 'up' ? 'Daftar' : 'Kirim tautan reset'}</Button>
        </div>
        <div className="mt-4 flex flex-wrap justify-between gap-2 text-[13px]">
          {mode !== 'in' ? <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setMode('in')}>Kembali ke login</button>
            : <><button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setMode('up')}>Belum punya akun? Daftar</button>
              <button type="button" className="text-ink-500 hover:underline" onClick={() => setMode('reset')}>Lupa password</button></>}
        </div>
      </form>
    </Frame>
  )
}

export function PendingActivation() {
  const { profile, signOut, refreshProfile, profileError } = useAuth()
  const [busy, setBusy] = useState(false)
  return (
    <Frame>
      <div className={CARD}>
        <div className="mb-3 grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-600"><Clock3 size={22} /></div>
        <h1 className="font-display text-lg font-bold">Akun menunggu aktivasi</h1>
        <p className="mt-1 text-[13px] text-ink-600">Akun <b>{profile?.email}</b> sudah terdaftar tetapi belum memiliki role aktif. Hubungi Maintenance Manager untuk mengaktifkan akses sesuai tugas Anda.</p>
        {profileError && <div className="mt-3"><Alert kind="error">{profileError}</Alert></div>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button v="secondary" icon={RefreshCw} busy={busy} onClick={async () => { setBusy(true); await refreshProfile(); setBusy(false) }}>Periksa ulang</Button>
          <Button v="ghost" icon={LogOut} onClick={() => void signOut()}>Keluar</Button>
        </div>
      </div>
    </Frame>
  )
}
