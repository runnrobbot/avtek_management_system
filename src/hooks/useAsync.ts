import { useCallback, useEffect, useRef, useState } from 'react'
import { onDbChange } from '@/lib/realtime'

export interface AsyncState<T> { data: T | undefined; error: Error | null; loading: boolean; reload: () => void }
/** live: true (bawaan) = muat ulang otomatis bila data di database berubah (realtime);
 *  daftar tabel = hanya bila salah satu tabel itu berubah; false = tidak otomatis (mis. data awal form yang sedang disunting). */
export interface AsyncOptions { live?: boolean | string[] }

/** Memuat data dari Supabase dengan state loading/error eksplisit. Respons usang (deps berubah) diabaikan.
 *  Pembaruan realtime dimuat diam-diam: tanpa indikator loading, dan bila gagal data lama tetap ditampilkan. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], opts: AsyncOptions = {}): AsyncState<T> {
  const [state, set] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true })
  const [tick, setTick] = useState(0)
  const seq = useRef(0); const silent = useRef(false)
  useEffect(() => {
    const my = ++seq.current
    const quiet = silent.current; silent.current = false
    if (!quiet) set((s) => ({ ...s, loading: true, error: null }))
    fn().then(
      (data) => { if (my === seq.current) set({ data, error: null, loading: false }) },
      (error: Error) => { if (my === seq.current && !quiet) set((s) => ({ data: s.data, error, loading: false })) },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const live = opts.live ?? true
  const liveKey = Array.isArray(live) ? live.join(',') : String(live)
  useEffect(() => {
    if (live === false) return
    const only = Array.isArray(live) ? new Set(live) : null
    return onDbChange((tables) => {
      if (only && ![...tables].some((t) => only.has(t))) return
      silent.current = true; setTick((t) => t + 1)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey])
  return { ...state, reload }
}

/** Menjalankan aksi (RPC) dengan status busy; mencegah klik ganda selama proses. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined
    lock.current = true; setBusy(true)
    try { return await fn() } finally { lock.current = false; setBusy(false) }
  }, [])
  return { busy, run }
}

export function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}
