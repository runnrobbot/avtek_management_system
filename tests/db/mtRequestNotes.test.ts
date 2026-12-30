import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0139: catatan PN baru masuk Request Notes; Remarks MT hanya untuk PN Master', async () => {
  const t = await TestDb.create()
  const [prod, store, eng] = [await t.user('production'), await t.user('store'), await t.user('engineering')]
  await t.as(eng, `insert into public.part_numbers (pn, description, uom, category) values ('ADA-1', 'Seal', 'Each', 'CONSUMABLE')`)
  const ada = (await t.one<{ id: string }>(eng, `select id from public.part_numbers where pn = 'ADA-1'`)).id
  const mk = (who: string, source: string, items: unknown[]) => t.rpc<string>(who, 'mt_create', [{ requirement: 'Support', mt_kind: 'Support', source, unit_code: 'BRK' }, items])
  const rem = (mt: string) => t.as(eng, 'select pn, remarks from public.mt_items where mt_id = $1 order by line_no', [mt])
  const note = async () => (await t.one<{ n: string }>(eng, `select request_note n from public.pn_requests where pn = 'BARU-1'`)).n
  const baru = (n: string) => ({ new_pn: { pn: 'BARU-1', description: 'Bearing', note: n }, qty: 1, remarks: '' })

  const a = await mk(prod, 'PRODUCTION', [{ part_number_id: ada, qty: 1, remarks: 'Untuk brake' }, baru('Ref IPC 32-41')])
  expect(await rem(a)).toEqual([{ pn: 'ADA-1', remarks: 'Untuk brake' }, { pn: 'BARU-1', remarks: '' }])
  expect(await note()).toBe('Ref IPC 32-41')

  await mk(store, 'FLOATING', [baru('Butuh cepat')])          // pengajuan masih Open: ditambahkan
  expect(await note()).toMatch(/^Ref IPC 32-41\n.+ \(MT\..+\): Butuh cepat$/)
  const before = await note(); await mk(store, 'FLOATING', [baru('Butuh cepat')]); await mk(store, 'FLOATING', [baru('')]); expect(await note()).toBe(before)

  const c = await mk(prod, 'PRODUCTION', [{ new_pn: { pn: 'ada-1', description: 'x', note: 'Ternyata sudah ada' }, qty: 1, remarks: '' }])
  expect(await rem(c)).toEqual([{ pn: 'ADA-1', remarks: 'Ternyata sudah ada' }])
}, 60000)
