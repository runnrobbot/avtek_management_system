import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0136: PPIC Workshop melihat RN dan MT tanpa dapat mengubahnya', async () => {
  const t = await TestDb.create()
  const [mm, store, ws, hgr, eng] = [await t.user('maintenance_manager'), await t.user('store'), await t.user('ppic_workshop'), await t.user('ppic_hangar'), await t.user('engineering')]
  const pn = (await t.one<{ id: string }>(eng, `insert into public.part_numbers (pn, description, uom, category) values ('VO-1', 'Seal', 'EA', 'CONSUMABLE') returning id`)).id
  const hd = { requirement: 'Support', mt_kind: 'Support', source: 'PRODUCTION', unit_code: 'BRK', ecd: '2026-12-31' }
  const items = [{ part_number_id: pn, qty: 1 }]
  const setup = async (q: string, p: unknown[]) => { await t.as(mm, 'select 1'); await t.sql(q, p) }   // t.sql memakai sesi login terakhir
  const denied = /hanya dapat melihat MT|tidak berwenang/

  expect(await t.rpc(ws, 'my_access', [])).toMatchObject({ rn: true, mt: true, jo: true, us: true, stock: false })
  expect(await t.rpc(hgr, 'my_access', [])).toMatchObject({ rn: false, mt: true })

  const mt = await t.rpc<string>(hgr, 'mt_create', [hd, items])          // PPIC Hangar tidak berubah
  expect((await t.as(ws, 'select id from public.material_tickets where id = $1', [mt])).length).toBe(1)
  expect((await t.as(ws, 'select id from public.mt_items where mt_id = $1', [mt])).length).toBe(1)
  await expect(t.rpc(ws, 'mt_create', [hd, items])).rejects.toThrow(denied)

  // MT lama milik PPIC Workshop: tidak dapat diajukan edit, diedit, atau dibatalkan pemohonnya; MM tetap dapat
  await setup('update public.material_tickets set requested_by = $1 where id = $2', [ws, mt])
  await expect(t.rpc(ws, 'mt_edit_request', [mt, 'ubah'])).rejects.toThrow(denied)
  await expect(t.rpc(ws, 'mt_cancel', [mt, 'batal'])).rejects.toThrow(denied)
  await setup('update public.material_tickets set edit_open = true, edit_for = $1 where id = $2', [ws, mt])
  const line = (await t.one<{ id: string }>(mm, 'select id from public.mt_items where mt_id = $1', [mt])).id
  const edit = [mt, { customer: 'X' }, [{ id: line, part_number_id: pn, uom: 'EA', qty: 2 }]]
  await expect(t.rpc(ws, 'mt_update', edit)).rejects.toThrow(denied)
  expect(await t.one(mm, 'select qty_request::float q from public.mt_items where id = $1', [line])).toEqual({ q: 1 })
  await t.rpc(mm, 'mt_update', edit)
  await expect(t.as(ws, `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ('mt', $1, $2, 'a.pdf', 1)`, [mt, `mt/${mt}/a.pdf`])).rejects.toThrow(/row-level security/)

  // RN: terbaca, tidak dapat dibuat / diubah
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: 'RQ-1', customer_id: cust }, [{ part_number_id: pn, sn: 'S1', qty: 1, decision: 'Accepted' }]])
  expect((await t.as(ws, 'select id from public.receiving_notices where id = $1', [rn])).length).toBe(1)
  await expect(t.rpc(ws, 'rn_create', [{ source: 'US' }, []])).rejects.toThrow(/tidak berwenang/)
  await expect(t.rpc(ws, 'doc_correct', ['rn', rn, { header: { your_ref: 'Z' } }, 'x'])).rejects.toThrow(/disetujui Maintenance Manager/)

  // tidak ada fungsi PPIC Workshop lain (JO, progress US) yang ikut mengubah MT dan terhalang penjaga ini
  const fn = await t.sql<{ proname: string }>(`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc ~* 'update public\\.material_tickets' and prosrc ~ '_require\\([^)]*ppic_workshop'`)
  expect(fn.map((x) => x.proname).filter((n) => !n.startsWith('mt_'))).toEqual([])
})
