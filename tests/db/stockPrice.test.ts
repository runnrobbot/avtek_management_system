import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { TestDb } from './harness'

const FILE = '20260101013100_stock_price_private.sql'
type List = { count: number; rows: { id: string; pn: string; base_cost: number | null; base_manual: boolean; base_source: string | null; unit_price: number | null; currency: string; updated_by_name: string | null }[] }

it('0131: harga stok pindah ke tabel privat; hanya Purchasing dan MM yang membaca dan mengisinya', async () => {
  const t = await TestDb.create(FILE)
  const [store, mm, buyer, sales, eng] = [await t.user('store'), await t.user('maintenance_manager'), await t.user('purchasing'), await t.user('sales'), await t.user('engineering')]
  const pn = async (n: string) => (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Seal', 'EA', 'EXPENDABLE') returning id`, [n])).id
  const p1 = await pn('P-1'), p2 = await pn('P-2')
  const open = (id: string) => t.rpc(store, 'stock_opening_create', [{ reference: 'BA-1', so_date: '2026-12-27' }, [{ part_number_id: id, qty: 2, uom: 'EA', condition: 'NEW', status: 'Available' }]])
  await open(p1); await open(p2)
  const lot = async (id: string) => (await t.sql<{ id: string }>('select id from public.stock_lots where part_number_id = $1', [id]))[0].id
  const a = await lot(p1), b = await lot(p2)
  await t.rpc(buyer, 'stock_lot_set_cost', [a, 1500])
  const sql = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')
  const run = () => t.db.exec(process.env.DB_NONSUPER ? `set role supa_owner;\n${sql}\nreset role;` : sql)
  await run()

  // isian lama ikut pindah, dan kolom harga hilang dari baris lot yang dibaca Store
  const list = (u: string, p: object = {}) => t.rpc<List>(u, 'stock_price_list', [p])
  expect((await list(buyer)).rows.map((r) => [r.pn, r.base_cost, r.base_manual])).toEqual([['P-1', 1500, true], ['P-2', null, false]])
  const seen = await t.one(store, 'select * from public.stock_lots where id = $1', [a])
  expect(Object.keys(seen).filter((k) => /cost|price/.test(k))).toEqual([])

  await t.rpc(buyer, 'stock_price_set', [b, { base_cost: 100, unit_price: 12.5, currency: 'USD' }])
  await t.rpc(mm, 'stock_price_set', [a, { unit_price: 2000 }])
  expect(await list(mm, { search: 'p-2' })).toMatchObject({ count: 1, rows: [{ base_cost: 100, unit_price: 12.5, currency: 'USD', updated_by_name: 'purchasing' }] })
  expect((await list(buyer, { search: 'p-1' })).rows[0]).toMatchObject({ base_cost: 1500, unit_price: 2000, currency: 'IDR' })
  expect(await list(buyer, { filter: 'no_price' })).toMatchObject({ count: 0, rows: [] })
  await t.rpc(buyer, 'stock_price_set', [b, { base_cost: null }])
  expect((await list(buyer, { filter: 'no_base' })).rows.map((r) => r.id)).toEqual([b])
  expect(await list(buyer, { filter: 'all', size: 1, page: 2 })).toMatchObject({ count: 2, rows: [{ pn: 'P-2', unit_price: 12.5 }] })
  await expect(t.rpc(buyer, 'stock_price_set', [b, { unit_price: -1 }])).rejects.toThrow(/negatif/)
  await expect(t.rpc(buyer, 'stock_price_set', [b, { currency: 'XXX' }])).rejects.toThrow(/Mata uang/)

  // divisi lain: RPC ditolak, tabel tidak terbaca, catatan audit harga tidak tampil
  for (const u of [store, sales, eng]) {
    await expect(list(u)).rejects.toThrow(/tidak berwenang/)
    await expect(t.rpc(u, 'stock_price_set', [a, { unit_price: 1 }])).rejects.toThrow(/tidak berwenang/)
    await expect(t.rpc(u, 'stock_lot_set_cost', [a, 1])).rejects.toThrow(/tidak berwenang/)
    await expect(t.as(u, 'select * from public.stock_lot_costs($1)', [p1])).rejects.toThrow(/tidak berwenang/)
    expect(await t.as(u, `select 1 from public.audit_log where doc_type = 'stock_cost'`)).toEqual([])
  }
  for (const u of [store, buyer]) await expect(t.as(u, 'select * from public.stock_lot_prices')).rejects.toThrow(/permission denied/)
  expect((await t.as(mm, `select 1 from public.audit_log where doc_type = 'stock_cost'`)).length).toBeGreaterThan(2)

  // harga dasar tetap dipakai RQ/SQ (Sales) seperti sebelumnya; migration aman dijalankan ulang
  expect(Number((await t.as<{ avg_cost: string }>(sales, 'select avg_cost from public.pn_costs($1)', [[p1]]))[0].avg_cost)).toBe(1500)
  await run(); expect((await list(buyer, { search: 'p-1' })).rows[0]).toMatchObject({ base_cost: 1500, unit_price: 2000 })
}, 60000)
