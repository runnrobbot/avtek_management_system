import { listAll } from '@/services/db'
import { fmtDate, fmtMoney } from '@/lib/format'
import { loadShipment, type EximDir, type EximShipItem, type ItemShip, type ShipmentRow } from '@/components/EximPanel'

/* Isi tabel Preview data Exim, dipakai halaman (EximPreview) dan PDF-nya (EximDoc):
   susunan kolom form Pak Donny (EXPORT lalu IMPORT); sel satu pengiriman digabung untuk semua itemnya. */
export type EximItem = EximShipItem & { exp_shipments: ItemShip[]; imp_shipments: ItemShip[] }
export type EximCol = { h: string; v: (s: ShipmentRow) => string; money?: boolean }
const idr = (n: number) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
export const EXIM_COLS: Record<EximDir, EximCol[]> = {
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
export const EXIM_DIRS: EximDir[] = ['export', 'import']
export interface EximView { s: ShipmentRow; items: EximItem[]; ships: Map<string, ShipmentRow> }

/** Isian ini + isian arah sebaliknya milik item yang sama (mis. Export dari RO yang sekarang diimpor kembali). */
export async function loadEximView(id: string): Promise<EximView> {
  const { s, items } = await loadShipment<EximItem>(id)
  const ids = [...new Set(items.flatMap((r) => (s.direction === 'import' ? r.exp_shipments : r.imp_shipments).map((x) => x.id)))]
  const others = ids.length ? await listAll<ShipmentRow>({ table: 'exim_shipments', inValues: { id: ids } }) : []
  return { s, items, ships: new Map([s, ...others].map((x) => [x.id, x])) }
}

/** rowSpan baris ke-i untuk baris berurutan dengan kunci sama; 0 = sudah tercakup sel di atasnya. */
export function spanOf(keys: string[], i: number) {
  if (i > 0 && keys[i - 1] === keys[i]) return 0
  let n = 1; while (keys[i + n] === keys[i] && i + n < keys.length) n++
  return n
}

/** Isian Exim per arah untuk satu item: arah yang dibuka = isian itu saja; arah sebaliknya = semua isian milik item. */
export const shipsOf = ({ s, ships }: EximView, r: EximItem, d: EximDir): ShipmentRow[] =>
  (d === s.direction ? [s.id] : (d === 'export' ? r.exp_shipments : r.imp_shipments).map((x) => x.id)).flatMap((x) => ships.get(x) ?? [])
export const shipKeys = (v: EximView, d: EximDir, items = v.items) => items.map((r) => shipsOf(v, r, d).map((x) => x.id).join())
