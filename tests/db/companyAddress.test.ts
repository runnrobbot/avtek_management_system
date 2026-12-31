import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0150: data perusahaan RQ/SQ dari Company Address; hanya MM yang mengubah; Draft ikut, yang terkirim tetap', async () => {
  const t = await TestDb.create()
  const [mm, sales, store] = await Promise.all((['maintenance_manager', 'sales', 'store'] as const).map((r) => t.user(r)))
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const save = (extra = {}, id: string | null = null) => t.rpc<string>(sales, 'quotation_save', [id, { type: 'RQ', customer_id: cust, prepared_by_name: 'S', ...extra }, [{ pn: '', description: 'JASA', qty: 1 }]])
  const iss = async (id: string) => (await t.one<{ i: { name: string; address: string } }>(sales, 'select issuer i from public.quotations where id = $1', [id])).i
  // isian dari form diabaikan
  const sent = await save({ issuer: { name: 'PT PALSU', address: 'X' } }); const draft = await save()
  expect(await iss(sent)).toMatchObject({ name: 'PT. Avtek Transutama', address: 'Jl. Kemukus No. 32 Blok A-18 Jakarta 11110' })
  await t.rpc(sales, 'quotation_transition', [sent, 'Submitted', '', null, ''])
  const v = { name: 'PT. Avtek Baru', address: ' Jl. Baru  1 ', phone: '021', email: 'a@b.c' }
  for (const u of [sales, store]) await expect(t.rpc(u, 'company_profile_update', [v])).rejects.toThrow(/Akses ditolak/)
  await expect(t.as(sales, `update public.company_profile set name = 'X'`)).rejects.toThrow(/permission denied/)
  await expect(t.rpc(mm, 'company_profile_update', [{ ...v, name: ' ' }])).rejects.toThrow(/Company Name wajib/)
  await t.rpc(mm, 'company_profile_update', [v]); await t.rpc(mm, 'company_profile_update', [v])
  expect(await iss(draft)).toEqual({ name: 'PT. Avtek Baru', address: 'Jl. Baru 1', phone: '021', email: 'a@b.c' })
  expect(await iss(sent)).toMatchObject({ name: 'PT. Avtek Transutama' }); expect(await iss(await save())).toMatchObject({ name: 'PT. Avtek Baru' })
  expect(await t.as(sales, 'select name from public.company_profile')).toEqual([{ name: 'PT. Avtek Baru' }])
  // tercatat sekali di audit, terlihat MM saja
  expect(await t.as(mm, `select action from public.audit_log where doc_type = 'company'`)).toHaveLength(1)
  expect(await t.as(sales, `select action from public.audit_log where doc_type = 'company'`)).toHaveLength(0)
})
