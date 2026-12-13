import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Inbox, Loader2, RefreshCw, XCircle, type LucideIcon } from 'lucide-react'
import { cx } from '@/lib/format'
import { StatusPage, statusOf } from './StatusPage'
import { useState } from 'react'

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'dark'
const VAR: Record<BtnVariant, string> = {
  primary: 'bg-brand-500 text-white shadow-sm shadow-brand-500/30 hover:bg-brand-600 active:bg-brand-700',
  secondary: 'border border-ink-200 bg-white text-ink-800 hover:border-ink-300 hover:bg-ink-50',
  ghost: 'text-ink-600 hover:bg-ink-100 hover:text-ink-900',
  danger: 'bg-signal-500 text-white hover:bg-signal-700',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700',
  dark: 'bg-ink-800 text-white hover:bg-ink-900',
}
interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onAnimationStart' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'style'> {
  v?: BtnVariant; size?: 'sm' | 'md'; icon?: LucideIcon; busy?: boolean
}
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ v = 'primary', size = 'md', icon: Icon, busy, children, className, disabled, type = 'button', ...rest }, ref) {
  return (
    <motion.button ref={ref} type={type} whileTap={disabled || busy ? undefined : { scale: 0.96 }} whileHover={disabled || busy ? undefined : { y: -1 }}
      transition={{ type: 'spring', stiffness: 500, damping: 30 }} disabled={disabled || busy}
      className={cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'min-h-8 px-2.5 text-xs' : 'min-h-10 px-4 text-sm', VAR[v], className)} {...rest}>
      {busy ? <Loader2 className="animate-spin" size={size === 'sm' ? 14 : 16} /> : Icon && <Icon size={size === 'sm' ? 14 : 16} strokeWidth={2.2} />}
      {children}
    </motion.button>
  )
})

export type Tone = 'neutral' | 'brand' | 'green' | 'amber' | 'red' | 'blue' | 'gold' | 'dark'
const TONE: Record<Tone, string> = {
  neutral: 'bg-ink-100 text-ink-700 ring-ink-200', brand: 'bg-brand-50 text-brand-700 ring-brand-200', green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200', red: 'bg-signal-50 text-signal-700 ring-red-200', blue: 'bg-sky-50 text-sky-700 ring-sky-200',
  gold: 'bg-gold-100 text-gold-600 ring-amber-200', dark: 'bg-ink-800 text-white ring-ink-800',
}
const STATUS_TONE: Record<string, Tone> = {
  Draft: 'neutral', Submitted: 'blue', Approved: 'green', Rejected: 'red', Cancelled: 'neutral', Closed: 'dark', 'Pending Approval': 'amber',
  Issued: 'blue', 'Partially Received': 'amber', Received: 'green', 'Pending Inspection': 'amber', Hold: 'gold', Completed: 'green', Recorded: 'blue',
  Pending: 'amber', Accepted: 'green', 'N/A': 'neutral', Available: 'green', Expired: 'red', Open: 'blue', Returned: 'red', Registered: 'green',
  'At Store': 'neutral', 'At Workshop': 'blue', WIP: 'brand', 'Awaiting Parts': 'amber', 'Awaiting Stage': 'amber', 'At Vendor': 'gold', Delivered: 'dark',
  SVC: 'green', 'U/S': 'red', RAI: 'gold', 'Not Assessed': 'neutral', Verified: 'green', 'Pending Verification': 'amber', Active: 'green', Inactive: 'neutral',
  Civil: 'blue', Military: 'dark', Urgent: 'amber', AOG: 'red', Normal: 'neutral', Capable: 'green', 'No Cap': 'red', Review: 'amber',
}
export function Badge({ children, tone, className }: { children: ReactNode; tone?: Tone; className?: string }) {
  const t = tone ?? (typeof children === 'string' ? STATUS_TONE[children] : undefined) ?? 'neutral'
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset', TONE[t], className)}>{children}</span>
}
/** Status aktif master (Customer, Vendor). */
export const ActiveBadge = ({ active }: { active: boolean }) => <Badge tone={active ? 'green' : 'red'}>{active ? 'Active' : 'Deactive'}</Badge>
/** Badge status dengan transisi saat nilainya berubah. */
export function StatusBadge({ value }: { value: string }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={value} initial={{ opacity: 0, y: -6, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.9 }}
        transition={{ type: 'spring', stiffness: 400, damping: 28 }} className="inline-flex"><Badge>{value}</Badge></motion.span>
    </AnimatePresence>
  )
}

