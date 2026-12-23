import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { Clock3, KeyRound, LogIn, LogOut, RefreshCw, Settings2, UserPlus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Alert, Button, Field } from '@/components/ui/primitives'
import { AvimsLogo } from '@/components/layout/AvimsLogo'

/* Layar sebelum masuk aplikasi (login, daftar akun, reset password, aktivasi, loader) selalu berbahasa Inggris.
   Frame memakai translate="no" sehingga tidak ikut tombol ID/EN di header. */


/** Foto latar panel login: semua gambar di src/assets/login/ (urut nama file), bergantian dengan crossfade.
 *  Bila folder kosong, panel memakai tekstur garis apron/taxiway. */
const PHOTOS = Object.entries(import.meta.glob<string>('/src/assets/login/*.{jpg,jpeg,png,webp,avif}', { eager: true, import: 'default' }))
  .sort(([a], [b]) => a.localeCompare(b)).map(([, url]) => url)
const SLIDE_MS = 5000

function useSlide(count: number) {
  const [i, setI] = useState(0)
  useEffect(() => {
    if (count < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setI((x) => (x + 1) % count), SLIDE_MS)
    return () => clearInterval(t)
  }, [count])
  return i
}

/** Garis diagonal pemanis (motif company profile AVTEK) untuk sudut kosong. Arah: tr = kanan atas, br = kanan bawah. */
function CornerStripes({ corner, className = '' }: { corner: 'tr' | 'br'; className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={`pointer-events-none absolute ${className}`} style={corner === 'br' ? { transform: 'scaleY(-1)' } : undefined} aria-hidden="true">
      <defs><linearGradient id={`cs-${corner}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--color-brand-400)" /><stop offset="1" stopColor="var(--color-brand-600)" /></linearGradient></defs>
      <g strokeLinecap="round" fill="none">
        <path d="M105 -25 L225 95" stroke={`url(#cs-${corner})`} strokeWidth="18" />
        <path d="M68 -25 L225 132" stroke="var(--color-brand-300)" strokeWidth="6" strokeOpacity="0.7" />
        <path d="M28 -25 L225 172" stroke="var(--color-ink-800)" strokeWidth="14" />
      </g>
    </svg>
  )
}

/** Latar panel login bergaya company profile AVTEK: foto bergantian (atau tekstur garis) memenuhi seluruh panel,
 *  dengan aksen oranye bergradasi di kiri atas, kanan, dan bawah. Dekoratif saja. */
function LoginArt() {
  const slide = useSlide(PHOTOS.length)
  const photo = PHOTOS.length > 0
  return (
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" aria-hidden="true">
      <defs>
        <linearGradient id="la-dark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2a2a2a" /><stop offset="0.6" stopColor="#3a3a3a" /><stop offset="1" stopColor="#4a4a4a" /></linearGradient>
        <linearGradient id="la-or" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--color-brand-600)" /><stop offset="1" stopColor="var(--color-brand-400)" /></linearGradient>
        <linearGradient id="la-left" x1="0" y1="0" x2="0" y2="1"><stop offset="0.14" stopColor="#1b1b1b" /><stop offset="0.14" stopColor="var(--color-brand-400)" /><stop offset="1" stopColor="var(--color-brand-600)" /></linearGradient>
        <linearGradient id="la-right" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--color-brand-400)" /><stop offset="0.5" stopColor="var(--color-brand-600)" /><stop offset="0.5" stopColor="#1b1b1b" /></linearGradient>
        <radialGradient id="la-glow" cx="0.5" cy="0.42" r="0.6"><stop offset="0" stopColor="#ffffff" stopOpacity="0.1" /><stop offset="1" stopColor="#ffffff" stopOpacity="0" /></radialGradient>
        <filter id="la-sh" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#000" floodOpacity="0.22" /></filter>
        <filter id="la-gray"><feColorMatrix type="saturate" values="0" /></filter>
      </defs>
      <rect width="1000" height="1000" fill="url(#la-dark)" />
      {/* foto bergantian (hitam-putih, crossfade pelan) */}
      {PHOTOS.map((url, k) => (
        <image key={url} href={url} width="1000" height="1000" preserveAspectRatio="xMidYMid slice" filter="url(#la-gray)"
          style={{ opacity: k === slide ? 1 : 0, transition: 'opacity 1.6s ease-in-out' }} />
      ))}
      {/* lapisan gelap agar logo & tulisan tetap terbaca di atas foto */}
      {photo && <rect width="1000" height="1000" fill="url(#la-dark)" opacity="0.7" />}
      {/* tekstur garis tipis (lebih samar bila ada foto) */}
      <g stroke="#fff" fill="none" opacity={photo ? 0.5 : 1}>
        <path d="M120 -60 L1080 900" strokeWidth="190" strokeOpacity="0.05" />
        <path d="M120 -60 L1080 900" strokeWidth="3" strokeOpacity="0.14" strokeDasharray="38 30" />
        <path d="M-40 300 L420 -40" strokeWidth="2" strokeOpacity="0.08" />
        <path d="M-40 520 L640 30" strokeWidth="2" strokeOpacity="0.06" />
      </g>
      <rect width="1000" height="1000" fill="url(#la-glow)" />
      {/* aksen oranye: kiri atas, kanan (bawahnya hitam sampai tepi), pita bawah */}
      <path d="M0 70 H92 Q118 70 118 96 V318 L0 436 Z" fill="url(#la-left)" filter="url(#la-sh)" />
      <path d="M1000 430 V1000 H890 V540 Z" fill="url(#la-right)" filter="url(#la-sh)" />
      <path d="M0 905 H470 Q494 905 511 922 L589 1000 H0 Z" fill="url(#la-or)" filter="url(#la-sh)" />
    </svg>
  )
}

