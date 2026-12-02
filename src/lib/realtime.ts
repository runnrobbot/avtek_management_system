import type { RealtimeChannel } from '@supabase/supabase-js'
import { sb } from '@/lib/supabase'

/* Pembaruan data realtime (Supabase Realtime, postgres_changes). Satu channel untuk seluruh aplikasi:
   setiap perubahan baris (yang boleh dibaca pengguna menurut RLS) diteruskan ke pendengar sebagai nama tabel.
   Perubahan beruntun digabung (debounce) agar halaman tidak memuat ulang berkali-kali. */
type Listener = (tables: Set<string>) => void
const listeners = new Set<Listener>()
let channel: RealtimeChannel | null = null
let pending = new Set<string>()
let timer: ReturnType<typeof setTimeout> | null = null
const DEBOUNCE_MS = 600

function flush() {
  timer = null
  const t = pending; pending = new Set()
  listeners.forEach((l) => l(t))
}

/** Dipanggil saat sesi login aktif. Aman dipanggil berulang. */
export function startRealtime() {
  if (channel) return
  try {
    channel = sb().channel('avims-db')
      .on('postgres_changes', { event: '*', schema: 'public' }, (p) => {
        pending.add(p.table)
        if (!timer) timer = setTimeout(flush, DEBOUNCE_MS)
      })
      .subscribe()
  } catch { channel = null }   // realtime opsional: aplikasi tetap jalan tanpa pembaruan otomatis
}
export function stopRealtime() {
  if (channel) { void sb().removeChannel(channel); channel = null }
}
/** Mendengarkan perubahan tabel. Mengembalikan fungsi untuk berhenti mendengarkan. */
export function onDbChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
