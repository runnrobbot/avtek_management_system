import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/primitives'

/** Notes item RO (0103) / PO (0104) / RQ & SQ (0114): beberapa notes; tiap notes dicetak satu baris tebal di bawah item terakhir, setelah satu baris kosong. */
export function ItemNotesField({ value, onChange, hint }: { value: string[]; onChange: (v: string[]) => void; hint: string }) {
  const set = (k: number, s: string) => onChange(value.map((x, i) => (i === k ? s : x)))
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] font-medium text-ink-700">Notes item</p>
      <p className="text-[12px] text-ink-500">{hint}</p>
      {value.map((s, k) => (
        <div key={k} className="flex items-start gap-2">
          <span className="pt-2 text-xs text-ink-500">{k + 1}.</span>
          <textarea aria-label={`Notes item ${k + 1}`} className="input min-h-14 flex-1 text-[12.5px]" value={s} onChange={(e) => set(k, e.target.value)} />
          <Button size="sm" v="ghost" icon={Trash2} onClick={() => onChange(value.filter((_, i) => i !== k))}>Hapus</Button>
        </div>))}
      <Button size="sm" v="secondary" icon={Plus} disabled={value.length >= 20} onClick={() => onChange([...value, ''])}>Tambah notes</Button>
    </div>
  )
}

export const RO_NOTES_HINT = 'Tiap notes dicetak satu baris di tabel item, di bawah item terakhir (digabung Full Description s.d. Remaks, tebal); teks panjang turun baris.'
export const PO_NOTES_HINT = 'Tiap notes dicetak satu baris di tabel item, di bawah item terakhir (digabung Full Description s.d. Lead Time, tebal); teks panjang turun baris.'
export const QUOTE_NOTES_HINT = 'Tiap notes dicetak satu baris di tabel item, di bawah item terakhir (digabung dari Description sampai sebelum Unit Price, tebal); teks panjang turun baris.'

/** Daftar notes tampilan detail dokumen. */
export function ItemNotesView({ notes }: { notes: string[] }) {
  if (!notes.length) return null
  return (
    <div className="border-t border-ink-100 px-4 py-3 text-[12.5px]"><p className="text-ink-500">Notes item</p>
      <ol className="ml-4 list-decimal">{notes.map((x, k) => <li key={k} className="whitespace-pre-line font-semibold">{x}</li>)}</ol></div>
  )
}