/** Layar loading saat sesi diperiksa: logo AVIMS dan indikator putar. */
export function AppLoader({ label }: { label?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-white" role="status" aria-live="polite" translate="no" lang="en">
      <div className="flex flex-col items-center gap-5">
        <AvimsLogo className="h-14 w-auto text-ink-900" />
        <span className="size-7 animate-spin rounded-full border-[3px] border-brand-100 border-t-brand-500" />
        <p className="text-[13px] text-ink-500">{label ?? 'Loading…'}</p>
      </div>
    </div>
  )
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div translate="no" lang="en" className="grid min-h-dvh grid-rows-[auto_1fr] bg-white lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:grid-rows-1">
      {/* panel kiri: ilustrasi penuh dari tepi ke tepi */}
      <div className="relative z-10 border-b border-ink-200 shadow-[0_8px_24px_-14px_rgba(0,0,0,0.35)] lg:border-b-0 lg:border-r lg:shadow-[10px_0_30px_-16px_rgba(0,0,0,0.4)]">
        <div className="relative h-60 overflow-hidden bg-ink-800 sm:h-72 lg:h-full">
          <LoginArt />
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute inset-x-0 top-[10%] bottom-[16%] flex flex-col items-center justify-center px-14 text-center">
            <AvimsLogo className="h-12 w-auto text-white sm:h-14 lg:h-20 xl:h-24" title="AVIMS" />
            <span className="mt-4 h-0.5 w-12 rounded bg-brand-500 lg:mt-5" aria-hidden="true" />
            <p className="mt-3 font-display text-[16px] font-semibold leading-relaxed tracking-[0.04em] text-white sm:text-[18px] lg:mt-5 lg:text-xl xl:text-2xl">
              AVTEK Information<br />Management System
            </p>
          </motion.div>
        </div>
      </div>
      {/* panel kanan: form di tengah */}
      <div className="relative flex items-start justify-center overflow-hidden px-4 pb-24 pt-8 sm:pb-28 sm:pt-10 lg:items-center lg:px-12 lg:py-10">
        <CornerStripes corner="tr" className="right-0 top-0 hidden size-32 lg:block xl:size-44" />
        <CornerStripes corner="br" className="bottom-0 right-0 size-20 sm:size-28 lg:size-32 xl:size-44" />
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 26 }} className="relative w-full max-w-sm xl:max-w-md">
          {children}
          <p className="mt-6 text-center text-xs text-ink-400">PT Avtek Transutama · internal use only</p>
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
        <h1 className="font-display text-lg font-bold">The application is not connected to the server</h1>
        <p className="mt-1 text-[13px] text-ink-600">AVIMS cannot open because the server connection settings are incomplete. Please contact IT.</p>
        <details className="mt-4 rounded-lg border border-ink-200 px-3 py-2 text-[12.5px] text-ink-600">
        <summary className="cursor-pointer font-medium text-ink-700">Details for IT</summary>
        <p className="mt-2">{problem}</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          <li>Copy <code className="rounded bg-ink-100 px-1">.env.example</code> to <code className="rounded bg-ink-100 px-1">.env</code>.</li>
          <li>Fill in <code className="rounded bg-ink-100 px-1">VITE_SUPABASE_URL</code> and <code className="rounded bg-ink-100 px-1">VITE_SUPABASE_PUBLISHABLE_KEY</code> (sb_publishable_…) from Supabase Dashboard → Project Settings → API Keys. Do not use the secret key.</li>
          <li>Run the migrations in <code className="rounded bg-ink-100 px-1">supabase/migrations</code>, then restart <code className="rounded bg-ink-100 px-1">npm run dev</code>.</li>
        </ol>
        </details>
      </div>
    </Frame>
  )
}

