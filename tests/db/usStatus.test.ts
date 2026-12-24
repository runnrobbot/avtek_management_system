import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { TestDb } from './harness'

const FILE = '20260101012700_us_status_final_mh_plan.sql'

it('0127: status lama dipindahkan; status asal tersimpan di audit trail dan remarks yang kosong', async () => {
  const t = await TestDb.create(FILE); const store = await t.user('store')
  await t.sql(`set session_replication_role = replica`)   // RN dan JO dilewati: yang diuji hanya pemindahan status
  const add = (sn: string, status: string, note: string, jo: boolean) => t.sql(`insert into public.us_components (rn_id, rn_item_id, customer_name, civ_mil, description, pn, sn, status, stage_note, jo_id, created_by)
    values (gen_random_uuid(), gen_random_uuid(), 'PT. A', 'Civil', 'BRAKE', 'PN-1', $1, $2, $3, case when $4 then gen_random_uuid() end, $5)`, [sn, status, note, jo, store])
  await add('1', 'Awaiting Parts', '', true); await add('2', 'Awaiting Stage', 'Tunggu O-ring', true); await add('3', 'At Workshop', '', false); await add('4', 'WPT', '', true); await add('5', 'Completed', '', true)
  await t.sql(`set session_replication_role = origin`)
  await t.db.exec(readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8'))
  expect(await t.sql('select sn, status::text, stage_note from public.us_components order by sn')).toEqual([
    { sn: '1', status: 'WIP', stage_note: 'Awaiting Parts' }, { sn: '2', status: 'WIP', stage_note: 'Tunggu O-ring' }, { sn: '3', status: 'At Store', stage_note: '' },
    { sn: '4', status: 'WPT', stage_note: '' }, { sn: '5', status: 'Completed', stage_note: '' }])
  expect(await t.sql(`select from_status f, to_status s from public.audit_log where action = 'Update Status' order by doc_no`)).toEqual([
    { f: 'Awaiting Parts', s: 'WIP' }, { f: 'Awaiting Stage', s: 'WIP' }, { f: 'At Workshop', s: 'At Store' }])
}, 60000)
