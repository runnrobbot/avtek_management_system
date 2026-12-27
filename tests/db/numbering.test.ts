import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { TestDb } from './harness'

const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }

const FILE = '20260101013200_numbering_sync.sql'

it('0132: counter ADJ dapat dilanjutkan dan seri MT SUP ditolak', async () => {
  const t = await TestDb.create(FILE)
  const [mm, store] = [await t.user('maintenance_manager'), await t.user('store')]
  const y = new Date().getFullYear()
  const add = (code: string) => t.sql(`insert into public.number_series (doc_type, code, label) values ('mt', $1, '')`, [code])
  await add('SUP'); await add('PRP')
  const sql = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')
  const run = () => t.db.exec(process.env.DB_NONSUPER ? `set role supa_owner;\n${sql}\nreset role;` : sql)
  await run(); await run()

  const series = () => t.sql('select code, active from public.number_series order by code')
  expect(await series()).toEqual([{ code: 'PRP', active: true }, { code: 'SUP', active: false }])
  await fails(t.sql(`update public.number_series set active = true where code = 'SUP'`), /SUP tidak dipakai lagi/)
  await t.sql(`delete from public.number_series where code = 'SUP'`)
  await fails(add('sup'), /SUP tidak dipakai lagi/)
  await add('BRK')

  await t.rpc(mm, 'admin_set_counter', [`ADJ:${y}`, 12])
  await fails(t.rpc(mm, 'admin_set_counter', [`ADJ:${y}`, 3]), /mundur/)
  await fails(t.rpc(store, 'admin_set_counter', [`ADJ:${y}`, 20]), /./)

  // Koreksi Stok berikutnya melanjutkan nomor yang ditetapkan
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Seal', 'EA', 'EXPENDABLE') returning id`)).id
  await t.rpc(store, 'stock_opening_create', [{ reference: 'BA-1', so_date: `${y}-01-02` }, [{ part_number_id: pn, qty: 5, uom: 'EA', condition: 'NEW', status: 'Available' }]])
  const lot = (await t.sql<{ id: string }>('select id from public.stock_lots'))[0].id
  await t.rpc(store, 'stock_adjust_create', [{ reason: 'Hilang', note: 'uji' }, [{ lot_id: lot, qty: 1 }]])
  expect((await t.sql<{ no: string }>('select no from public.stock_adjustments'))[0].no).toMatch(/^ADJ\.0013\//)
})
