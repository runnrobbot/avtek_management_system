import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import { onDbChange, startRealtime, stopRealtime } from '@/lib/realtime'
import type { Profile, Role } from '@/lib/types'
import { setSalesModule, type PageAccess } from '@/lib/roles'

interface AuthCtx {
  session: Session | null; profile: Profile | null; role: Role | null; ready: boolean; profileError: string | null
  /** Akses halaman efektif divisi pengguna (diatur Maintenance Manager). */
  pages: PageAccess
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<'confirm' | 'done'>
  /** Lupa password (0115): kode tampil di layar Maintenance Manager, bukan dikirim lewat email. */
  requestReset: (email: string) => Promise<void>
  confirmReset: (email: string, code: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}
const C = createContext<AuthCtx | null>(null)
/** Pesan login dibuat ramah pengguna. Layar login selalu berbahasa Inggris (tidak ikut tombol ID/EN). */
function authError(msg: string): Error {
  const m = (re: RegExp) => re.test(msg)
  return new Error(
    m(/invalid login/i) ? 'Incorrect email or password.'
    : m(/not confirmed/i) ? 'Email not confirmed yet. Please check your inbox.'
    : m(/already registered|already exists/i) ? 'This email is already registered. Please sign in, or use "Forgot password".'
    : m(/password should|weak password|at least/i) ? 'Password is too weak. Use at least 8 characters combining letters and numbers.'
    : m(/rate limit|too many|security purposes/i) ? 'Too many attempts. Please try again in a few minutes.'
    : m(/invalid.*email|email.*invalid/i) ? 'Invalid email format.'
    : m(/signups? not allowed|signup.*disabled/i) ? 'New account registration is currently closed. Contact the Maintenance Manager.'
    : m(/failed to fetch|network/i) ? 'Cannot connect to the server. Please check your internet connection.'
    : 'Something went wrong while processing your account. Please try again or contact the administrator.')
}
export const useAuth = () => { const c = useContext(C); if (!c) throw new Error('useAuth di luar AuthProvider'); return c }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [ready, setReady] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [pages, setPages] = useState<PageAccess>(null)

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) { setProfile(null); setPages(null); return }
    const { data, error } = await sb().from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    if (error) { setProfileError(toDbError(error).message); setProfile(null) } else { setProfileError(null); setProfile(data as Profile | null) }
    // Bila gagal (mis. migration akses belum dijalankan), menu memakai matriks bawaan.
    const acc = (data as Profile | null)?.active ? await sb().rpc('my_access') : null
    const map = acc && !acc.error && acc.data && typeof acc.data === 'object' ? acc.data as PageAccess : null
    setSalesModule(map?.sales_module !== false)   // saklar Modul Sales (0085); bawaan ON bila migration belum dijalankan
    setPages(map)
  }, [])

  // realtime: perubahan role/aktivasi akun sendiri (atau akses halaman) langsung berlaku tanpa refresh
  useEffect(() => {
    if (!session) { stopRealtime(); return }
    startRealtime()
    const off = onDbChange((t) => { if (t.has('profiles') || t.has('role_access') || t.has('app_settings')) void loadProfile(session) })
    // akses halaman per divisi hanya terbaca MM lewat realtime; divisi lain memuat ulang saat jendela kembali aktif & berkala
    const onFocus = () => { if (document.visibilityState === 'visible') void loadProfile(session) }
    document.addEventListener('visibilitychange', onFocus)
    const iv = setInterval(onFocus, 60_000)
    return () => { off(); document.removeEventListener('visibilitychange', onFocus); clearInterval(iv) }
  }, [session, loadProfile])

  useEffect(() => {
    let alive = true
    sb().auth.getSession().then(async ({ data }) => { if (!alive) return; setSession(data.session); await loadProfile(data.session); setReady(true) })
    const { data: sub } = sb().auth.onAuthStateChange((_e, s) => { setSession(s); void loadProfile(s) })
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [loadProfile])

  const value = useMemo<AuthCtx>(() => ({
    session, profile, ready, profileError, pages,
    role: profile?.active ? profile.role : null,
    signIn: async (email, password) => {
      const { error } = await sb().auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw authError(error.message)
    },
    signUp: async (email, password, fullName) => {
      const { data, error } = await sb().auth.signUp({ email: email.trim(), password, options: { data: { full_name: fullName.trim() } } })
      if (error) throw authError(error.message)
      return data.session ? 'done' : 'confirm'
    },
    requestReset: async (email) => {
      const { error } = await sb().rpc('password_reset_request', { p_email: email.trim() })
      if (error) throw authError(error.message)
    },
    confirmReset: async (email, code, password) => {
      const { data, error } = await sb().rpc('password_reset_confirm', { p_email: email.trim(), p_code: code, p_password: password })
      if (error) throw authError(error.message)
      if (data === 'weak') throw new Error('Password must be 8 to 72 characters.')
      if (data !== 'ok') throw new Error('The code is incorrect or has expired. After 5 incorrect attempts the code is locked; ask the Maintenance Manager to set a new password for you.')
    },
    signOut: async () => { await sb().auth.signOut() },
    refreshProfile: () => loadProfile(session),
  }), [session, profile, ready, profileError, pages, loadProfile])

  return <C.Provider value={value}>{children}</C.Provider>
}
