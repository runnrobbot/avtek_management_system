import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Pencil } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, ErrorState, KV, KVGrid, Spinner } from '@/components/ui/primitives'
import { DocNo } from '@/components/shared'
import { loadShipment, shipmentTotal, type EximShipItem } from '@/components/EximPanel'

/* Preview data Exim (0125): dibuka saat data yang sudah diisi diklik; mengubah lewat tombol "Ubah data".
   Satu isian = satu pengiriman: biaya ditampilkan sekali di sel gabungan untuk semua itemnya. */
export default function EximPreview() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(() => loadShipment<EximShipItem>(id), [id])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Data Exim tidak ditemukan.')} retry={reload} /></PageBody>
  const { s, items } = data
  const imp = s.direction === 'import'; const dirName = imp ? 'Import' : 'Export'
  const idr = (n: number) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
  const costs: [string, number][] = imp
    ? [['Freight Cost', s.freight_cost], ['BM', s.bm], ['PPN', s.ppn], ['PPH', s.pph], ['Duty Tax', s.duty_tax], ['Biaya PH & Storage', s.ph_storage_cost]]
    : [['Freight Cost', s.freight_cost]]
  const span = (i: number) => (i > 0 && items[i - 1].doc_id === items[i].doc_id ? 0 : items.filter((r) => r.doc_id === items[i].doc_id).length)
  const docs = new Set(items.map((r) => r.doc_id)).size
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{`Data ${dirName}`}<Badge tone={imp ? 'green' : 'blue'}>{s.awb ? `AWB ${s.awb}` : 'Tanpa AWB'}</Badge></span>}
        crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim', to: '/purchasing/exim?tab=data' }, { label: s.awb || dirName }]}
        subtitle={`${items.length} item dari ${docs} PO/RO dalam satu pengiriman`}
        actions={<div className="flex gap-2">
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/exim?tab=data')}>Daftar</Button>
          {canDo(role, 'po.create') && <Button icon={Pencil} onClick={() => nav(`/purchasing/exim/${s.id}/edit`)}>Ubah data</Button>}
        </div>} />
      <PageBody>
        <Card title="Pengiriman">
          <KVGrid>
            <KV k="No. AWB" v={s.awb || '-'} mono /><KV k="Shipper" v={s.shipper || '-'} /><KV k={imp ? 'Ship Date' : 'Date Shipment'} v={fmtDate(s.ship_date || null)} />
            {imp && <><KV k="No PIB" v={s.pib_no || '-'} mono /><KV k="Tgl PIB" v={fmtDate(s.pib_date || null)} /><KV k="PIB / CN" v={s.pib_cn || '-'} mono /><KV k="Nilai FOB PIB" v={idr(s.fob_pib)} /></>}
            {s.note && <KV k="Catatan Exim" v={<span className="whitespace-pre-line">{s.note}</span>} />}
          </KVGrid>
        </Card>
        <Card title="Item & biaya" subtitle="Biaya berlaku untuk seluruh item dalam pengiriman ini." pad={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-[13px] [&_td]:border [&_td]:border-ink-200 [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_th]:border [&_th]:border-ink-200 [&_th]:px-3 [&_th]:py-2">
              <thead className="bg-ink-50 text-[11px] uppercase text-ink-500"><tr>
                <th className="text-left">PO/RO</th><th className="text-left">Item</th><th className="text-right">Qty dikirim</th><th className="text-right">Qty PO/RO</th><th className="text-right">Sisa belum dikirim</th><th className="w-72 text-left">Biaya pengiriman (IDR)</th>
              </tr></thead>
              <tbody>{items.map((r, i) => {
                const left = Number(imp ? r.imp_left : r.exp_left); const n = span(i)
                return (
                  <tr key={r.id}>
                    {n > 0 && <td rowSpan={n}><button type="button" className="text-left hover:underline" onClick={() => nav(`/purchasing/${r.doc.toLowerCase()}/${r.doc_id}`)}><span className="flex items-center gap-2"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span></button><span className="mt-1 block text-xs text-ink-500">{r.vendor_name}</span></td>}
                    <td><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<span className="block text-xs text-ink-500">Line {r.line_no} · {r.description}</span></td>
                    <td className="tabular text-right font-semibold">{fmtQty(r.ship_qty)} {r.uom}</td>
                    <td className="tabular text-right">{fmtQty(r.qty)} {r.uom}</td>
                    <td className="tabular text-right">{left > 0 ? <span className="font-semibold text-amber-700">{fmtQty(left)} {r.uom}</span> : '-'}</td>
                    {i === 0 && <td rowSpan={items.length}>
                      <dl className="space-y-1.5">
                        {costs.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-ink-500">{k}</dt><dd className="tabular whitespace-nowrap">{idr(v)}</dd></div>)}
                        <div className="flex justify-between gap-3 border-t border-ink-200 pt-1.5 font-bold"><dt>Total biaya</dt><dd className="tabular whitespace-nowrap">{fmtMoney(shipmentTotal(s, s.direction), 'IDR')}</dd></div>
                      </dl>
                    </td>}
                  </tr>)
              })}</tbody>
            </table>
          </div>
        </Card>
      </PageBody>
    </>
  )
}
