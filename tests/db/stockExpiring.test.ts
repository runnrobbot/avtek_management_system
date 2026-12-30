import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { TestDb } from './harness'
import { plusMonth } from '../../src/lib/format'
import { stockReportFile, stockReportSheets } from '../../src/lib/stockReport'
import { readXlsxBook } from '../../src/lib/xlsx'
import type { Row } from '../../src/lib/reports'

it('0145: effectivity, lokasi, dan barang yang akan kedaluwarsa dalam satu bulan', async () => {
  const t = await TestDb.create(); const mm = await t.user('maintenance_manager'); const store = await t.user('store')
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category, effectivity) values ('E-1', 'Sealant', 'EA', 'CHEMICAL', 'B737') returning id`)).id
  const day = async (x: string) => (await t.sql<{ d: string }>(`select (current_date + interval '${x}')::date::text d`))[0].d
  const [now, edge, over, past] = [await day('0 day'), await day('1 month'), await day('1 month 1 day'), await day('-1 day')]
  const line = (qty: number, expiry_date: string | null, store_location: string, rack: string) => ({ part_number_id: pn, qty, expiry_date, store_location, rack })
  await t.rpc(store, 'stock_opening_create', [{ reference: 'SO' }, [line(1, now, 'BIZHUB', 'A1'), line(2, edge, 'BIZHUB', 'A1'), line(4, over, 'HANGAR', ''), line(8, null, '', '')]])
  await t.rpc(store, 'stock_opening_create', [{ reference: 'SO2' }, [line(16, edge, 'KOSONG', 'Z')]])
  await t.sql(`update public.stock_lots set expiry_date = $1 where qty = 8`, [past]); await t.sql(`update public.stock_lots set status = 'Hold' where qty = 16`)
  const row = () => t.one<Row>(store, 'select *, next_expiry::text as next_expiry from public.v_stock_summary where part_number_id = $1', [pn])
  expect(await row()).toMatchObject({ effectivity: 'B737', locations: 'BIZHUB / A1\nHANGAR\nKOSONG / Z', next_expiry: now })
  const r = await row(); expect([r.qty_expiring, r.qty_expired, r.qty_hold, r.qty_onhand].map(Number)).toEqual([3, 8, 16, 7])
  await t.sql('update public.stock_lots set qty = 0 where qty = 16'); expect((await row()).locations).toBe('BIZHUB / A1\nHANGAR')
  expect(plusMonth(now)).toBe(edge); expect(['2026-01-31', '2028-01-31', '2026-12-30'].map(plusMonth)).toEqual(['2026-02-28', '2028-02-29', '2027-01-30'])

  // laporan Store
  const lots = await t.as<Row>(store, `select l.*, l.expiry_date::text as expiry_date, jsonb_build_object('pn', p.pn, 'description', p.description) as p from public.stock_lots l join public.part_numbers p on p.id = l.part_number_id`)
  const sheets = stockReportSheets([await row()], lots, now, edge); expect(sheets.map((s) => s.rows.length)).toEqual([1, 2, 4])
  const ctx = { period: { from: '', to: '' }, now: 'x', by: 'Store', logo: new Uint8Array(readFileSync('src/assets/avtek-logo.png')) }
  const book = await readXlsxBook(stockReportFile(sheets, 'xlsx', ctx)); expect(book.map((b) => b.name)).toEqual(['Ringkasan', 'Inventory Stock', 'Akan kedaluwarsa', 'Lot stok'])
  const flat = JSON.stringify(book); for (const s of ['Laporan Inventory Stock', 'Effectivity', 'B737', 'HANGAR', 'E-1']) expect(flat).toContain(s)
  expect(flat).not.toMatch(/IDR|harga/i); expect(stockReportFile(sheets, 'csv', ctx).length).toBeGreaterThan(200)
}, 60000)
