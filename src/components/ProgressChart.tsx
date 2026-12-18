import type { StageMh } from '@/lib/types'

/** Tahap produksi sesuai tabel progress Pak Donny (sama dengan _prod_stages() di database, 0089). */
export const PROD_STAGES = ['Preliminary Inspection', 'Disassembly', 'Cleaning', 'Inspection', 'NDT Inspection', 'Repair', 'Painting', 'Assembly', 'Testing'] as const
/** Label tampilan bernomor, mis. "1. Preliminary Inspection" (kunci data tetap tanpa nomor). */
export const stageLabel = (s: string) => `${PROD_STAGES.indexOf(s as (typeof PROD_STAGES)[number]) + 1}. ${s}`

/** Progress komponen = rata-rata % sembilan tahap (tahap kosong = 0), sama dengan _stage_pct() di database. */
export const stagePct = (s: Record<string, StageMh> | null | undefined) =>
  Math.round((PROD_STAGES.reduce((n, k) => n + Math.min(100, Math.max(0, Number(s?.[k]?.pct ?? 0))), 0) / PROD_STAGES.length) * 10) / 10

const fmtPct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`

/** Satu batang progress 0–100% (satu seri, satu warna; nilai sebagai teks di samping batang). */
export function PctBar({ pct, label, className }: { pct: number; label?: string; className?: string }) {
  const v = Math.min(100, Math.max(0, pct))
  return (
    <div className={`flex items-center gap-2 ${className ?? ''}`} title={label ? `${label}: ${fmtPct(v)}` : fmtPct(v)}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={label}>
        <div className="h-full rounded-full bg-brand-500 transition-[width]" style={{ width: `${v}%` }} />
      </div>
      <span className="w-12 text-right text-[12px] font-semibold tabular text-ink-700">{fmtPct(v)}</span>
    </div>
  )
}

/** Grafik progress per tahap (9 batang horizontal) + total rata-rata. */
export function StageChart({ stages }: { stages: Record<string, StageMh> }) {
  const total = stagePct(stages)
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2"><span className="font-display text-3xl font-bold tabular text-ink-900">{fmtPct(total)}</span><span className="text-[12.5px] text-ink-500">progress komponen (rata-rata 9 tahap)</span></div>
      <div className="grid gap-1.5">{PROD_STAGES.map((s) => (
        <div key={s} className="grid grid-cols-[minmax(0,11rem)_1fr] items-center gap-3 text-[12.5px]"><span className="truncate text-ink-600" title={stageLabel(s)}>{stageLabel(s)}</span><PctBar pct={Number(stages[s]?.pct ?? 0)} label={stageLabel(s)} /></div>
      ))}</div>
    </div>
  )
}

/** Isian % per tahap (0–100, kelipatan 5 lewat slider; angka bebas lewat kotak). */
export function StagePctInputs({ value, onChange }: { value: Record<string, StageMh>; onChange: (v: Record<string, StageMh>) => void }) {
  const set = (s: string, raw: string) => onChange({ ...value, [s]: { ...value[s], pct: raw === '' ? undefined : Math.min(100, Math.max(0, Number(raw))) } })
  return (
    <div className="grid gap-2 sm:grid-cols-3">{PROD_STAGES.map((s) => (
      <label key={s} className="rounded-lg border border-ink-200 p-2 text-[12px]">
        <span className="mb-1 flex items-center justify-between font-medium">{stageLabel(s)}<span className="flex items-center gap-1"><input type="number" min={0} max={100} step="any" className="input h-8 w-16 px-1.5 text-right" value={value[s]?.pct ?? ''} onChange={(e) => set(s, e.target.value)} aria-label={`${s} %`} />%</span></span>
        <input type="range" min={0} max={100} step={5} className="w-full accent-brand-500" value={value[s]?.pct ?? 0} onChange={(e) => set(s, e.target.value)} aria-label={`${s} slider`} />
      </label>))}</div>
  )
}
