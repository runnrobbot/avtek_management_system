import { setLang, useLang } from '@/i18n/lang'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Link, useLocation } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown, ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, UserRound, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { canRead, ROLE_LABEL } from '@/lib/roles'
import { cx } from '@/lib/format'
import { AvimsLogo } from './AvimsLogo'
import { sb } from '@/lib/supabase'
import { useAsync } from '@/hooks/useAsync'
import { NAV, NAV_MM, type NavItem } from './nav'

const SECTIONS_KEY = 'avtek.sidebar.sections'
const COLLAPSE_KEY = 'avtek.sidebar.collapsed'   // preferensi tampilan saja, bukan data aplikasi

function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" aria-label="AVIMS - AVTEK Information Management System" className={cx('flex flex-col justify-center overflow-hidden py-4 text-white', compact ? 'items-center px-2' : 'px-4')}>
      <AvimsLogo className={compact ? 'h-auto w-full' : 'h-9 w-auto self-start'} />
      <AnimatePresence initial={false}>
        {!compact && <motion.span initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}
          className="mt-2 block font-display text-[14px] font-semibold leading-snug tracking-[0.04em] text-ink-200">AVTEK Information<br />Management System</motion.span>}
      </AnimatePresence>
    </Link>
  )
}

/** Jumlah permintaan lupa password yang menunggu MM (penanda di menu Pengguna & Role). */
function useResetCount(isMM: boolean) {
  const { data } = useAsync(async () => {
    if (!isMM) return 0
    const { count } = await sb().from('password_resets').select('id', { count: 'exact', head: true }).is('closed_at', null).gt('expires_at', new Date().toISOString())
    return count ?? 0
  }, [isMM], { live: ['password_resets'] })
  return data ?? 0
}
const Count = ({ n }: { n: number }) => <span className="relative ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-500 px-1.5 text-[11px] font-bold tabular text-white">{n}</span>

const owns = (i: NavItem, path: string) => (i.to === '/' ? path === '/' : path === i.to || path.startsWith(i.to + '/'))

/** Menu Maintenance Manager: kelompok per alur kerja yang dapat dibuka/tutup; kode form di sisi kanan. */
function NavListMM({ onNavigate, resets }: { onNavigate?: () => void; resets: number }) {
  const { role, pages } = useAuth(); const path = useLocation().pathname
  const [open, setOpen] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}') as Record<string, boolean> } catch { return {} } })
  const isOpen = (s: (typeof NAV_MM)[number]) => open[s.title] ?? !s.closed
  const put = (title: string, v: boolean) => setOpen((o) => { const n = { ...o, [title]: v }; localStorage.setItem(SECTIONS_KEY, JSON.stringify(n)); return n })
  // halaman yang sedang dibuka selalu terlihat di menu
  useEffect(() => { const s = NAV_MM.find((x) => x.items.some((i) => owns(i, path))); if (s) setOpen((o) => ((o[s.title] ?? !s.closed) ? o : { ...o, [s.title]: true })) }, [path])
  return (
    <nav className="flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-2 pb-6 [scrollbar-color:var(--color-ink-700)_transparent] [scrollbar-width:thin]">
      {NAV_MM.map((s) => {
        const items = s.items.filter((i) => (canRead(role, i.read, pages) || (!!i.orRead && canRead(role, i.orRead, pages))))
        if (!items.length) return null
        const single = s.title === 'Ringkasan'; const shown = single || isOpen(s)
        return (
          <div key={s.title}>
            {!single && <button type="button" onClick={() => put(s.title, !shown)} aria-expanded={shown}
              className="mt-2 flex min-h-8 w-full items-center gap-2 rounded-lg px-3 text-left text-[12px] font-semibold text-ink-300 hover:bg-white/5 hover:text-white">
              <ChevronDown size={14} className={cx('shrink-0 text-ink-500 transition-transform', !shown && '-rotate-90')} />{s.title}
              {!shown && resets > 0 && s.title === 'Administrasi' && <Count n={resets} />}
            </button>}
            {shown && <div className={single ? undefined : 'mt-0.5'}>
              {items.map((i) => {
                const m = /^(.*) \((AT-[^)]+)\)$/.exec(i.label)
                return (
                  <NavLink key={i.to} to={i.to} end={i.to === '/' || i.to === '/stock'} onClick={onNavigate} title={i.label}
                    className={({ isActive }) => cx('group relative flex min-h-9 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors', isActive ? 'bg-brand-500/15 font-semibold text-white' : 'text-ink-300 hover:bg-white/5 hover:text-white')}>
                    {({ isActive }) => <>
                      <i.icon size={16} className={cx('shrink-0', isActive ? 'text-brand-400' : 'text-ink-400 group-hover:text-ink-200')} />
                      <span className="min-w-0 truncate">{m ? m[1] : i.label}</span>
                      {m && <span className="ml-auto shrink-0 text-[10.5px] font-normal tabular text-ink-400" translate="no">{m[2]}</span>}
                      {resets > 0 && i.to === '/admin/users' && <Count n={resets} />}
                    </>}
                  </NavLink>
                )
              })}
            </div>}
          </div>
        )
      })}
    </nav>
  )
}

