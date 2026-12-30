import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0134: RN US Hold / Reject tanpa catatan inspeksi; RN PO tetap wajib', async () => {
  const t = await TestDb.create()
  const [mm, store] = [await t.user('maintenance_manager'), await t.user('store')]
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Pump', 'EA', 'ROTABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: 'RQ-1', customer_id: cust }, [
    { part_number_id: pn, sn: 'S-1', qty: 1, decision: 'Hold' }, { part_number_id: pn, sn: 'S-2', qty: 1, decision: 'Rejected' }, { part_number_id: pn, sn: 'S-3', qty: 1, decision: 'Hold', inspection_note: 'Tanpa dokumen' }]])
  const notes = async () => (await t.sql<{ stage_note: string }>('select stage_note from public.us_components where rn_id = $1 order by sn', [rn])).map((x) => x.stage_note)
  expect(await notes()).toEqual(['Hold inspeksi penerimaan', 'Ditolak inspeksi penerimaan', 'Hold inspeksi penerimaan: Tanpa dokumen'])
  const it1 = (await t.sql<{ id: string }>(`select id from public.rn_items where rn_id = $1 and sn = 'S-1'`, [rn]))[0]
  await t.rpc(store, 'rn_inspect', [it1.id, 'Rejected', '', '', ''])
  expect((await notes())[0]).toBe('Ditolak inspeksi penerimaan')
  await expect(t.rpc(store, 'rn_create_inspected', [{ source: 'PO' }, [{ qty: 1, decision: 'Hold' }]])).rejects.not.toThrow(/catatan wajib/)   // 0140: RN PO / RO juga tanpa catatan
  await expect(t.rpc(store, 'rn_create_inspected', [{ source: 'PO', quote_ref: ' ' }, [{ qty: 1, decision: 'Accepted' }]])).rejects.not.toThrow(/No. SQ wajib/)   // 0144: No. SQ tidak wajib
})
