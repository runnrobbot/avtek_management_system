import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0143: seri MT Production dari daftar (PRP, BRK, AVI); sumber Store tetap diketik', async () => {
  const t = await TestDb.create(); const [prod, store] = [await t.user('production'), await t.user('store')]
  expect((await t.sql<{ code: string }>(`select code from public.number_series where doc_type = 'mt' and active order by code`)).map((x) => x.code)).toEqual(['AVI', 'BRK', 'PRP'])
  const mk = (by: string, source: string, unit_code: string) => t.rpc<string>(by, 'mt_create', [{ requirement: 'Support', mt_kind: 'Support', source, unit_code }, [{ new_pn: { pn: 'X-' + unit_code, description: 'X' }, qty: 1 }]])
  await expect(mk(prod, 'PRODUCTION', 'XYZ')).rejects.toThrow(/tidak terdaftar sebagai seri MT aktif/)
  await mk(prod, 'PRODUCTION', 'PRP'); await mk(store, 'FLOATING', 'XYZ')
})
