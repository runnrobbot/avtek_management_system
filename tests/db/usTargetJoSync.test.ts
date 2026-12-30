import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { TestDb } from './harness'

const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
const FILE = '20260101013000_us_target_svc_jo_sync.sql'

it('0130: Target SVC lewat Update progress; Cap, Manual, Shop komponen mengikuti JO; data lama yang terisi tidak ditimpa', async () => {
  const t = await TestDb.create(FILE)
  const store = await t.user('store'); const mm = await t.user('maintenance_manager'); const ppic = await t.user('ppic_workshop')
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Pump', 'EA', 'ROTABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('NAM AIR', 'Jakarta', 'Civil') returning id`)).id
  const comp = async (sn: string) => {
    const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: 'RQ-1', customer_id: cust }, [{ part_number_id: pn, sn, qty: 1, decision: 'Accepted' }]])
    const c = (await t.one<{ id: string }>(store, 'select id from public.us_components where rn_id = $1', [rn])).id
    return { c, jo: await t.rpc<string>(ppic, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: c, rn_id: rn }]) }
  }
  const get = (c: string) => t.one(mm, 'select capability cap, manual_ref m, shop s, target_svc::text t from public.us_components where id = $1', [c])
  const extra = (jo: string, p: object) => t.rpc(ppic, 'jo_set_extra', [jo, p])
  const a = await comp('S-1'); const b = await comp('S-2')
  await extra(a.jo, { capability: 'Cap Civil', manual_ref: 'CMM 1', shop_name: 'BRAKE' }); await extra(b.jo, { capability: 'No Cap', manual_ref: 'CMM 2', shop_name: 'WHEEL' })
  await t.sql(`update public.us_components set manual_ref = 'CMM LAMA' where id = $1`, [b.c])
  const sql = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')
  const run = () => t.db.exec(process.env.DB_NONSUPER ? `set role supa_owner;\n${sql}\nreset role;` : sql)
  await run()
  expect(await get(a.c)).toEqual({ cap: 'Capable', m: 'CMM 1', s: 'BRAKE', t: null }); expect(await get(b.c)).toEqual({ cap: 'No Cap', m: 'CMM LAMA', s: 'WHEEL', t: null })
  // mengikuti perubahan JO; isian yang tidak diubah di JO tidak ikut tertimpa
  await extra(b.jo, { shop_name: 'AVIONIC' }); expect(await get(b.c)).toMatchObject({ m: 'CMM LAMA', s: 'AVIONIC' })
  await extra(a.jo, { capability: '', manual_ref: 'CMM 9' }); expect(await get(a.c)).toMatchObject({ cap: 'Review', m: 'CMM 9', s: 'BRAKE' })
  // Target SVC: isi, kosongkan, hak akses, komponen terkirim
  await t.rpc(ppic, 'us_set_target_svc', [a.c, '2027-01-15']); expect(await get(a.c)).toMatchObject({ t: '2027-01-15' })
  await t.rpc(ppic, 'us_set_target_svc', [a.c, null]); expect(await get(a.c)).toMatchObject({ t: null })
  expect(await t.sql(`select from_status f, to_status s from public.audit_log where action = 'Target SVC' order by id`)).toEqual([{ f: null, s: '2027-01-15' }, { f: '2027-01-15', s: null }])
  await fails(t.rpc(store, 'us_set_target_svc', [a.c, '2027-01-15']), /tidak berwenang/)
  await t.sql(`update public.us_components set status = 'Delivered' where id = $1`, [a.c]); await fails(t.rpc(ppic, 'us_set_target_svc', [a.c, '2027-01-15']), /sudah dikirim/)
  await run(); expect(await get(b.c)).toMatchObject({ m: 'CMM LAMA', s: 'AVIONIC' })
}, 60000)
