import { motion } from 'motion/react'

/** Saklar on/off (role="switch"), dapat dioperasikan keyboard dan pembaca layar. */
export function Switch({ checked, onChange, disabled, label, id }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string; id?: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-brand-500' : 'bg-ink-200'}`}>
      <motion.span layout transition={{ type: 'spring', stiffness: 600, damping: 34 }}
        className={`size-5 rounded-full bg-white shadow-sm ${checked ? 'ml-auto' : ''}`} />
    </button>
  )
}
