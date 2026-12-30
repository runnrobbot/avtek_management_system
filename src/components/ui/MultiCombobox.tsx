import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'
import { cx } from '@/lib/format'

export interface MultiOption { value: string; label: string; sub?: string; note?: string }

/** Dropdown pilih-banyak dengan pencarian pada daftar yang sudah dimuat (nomor maupun keterangan). Tetap terbuka saat memilih; pilihan tampil sebagai chip. */
export function MultiCombobox({ options, selected, onToggle, placeholder, id }: { options: MultiOption[]; selected: string[]; onToggle: (value: string, on: boolean) => void; placeholder: string; id?: string }) {
  const [open, setOpen] = useState(false); const [q, setQ] = useState(''); const [hi, setHi] = useState(0)
  const box = useRef<HTMLDivElement>(null); const list = useRef<HTMLUListElement>(null); const listId = useId()
  useEffect(() => {
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f)
  }, [])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = options.filter((o) => { const t = `${o.label} ${o.sub ?? ''}`.toLowerCase(); return words.every((w) => t.includes(w)) })
  const move = (n: number) => { const k = Math.max(0, Math.min(n, shown.length - 1)); setOpen(true); setHi(k); list.current?.children[k]?.scrollIntoView({ block: 'nearest' }) }
  const toggle = (o: MultiOption) => onToggle(o.value, !selected.includes(o.value))
  const chips = options.filter((o) => selected.includes(o.value))
  return (
    <div className="space-y-2">
      <div ref={box} className="relative">
        <div className="input flex items-center gap-2 p-0 pr-2">
          <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off" className="min-w-0 flex-1 bg-transparent px-3 py-2 outline-none placeholder:text-ink-400"
            placeholder={placeholder} value={q} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) setOpen(false) }}
            onChange={(e) => { setQ(e.target.value); setHi(0); setOpen(true) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); move(open ? hi + 1 : hi) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); move(hi - 1) }
              else if (e.key === 'Enter') { e.preventDefault(); if (open && shown[hi]) toggle(shown[hi]) }
              else if (e.key === 'Escape') setOpen(false)
            }} />
          {q ? <button type="button" onClick={() => setQ('')} className="text-ink-400 hover:text-ink-700" aria-label="Kosongkan"><X size={15} /></button> : <ChevronDown size={15} className="pointer-events-none text-ink-400" />}
        </div>
        {open && <ul id={listId} ref={list} role="listbox" aria-multiselectable="true" className="absolute z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-ink-200 bg-white p-1 shadow-xl">
          {shown.map((o, i) => { const on = selected.includes(o.value); return (
            <li key={o.value} role="option" aria-selected={on} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); toggle(o) }}
              className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2', i === hi && 'bg-brand-50')}>
              <span className={cx('grid size-4 shrink-0 place-items-center rounded border', on ? 'border-brand-500 bg-brand-500 text-white' : 'border-ink-300 bg-white')}>{on && <Check size={12} strokeWidth={3} />}</span>
              <span className="min-w-0 flex-1"><span className="block truncate font-mono text-[13px] font-semibold">{o.label}</span>{o.sub && <span className="block truncate text-xs text-ink-500">{o.sub}</span>}</span>
              {o.note && <span className="shrink-0 text-xs text-ink-600">{o.note}</span>}
            </li>) })}
          {!shown.length && <li className="px-3 py-3 text-xs text-ink-500">Tidak ditemukan.</li>}
        </ul>}
      </div>
      {chips.length > 0 && <ul className="flex flex-wrap gap-1.5">{chips.map((o) => (
        <li key={o.value} className="flex items-center gap-1 rounded-full bg-brand-50 py-1 pl-3 pr-1.5 font-mono text-[12px] font-semibold text-brand-700">{o.label}
          <button type="button" onClick={() => onToggle(o.value, false)} className="rounded-full p-0.5 hover:bg-brand-100" aria-label={`Lepas ${o.label}`}><X size={13} /></button></li>))}</ul>}
    </div>
  )
}
