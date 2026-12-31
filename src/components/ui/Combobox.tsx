import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ChevronsUpDown, Loader2, Plus, X } from 'lucide-react'
import { cx } from '@/lib/format'
import { useDebounced } from '@/hooks/useAsync'

export interface Option<V = string> { value: V; label: string; sub?: string; disabled?: boolean }

/** Combobox dengan pencarian ke server (Supabase). Dapat dipakai dengan keyboard; popover menyesuaikan lebar input. */
export function AsyncCombobox({ value, label, onChange, search, placeholder = 'Ketik untuk mencari…', emptyHint, invalid, disabled, id, onCreate, onFree, createLabel = (q) => `Tambah "${q}"` }: {
  value: string | null; label?: string; onChange: (o: Option | null) => void; search: (q: string) => Promise<Option[]>
  placeholder?: string; emptyHint?: ReactNode; invalid?: boolean; disabled?: boolean; id?: string
  /** isian bebas: teks yang diketik langsung dipakai (label = teks isian), daftar hanya sebagai saran */
  onFree?: (text: string) => void
  /** bila diisi, tampil opsi untuk membuat data baru dari teks yang diketik */
  onCreate?: (q: string) => void; createLabel?: (q: string) => string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState<Option[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [hi, setHi] = useState(0)
  const dq = useDebounced(q, 250)
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()
  useEffect(() => {
    if (!open) return
    let alive = true; setLoading(true); setErr(null)
    search(dq).then((r) => { if (alive) { setOpts(r); setHi(onFree ? -1 : 0) } }, (e: Error) => { if (alive) setErr(e.message) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [dq, open, search])
  useEffect(() => {
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f)
  }, [])
  const pick = (o: Option) => { if (o.disabled) return; onChange(o); setOpen(false); setQ('') }
  const qt = q.trim()
  const canCreate = !!onCreate && !!qt && !loading && !opts.some((o) => o.label.trim().toLowerCase() === qt.toLowerCase())
  const create = () => { onCreate?.(qt); setOpen(false); setQ('') }
  return (
    <div ref={box} className="relative min-w-0">
      <div className={cx('input flex items-center gap-2 p-0 pr-2', invalid && 'border-signal-500', disabled && 'bg-ink-50')}>
        <input id={id} disabled={disabled} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          className="min-w-0 flex-1 bg-transparent px-3 py-2 outline-none placeholder:text-ink-400"
          placeholder={value ? undefined : placeholder} value={onFree ? label ?? '' : open ? q : value ? label ?? '' : ''}
          onFocus={() => { if (onFree) setQ(''); setOpen(true) }} onChange={(e) => { setQ(e.target.value); setOpen(true); onFree?.(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, opts.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
            else if (e.key === 'Enter' && open && opts[hi]) { e.preventDefault(); pick(opts[hi]) }
            else if (e.key === 'Enter' && open && canCreate && !opts.length) { e.preventDefault(); create() }
            else if (e.key === 'Escape' || (onFree && (e.key === 'Tab' || e.key === 'Enter'))) { if (e.key === 'Enter') e.preventDefault(); setOpen(false) }
          }} />
        {loading ? <Loader2 size={15} className="animate-spin text-ink-400" /> : value && !disabled ? <button type="button" onClick={() => onChange(null)} className="text-ink-400 hover:text-ink-700" aria-label="Kosongkan"><X size={15} /></button> : <ChevronsUpDown size={15} className="text-ink-400" />}
      </div>
      <AnimatePresence>
        {open && (
          <motion.ul id={listId} role="listbox" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}
            className="absolute z-50 mt-1 max-h-72 w-full min-w-64 origin-top overflow-y-auto rounded-xl border border-ink-200 bg-white p-1 shadow-xl">
            {err && <li className="px-3 py-2 text-xs text-signal-700">{err}</li>}
            {!err && !loading && !opts.length && !canCreate && <li className="px-3 py-3 text-xs text-ink-500">{emptyHint ?? 'Tidak ditemukan.'}</li>}
            {opts.map((o, i) => (
              <li key={o.value} role="option" aria-selected={o.value === value} aria-disabled={o.disabled}
                onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o) }}
                className={cx('flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2', i === hi && 'bg-brand-50', o.disabled && 'cursor-not-allowed opacity-45')}>
                <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink-900">{o.label}</p>{o.sub && <p className="truncate text-xs text-ink-500">{o.sub}</p>}</div>
                {o.value === value && <Check size={15} className="mt-0.5 text-brand-600" />}
              </li>
            ))}
            {canCreate && <li role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); create() }}
              className="flex cursor-pointer items-center gap-2 rounded-lg border-t border-ink-100 px-3 py-2 font-medium text-brand-700 hover:bg-brand-50"><Plus size={15} />{createLabel(qt)}</li>}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}
