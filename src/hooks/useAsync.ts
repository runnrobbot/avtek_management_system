import { useCallback, useEffect, useRef, useState } from 'react'

export interface AsyncState<T> { data: T | undefined; error: Error | null; loading: boolean; reload: () => void }

/** Memuat data dari Supabase dengan state loading/error eksplisit. Respons usang (deps berubah) diabaikan. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, set] = useState<{ data: T | undefined; error: Error | null; loading: boolean }>({ data: undefined, error: null, loading: true })
  const [tick, setTick] = useState(0)
  const seq = useRef(0)
  useEffect(() => {
    const my = ++seq.current
    set((s) => ({ ...s, loading: true, error: null }))
    fn().then(
      (data) => { if (my === seq.current) set({ data, error: null, loading: false }) },
      (error: Error) => { if (my === seq.current) set((s) => ({ data: s.data, error, loading: false })) },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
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
