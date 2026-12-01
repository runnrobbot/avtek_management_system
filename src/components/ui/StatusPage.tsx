import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'motion/react'
import { ArrowLeft, Home, RefreshCw } from 'lucide-react'
import { Button } from './primitives'

/** Kode status halaman yang ditampilkan ke pengguna. */
export type StatusCode = 401 | 403 | 404 | 500
const INFO: Record<StatusCode, { name: string; title: string; text: string }> = {
  401: { name: 'Unauthorized', title: 'Sesi berakhir', text: 'Sesi login Anda sudah tidak berlaku. Muat ulang halaman lalu masuk kembali.' },
  403: { name: 'Forbidden', title: 'Akses ditolak', text: 'Role Anda tidak memiliki akses ke halaman ini. Hubungi Maintenance Manager bila Anda memerlukan akses.' },
  404: { name: 'Not Found', title: 'Halaman tidak ditemukan', text: 'Alamat yang Anda buka tidak ada, sudah dipindahkan, atau datanya tidak tersedia.' },
  500: { name: 'Internal Error', title: 'Terjadi kesalahan', text: 'Halaman ini mengalami kendala dan tidak dapat ditampilkan. Silakan coba lagi; bila terus terjadi, kirim detail teknis di bawah ke admin IT.' },
}

/** Halaman status (401/403/404/500) di dalam aplikasi. Kode dan nama status tidak diterjemahkan. */
export function StatusPage({ code, title, children, retry, detail }: { code: StatusCode; title?: string; children?: ReactNode; retry?: () => void; detail?: string }) {
  const nav = useNavigate(); const i = INFO[code]
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center sm:py-20" role="alert">
      <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 240, damping: 22 }}
        className="font-display text-7xl font-bold leading-none tracking-tight text-brand-500 tabular sm:text-8xl" translate="no">{code}</motion.p>
      <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-400" translate="no">{i.name}</p>
      <span className="mt-4 h-0.5 w-10 rounded bg-brand-500" aria-hidden="true" />
      <h1 className="mt-4 font-display text-lg font-bold text-ink-800">{title ?? i.title}</h1>
      <div className="mt-1 max-w-md text-[13px] text-ink-500">{children ?? i.text}</div>
      {detail && <details className="mt-4 w-full max-w-md rounded-lg border border-ink-200 bg-white px-3 py-2 text-left text-[12px] text-ink-600">
        <summary className="cursor-pointer font-medium text-ink-700">Detail teknis untuk admin IT</summary>
        <p className="mt-2 break-words font-mono" translate="no">{detail}</p>
      </details>}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {code === 401 || code === 500
          ? <Button icon={RefreshCw} onClick={() => (retry ? retry() : window.location.reload())}>{code === 401 ? 'Muat ulang' : 'Coba lagi'}</Button>
          : <Button v="secondary" icon={ArrowLeft} onClick={() => (window.history.length > 1 ? nav(-1) : nav('/'))}>Kembali</Button>}
        <Button v={code === 401 || code === 500 ? 'secondary' : 'primary'} icon={Home} onClick={() => nav('/')}>Ke Dashboard</Button>
      </div>
    </div>
  )
}

/** Kode status dari error akses data: baris tidak ada/ID tidak valid → 404, RLS menolak → 403, sesi habis → 401. */
export function statusOf(e: Error): StatusCode | null {
  const code = (e as { code?: string }).code
  if (code === 'NOT_FOUND') return 404
  if (code === '42501') return 403
  if (code === 'PGRST301') return 401
  return null
}
