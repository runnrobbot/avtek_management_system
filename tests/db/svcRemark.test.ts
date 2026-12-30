import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { TestDb } from './harness'

const FILE = '20260101013300_svc_remark.sql'

it('0133: catatan otomatis SVC tanpa verifikasi release, catatan PPIC tetap', async () => {
  const t = await TestDb.create(FILE)
  const [mm, store, ppic, eng] = [await t.user('maintenance_manager'), await t.user('store'), await t.user('ppic_workshop'), await t.user('engineering')]
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Pump', 'EA', 'ROTABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const comp = async (sn: string) => {
    const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: 'RQ-1', customer_id: cust }, [{ part_number_id: pn, sn, qty: 1, decision: 'Accepted' }]])
    const c = (await t.one<{ id: string }>(store, 'select id from public.us_components where rn_id = $1', [rn])).id
    await t.rpc(ppic, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: c, rn_id: rn }])
    return c
  }
  const [a, b, c] = [await comp('S-1'), await comp('S-2'), await comp('S-3')]
  const row = async (id: string) => (await t.sql<{ stage_note: string; status: string; svc: string }>('select stage_note, status, svc from public.us_components where id = $1', [id]))[0]
  await t.rpc(eng, 'us_set_svc', [a, 'SVC', '', null])
  await t.rpc(eng, 'us_set_svc', [b, 'SVC', '', null])
  await t.sql(`update public.us_components set stage_note = 'Menunggu label' where id = $1`, [b])
  expect((await row(a)).stage_note).toBe('SVC — menunggu verifikasi dokumen release')

  const sql = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')
  const run = () => t.db.exec(process.env.DB_NONSUPER ? `set role supa_owner;\n${sql}\nreset role;` : sql)
  await run(); await run()

  expect(await row(a)).toEqual({ stage_note: 'SVC — pekerjaan selesai', status: 'Completed', svc: 'SVC' })
  expect((await row(b)).stage_note).toBe('Menunggu label')
  await t.rpc(eng, 'us_set_svc', [c, 'SVC', '', null])
  expect(await row(c)).toEqual({ stage_note: 'SVC — pekerjaan selesai', status: 'Completed', svc: 'SVC' })
  await t.rpc(eng, 'us_set_svc', [c, 'RAI', 'Retak', null])
  expect((await row(c)).stage_note).toBe('RAI — menunggu keputusan tindak lanjut')
})