function NavList({ compact, onNavigate, resets }: { compact?: boolean; onNavigate?: () => void; resets: number }) {
  const { role, pages } = useAuth()
  if (role === 'maintenance_manager' && !compact) return <NavListMM onNavigate={onNavigate} resets={resets} />
  return (
    <nav className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-2 pb-6 [scrollbar-color:var(--color-ink-700)_transparent] [scrollbar-width:thin]">
      {(role === 'maintenance_manager' ? NAV_MM : NAV).map((s) => {
        const items = s.items.filter((i) => (canRead(role, i.read, pages) || (!!i.orRead && canRead(role, i.orRead, pages))))
        if (!items.length) return null
        return (
          <div key={s.title}>
            {!compact ? <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">{(role && s.roleTitle?.[role]) || s.title}</p> : <div className="mx-3 mb-2 h-px bg-white/10" />}
            {items.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === '/' || i.to === '/stock'} onClick={onNavigate} title={compact ? i.label : undefined}
                className={({ isActive }) => cx('group relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors', isActive ? 'text-white' : 'text-ink-300 hover:bg-white/5 hover:text-white')}>
                {({ isActive }) => <>
                  {isActive && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-lg bg-gradient-to-r from-brand-500/25 to-transparent ring-1 ring-inset ring-brand-500/30" transition={{ type: 'spring', stiffness: 450, damping: 36 }} />}
                  {isActive && <motion.span layoutId="nav-bar" className="absolute inset-y-2 left-0 w-1 rounded-r bg-brand-500" />}
                  <i.icon size={17} className={cx('relative shrink-0', isActive ? 'text-brand-400' : 'text-ink-400 group-hover:text-ink-200')} />
                  {!compact && <span className="relative truncate">{i.label}</span>}
                </>}
              </NavLink>
            ))}
          </div>
        )
      })}
    </nav>
  )
}

function ProfileMenu() {
  const { profile, role, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f) }, [])
  const name = profile?.full_name || profile?.email || ''
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="flex min-h-10 items-center gap-2 rounded-xl py-1 pl-1 pr-2 hover:bg-ink-100" aria-haspopup="menu" aria-expanded={open}>
        <span className="grid size-8 place-items-center rounded-lg bg-ink-800 font-display text-xs font-bold text-white">{name.slice(0, 2).toUpperCase()}</span>
        <span className="hidden text-left leading-tight sm:block"><span className="block max-w-40 truncate text-[13px] font-semibold text-ink-900">{name}</span><span className="block text-[11px] text-ink-500">{role ? ROLE_LABEL[role] : '-'}</span></span>
      </button>
      <AnimatePresence>
        {open && <motion.div role="menu" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}
          className="absolute right-0 z-50 mt-2 w-64 origin-top-right overflow-hidden rounded-xl border border-ink-200 bg-white shadow-xl">
          <div className="border-b border-ink-100 px-4 py-3"><p className="truncate font-semibold">{name}</p><p className="truncate text-xs text-ink-500">{profile?.email}</p>{profile?.title && <p className="mt-1 text-xs text-ink-500">{profile.title}</p>}</div>
          <Link to="/profile" onClick={() => setOpen(false)} className="flex min-h-10 items-center gap-2 px-4 text-[13px] hover:bg-ink-50"><UserRound size={15} />Profil saya</Link>
          <button onClick={() => void signOut()} className="flex min-h-10 w-full items-center gap-2 px-4 text-[13px] text-signal-700 hover:bg-signal-50"><LogOut size={15} />Keluar</button>
        </motion.div>}
      </AnimatePresence>
    </div>
  )
}

const MOBILE_TABS = (): NavItem[] => NAV.flatMap((s) => s.items).filter((i) => i.short)

