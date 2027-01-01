import { HiddenPrice } from './HiddenPrice'
import { Field } from '@/components/ui/primitives'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { cx, fmtMoney } from '@/lib/format'
import { poDiscOf, poTotalRows, type poTotals } from '@/lib/rules'
import { NumberInput } from '@/components/ui/NumberInput'

/* Isian biaya PO (AT-069), urut sesuai rumus Grand Total = (Sub Total − Disc) + Vat + Shipping Cost + Bank fee + Misc Charge (Firman 18 Des).
   Disc dua cara: nominal (ketik angka) atau persen dari Sub Total. */
export interface PoCost { disc_pct: number | null; other_amount: number; vat_rate: number; shipping_cost: number; bank_fee: number; misc_charges: number }
export const PO_CHARGES = [['shipping_cost', '(24) Shipping Cost'], ['bank_fee', '(25) Bank fee'], ['misc_charges', '(26) Misc Charges / Hazmat Fee']] as const
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function DiscInput({ id, sub, cur, pct, amount, onChange }: {
  id?: string; sub: number; cur: string; pct: number | null; amount: number; onChange: (v: { disc_pct: number | null; other_amount: number }) => void
}) {
  const isPct = pct !== null
  const pick = (toPct: boolean) => {
    if (toPct === isPct) return
    // nilai dipertahankan saat berganti cara: nominal → persen dari Sub Total, persen → nominal hasil hitungnya
    onChange(toPct ? { disc_pct: sub > 0 ? r2((amount / sub) * 100) : 0, other_amount: amount } : { disc_pct: null, other_amount: poDiscOf(sub, amount, pct) })
  }
  return (
    <div className="flex gap-2">
      <div role="group" aria-label="Cara isi Disc" translate="no" className="inline-flex shrink-0 rounded-lg border border-ink-200 bg-white p-0.5 text-[12px] font-semibold">
        {([[false, cur], [true, '%']] as const).map(([p, l]) => (
          <button key={String(p)} type="button" aria-pressed={p === isPct} title={p ? 'Disc dalam persen dari Sub Total' : `Disc nominal (${cur})`} onClick={() => pick(p)}
            className={cx('min-w-9 rounded-md px-2 transition', p === isPct ? 'bg-brand-500 text-white shadow-sm' : 'text-ink-500 hover:bg-ink-100 hover:text-ink-800')}>{l}</button>))}
      </div>
      {isPct
        ? <NumberInput id={id} className="tabular text-right" value={pct} onChange={(n) => onChange({ disc_pct: Math.min(100, Math.max(0, n || 0)), other_amount: amount })} />
        : <MoneyInput id={id} value={amount} onChange={(n) => onChange({ disc_pct: null, other_amount: n })} />}
    </div>
  )
}

/** Disc → Vat → Shipping Cost → Bank fee → Misc Charge. `suffix` menambah akhiran pada label (mis. " PO ini"). */
export function PoCostFields({ value, onChange, sub, cur, suffix = '', vatHint = 'Dicetak hanya bila lebih dari 0.' }: {
  value: PoCost; onChange: (v: PoCost) => void; sub: number; cur: string; suffix?: string; vatHint?: string
}) {
  const disc = poDiscOf(sub, value.other_amount, value.disc_pct)
  return (
    <>
      <Field label={`(23) Disc${suffix}`} hint={value.disc_pct !== null ? `= ${fmtMoney(disc, cur)} (${value.disc_pct}% × Sub Total); ikut berubah bila item berubah.` : 'Nominal; atau pilih % untuk persen dari Sub Total.'}>{(id) =>
        <DiscInput id={id} sub={sub} cur={cur} pct={value.disc_pct} amount={value.other_amount} onChange={(d) => onChange({ ...value, ...d })} />}</Field>
      <Field label={`Vat (%)${suffix}`} hint={vatHint}>{(id) =>
        <NumberInput id={id} className="tabular text-right" value={value.vat_rate} onChange={(n) => onChange({ ...value, vat_rate: n })} />}</Field>
      {PO_CHARGES.map(([k, lbl]) => <Field key={k} label={`${lbl}${suffix}`} hint="Menambah Grand Total.">{(id) =>
        <MoneyInput id={id} value={value[k]} onChange={(n) => onChange({ ...value, [k]: n })} />}</Field>)}
    </>
  )
}

/** Ringkasan total PO di layar: Sub Total → Disc → Vat → Shipping Cost → Bank fee → Misc Charge → Grand Total. */
export function PoTotalsList({ t, cur, vatRate, discPct, className, hidden }: { /** nominal digelapkan (Store, 0155) */ hidden?: boolean; t: ReturnType<typeof poTotals>; cur: string; vatRate: number; discPct?: number | null; className?: string }) {
  return (
    <dl className={cx('ml-auto w-full max-w-xs space-y-1 text-[13px]', className)}>
      {poTotalRows(t, vatRate, discPct, { vatAlways: true }).map(([k, v], i) =>
        <div key={k} className={cx('flex justify-between', i === 1 && 'text-ink-500')}><dt>{k}</dt><dd className="tabular">{hidden ? <HiddenPrice /> : i === 1 && v ? `− ${fmtMoney(v, cur)}` : fmtMoney(v, cur)}</dd></div>)}
      <div className="flex justify-between border-t border-ink-200 pt-1 font-bold"><dt>Grand Total</dt><dd className="tabular">{hidden ? <HiddenPrice /> : fmtMoney(t.total, cur)}</dd></div>
    </dl>
  )
}
