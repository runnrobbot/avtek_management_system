import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/* Konfigurasi hanya dari environment variable. Tidak ada fallback ke data lokal bila belum dikonfigurasi:
   aplikasi menampilkan layar konfigurasi (lihat App.tsx).
   Kunci browser: publishable key (sb_publishable_…) — atau legacy anon key untuk project lama. */
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? ''
const key = ((import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) || (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || '').trim()

/** Menolak kunci rahasia agar tidak pernah ikut ter-bundle ke frontend. */
function isSecretKey(k: string): boolean {
  if (k.startsWith('sb_secret_')) return true
  const parts = k.split('.')
  if (parts.length !== 3) return false
  try { return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role' } catch { return false }
}

export const configProblem: string | null = !url || !key
  ? 'VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY belum diisi.'
  : !/^https?:\/\/.+/.test(url)
    ? 'VITE_SUPABASE_URL tidak valid.'
    : isSecretKey(key)
      ? 'Kunci yang diisi adalah secret/service_role key. Kunci ini tidak boleh dipakai di frontend — gunakan publishable key.'
      : null

let client: SupabaseClient | null = null
export function sb(): SupabaseClient {
  if (configProblem) throw new Error(configProblem)
  client ??= createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  return client
}
export const STORAGE_BUCKET = 'documents'
