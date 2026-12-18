import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { cx } from '@/lib/format'

/** Isian teks dengan daftar pilihan (tombol panah / fokus menampilkan seluruh daftar) yang tetap dapat diketik bebas.
 *  Daftar dirender di body agar tidak terpotong tabel / dialog. Dipakai UOM dan Shop JO. */
export function ComboInput({ id, value, onChange, options, disabled, className, normalize, label = 'Pilih', emptyText }: {
  id?: string; value: string; onChange: (v: string) => void; options: string[]; disabled?: boolean; className?: string
  /** dijalankan saat isian ditinggalkan, mis. menyamakan ejaan dengan daftar */ normalize?: (v: string) => string
  label?: string; emptyText?: (typed: string) => string
}) {
  const listId = useId()
  const [open, setOpen] = useState(false); const [typed, setTyped] = useState(false); const [hi, setHi] = useState(-1)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null)
  const box = useRef<HTMLDivElement>(null); const list = useRef<HTMLUListElement>(null); const inp = useRef<HTMLInputElement>(null)
  const q = value.trim().toLowerCase()
  const opts = typed && q ? options.filter((n) => n.toLowerCase().includes(q)) : options
  // lebar wadah mengikuti kelas lebar yang diberikan (mis. "input w-24 shrink-0"); kelas "input" dipakai di kotak isian
  const wrap = (className ?? '').split(/\s+/).filter((c) => c && c !== 'input').join(' ')
  const place = () => {
    const r = box.current?.getBoundingClientRect(); if (!r) return
    const up = window.innerHeight - r.bottom < 240 && r.top > 240
    setPos({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 160), up })
  }
  useLayoutEffect(() => { if (open) place() }, [open])
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !list.current?.contains(t)) setOpen(false) }
    const move = () => place()
    document.addEventListener('mousedown', out); window.addEventListener('scroll', move, true); window.addEventListener('resize', move)
    return () => { document.removeEventListener('mousedown', out); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move) }
  }, [open])
  const show = () => { if (disabled) return; setTyped(false); setHi(Math.max(0, options.indexOf(value))); setOpen(true) }
  const pick = (n: string) => { onChange(n); setOpen(false); setTyped(false) }
  return (
    <div ref={box} className={cx('relative min-w-0', wrap || 'w-full')}>
      <input ref={inp} id={id} className="input w-full pr-8" value={value} disabled={disabled} autoComplete="off" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        onFocus={show} onClick={() => { if (!open) show() }}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setHi(0); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else setHi((h) => Math.min(h + 1, opts.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter' && open && opts[hi]) { e.preventDefault(); pick(opts[hi]) }
          else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
        }}
        onBlur={(e) => { if (!normalize) return; const v = normalize(e.target.value); if (v !== e.target.value) onChange(v) }} />
      <button type="button" tabIndex={-1} disabled={disabled} aria-label={label} className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-ink-400 hover:text-ink-700 disabled:opacity-40"
        onMouseDown={(e) => { e.preventDefault(); if (open) setOpen(false); else { inp.current?.focus(); show() } }}><ChevronDown size={15} /></button>
      {open && pos && createPortal(
        <ul ref={list} id={listId} role="listbox" style={{ position: 'fixed', left: pos.left, top: pos.top, width: pos.width, transform: pos.up ? 'translateY(-100%)' : undefined }}
          className="z-[1000] max-h-60 overflow-y-auto rounded-xl border border-ink-200 bg-white p-1 text-[13px] shadow-xl">
          {opts.map((n, i) => (
            <li key={n} role="option" aria-selected={n === value} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(n) }}
              className={cx('flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-1.5', i === hi && 'bg-brand-50')}>
              {n}{n === value && <Check size={14} className="text-brand-600" />}
            </li>))}
          {!opts.length && <li className="px-3 py-2 text-xs text-ink-500">{emptyText ? emptyText(value.trim()) : `Tidak ada di daftar; "${value.trim()}" tetap dipakai sesuai ketikan.`}</li>}
        </ul>, document.body)}
    </div>
  )
}
