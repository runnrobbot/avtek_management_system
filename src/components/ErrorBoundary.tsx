import { Component, type ErrorInfo, type ReactNode } from 'react'
import { StatusPage } from '@/components/ui/StatusPage'

/** File halaman (chunk) gagal dimuat, biasanya karena aplikasi baru saja diperbarui di server. */
const isChunkError = (e: Error) => /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError/i.test(`${e.name} ${e.message}`)

/** Versi baru: muat ulang otomatis satu kali. Bila dalam 1 menit masih gagal, pesan "Versi aplikasi baru tersedia" yang tampil (tidak berulang terus). */
const RELOAD_KEY = 'avims.chunk-reload'
function reloadOnce() {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY) ?? 0) < 60_000) return
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch { return }   // tanpa penyimpanan tidak ada penjaga pengulangan: biarkan pengguna yang memuat ulang
  window.location.reload()
}

/** Menangkap error tak terduga saat menampilkan halaman, lalu menampilkan halaman 500 alih-alih layar kosong.
 *  `full` = di luar AppShell (layar penuh). Error di event handler/async tetap ditangani toast di masing-masing halaman. */
export class ErrorBoundary extends Component<{ children: ReactNode; full?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { if (isChunkError(error)) reloadOnce(); console.error('[AVIMS] halaman gagal ditampilkan', error, info.componentStack) }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const chunk = isChunkError(error)
    const page = (
      <StatusPage code={500} title={chunk ? 'Versi aplikasi baru tersedia' : undefined}
        retry={chunk ? () => window.location.reload() : () => this.setState({ error: null })} detail={chunk ? undefined : error.message}>
        {chunk ? 'Aplikasi baru saja diperbarui. Muat ulang halaman untuk memakai versi terbaru.' : undefined}
      </StatusPage>
    )
    return this.props.full ? <div className="grid min-h-dvh place-items-center bg-ink-50">{page}</div> : page
  }
}
