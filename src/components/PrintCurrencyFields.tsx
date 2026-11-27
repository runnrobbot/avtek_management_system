import { useEffect, useState } from 'react'
import { Coins } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtMoney } from '@/lib/format'
import { CONVERTIBLE, convert, printCurrency } from '@/lib/currency'
import { Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'

export interface CurrencyState { print_currency: string; fx_rate: number }

/** Pilihan "Cetak dalam" + kurs (Rp per 1 USD). Kurs terisi otomatis dari dokumen terakhir yang memakai kurs, tetap dapat diubah. */
export function PrintCurrencyFields({ table, currency, value, onChange, total, className }: {
  table: 'quotations' | 'purchase_orders' | 'repair_orders'; currency: string; value: CurrencyState; onChange: (v: CurrencyState) => void; total?: number; className?: string
}) {
  const last = useAsync(() => must<{ fx_rate: number }[]>(sb().from(table).select('fx_rate').not('fx_rate', 'is', null).order('created_at', { ascending: false }).limit(1)), [table])
  const canConvert = (CONVERTIBLE as readonly string[]).includes(currency)
  const target = canConvert ? value.print_currency || currency : currency
  const other = currency === 'IDR' ? 'USD' : 'IDR'
  const lastRate = last.data?.[0]?.fx_rate ? Number(last.data[0].fx_rate) : 0
  useEffect(() => { if (target !== currency && !value.fx_rate && lastRate) onChange({ ...value, fx_rate: lastRate }) }, [target, currency, lastRate])
  const pc = printCurrency(currency, target, value.fx_rate)
  return (
    <div className={className ?? 'grid gap-4 sm:grid-cols-2'}>
      <Field label="Cetak dalam" hint={canConvert ? 'Preview dan cetakan memakai mata uang ini. Harga tetap diketik dalam mata uang harga.' : `Harga dalam ${currency} dicetak apa adanya (konversi hanya IDR ↔ USD).`}>
        {(id) => <select id={id} className="input" value={target} disabled={!canConvert} onChange={(e) => onChange({ ...value, print_currency: e.target.value === currency ? '' : e.target.value })}>
          <option value={currency}>{currency}</option>{canConvert && <option value={other}>{other}</option>}
        </select>}
      </Field>
      {target !== currency && <Field label="Kurs (Rp per 1 USD)" required hint={total !== undefined && value.fx_rate > 0 ? `Total tercetak ≈ ${fmtMoney(convert(total, pc), pc.cur)}${lastRate ? ` · kurs terakhir dipakai Rp ${lastRate.toLocaleString('id-ID')}` : ''}` : lastRate ? `Kurs terakhir dipakai Rp ${lastRate.toLocaleString('id-ID')}` : 'Isi kurs yang dipakai untuk dokumen ini.'}>
        {(id) => <MoneyInput id={id} value={value.fx_rate} onChange={(n) => onChange({ ...value, fx_rate: n })} invalid={!(value.fx_rate > 0)} />}
      </Field>}
    </div>
  )
}
/** Panel di halaman detail: mata uang cetak & kurs dokumen, dengan tombol ubah (PO/RO; RQ/SQ diubah dari form saat Draft). */
export function CurrencyPanel({ doc, id, currency, printCur, rate, total, canEdit, editCurrency, onSaved }: {
  doc: 'quotation' | 'po' | 'ro'; id: string; currency: string; printCur: string | null; rate: number | null; total: number; canEdit: boolean; editCurrency?: boolean; onSaved: () => void
}) {
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false)
  const [cur, setCur] = useState(currency)
  const [v, setV] = useState<CurrencyState>({ print_currency: printCur ?? '', fx_rate: rate ? Number(rate) : 0 })
  const pc = printCurrency(currency, printCur, rate ? Number(rate) : null)
  const table = doc === 'quotation' ? 'quotations' : doc === 'po' ? 'purchase_orders' : 'repair_orders'
  const save = () => act.run(async () => {
    try { await rpc('doc_set_currency', { p_doc: doc, p_id: id, p: { ...(editCurrency ? { currency: cur } : {}), ...currencyPayload(v, cur) } }); toast('success', 'Mata uang cetak disimpan.'); setOpen(false); onSaved() }
    catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Card title="Mata uang cetak" actions={canEdit && <Button size="sm" v="secondary" icon={Coins} onClick={() => { setCur(currency); setV({ print_currency: printCur ?? '', fx_rate: rate ? Number(rate) : 0 }); setOpen(true) }}>Ubah</Button>}>
      <KVGrid>
        <KV k="Mata uang harga" v={currency} />
        <KV k="Cetak dalam" v={pc.cur} />
        <KV k="Kurs" v={pc.converted && pc.rate ? `Rp ${Number(pc.rate).toLocaleString('id-ID')} / USD` : '-'} />
        <KV k="Total tercetak" v={pc.converted ? `≈ ${fmtMoney(convert(total, pc), pc.cur)}` : fmtMoney(total, currency)} />
      </KVGrid>
      <Modal open={open} onClose={() => setOpen(false)} title="Ubah mata uang cetak"
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} disabled={!!v.print_currency && v.print_currency !== cur && !(v.fx_rate > 0)} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-4">
          {editCurrency && <Field label="Mata uang harga" hint="Hanya dapat diubah sebelum ada penerimaan.">{(fid) => <select id={fid} className="input" value={cur} onChange={(e) => { setCur(e.target.value); setV({ ...v, print_currency: '' }) }}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>}
          <PrintCurrencyFields table={table} currency={cur} value={v} onChange={setV} total={total} className="grid gap-4" />
        </div>
      </Modal>
    </Card>
  )
}
/** Payload untuk RPC doc_set_currency. */
export const currencyPayload = (v: CurrencyState, currency: string) => ({ print_currency: v.print_currency && v.print_currency !== currency ? v.print_currency : null, fx_rate: v.print_currency && v.print_currency !== currency ? v.fx_rate : null })
