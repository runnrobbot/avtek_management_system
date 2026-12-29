import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0135: dokumen pengajuan PN ikut ke Master PN saat didaftarkan', async () => {
  const t = await TestDb.create()
  const [store, eng, purch] = [await t.user('store'), await t.user('engineering'), await t.user('purchasing')]
  const ins = `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ($1, $2, $3, $4, 10)`
  const add = (u: string, req: string, f: string) => t.as(u, ins, ['pn_request', req, `pn_request/${req}/${f}`, f])
  const master = async (pn: string) => (await t.as<{ file_name: string; storage_path: string }>(eng, `select file_name, storage_path from public.attachments where doc_type = 'part_number' and doc_id = $1 order by file_name`, [pn]))
  const request = (pn: string) => t.rpc<string>(store, 'pn_request_create', [{ pn, description: 'Seal' }])
  const newPn = async (pn: string) => (await t.one<{ id: string }>(eng, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Seal', 'EA', 'CONSUMABLE') returning id`, [pn])).id

  const a = await request('NEW-1')
  await add(store, a, 'ipc.pdf'); await add(store, a, 'photo.png')
  const pnA = await newPn('NEW-1')
  expect(await master(pnA)).toEqual([])
  await t.rpc(eng, 'pn_request_resolve', [a, 'register', pnA, ''])
  expect(await master(pnA)).toEqual([{ file_name: 'ipc.pdf', storage_path: `pn_request/${a}/ipc.pdf` }, { file_name: 'photo.png', storage_path: `pn_request/${a}/photo.png` }])
  await add(store, a, 'susulan.pdf')   // unggahan yang selesai setelah PN didaftarkan
  expect((await master(pnA)).map((x) => x.file_name)).toEqual(['ipc.pdf', 'photo.png', 'susulan.pdf'])
  expect((await t.as(purch, `select 1 from public.attachments where doc_type = 'pn_request'`)).length).toBe(3)

  const b = await request('NEW-2'); await add(store, b, 'x.pdf')
  await t.rpc(eng, 'pn_request_resolve', [b, 'reject', null, 'PN salah'])
  expect((await master(pnA)).length).toBe(3)

  // Master PN tetap hanya dapat dilampiri Engineering; path file harus sesuai dokumennya
  await expect(t.as(store, ins, ['part_number', pnA, `part_number/${pnA}/y.pdf`, 'y.pdf'])).rejects.toThrow(/row-level security/)
  await expect(t.as(store, ins, ['pn_request', a, 'po/x/y.pdf', 'y.pdf'])).rejects.toThrow(/check constraint/)
})