export function LoginScreen() {
  const { signIn, signUp, requestReset, confirmReset } = useAuth()
  const [mode, setMode] = useState<'in' | 'up' | 'reset' | 'code'>('in')
  const [code, setCode] = useState(''); const [password2, setPassword2] = useState('')
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null)
  const go = (m: typeof mode, msg: string | null = null) => { setMode(m); setErr(null); setOk(msg); setPassword(''); setPassword2(''); setCode('') }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setOk(null)
    if (!/^\S+@\S+\.\S+$/.test(email)) return setErr('Invalid email format.')
    if (mode !== 'reset' && password.length < 8) return setErr('Password must be at least 8 characters.')
    if (mode === 'code' && code.replace(/\D/g, '').length !== 8) return setErr('The code has 8 digits.')
    if (mode === 'code' && password !== password2) return setErr('The two passwords do not match.')
    if (mode === 'up' && !name.trim()) return setErr('Full name is required.')
    setBusy(true)
    try {
      if (mode === 'in') await signIn(email, password)
      else if (mode === 'up') { const r = await signUp(email, password, name); setOk(r === 'confirm' ? 'Registration successful. Open your email to confirm, then wait for the Maintenance Manager to activate your access.' : 'Registration successful. Your account is waiting for access activation by the Maintenance Manager.') }
      else if (mode === 'reset') { await requestReset(email); go('code', 'If that email is registered, the Maintenance Manager has received your code. Contact them to get it, then enter it below.') }
      else { await confirmReset(email, code, password); go('in', 'Your password has been changed. Sign in with the new password.') }
    } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return (
    <Frame>
      <form onSubmit={submit} className={CARD} noValidate data-keep-case>
        <h1 className="font-display text-xl font-bold text-brand-700">{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : mode === 'reset' ? 'Forgot password' : 'Create a new password'}</h1>
        <p className="mt-1 text-[13px] text-ink-500">{mode === 'up' ? 'A new account can be used after the Maintenance Manager activates access for your division.' : mode === 'reset' ? 'Enter your account email. The Maintenance Manager will receive a code and give it to you.' : mode === 'code' ? 'Enter the code from the Maintenance Manager. It is valid for 60 minutes.' : 'Sign in with your AVIMS account email and password.'}</p>
        <div className="mt-5 space-y-3">
          {mode === 'up' && <Field label="Full name" required>{(id) => <input id={id} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your full name" />}</Field>}
          <Field label="Email" required>{(id) => <input id={id} type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" placeholder="name@avtektransutama.com" />}</Field>
          {mode === 'code' && <Field label="Code" required>{(id) => <input id={id} className="input font-mono tracking-widest" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" maxLength={12} placeholder="8 digits" />}</Field>}
          {mode !== 'reset' && <Field label={mode === 'code' ? 'New password' : 'Password'} required>{(id) => <input id={id} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} placeholder={mode === 'in' ? 'Enter your password' : 'At least 8 characters'} />}</Field>}
          {mode === 'code' && <Field label="Repeat new password" required>{(id) => <input id={id} type="password" className="input" value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" placeholder="Same password again" />}</Field>}
          {err && <Alert kind="error">{err}</Alert>}
          {ok && <Alert kind="success">{ok}</Alert>}
          <Button type="submit" busy={busy} icon={mode === 'in' ? LogIn : mode === 'up' ? UserPlus : KeyRound} className="w-full">{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : mode === 'reset' ? 'Request code' : 'Save new password'}</Button>
        </div>
        <div className="mt-4 flex flex-wrap justify-between gap-2 text-[13px]">
          {mode !== 'in' ? <><button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => go('in')}>Back to sign in</button>
            {mode === 'reset' && <button type="button" className="text-ink-500 hover:underline" onClick={() => go('code')}>I already have a code</button>}
            {mode === 'code' && <button type="button" className="text-ink-500 hover:underline" onClick={() => go('reset')}>Request a code</button>}</>
            : <><button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => go('up')}>No account yet? Create one</button>
              <button type="button" className="text-ink-500 hover:underline" onClick={() => go('reset')}>Forgot password</button></>}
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
        <h1 className="font-display text-lg font-bold">Account awaiting activation</h1>
        <p className="mt-1 text-[13px] text-ink-600">The account <b>{profile?.email}</b> is registered but has no access yet. Contact the Maintenance Manager to activate access for your division.</p>
        {profileError && <div className="mt-3"><Alert kind="error">{profileError}</Alert></div>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button v="secondary" icon={RefreshCw} busy={busy} onClick={async () => { setBusy(true); await refreshProfile(); setBusy(false) }}>Check again</Button>
          <Button v="ghost" icon={LogOut} onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    </Frame>
  )
}