export function Card({ title, actions, children, className, pad = true, subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('min-w-0 rounded-xl border border-ink-200/80 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 px-4 py-3">
          <div className="min-w-0"><h2 className="font-display text-[13px] font-bold uppercase tracking-wide text-ink-800">{title}</h2>{subtitle && <p className="mt-0.5 text-xs text-ink-500">{subtitle}</p>}</div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  )
}

/** Bagian yang dapat dibuka/tutup dengan animasi tinggi. */
export function Collapsible({ title, children, defaultOpen = true, right }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className="min-w-0 rounded-xl border border-ink-200/80 bg-white">
      <div className="flex items-center gap-2 px-4 py-3">
        <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <motion.span animate={{ rotate: open ? 0 : -90 }} transition={{ type: 'spring', stiffness: 400, damping: 30 }}><ChevronDown size={16} className="text-ink-500" /></motion.span>
          <span className="font-display text-[13px] font-bold uppercase tracking-wide text-ink-800">{title}</span>
        </button>
        {right}
      </div>
      <AnimatePresence initial={false}>
        {open && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }} className="overflow-hidden">
          <div className="border-t border-ink-100 p-4">{children}</div></motion.div>}
      </AnimatePresence>
    </section>
  )
}

export function Field({ label, required, hint, error, children, className }: { label: string; required?: boolean; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-ink-700">{label}{required && <span className="text-signal-500"> *</span>}</label>
      {children(id)}
      {error ? <p className="mt-1 text-xs text-signal-700">{error}</p> : hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  )
}

const ALERT = { info: ['border-sky-200 bg-sky-50 text-sky-900', Info], warn: ['border-amber-200 bg-amber-50 text-amber-900', AlertTriangle], error: ['border-red-200 bg-signal-50 text-signal-700', XCircle], success: ['border-emerald-200 bg-emerald-50 text-emerald-900', CheckCircle2] } as const
export function Alert({ kind = 'info', title, children, action }: { kind?: keyof typeof ALERT; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const [cls, Icon] = ALERT[kind]
  return (
    <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className={cx('flex gap-3 rounded-xl border px-4 py-3 text-[13px]', cls)} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div className={title ? 'mt-0.5 opacity-90' : ''}>{children}</div>}</div>
      {action}
    </motion.div>
  )
}

export function EmptyState({ icon: Icon = Inbox, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <motion.div initial={{ scale: 0.6, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 18 }}
        className="relative mb-3 grid size-14 place-items-center rounded-2xl bg-ink-100 text-ink-500">
        <Icon size={26} strokeWidth={1.8} /><span className="absolute -right-1 -top-1 size-3 rounded-full bg-brand-500" />
      </motion.div>
      <p className="font-display text-sm font-bold text-ink-800">{title}</p>
      {children && <div className="mt-1 max-w-md text-[13px] text-ink-500">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  // data tidak ada / akses ditolak / sesi habis ditampilkan sebagai halaman status (404/403/401)
  const status = statusOf(error)
  if (status) return <StatusPage code={status} retry={retry} />
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-signal-50 text-signal-500"><XCircle size={24} /></div>
      <p className="font-semibold text-ink-800">Data tidak dapat dimuat</p>
      <p className="mt-1 max-w-md text-[13px] text-ink-500">{error.message}</p>
      {retry && <Button v="secondary" size="sm" icon={RefreshCw} className="mt-4" onClick={retry}>Coba lagi</Button>}
    </div>
  )
}
export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-busy="true" aria-label="Memuat">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="relative h-9 overflow-hidden rounded-md bg-ink-100">
          <motion.div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/70 to-transparent" initial={{ x: '-100%' }} animate={{ x: '300%' }} transition={{ repeat: Infinity, duration: 1.3, ease: 'easeInOut', delay: i * 0.08 }} />
        </div>
      ))}
    </div>
  )
}
export const Spinner = ({ label = 'Memuat…' }: { label?: string }) => <div className="flex items-center justify-center gap-2 p-8 text-ink-500"><Loader2 className="animate-spin text-brand-500" size={18} />{label}</div>

export function KV({ k, v, mono }: { k: string; v: ReactNode; mono?: boolean }) {
  return <div className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">{k}</dt><dd className={cx('mt-0.5 break-words text-ink-900', mono && 'font-mono text-[13px]')}>{v === '' || v === null || v === undefined ? '-' : v}</dd></div>
}
export const KVGrid = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3 xl:grid-cols-4">{children}</dl>

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string; count?: number }[] }) {
  return (
    <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" role="tablist">
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={cx('relative min-h-9 shrink-0 rounded-lg px-3 text-[13px] font-medium transition-colors', value === t.value ? 'text-white' : 'text-ink-600 hover:bg-ink-100')}>
          {value === t.value && <motion.span layoutId={`tab-${tabs.map((x) => x.value).join('')}`} className="absolute inset-0 rounded-lg bg-ink-800" transition={{ type: 'spring', stiffness: 500, damping: 35 }} />}
          <span className="relative">{t.label}{t.count !== undefined && <span className="ml-1.5 opacity-70">{t.count}</span>}</span>
        </button>
      ))}
    </div>
  )
}
