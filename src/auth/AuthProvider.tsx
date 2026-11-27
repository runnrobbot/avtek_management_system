import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import type { Profile, Role } from '@/lib/types'
import type { PageAccess } from '@/lib/roles'

interface AuthCtx {
  session: Session | null; profile: Profile | null; role: Role | null; ready: boolean; profileError: string | null
  /** Akses halaman efektif divisi pengguna (diatur Maintenance Manager). */
  pages: PageAccess
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<'confirm' | 'done'>
  resetPassword: (email: string) => Promise<void>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}
const C = createContext<AuthCtx | null>(null)
/** Pesan dari layanan login berbahasa Inggris; diterjemahkan agar mudah dipahami pengguna. */
function authError(msg: string): Error {
  const m = (re: RegExp) => re.test(msg)
  return new Error(
    m(/invalid login/i) ? 'Email atau password salah.'
    : m(/not confirmed/i) ? 'Email belum dikonfirmasi. Periksa kotak masuk Anda.'
    : m(/already registered|already exists/i) ? 'Email ini sudah terdaftar. Silakan masuk, atau pakai "Lupa password".'
    : m(/password should|weak password|at least/i) ? 'Password terlalu lemah. Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.'
    : m(/rate limit|too many|security purposes/i) ? 'Terlalu banyak percobaan. Silakan coba lagi beberapa menit lagi.'
    : m(/invalid.*email|email.*invalid/i) ? 'Format email tidak valid.'
    : m(/signups? not allowed|signup.*disabled/i) ? 'Pendaftaran akun baru sedang ditutup. Hubungi Maintenance Manager.'
    : m(/failed to fetch|network/i) ? 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda.'
    : 'Terjadi kendala saat memproses akun. Silakan coba lagi atau hubungi admin.')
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
    setPages(acc && !acc.error && acc.data && typeof acc.data === 'object' ? acc.data as PageAccess : null)
  }, [])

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
    resetPassword: async (email) => {
      const { error } = await sb().auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
      if (error) throw authError(error.message)
    },
    signOut: async () => { await sb().auth.signOut() },
    refreshProfile: () => loadProfile(session),
  }), [session, profile, ready, profileError, pages, loadProfile])

  return <C.Provider value={value}>{children}</C.Provider>
}