/** Pilihan bahasa tampilan ID / EN di header. Seluruh teks halaman ikut berganti otomatis. */
function LangSwitch() {
  const lang = useLang()
  return (
    <div role="group" aria-label="Bahasa" translate="no" className="ml-1 inline-flex shrink-0 rounded-lg border border-ink-200 bg-white p-0.5 text-[11px] font-bold">
      {(['id', 'en'] as const).map((l) => (
        <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l} title={l === 'id' ? 'Bahasa Indonesia' : 'English'}
          className={cx('min-w-9 rounded-md px-2 py-1 transition', lang === l ? 'bg-brand-500 text-white shadow-sm' : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800')}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  const [mobileOpen, setMobileOpen] = useState(false)
  const loc = useLocation()
  const { role, pages } = useAuth()
  const resets = useResetCount(role === 'maintenance_manager')
  useEffect(() => { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0') }, [collapsed])
  useEffect(() => { setMobileOpen(false) }, [loc.pathname])
  const tabs = MOBILE_TABS().filter((i) => (canRead(role, i.read, pages) || (!!i.orRead && canRead(role, i.orRead, pages))))
  return (
    <div className="flex min-h-dvh">
      {/* sidebar desktop (lg+) */}
      <motion.aside animate={{ width: collapsed ? 76 : 272 }} transition={{ type: 'spring', stiffness: 320, damping: 34 }}
        className="sticky top-0 hidden h-dvh shrink-0 flex-col overflow-hidden bg-ink-900 lg:flex">
        {role !== 'maintenance_manager' && <div className="pointer-events-none absolute -bottom-10 -right-16 h-48 w-48 rotate-12 opacity-40 diag-stripes" />}
        <Brand compact={collapsed} />
        <NavList compact={collapsed} resets={resets} />
        <button onClick={() => setCollapsed(!collapsed)} className="relative m-2 flex min-h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-ink-400 hover:bg-white/5 hover:text-white" aria-label={collapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}>
          {collapsed ? <PanelLeftOpen size={17} /> : <><PanelLeftClose size={17} />Ciutkan</>}
        </button>
      </motion.aside>

      {/* drawer navigasi mobile/tablet */}
      <AnimatePresence>
        {mobileOpen && <>
          <motion.div className="fixed inset-0 z-50 bg-ink-950/50 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileOpen(false)} />
          <motion.aside initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 360, damping: 36 }}
            className="fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-xs flex-col bg-ink-900 lg:hidden">
            <div className="flex items-center justify-between pr-3"><Brand /><button onClick={() => setMobileOpen(false)} className="rounded-lg p-2 text-ink-300 hover:bg-white/10" aria-label="Tutup menu"><X size={20} /></button></div>
            <NavList onNavigate={() => setMobileOpen(false)} resets={resets} />
          </motion.aside>
        </>}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-ink-200/80 bg-white/90 backdrop-blur pt-[env(safe-area-inset-top)]">
          <div className="flex h-14 items-center gap-2 px-3 sm:px-5">
            <button className="grid size-10 place-items-center rounded-lg hover:bg-ink-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Buka menu"><Menu size={20} /></button>
            <AvimsLogo className="h-6 w-auto text-ink-900 lg:hidden" />
            <div className="hidden min-w-0 items-center gap-2 font-display text-[13px] font-semibold tracking-[0.04em] text-ink-500 sm:flex">
              <span className="h-4 w-1 rounded bg-brand-500" />AVTEK Information Management System
            </div>
            <LangSwitch />
            <div className="ml-auto"><ProfileMenu /></div>
          </div>
          <div className="h-0.5 bg-gradient-to-r from-brand-500 via-brand-400/60 to-transparent" />
        </header>
        <main className="min-w-0 flex-1 pb-24 lg:pb-8">
          {/* Hanya animasi masuk (CSS). Jangan memakai AnimatePresence mode="wait" di sini: halaman lama yang sedang memudar ikut merender
              rute baru, dan bila rute itu punya elemen motion, animasi keluarnya tidak pernah selesai sehingga halaman tetap transparan (blank). */}
          <div key={loc.pathname} className="page-in">{children}</div>
        </main>
      </div>

      {/* navigasi bawah mobile */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Navigasi utama">
        <div className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === '/' || t.to === '/stock'} className={({ isActive }) => cx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold', isActive ? 'text-brand-600' : 'text-ink-500')}>
              {({ isActive }) => <>{isActive && <motion.span layoutId="tab-ind" className="absolute top-0 h-0.5 w-10 rounded bg-brand-500" />}<t.icon size={20} />{t.short}</>}
            </NavLink>
          ))}
          <button onClick={() => setMobileOpen(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold text-ink-500"><Menu size={20} />Menu</button>
        </div>
      </nav>
    </div>
  )
}

export function PageHeader({ title, subtitle, crumbs, actions }: { title: ReactNode; subtitle?: ReactNode; crumbs?: { label: string; to?: string }[]; actions?: ReactNode }) {
  return (
    <div className="relative overflow-hidden border-b border-ink-200/70 bg-white">
      <div className="pointer-events-none absolute -right-10 top-0 hidden h-full w-72 diag-corner opacity-[0.07] md:block" />
      <div className="relative mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
        {crumbs && crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-1.5 flex flex-wrap items-center gap-1 text-xs text-ink-500">
            {crumbs.map((c, i) => <span key={i} className="flex items-center gap-1">{c.to ? <Link to={c.to} className="hover:text-brand-600">{c.label}</Link> : <span className="text-ink-700">{c.label}</span>}{i < crumbs.length - 1 && <ChevronRight size={12} />}</span>)}
          </nav>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words font-display text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">{title}</h1>
            {subtitle && <div className="mt-1 max-w-3xl text-[13px] text-ink-500">{subtitle}</div>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </div>
  )
}
export const PageBody = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-4 sm:px-6 sm:py-6">{children}</div>
