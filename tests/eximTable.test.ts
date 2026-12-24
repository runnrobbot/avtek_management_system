import { describe, expect, it } from 'vitest'
import type { ShipmentRow } from '@/components/EximPanel'
import { eximRows, shownBefore, shipKeys, sumOf, type EximItem, type EximView } from '@/lib/eximTable'

const ship = (id: string, o: Partial<ShipmentRow> = {}) => ({ id, direction: 'import', awb: id, ship_date: '2026-12-01', freight_cost: 100, bm: 0, ppn: 0, pph: 0, duty_tax: 0, ph_storage_cost: 0, note: '', shipper: '', ...o }) as ShipmentRow
const at = (id: string, qty: number) => ({ id, awb: id, ship_date: null, pib_date: null, qty })
const item = (id: string, doc: string, line: number, imp: [string, number][], exp: [string, number][] = []) =>
  ({ id, doc: 'PO', doc_id: doc, doc_no: doc, line_no: line, imp_shipments: imp.map((x) => at(...x)), exp_shipments: exp.map((x) => at(...x)) }) as unknown as EximItem

describe('tabel gabungan Exim per PO/RO', () => {
  const A = ship('A', { ship_date: '2026-12-10' }), B = ship('B'), E = ship('E', { direction: 'export' })
  const items = [item('i2', 'PO1', 2, [['A', 4]], [['E', 1]]), item('i1', 'PO1', 1, [['A', 5], ['B', 3]], [['E', 1]]), item('i3', 'PO1', 3, [], [['E', 1]])]
  const t = eximRows(items, [A, B], 'import')
  const v = { s: A, dir: 'import', ships: new Map([A, B, E].map((x) => [x.id, x])), ...t } as EximView

  it('satu baris per item per pengiriman, urut tanggal; sel pengiriman selalu berurutan', () => {
    expect(t.rows.map((x) => [x.ship?.id ?? null, x.r.id, x.qty, x.last])).toEqual([['B', 'i1', 3, false], ['A', 'i1', 5, true], ['A', 'i2', 4, true], [null, 'i3', 0, true]])
    expect(shipKeys(v, 'import')).toEqual(['B', 'A', 'A', '']); expect(shipKeys(v, 'export')).toEqual(['E', 'E', 'E', 'E'])
    expect(sumOf(v, 'freight_cost')).toBe(200)
  })
  it('biaya isian arah sebaliknya yang terpisah baris hanya ditulis sekali', () => {
    const w = { ...v, ...eximRows([item('i1', 'PO1', 1, [['A', 1]], [['E', 1]]), item('i2', 'PO1', 2, [['A', 1]]), item('i3', 'PO1', 3, [['A', 1]], [['E', 1]])], [A], 'import') } as EximView
    expect([0, 1, 2].map((i) => shownBefore(w, 'export', i).has('E'))).toEqual([false, true, true])
    expect(shownBefore(w, 'import', 2).has('A')).toBe(false)
  })
})
