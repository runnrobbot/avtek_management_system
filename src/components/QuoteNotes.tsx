import { Plus, Trash2 } from 'lucide-react'
import type { QuoteNote } from '@/lib/types'
import { blankNote } from '@/lib/quotation'
import { fmtMoney, fmtQty } from '@/lib/format'
import { Button, Field } from '@/components/ui/primitives'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { NumberInput } from '@/components/ui/NumberInput'
import { UomInput } from '@/components/Uom'

/** Notes item RQ/SQ (0149): teks + UOM, Qty, Unit Price opsional. Notes berharga ikut dijumlahkan ke Sub Total. */
export function QuoteNotesField({ value, onChange, currency }: { value: QuoteNote[]; onChange: (v: QuoteNote[]) => void; currency: string }) {
  const set = (k: number, p: Partial<QuoteNote>) => onChange(value.map((x, i) => (i === k ? { ...x, ...p } : x)))
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] font-medium text-ink-700">Notes item</p>
      <p className="text-[12px] text-ink-500">Tiap notes dicetak satu baris di tabel item, di bawah item terakhir. UOM, Qty, dan Unit price opsional; bila harga diisi, notes ikut dijumlahkan ke Sub Total.</p>
      {value.map((n, k) => (
        <div key={k} className="grid gap-3 rounded-xl border border-ink-200 p-3 sm:grid-cols-12">
          <Field label={`Notes ${k + 1}`} className="sm:col-span-12">{(id) => <textarea id={id} className="input min-h-14 text-[12.5px]" value={n.text} onChange={(e) => set(k, { text: e.target.value })} />}</Field>
          <Field label="UOM" className="sm:col-span-3">{(id) => <UomInput id={id} value={n.uom} onChange={(uom) => set(k, { uom })} />}</Field>
          <Field label="Qty" className="sm:col-span-2">{(id) => <NumberInput id={id} value={n.qty} onChange={(qty) => set(k, { qty })} />}</Field>
          <Field label="Unit price" className="sm:col-span-3">{(id) => <MoneyInput id={id} value={n.unit_price} onChange={(unit_price) => set(k, { unit_price })} />}</Field>
          <div className="flex items-end justify-between gap-2 pb-2 text-[13px] sm:col-span-4"><span><span className="text-ink-500">Amount&nbsp;</span><b className="tabular">{fmtMoney((n.qty || 0) * (n.unit_price || 0), currency)}</b></span>
            <Button size="sm" v="ghost" icon={Trash2} onClick={() => onChange(value.filter((_, i) => i !== k))}>Hapus</Button></div>
        </div>))}
      <Button size="sm" v="secondary" icon={Plus} disabled={value.length >= 20} onClick={() => onChange([...value, blankNote()])}>Tambah notes</Button>
    </div>
  )
}

/** Notes item pada detail dan arsip revisi. */
export function QuoteNotesView({ notes, currency }: { notes: QuoteNote[]; currency: string }) {
  if (!notes.length) return null
  return (
    <div className="border-t border-ink-100 px-4 py-3 text-[12.5px]"><p className="text-ink-500">Notes item</p>
      <ol className="space-y-1">{notes.map((n, k) => <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-4"><span className="min-w-0 whitespace-pre-line font-semibold">{k + 1}. <span translate="no">{n.text}</span></span>
        {(n.qty > 0 || n.uom) && <span className="tabular text-ink-700">{n.qty > 0 ? fmtQty(n.qty) : ''} {n.uom}{n.unit_price > 0 && <> × {fmtMoney(n.unit_price, currency)} = <b>{fmtMoney(n.qty * n.unit_price, currency)}</b></>}</span>}</li>)}</ol></div>
  )
}
