import { useEffect, useState } from 'react'
import { Coins } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney } from '@/lib/format'
import { CURRENCIES, convert, fmtRate, printCurrency, rateText, ratesNeeded } from '@/lib/currency'
import { Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'

/** fx_rate = Rp per 1 mata uang harga; print_fx_rate = Rp per 1 mata uang cetak. */
export interface CurrencyState { print_currency: string; fx_rate: number; print_fx_rate: number }
export const emptyCurrency = (): CurrencyState => ({ print_currency: '', fx_rate: 0, print_fx_rate: 0 })
export const currencyState = (d: { print_currency?: string | null; fx_rate?: number | null; print_fx_rate?: number | null; currency?: string }): CurrencyState => ({
  print_currency: d.print_currency ?? '', fx_rate: Number(d.fx_rate ?? 0),
  // data lama: harga IDR dicetak mata uang lain menyimpan kurs di fx_rate
  print_fx_rate: Number(d.print_fx_rate ?? 0) || (d.currency === 'IDR' && d.print_currency ? Number(d.fx_rate ?? 0) : 0),
})

type RateRow = { currency: string; print_currency: string | null; fx_rate: number | null; print_fx_rate: number | null }

/** Pilihan "Cetak dalam" + kurs Rupiah yang dibutuhkan. Kurs terisi otomatis dari dokumen terakhir yang memakai kurs mata uang itu, tetap dapat diubah.
 *  showPriceRate: kurs mata uang harga selalu tampil (opsional) bila harga bukan IDR (RQ/SQ: harga jual dari harga modal). */
export function PrintCurrencyFields({ table, currency, value, onChange, total, className, showPriceRate }: {
  table: 'quotations' | 'purchase_orders' | 'repair_orders'; currency: string; value: CurrencyState; onChange: (v: CurrencyState) => void; total?: number; className?: string; showPriceRate?: boolean
}) {
  const last = useAsync(() => must<RateRow[]>(sb().from(table).select('currency, print_currency, fx_rate, print_fx_rate').or('fx_rate.not.is.null,print_fx_rate.not.is.null').order('created_at', { ascending: false }).limit(100)), [table])
  const lastRate = (c: string) => {
    for (const r of last.data ?? []) {
      if (r.currency === c && Number(r.fx_rate) > 0) return Number(r.fx_rate)
      if (r.print_currency === c && Number(r.print_fx_rate) > 0) return Number(r.print_fx_rate)
    }
    return 0
  }
  const target = value.print_currency || currency
  const need = ratesNeeded(currency, target)
  const shown = showPriceRate && currency !== 'IDR' && !need.includes(currency) ? [currency, ...need] : need
  const get = (c: string) => (c === currency ? value.fx_rate : value.print_fx_rate)
  const set = (v: CurrencyState, c: string, n: number) => (c === currency ? { ...v, fx_rate: n } : { ...v, print_fx_rate: n })
  useEffect(() => {
    let v = value
    for (const c of need) if (!(get(c) > 0) && lastRate(c) > 0) v = set(v, c, lastRate(c))
    if (v !== value) onChange(v)
  }, [target, currency, last.data])
  const pc = printCurrency(currency, target, value.fx_rate, value.print_fx_rate)
  return (
    <div className={className ?? 'grid gap-4 sm:grid-cols-2'}>
      <Field label="Cetak dalam" hint="Preview dan cetakan memakai mata uang ini. Harga tetap diketik dalam mata uang harga.">
        {(id) => <select id={id} className="input" value={target} onChange={(e) => onChange({ ...value, print_currency: e.target.value === currency ? '' : e.target.value })}>
          {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
        </select>}
      </Field>
      {shown.map((c, k) => {
        const req = need.includes(c); const lr = lastRate(c)
        const hint = [k === shown.length - 1 && total !== undefined && pc.converted ? `Total tercetak ≈ ${fmtMoney(convert(total, pc), pc.cur)}` : '', lr ? `kurs terakhir dipakai Rp ${fmtRate(lr)}` : '', !req ? 'Opsional: dipakai untuk menghitung harga jual dari harga modal.' : '']
          .filter(Boolean).join(' · ') || 'Isi kurs yang dipakai untuk dokumen ini.'
        return <Field key={c} label={`Kurs (Rp per 1 ${c})`} required={req} hint={hint}>
          {(id) => <MoneyInput id={id} value={get(c)} onChange={(n) => onChange(set(value, c, n))} invalid={req && !(get(c) > 0)} />}
        </Field>
      })}
    </div>
  )
}

/** Pesan bila kurs yang wajib untuk konversi cetak belum diisi. */
export function currencyError(v: CurrencyState, currency: string) {
  const target = v.print_currency || currency
  const miss = ratesNeeded(currency, target).filter((c) => !((c === currency ? v.fx_rate : v.print_fx_rate) > 0))
  return miss.length ? `Kurs (Rp per 1 ${miss.join(', Rp per 1 ')}) wajib diisi untuk mencetak dalam ${target}.` : ''
}

/** Panel di halaman detail: mata uang cetak & kurs dokumen, dengan tombol ubah (PO/RO; RQ/SQ diubah dari form saat Draft). */
export function CurrencyPanel({ doc, id, currency, printCur, rate, printRate, total, canEdit, editCurrency, onSaved }: {
  doc: 'quotation' | 'po' | 'ro'; id: string; currency: string; printCur: string | null; rate: number | null; printRate?: number | null; total: number; canEdit: boolean; editCurrency?: boolean; onSaved: () => void
}) {
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState(currency)
  const init = () => currencyState({ print_currency: printCur, fx_rate: rate, print_fx_rate: printRate, currency })
  const [v, setV] = useState<CurrencyState>(init)
  const pc = printCurrency(currency, printCur, rate, printRate)
  const table = doc === 'quotation' ? 'quotations' : doc === 'po' ? 'purchase_orders' : 'repair_orders'
  const err = currencyError(v, cur)
  const save = () => act.run(async () => {
    try { await rpc('doc_set_currency', { p_doc: doc, p_id: id, p: { ...(editCurrency ? { currency: cur } : {}), ...currencyPayload(v, cur) } }); toast('success', 'Mata uang cetak disimpan.'); setOpen(false); onSaved() }
    catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Card title="Mata uang cetak" actions={canEdit && <Button size="sm" v="secondary" icon={Coins} onClick={() => { setCur(currency); setV(init()); setOpen(true) }}>Ubah</Button>}>
      <KVGrid>
        <KV k="Mata uang harga" v={currency} />
        <KV k="Cetak dalam" v={pc.cur} />
        <KV k="Kurs" v={pc.converted ? rateText(pc) : currency !== 'IDR' && Number(rate) > 0 ? `1 ${currency} = IDR ${fmtRate(Number(rate))}` : '-'} />
        <KV k="Total tercetak" v={pc.converted ? `≈ ${fmtMoney(convert(total, pc), pc.cur)}` : fmtMoney(total, currency)} />
      </KVGrid>
      <Modal open={open} onClose={() => setOpen(false)} title="Ubah mata uang cetak"
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} disabled={!!err} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-4">
          {editCurrency && <Field label="Mata uang harga" hint="Hanya dapat diubah sebelum ada penerimaan.">{(fid) => <select id={fid} className="input" value={cur} onChange={(e) => { setCur(e.target.value); setV({ ...v, print_currency: '', fx_rate: 0 }) }}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>}
          <PrintCurrencyFields table={table} currency={cur} value={v} onChange={setV} total={total} className="grid gap-4" />
        </div>
      </Modal>
    </Card>
  )
}
/** Payload untuk RPC doc_set_currency. */
export function currencyPayload(v: CurrencyState, currency: string) {
  const pcur = v.print_currency && v.print_currency !== currency ? v.print_currency : null
  return {
    print_currency: pcur,
    fx_rate: currency !== 'IDR' && v.fx_rate > 0 ? v.fx_rate : null,
    print_fx_rate: pcur && pcur !== 'IDR' && v.print_fx_rate > 0 ? v.print_fx_rate : null,
  }
}
