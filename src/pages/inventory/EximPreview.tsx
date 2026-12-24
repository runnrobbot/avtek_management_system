import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Pencil } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { listAll } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui/primitives'
import { DocNo } from '@/components/shared'
import { loadShipment, shipmentTotal, type EximDir, type EximShipItem, type ItemShip, type ShipmentRow } from '@/components/EximPanel'

/* Preview data Exim (0125): dibuka saat data yang sudah diisi diklik; mengubah lewat tombol "Ubah data".
   Satu tabel melebar ke samping dengan susunan kolom form Pak Donny (EXPORT lalu IMPORT); sel satu pengiriman digabung untuk semua itemnya. */
type Item = EximShipItem & { exp_shipments: ItemShip[]; imp_shipments: ItemShip[] }
type Col = { h: string; v: (s: ShipmentRow) => string; money?: boolean }
const idr = (n: number) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
const COLS: Record<EximDir, Col[]> = {
  export: [
    { h: 'Shipper', v: (s) => s.shipper || '-' }, { h: 'Date Shipment', v: (s) => fmtDate(s.ship_date || null) }, { h: 'No. AWB', v: (s) => s.awb || '-' },
    { h: 'Freight Cost', v: (s) => idr(s.freight_cost), money: true },
  ],
  import: [
    { h: 'No AWB', v: (s) => s.awb || '-' }, { h: 'No PIB', v: (s) => s.pib_no || '-' }, { h: 'Tgl PIB', v: (s) => fmtDate(s.pib_date || null) }, { h: 'PIB / CN', v: (s) => s.pib_cn || '-' },
    { h: 'Ship Date', v: (s) => fmtDate(s.ship_date || null) }, { h: 'Shipper', v: (s) => s.shipper || '-' }, { h: 'Freight Cost', v: (s) => idr(s.freight_cost), money: true },
    { h: 'Nilai FOB PIB', v: (s) => idr(s.fob_pib), money: true }, { h: 'BM', v: (s) => idr(s.bm), money: true }, { h: 'PPN', v: (s) => idr(s.ppn), money: true }, { h: 'PPH', v: (s) => idr(s.pph), money: true },
    { h: 'Duty Tax', v: (s) => idr(s.duty_tax), money: true }, { h: 'Biaya PH & Storage', v: (s) => idr(s.ph_storage_cost), money: true },
  ],
}
const DIRS: EximDir[] = ['export', 'import']
const HEAD: Record<EximDir, string> = { export: 'bg-yellow-300', import: 'bg-sky-200' }

/** Isian ini + isian arah sebaliknya milik item yang sama (mis. Export dari RO yang sekarang diimpor kembali). */
async function loadPreview(id: string) {
  const { s, items } = await loadShipment<Item>(id)
  const ids = [...new Set(items.flatMap((r) => (s.direction === 'import' ? r.exp_shipments : r.imp_shipments).map((x) => x.id)))]
  const others = ids.length ? await listAll<ShipmentRow>({ table: 'exim_shipments', inValues: { id: ids } }) : []
  return { s, items, ships: new Map([s, ...others].map((x) => [x.id, x])) }
}

/** rowSpan baris ke-i untuk baris berurutan dengan kunci sama; 0 = sudah tercakup sel di atasnya. */
function spanOf(keys: string[], i: number) {
  if (i > 0 && keys[i - 1] === keys[i]) return 0
  let n = 1; while (keys[i + n] === keys[i] && i + n < keys.length) n++
  return n
}

export default function EximPreview() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(() => loadPreview(id), [id])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Data Exim tidak ditemukan.')} retry={reload} /></PageBody>
  const { s, items, ships } = data
  const imp = s.direction === 'import'; const dirName = imp ? 'Import' : 'Export'
  const docKeys = items.map((r) => r.doc_id); const docs = new Set(docKeys).size
  const shipIds = (r: Item, d: EximDir) => (d === s.direction ? [s.id] : (d === 'export' ? r.exp_shipments : r.imp_shipments).map((x) => x.id).filter((x) => ships.has(x)))
  const keys = { export: items.map((r) => shipIds(r, 'export').join()), import: items.map((r) => shipIds(r, 'import').join()) }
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
        <Card title="Item & biaya" subtitle="Biaya dalam IDR dan berlaku untuk seluruh item dalam pengiriman yang sama. Geser ke samping untuk melihat semua kolom." pad={false}>
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-[13px] [&_td]:border [&_td]:border-ink-300 [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-middle [&_th]:border [&_th]:border-ink-300 [&_th]:px-3 [&_th]:py-2 [&_th]:text-center [&_th]:font-bold">
              <thead className="text-[12px] text-ink-900">
                <tr>
                  <th rowSpan={2} className="bg-ink-50">PO/RO</th><th rowSpan={2} className="bg-ink-50">Item</th><th rowSpan={2} className="bg-ink-50">Qty dikirim</th>
                  {DIRS.map((d) => <th key={d} colSpan={COLS[d].length} className={HEAD[d]}>{d.toUpperCase()}</th>)}
                </tr>
                <tr>{DIRS.flatMap((d) => COLS[d].map((c) => <th key={d + c.h} className={HEAD[d]}>{c.h}</th>))}</tr>
              </thead>
              <tbody>{items.map((r, i) => {
                const left = Number(imp ? r.imp_left : r.exp_left); const n = spanOf(docKeys, i)
                return (
                  <tr key={r.id}>
                    {n > 0 && <td rowSpan={n}><button type="button" className="text-left hover:underline" onClick={() => nav(`/purchasing/${r.doc.toLowerCase()}/${r.doc_id}`)}><span className="flex items-center gap-2 whitespace-nowrap"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span></button><span className="mt-1 block text-xs text-ink-500">{r.vendor_name}</span></td>}
                    <td className="min-w-52"><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<span className="block text-xs text-ink-500">Line {r.line_no} · {r.description}</span></td>
                    <td className="tabular whitespace-nowrap text-center"><span className="font-semibold">{fmtQty(r.ship_qty)} {r.uom}</span><span className="block text-xs text-ink-500">{`dari ${fmtQty(r.qty)}`}</span>{left > 0 && <span className="block text-xs font-semibold text-amber-700">{`Sisa ${fmtQty(left)}`}</span>}</td>
                    {DIRS.flatMap((d) => {
                      const k = spanOf(keys[d], i); if (!k) return []
                      const list = shipIds(r, d).map((x) => ships.get(x)!)
                      return COLS[d].map((c) => <td key={d + c.h} rowSpan={k} className={`whitespace-nowrap text-center ${c.money ? 'tabular' : ''}`}>{list.length ? list.map((x) => <span key={x.id} className="block">{c.v(x)}</span>) : '-'}</td>)
                    })}
                  </tr>)
              })}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-ink-100 px-4 py-3 text-[13px]">
            <div className="whitespace-pre-line text-ink-600">{s.note && <><span className="font-semibold">Catatan Exim</span>{`: ${s.note}`}</>}</div>
            <div className="font-bold">{`Total biaya ${dirName}`}<span className="tabular ml-3 whitespace-nowrap">{fmtMoney(shipmentTotal(s, s.direction), 'IDR')}</span></div>
          </div>
        </Card>
      </PageBody>
    </>
  )
}
