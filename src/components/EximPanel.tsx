import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { Eye, PlaneLanding, PlaneTakeoff, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { listAll } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Badge, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'

/** Data Exim per item PO/RO (0105): satu isian = satu pengiriman Export atau Import untuk item terpilih, boleh lintas PO/RO.
 *  Diisi di Dashboard Exim; semua biaya manual dalam IDR dan dibagi ke item sesuai nilai barang. Tidak dicetak. */
export type EximDir = 'export' | 'import'
export interface ShipmentData {
  shipper: string; awb: string; ship_date: string; freight_cost: number
  pib_no: string; pib_date: string; pib_cn: string; fob_pib: number; bm: number; ppn: number; pph: number; duty_tax: number; ph_storage_cost: number
  note: string
}
export const EMPTY_SHIPMENT: ShipmentData = { shipper: '', awb: '', ship_date: '', freight_cost: 0, pib_no: '', pib_date: '', pib_cn: '', fob_pib: 0, bm: 0, ppn: 0, pph: 0, duty_tax: 0, ph_storage_cost: 0, note: '' }
type Def = { k: keyof ShipmentData; label: string; type: 'text' | 'date' | 'idr'; hint?: string }
/** Isian dikelompokkan per bagian agar mudah diisi dari dokumennya (Firman 24 Des); urutan kolom rekap tetap sesuai form Pak Donny (0095). */
export const EXIM_SHIP: Record<EximDir, Def[]> = {
  export: [{ k: 'awb', label: 'No. AWB', type: 'text' }, { k: 'shipper', label: 'Shipper', type: 'text' }, { k: 'ship_date', label: 'Date Shipment', type: 'date' }],
  import: [{ k: 'awb', label: 'No AWB', type: 'text' }, { k: 'shipper', label: 'Shipper', type: 'text' }, { k: 'ship_date', label: 'Ship Date', type: 'date' }],
}
export const EXIM_PIB: Def[] = [
  { k: 'pib_no', label: 'No PIB', type: 'text' }, { k: 'pib_date', label: 'Tgl PIB', type: 'date' }, { k: 'pib_cn', label: 'PIB / CN', type: 'text' },
  { k: 'fob_pib', label: 'Nilai FOB PIB', type: 'idr', hint: 'Catatan; tidak dijumlahkan ke biaya.' },
]
export const EXIM_FREIGHT: Def[] = [{ k: 'freight_cost', label: 'Freight Cost', type: 'idr' }]
export const EXIM_TAX: Def[] = [{ k: 'bm', label: 'BM', type: 'idr' }, { k: 'ppn', label: 'PPN', type: 'idr' }, { k: 'pph', label: 'PPH', type: 'idr' }]
export const EXIM_OTHER: Def[] = [
  { k: 'duty_tax', label: 'Duty Tax', type: 'idr', hint: 'Jangan diisi dobel bila sudah dirinci di BM / PPN / PPH.' }, { k: 'ph_storage_cost', label: 'Biaya PH & Storage', type: 'idr' },
]
/** Jumlah biaya satu isian (Nilai FOB PIB tidak dihitung). */
export const shipmentTotal = (f: ShipmentData, d: EximDir) => Number(f.freight_cost) + (d === 'import' ? Number(f.bm) + Number(f.ppn) + Number(f.pph) + Number(f.duty_tax) + Number(f.ph_storage_cost) : 0)

export function EximFields({ defs, value, onChange, disabled }: { defs: Def[]; value: ShipmentData; onChange: (v: ShipmentData) => void; disabled?: boolean }) {
  return <>{defs.map((x) => <Field key={x.k} label={x.type === 'idr' ? `${x.label} (IDR)` : x.label} hint={x.hint}>{(fid) =>
    x.type === 'idr' ? <MoneyInput id={fid} blankZero value={Number(value[x.k]) || 0} onChange={(n) => onChange({ ...value, [x.k]: n })} disabled={disabled} />
      : <input id={fid} type={x.type === 'date' ? 'date' : 'text'} className="input" disabled={disabled} value={String(value[x.k] ?? '')} onChange={(e) => onChange({ ...value, [x.k]: e.target.value })} />}</Field>)}</>
}

/** Satu pengiriman pada kolom exp_shipments / imp_shipments (0125): satu item boleh dikirim bertahap. */
export interface ItemShip { id: string; awb: string; ship_date: string | null; pib_date: string | null; qty: number }
export type ShipmentRow = ShipmentData & { id: string; direction: EximDir }
/** Baris v_exim_items milik satu isian; ship_qty = Qty dikirim di isian itu. */
export interface EximShipItem {
  id: string; doc: 'PO' | 'RO'; doc_id: string; doc_no: string; vendor_name: string; line_no: number; pn: string; sn: string; description: string
  qty: number; uom: string; exp_left: number; imp_left: number; ship_qty: number
}
/** Satu isian Exim beserta itemnya, urut dokumen dan line (dipakai Preview dan Ubah). */
export async function loadShipment<T extends EximShipItem>(id: string): Promise<{ s: ShipmentRow; items: T[] }> {
  const [s] = await listAll<ShipmentRow>({ table: 'exim_shipments', eq: { id } })
  if (!s) throw new Error('Data Exim tidak ditemukan.')
  const links = await listAll<{ po_item_id: string | null; ro_item_id: string | null; qty: number }>({ table: 'exim_shipment_items', eq: { shipment_id: id } })
  const qty = new Map(links.map((x) => [(x.po_item_id ?? x.ro_item_id)!, Number(x.qty)])); const ids = [...qty.keys()]
  const parts = await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, (_, k) => listAll<T>({ table: 'v_exim_items', inValues: { id: ids.slice(k * 80, k * 80 + 80) } })))
  return { s, items: parts.flat().map((r) => ({ ...r, ship_qty: qty.get(r.id) ?? 0 })).sort((a, b) => a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no) }
}

