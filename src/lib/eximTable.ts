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
/** Satu baris tabel: item pada satu pengiriman arah yang dibuka. ship null = item PO/RO yang sama yang baru punya data arah sebaliknya. */
export interface EximRow { key: string; r: EximItem; ship: ShipmentRow | null; qty: number; /** baris terakhir item ini: tempat menampilkan sisa */ last: boolean }
/** mains = semua isian searah yang memuat PO/RO dari isian yang dibuka, digabung dalam satu tabel. */
export interface EximView { s: ShipmentRow; dir: EximDir; mains: ShipmentRow[]; rows: EximRow[]; ships: Map<string, ShipmentRow> }

const shipsIn = (r: EximItem, d: EximDir) => (d === 'export' ? r.exp_shipments : r.imp_shipments)
const byLine = (a: EximItem, b: EximItem) => a.doc_no.localeCompare(b.doc_no) || a.line_no - b.line_no
async function batched<T>(table: string, col: string, ids: string[]): Promise<T[]> {
  return (await Promise.all(Array.from({ length: Math.ceil(ids.length / 80) }, (_, k) => listAll<T>({ table, inValues: { [col]: ids.slice(k * 80, k * 80 + 80) } })))).flat()
}

/** Susunan baris: per pengiriman (supaya sel biayanya satu), pengiriman PO/RO yang sama berurutan menurut tanggal. */
export function eximRows(items: EximItem[], mains: ShipmentRow[], dir: EximDir): { mains: ShipmentRow[]; rows: EximRow[] } {
  const sorted = [...items].sort(byLine)
  const groups = mains.map((ship) => ({ ship, items: sorted.filter((r) => shipsIn(r, dir).some((x) => x.id === ship.id)) })).filter((g) => g.items.length)
    .sort((a, b) => a.items[0].doc_no.localeCompare(b.items[0].doc_no) || (a.ship.ship_date ?? '9').localeCompare(b.ship.ship_date ?? '9') || a.ship.awb.localeCompare(b.ship.awb))
  const rows: EximRow[] = groups.flatMap(({ ship, items: list }) => list.map((r) => ({ key: `${ship.id}:${r.id}`, r, ship, qty: Number(shipsIn(r, dir).find((x) => x.id === ship.id)!.qty), last: false })))
  const seen = new Set(rows.map((x) => x.r.id))
  rows.push(...sorted.filter((r) => !seen.has(r.id)).map((r) => ({ key: r.id, r, ship: null, qty: 0, last: false })))
  const end = new Map(rows.map((x, i) => [x.r.id, i])); rows.forEach((x, i) => { x.last = end.get(x.r.id) === i })
  return { mains: groups.map((g) => g.ship), rows }
}

/** Isian yang dibuka + isian lain untuk PO/RO yang sama, termasuk arah sebaliknya (mis. Export dari RO yang sekarang diimpor kembali). */
export async function loadEximView(id: string): Promise<EximView> {
  const { s, items: own } = await loadShipment<EximItem>(id); const dir = s.direction; const other: EximDir = dir === 'import' ? 'export' : 'import'
  const ofDocs = (await batched<EximItem>('v_exim_items', 'doc_id', [...new Set(own.map((r) => r.doc_id))])).filter((r) => r.exp_shipments.length || r.imp_shipments.length)
  const mainIds = [...new Set([id, ...ofDocs.flatMap((r) => shipsIn(r, dir).map((x) => x.id))])]
  // isian yang sama dapat memuat item PO/RO lain: ikut ditampilkan karena biayanya satu
  const links = await batched<{ po_item_id: string | null; ro_item_id: string | null }>('exim_shipment_items', 'shipment_id', mainIds)
  const have = new Set(ofDocs.map((r) => r.id)); const extra = [...new Set(links.map((x) => (x.po_item_id ?? x.ro_item_id)!))].filter((x) => !have.has(x))
  const items = [...ofDocs, ...(await batched<EximItem>('v_exim_items', 'id', extra))]
  const all = await batched<ShipmentRow>('exim_shipments', 'id', [...new Set([...mainIds, ...items.flatMap((r) => shipsIn(r, other).map((x) => x.id))])])
  const ships = new Map(all.map((x) => [x.id, x]))
  return { s, dir, ships, ...eximRows(items, mainIds.flatMap((x) => ships.get(x) ?? []), dir) }
}

/** rowSpan baris ke-i untuk baris berurutan dengan kunci sama; 0 = sudah tercakup sel di atasnya. */
export function spanOf(keys: string[], i: number) {
  if (i > 0 && keys[i - 1] === keys[i]) return 0
  let n = 1; while (keys[i + n] === keys[i] && i + n < keys.length) n++
  return n
}
/** Isian Exim per arah untuk satu baris: arah yang dibuka = isian baris itu; arah sebaliknya = semua isian milik item. */
export const shipsOf = (v: EximView, x: EximRow, d: EximDir): ShipmentRow[] => (d === v.dir ? (x.ship ? [x.ship] : []) : shipsIn(x.r, d).flatMap((y) => v.ships.get(y.id) ?? []))
export const shipKeys = (v: EximView, d: EximDir, rows = v.rows) => rows.map((x) => shipsOf(v, x, d).map((y) => y.id).join())
/** Isian yang sudah tampil di kelompok baris sebelumnya: biayanya tidak ditulis lagi supaya tidak terbaca dobel. */
export function shownBefore(v: EximView, d: EximDir, i: number): Set<string> {
  const keys = shipKeys(v, d); let start = i; while (start > 0 && keys[start - 1] === keys[i]) start--
  return new Set(keys.slice(0, start).flatMap((k) => k.split(',')))
}
export const COST_ABOVE = 'lihat di atas'
/** Seluruh isian yang tampil di tabel, Export dulu. */
export const allShips = (v: EximView) => [...v.ships.values()].sort((a, b) => a.direction.localeCompare(b.direction) || (a.ship_date ?? '9').localeCompare(b.ship_date ?? '9'))
export const itemCount = (v: EximView) => new Set(v.rows.map((x) => x.r.id)).size
export const docNos = (v: EximView) => [...new Set(v.rows.map((x) => x.r.doc_no))]
export const sumOf = (v: EximView, k: 'freight_cost' | 'bm' | 'ppn' | 'pph' | 'duty_tax' | 'ph_storage_cost') => v.mains.reduce((n, x) => n + (Number(x[k]) || 0), 0)
/** Catatan semua isian; diberi No. AWB bila lebih dari satu isian. */
export const notesOf = (v: EximView) => v.mains.filter((x) => x.note).map((x) => (v.mains.length > 1 ? `${x.awb ? `AWB ${x.awb}: ` : ''}${x.note}` : x.note)).join('\n')
