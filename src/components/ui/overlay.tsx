import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { CheckCircle2, AlertTriangle, X, XCircle } from 'lucide-react'
import { cx } from '@/lib/format'
import { Button } from './primitives'

function useEscape(onClose: () => void) {
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [onClose])
}
function useLockScroll() {
  useEffect(() => { const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = o } }, [])
}

/** Modal: dialog di tengah pada desktop, sheet dari bawah pada mobile. */
export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' | 'xl' }) {
  return createPortal(<AnimatePresence>{open && <ModalBody onClose={onClose} title={title} footer={footer} size={size}>{children}</ModalBody>}</AnimatePresence>, document.body)
}
function ModalBody({ onClose, title, children, footer, size }: { onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size: 'md' | 'lg' | 'xl' }) {
  useEscape(onClose); useLockScroll()
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <motion.div className="absolute inset-0 bg-ink-950/50 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div initial={{ opacity: 0, y: 40, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 30, scale: 0.98 }} transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        className={cx('relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl', size === 'md' ? 'sm:max-w-lg' : size === 'lg' ? 'sm:max-w-3xl' : 'sm:max-w-5xl')}>
        <div className="h-1 w-full bg-gradient-to-r from-brand-500 via-brand-400 to-gold-400" />
        <header className="flex items-start gap-3 border-b border-ink-100 px-5 py-4">
          <h2 className="min-w-0 flex-1 font-display text-base font-bold text-ink-900">{title}</h2>
          <button onClick={onClose} className="-m-1 rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Tutup"><X size={18} /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-100 bg-ink-50/60 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </motion.div>
    </div>
  )
}

export function Drawer({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return createPortal(<AnimatePresence>{open && <DrawerBody onClose={onClose} title={title} footer={footer}>{children}</DrawerBody>}</AnimatePresence>, document.body)
}
function DrawerBody({ onClose, title, children, footer }: { onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  useEscape(onClose); useLockScroll()
  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true">
      <motion.div className="absolute inset-0 bg-ink-950/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.aside initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 340, damping: 36 }}
        className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-2xl">
        <header className="flex items-center gap-3 border-b border-ink-100 px-5 py-4">
          <h2 className="min-w-0 flex-1 font-display text-base font-bold">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Tutup"><X size={18} /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-ink-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </motion.aside>
    </div>
  )
}

/** Dialog konfirmasi dengan catatan opsional/wajib. */
export function ConfirmDialog({ open, title, children, confirmLabel = 'Lanjutkan', tone = 'primary', note, onConfirm, onClose, busy }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel?: string; tone?: 'primary' | 'danger' | 'success'
  note?: { label: string; required?: boolean }; onConfirm: (note: string) => void; onClose: () => void; busy?: boolean
}) {
  const [text, setText] = useState('')
  useEffect(() => { if (open) setText('') }, [open])
  const blocked = !!note?.required && !text.trim()
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button v={tone} busy={busy} disabled={blocked} onClick={() => onConfirm(text.trim())}>{confirmLabel}</Button></>}>
      <div className="space-y-3 text-[13px] text-ink-700">
        {children}
        {note && <label className="block"><span className="mb-1 block text-xs font-semibold">{note.label}{note.required && <span className="text-signal-500"> *</span>}</span>
          <textarea className="input min-h-20" value={text} onChange={(e) => setText(e.target.value)} /></label>}
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ Toast
type ToastKind = 'success' | 'error' | 'warning'
interface ToastItem { id: number; kind: ToastKind; msg: string }
const ToastC = createContext<(kind: ToastKind, msg: string) => void>(() => undefined)
export const useToast = () => useContext(ToastC)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const n = useRef(0)
  const push = useCallback((kind: ToastKind, msg: string) => {
    const id = ++n.current
    setItems((x) => [...x.slice(-3), { id, kind, msg }])
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === 'error' ? 8000 : 5000)
  }, [])
  const Icon = { success: CheckCircle2, error: XCircle, warning: AlertTriangle }
  return (
    <ToastC.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:items-end" aria-live="polite">
        <AnimatePresence>
          {items.map((t) => { const I = Icon[t.kind]; return (
            <motion.div key={t.id} layout initial={{ opacity: 0, y: 24, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.2 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className={cx('pointer-events-auto relative flex w-full max-w-sm items-start gap-3 overflow-hidden rounded-xl bg-ink-900 px-4 py-3 text-[13px] text-white shadow-xl')}>
              <I size={18} className={cx('mt-0.5 shrink-0', t.kind === 'success' ? 'text-emerald-400' : t.kind === 'error' ? 'text-red-400' : 'text-gold-400')} />
              <p className="min-w-0 flex-1">{t.msg}</p>
              <button onClick={() => setItems((x) => x.filter((y) => y.id !== t.id))} className="text-ink-400 hover:text-white" aria-label="Tutup"><X size={15} /></button>
              <motion.span className={cx('absolute bottom-0 left-0 h-0.5', t.kind === 'success' ? 'bg-emerald-400' : t.kind === 'error' ? 'bg-red-400' : 'bg-gold-400')} initial={{ width: '100%' }} animate={{ width: 0 }} transition={{ duration: t.kind === 'error' ? 8 : 5, ease: 'linear' }} />
            </motion.div>) })}
        </AnimatePresence>
      </div>
    </ToastC.Provider>
  )
}