/** Baris v_exim_items yang dipakai panel detail PO/RO. */
interface Row { id: string; line_no: number; pn: string; uom: string; exp_shipments: ItemShip[]; imp_shipments: ItemShip[]; exp_left: number; imp_left: number }
interface Group { id: string; dir: EximDir; row: ShipmentRow; lines: { n: number; text: string }[] }

/** Data Exim item PO/RO (hanya tampilan); diisi dan diubah di Dashboard Exim. */
export function EximPanel({ doc, id }: { doc: 'po' | 'ro'; id: string }) {
  const { role } = useAuth(); const nav = useNavigate()
  const canEdit = canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const q = useAsync(async () => {
    const rows = await listAll<Row>({ table: 'v_exim_items', eq: { doc: doc.toUpperCase(), doc_id: id }, order: { col: 'line_no', asc: true } })
    const ids = [...new Set(rows.flatMap((r) => [...r.exp_shipments, ...r.imp_shipments].map((x) => x.id)))]
    return { rows, ships: ids.length ? await listAll<ShipmentRow>({ table: 'exim_shipments', inValues: { id: ids } }) : [] }
  }, [doc, id], { live: ['exim_shipments', 'exim_shipment_items'] })
  const rows = useMemo(() => q.data?.rows ?? [], [q.data])
  const groups = useMemo(() => {
    const m = new Map<string, Group>()
    const ships = new Map((q.data?.ships ?? []).map((s) => [s.id, s]))
    for (const r of rows) for (const x of [...r.exp_shipments, ...r.imp_shipments]) {
      const s = ships.get(x.id); if (!s) continue
      const g = m.get(x.id) ?? { id: x.id, dir: s.direction, row: s, lines: [] }
      g.lines.push({ n: r.line_no, text: `${r.line_no} (${fmtQty(x.qty)} ${r.uom})` }); m.set(x.id, g)
    }
    return [...m.values()].sort((a, b) => (a.dir === b.dir ? a.lines[0].n - b.lines[0].n || String(a.row.ship_date ?? '').localeCompare(String(b.row.ship_date ?? '')) : a.dir === 'export' ? -1 : 1))
  }, [rows, q.data])
  const none = rows.filter((r) => !r.exp_shipments.length && !r.imp_shipments.length).map((r) => r.line_no)
  const idr = (n: number) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
  return (
    <Card title="Exim (Export / Import)" subtitle="Diisi per item di Dashboard Exim · semua biaya manual dalam IDR, dibagi ke item sesuai nilai barang · tidak dicetak."
      actions={canEdit && <Button size="sm" v="secondary" icon={Plus} onClick={() => nav(`/purchasing/exim/new?doc=${doc}&id=${id}`)}>Isi data Exim</Button>}>
      {q.loading && !q.data ? <p className="text-[13px] text-ink-500">Memuat…</p> : !groups.length ? <p className="text-[13px] text-ink-500">Belum ada data Exim untuk item dokumen ini.</p> : (
        <div className="space-y-4">
          {groups.map((g) => {
            const r = g.row; const exp = g.dir === 'export'
            return (
              <div key={g.id} className="rounded-lg border border-ink-100 p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge tone={exp ? 'blue' : 'green'}>{exp ? <PlaneTakeoff size={12} className="mr-1 inline" /> : <PlaneLanding size={12} className="mr-1 inline" />}{exp ? 'EXPORT' : 'IMPORT'}</Badge>
                  <span className="text-[13px] text-ink-600">Line {g.lines.map((x) => x.text).join(', ')}</span>
                  <Link to={`/purchasing/exim/${g.id}`} className="ml-auto inline-flex items-center gap-1 text-[13px] text-brand-600 hover:underline"><Eye size={13} />Lihat</Link>
                </div>
                <KVGrid>
                  <KV k="Shipper" v={r.shipper || '-'} />
                  <KV k="No. AWB" v={r.awb || '-'} mono />
                  <KV k={exp ? 'Date Shipment' : 'Ship Date'} v={fmtDate(r.ship_date || null)} />
                  <KV k="Freight Cost" v={idr(r.freight_cost)} />
                  {!exp && <>
                    <KV k="No PIB" v={r.pib_no ? `${r.pib_no}${r.pib_date ? ` (${fmtDate(r.pib_date)})` : ''}` : '-'} mono />
                    <KV k="PIB / CN" v={r.pib_cn || '-'} mono />
                    <KV k="BM + PPN + PPH" v={idr(Number(r.bm) + Number(r.ppn) + Number(r.pph))} />
                    <KV k="Duty Tax" v={idr(r.duty_tax)} />
                    <KV k="Biaya PH & Storage" v={idr(r.ph_storage_cost)} />
                  </>}
                </KVGrid>
              </div>
            )
          })}
          <p className="text-[12px] text-ink-500">Biaya di atas adalah nilai satu isian (bisa mencakup item PO/RO lain); porsi dokumen ini ada di kartu Total biaya.{none.length ? ` Line tanpa data Exim: ${none.join(', ')}.` : ''}</p>
        </div>
      )}
    </Card>
  )
}
