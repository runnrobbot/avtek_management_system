import { cx } from '@/lib/format'

/** Status PO yang masih terbuka: barang belum diterima seluruhnya. */
export const PO_OPEN = ['Issued', 'Partially Received']
/** Penanda PO masih Open (belum selesai) atau Closed (semua barang diterima); PO batal tidak termasuk keduanya. */
export function PoOpenBadge({ status }: { status: string }) {
  if (status === 'Cancelled') return <span className="text-ink-400">-</span>
  const open = PO_OPEN.includes(status)
  return (
    <span title={open ? 'Barang belum diterima seluruhnya' : 'Semua barang sudah diterima'}
      className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide', open ? 'bg-brand-500 text-white' : 'bg-ink-100 text-ink-600')}>
      <span className={cx('size-1.5 rounded-full', open ? 'bg-white' : 'bg-emerald-600')} />{open ? 'Open' : 'Closed'}
    </span>
  )
}
