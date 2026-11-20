import { useEffect, useRef, type ReactNode } from 'react'
import { animate, stagger } from 'animejs'
import { Check } from 'lucide-react'
import { cx } from '@/lib/format'

/* Anime.js dipakai khusus untuk animasi berbasis nilai/urutan yang tidak praktis lewat Motion:
   hitung naik angka KPI dan pengisian garis progres alur dokumen. Elemen yang dianimasikan berbeda dari elemen Motion
   sehingga keduanya tidak berebut properti transform yang sama. */
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function AnimatedNumber({ value, format = (n) => Math.round(n).toLocaleString('id-ID') }: { value: number; format?: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null)
  const last = useRef(0)
  useEffect(() => {
    const node = el.current; if (!node) return
    if (reduced()) { node.textContent = format(value); last.current = value; return }
    const o = { v: last.current }
    const a = animate(o, { v: value, duration: 900, ease: 'outExpo', onUpdate: () => { node.textContent = format(o.v) } })
    last.current = value
    return () => { a.pause() }
  }, [value, format])
  return <span ref={el} className="tabular">{format(0)}</span>
}

export interface Step { label: string; sub?: ReactNode; state: 'done' | 'now' | 'todo' | 'blocked' }
/** Stepper alur dokumen; garis progres digambar Anime.js sampai tahap aktif. */
export function Stepper({ steps }: { steps: Step[] }) {
  const bar = useRef<HTMLDivElement>(null)
  const dots = useRef<HTMLOListElement>(null)
  const done = steps.filter((s) => s.state === 'done').length
  const pct = steps.length > 1 ? (Math.min(done, steps.length - 1) / (steps.length - 1)) * 100 : 0
  useEffect(() => {
    if (!bar.current) return
    if (reduced()) { bar.current.style.width = `${pct}%`; return }
    const a = animate(bar.current, { width: `${pct}%`, duration: 700, ease: 'inOutQuart' })
    const b = dots.current ? animate(dots.current.querySelectorAll('[data-dot]'), { scale: [0.6, 1], opacity: [0, 1], delay: stagger(70), duration: 420, ease: 'outBack' }) : null
    return () => { a.pause(); b?.pause() }
  }, [pct])
  return (
    <div className="overflow-x-auto pb-1">
      <div className="relative min-w-[560px] px-4 pt-1">
        <div className="absolute left-8 right-8 top-[18px] h-0.5 bg-ink-200"><div ref={bar} className="h-full w-0 bg-gradient-to-r from-brand-500 to-gold-400" /></div>
        <ol ref={dots} className="relative grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
          {steps.map((s, i) => (
            <li key={s.label} className="flex flex-col items-center text-center">
              <span data-dot className={cx('grid size-8 place-items-center rounded-full border-2 text-xs font-bold',
                s.state === 'done' ? 'border-brand-500 bg-brand-500 text-white' : s.state === 'now' ? 'border-brand-500 bg-white text-brand-600 ring-4 ring-brand-500/15'
                  : s.state === 'blocked' ? 'border-signal-500 bg-white text-signal-500' : 'border-ink-200 bg-white text-ink-400')}>
                {s.state === 'done' ? <Check size={14} strokeWidth={3} /> : i + 1}
              </span>
              <span className={cx('mt-1.5 text-[11.5px] font-semibold leading-tight', s.state === 'todo' ? 'text-ink-400' : 'text-ink-800')}>{s.label}</span>
              {s.sub && <span className="mt-0.5 text-[10.5px] leading-tight text-ink-500">{s.sub}</span>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
