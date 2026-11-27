import { useId } from 'react'
// ?inline: data URI di bundle agar logo langsung tampil (termasuk layar loading), tanpa menunggu request gambar
import lettersUrl from '@/assets/avims-letters.png?inline'
import swooshUrl from '@/assets/avims-swoosh.png?inline'

/** Logo AVIMS dari file desain (src/assets/Desain logo_Avims.svg), dipisah menjadi 2 mask oleh tools/logo/split_logo.py:
 *  huruf (biru asli) -> currentColor, swoosh & titik i (oranye asli) -> gradien warna brand website.
 *  Jadi warna logo mengikuti tema: putih di sidebar gelap, ink di latar terang. */
const W = 759, H = 249

export function AvimsLogo({ className, title = 'AVIMS' }: { className?: string; title?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} role="img" aria-label={title}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="var(--color-brand-700)" />
          <stop offset="0.45" stopColor="var(--color-brand-500)" />
          <stop offset="1" stopColor="var(--color-brand-400)" />
        </linearGradient>
        <mask id={`l${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}><image href={lettersUrl} width={W} height={H} /></mask>
        <mask id={`s${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width={W} height={H}><image href={swooshUrl} width={W} height={H} /></mask>
      </defs>
      <rect width={W} height={H} fill="currentColor" mask={`url(#l${id})`} />
      <rect width={W} height={H} fill={`url(#g${id})`} mask={`url(#s${id})`} />
    </svg>
  )
}
