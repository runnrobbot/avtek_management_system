import { useEffect, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Search, X } from 'lucide-react'
import { cx } from '@/lib/format'
import { useAsync, useDebounced } from '@/hooks/useAsync'
import { listPage, type PageQuery } from '@/services/db'
import { EmptyState, ErrorState, Skeleton } from './primitives'

export interface Column<T> {
  key: string; header: string; cell: (r: T) => ReactNode; sortKey?: string; align?: 'right' | 'center'; className?: string
  /** Tampilan kartu mobile: 'title' baris utama, 'hide' disembunyikan; default ditampilkan sebagai label:nilai. */
  mobile?: 'title' | 'hide'
}
export interface Sort { col: string; asc: boolean }

export function DataTable<T extends { id: string | number }>({ columns, rows, loading, error, retry, onRowClick, empty, sort, onSort, footer }: {
  columns: Column<T>[]; rows: T[] | undefined; loading?: boolean; error?: Error | null; retry?: () => void; onRowClick?: (r: T) => void
  empty?: ReactNode; sort?: Sort; onSort?: (s: Sort) => void; footer?: ReactNode
}) {
  if (error) return <ErrorState error={error} retry={retry} />
  if (loading && !rows) return <Skeleton />
  if (!rows?.length) return <>{empty ?? <EmptyState title="Belum ada data" />}</>
  const title = columns.find((c) => c.mobile === 'title') ?? columns[0]
  const rest = columns.filter((c) => c !== title && c.mobile !== 'hide')
  const head = (c: Column<T>) => {
    const active = sort && c.sortKey === sort.col
    const Icon = !active ? ChevronsUpDown : sort.asc ? ArrowUp : ArrowDown
    return c.sortKey && onSort
      ? <button className={cx('inline-flex items-center gap-1 hover:text-ink-900', active && 'text-ink-900')} onClick={() => onSort({ col: c.sortKey!, asc: active ? !sort.asc : true })}>{c.header}<Icon size={12} /></button>
      : c.header
  }
  return (
    <div className={cx('relative transition-opacity', loading && 'opacity-60')}>
      {/* desktop / tablet: tabel dengan scroll horizontal terkontrol di dalam kartu */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="sticky top-0 z-[1] bg-ink-50 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
            <tr>{columns.map((c) => <th key={c.key} className={cx('whitespace-nowrap px-4 py-2.5', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>{head(c)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map((r, i) => (
              <motion.tr key={r.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.02, 0.3), duration: 0.22 }}
                onClick={onRowClick ? () => onRowClick(r) : undefined} tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r) } : undefined}
                className={cx('group transition-colors', onRowClick && 'cursor-pointer hover:bg-brand-50/50 focus:bg-brand-50/60 focus:outline-none')}>
                {columns.map((c, ci) => <td key={c.key} className={cx('px-4 py-2.5 align-top', c.align === 'right' && 'text-right tabular', c.align === 'center' && 'text-center', ci === 0 && onRowClick && 'relative', c.className)}>
                  {ci === 0 && onRowClick && <span className="absolute inset-y-1 left-0 w-0.5 origin-center scale-y-0 rounded bg-brand-500 transition-transform group-hover:scale-y-100" />}
                  {c.cell(r)}</td>)}
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* mobile: kartu */}
      <ul className="divide-y divide-ink-100 md:hidden">
        {rows.map((r, i) => (
          <motion.li key={r.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
            <div role={onRowClick ? 'button' : undefined} tabIndex={onRowClick ? 0 : undefined} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('block px-4 py-3', onRowClick && 'active:bg-brand-50')}>
              <div className="text-[14px] font-semibold text-ink-900">{title.cell(r)}</div>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12.5px]">
                {rest.map((c) => <div key={c.key} className="min-w-0"><dt className="text-[10.5px] uppercase tracking-wide text-ink-400">{c.header}</dt><dd className="break-words text-ink-700">{c.cell(r)}</dd></div>)}
              </dl>
            </div>
          </motion.li>
        ))}
      </ul>
      {footer}
    </div>
  )
}

export function Pagination({ page, pageSize, count, onPage }: { page: number; pageSize: number; count: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(count / pageSize))
  if (count === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 px-4 py-2.5 text-xs text-ink-500">
      <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, count)} dari {count.toLocaleString('id-ID')}</span>
      <div className="flex items-center gap-1">
        <button disabled={page <= 1} onClick={() => onPage(page - 1)} className="grid size-9 place-items-center rounded-lg hover:bg-ink-100 disabled:opacity-40" aria-label="Sebelumnya"><ChevronLeft size={16} /></button>
        <span className="px-2 font-medium text-ink-700">{page} / {pages}</span>
        <button disabled={page >= pages} onClick={() => onPage(page + 1)} className="grid size-9 place-items-center rounded-lg hover:bg-ink-100 disabled:opacity-40" aria-label="Berikutnya"><ChevronRight size={16} /></button>
      </div>
    </div>
  )
}

export function SearchInput({ value, onChange, placeholder = 'Cari…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative min-w-full flex-1 sm:min-w-0 sm:max-w-sm">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
      <input className="input pl-9 pr-9" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {value && <button className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-400 hover:text-ink-700" onClick={() => onChange('')} aria-label="Hapus pencarian"><X size={14} /></button>}
    </div>
  )
}
export function FilterSelect({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: (string | { value: string; label: string })[]; label: string }) {
  return (
    <select className="input w-auto min-w-36" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}: semua</option>
      {options.map((o) => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}
export const Toolbar = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 p-3">{children}</div>

/** Status tabel server-side: pencarian (debounce), filter, sort, pagination — semuanya diteruskan ke query Supabase. */
export function useServerTable<T>(base: Omit<PageQuery, 'page' | 'pageSize' | 'search' | 'order'> & { defaultSort: Sort; pageSize?: number; live?: boolean | string[] }, deps: unknown[] = []) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<Sort>(base.defaultSort)
  const q = useDebounced(search)
  const pageSize = base.pageSize ?? 20
  const key = JSON.stringify([base.eq, base.inValues, base.gte, base.lte, base.gt, ...deps])
  useEffect(() => { setPage(1) }, [q, key])
  // realtime: daftar dimuat ulang bila tabelnya (atau tabel item/view terkait) berubah
  const res = useAsync(() => listPage<T>({ ...base, page, pageSize, search: q, order: sort }), [page, q, sort.col, sort.asc, key], { live: base.live ?? true })
  return { ...res, rows: res.data?.rows, count: res.data?.count ?? 0, search, setSearch, page, setPage, sort, setSort, pageSize }
}
