import { useState } from 'react'
import { History } from 'lucide-react'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { Button } from '@/components/ui/primitives'

interface Row {
  id: string; pn: string; qty: number; uom: string; unit_price: number; quotation_id: string
  quotations: { no: string; type: 'RQ' | 'SQ'; quote_date: string; status: string; currency: string; customer_snapshot: { name: string } } | null
}

/** Harga penawaran sebelumnya untuk PN yang sama, agar Sales dapat membandingkan sebelum membuat penawaran baru. */
export function PriceHistory({ pn, partNumberId, excludeQuotationId, onUse }: {
  pn: string; partNumberId: string | null; excludeQuotationId?: string; onUse: (price: number) => void
}) {
  const [rows, setRows] = useState<Row[] | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const key = pn.trim()
  const load = async () => {
    setBusy(true); setErr(null)
    try {
      let q = sb().from('quotation_items').select('id, pn, qty, uom, unit_price, quotation_id, quotations!inner(no, type, quote_date, status, currency, customer_snapshot)').eq('package_detail', false)
      q = partNumberId ? q.eq('part_number_id', partNumberId) : q.ilike('pn', key.replace(/[\\%_]/g, '\\$&'))
      if (excludeQuotationId) q = q.neq('quotation_id', excludeQuotationId)
      const data = await must<Row[]>(q.limit(50))
      setRows(data.sort((a, b) => (b.quotations?.quote_date ?? '').localeCompare(a.quotations?.quote_date ?? '')).slice(0, 8))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  if (!key && !partNumberId) return null
  return (
    <div className="text-[12px]">
      {rows === null
        ? <Button size="sm" v="ghost" icon={History} busy={busy} onClick={() => void load()}>Bandingkan harga sebelumnya</Button>
        : rows.length === 0 ? <p className="text-ink-500">Belum ada penawaran sebelumnya untuk PN ini.</p>
          : <div className="overflow-x-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-[520px]"><thead className="bg-ink-50 text-left text-ink-500"><tr>
              <th className="px-2 py-1">Quotation</th><th className="px-2 py-1">Tanggal</th><th className="px-2 py-1">Customer</th><th className="px-2 py-1">Status</th><th className="px-2 py-1 text-right">Qty</th><th className="px-2 py-1 text-right">Unit price</th><th className="px-2 py-1" />
            </tr></thead>
              <tbody className="divide-y divide-ink-100">{rows.map((r) => <tr key={r.id}>
                <td className="px-2 py-1 font-mono">{r.quotations?.no ?? '-'}</td><td className="px-2 py-1">{fmtDate(r.quotations?.quote_date)}</td>
                <td className="px-2 py-1">{r.quotations?.customer_snapshot?.name ?? '-'}</td><td className="px-2 py-1">{r.quotations?.status ?? '-'}</td>
                <td className="px-2 py-1 text-right tabular">{fmtQty(r.qty)} {r.uom}</td><td className="px-2 py-1 text-right tabular">{fmtMoney(Number(r.unit_price), r.quotations?.currency ?? 'IDR')}</td>
                <td className="px-2 py-1 text-right"><button type="button" className="text-brand-600 hover:underline" onClick={() => onUse(Number(r.unit_price))}>Pakai</button></td>
              </tr>)}</tbody></table>
          </div>}
      {err && <p className="text-signal-500">{err}</p>}
    </div>
  )
}
