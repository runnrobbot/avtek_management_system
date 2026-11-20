import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import type { Profile, Role } from '@/lib/types'

interface AuthCtx {
  session: Session | null; profile: Profile | null; role: Role | null; ready: boolean; profileError: string | null
  /** true sejak login berhasil sampai animasi takeoff di halaman login selesai (lihat finishLaunch). */
  launching: boolean
  finishLaunch: () => void
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, fullName: string) => Promise<'confirm' | 'done'>
  resetPassword: (email: string) => Promise<void>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}
const C = createContext<AuthCtx | null>(null)
export const useAuth = () => { const c = useContext(C); if (!c) throw new Error('useAuth di luar AuthProvider'); return c }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [ready, setReady] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [launching, setLaunching] = useState(false)

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) { setProfile(null); return }
    const { data, error } = await sb().from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    if (error) { setProfileError(toDbError(error).message); setProfile(null) } else { setProfileError(null); setProfile(data as Profile | null) }
  }, [])

  useEffect(() => {
    let alive = true
    sb().auth.getSession().then(async ({ data }) => { if (!alive) return; setSession(data.session); await loadProfile(data.session); setReady(true) })
    const { data: sub } = sb().auth.onAuthStateChange((_e, s) => { setSession(s); void loadProfile(s) })
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [loadProfile])

  const value = useMemo<AuthCtx>(() => ({
    session, profile, ready, profileError, launching,
    finishLaunch: () => setLaunching(false),
    role: profile?.active ? profile.role : null,
    signIn: async (email, password) => {
      setLaunching(true)   // tahan perpindahan ke aplikasi sampai animasi takeoff selesai
      const { error } = await sb().auth.signInWithPassword({ email: email.trim(), password })
      if (error) setLaunching(false)
      if (error) throw new Error(/invalid login/i.test(error.message) ? 'Email atau password salah.' : /not confirmed/i.test(error.message) ? 'Email belum dikonfirmasi. Periksa kotak masuk Anda.' : error.message)
    },
    signUp: async (email, password, fullName) => {
      const { data, error } = await sb().auth.signUp({ email: email.trim(), password, options: { data: { full_name: fullName.trim() } } })
      if (error) throw new Error(error.message)
      return data.session ? 'done' : 'confirm'
    },
    resetPassword: async (email) => {
      const { error } = await sb().auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
      if (error) throw new Error(error.message)
    },
    signOut: async () => { await sb().auth.signOut() },
    refreshProfile: () => loadProfile(session),
  }), [session, profile, ready, profileError, launching, loadProfile])

  return <C.Provider value={value}>{children}</C.Provider>
}
