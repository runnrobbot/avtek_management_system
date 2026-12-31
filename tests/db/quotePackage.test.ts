import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0147: harga paket RQ / SQ: rincian selalu 0, item pertama bukan rincian, ikut tersimpan di arsip revisi', async () => {
  const t = await TestDb.create()
  const [mm, sales, store] = await Promise.all((['maintenance_manager', 'sales', 'store'] as const).map((r) => t.user(r)))
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('UNIT-1', 'Barang', 'EA', 'ROTABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const it = (unit_price: number, package_detail?: boolean) => ({ part_number_id: pn, qty: 1, unit_price, ...(package_detail === undefined ? {} : { package_detail }) })
  for (const type of ['RQ', 'SQ']) {
    const h = { type, customer_id: cust, subject: 'X', prepared_by_name: 'S', issuer: { name: 'PT' } }
    const save = (id: string | null, items: object[], u = sales) => t.rpc<string>(u, 'quotation_save', [id, h, items])
    const rows = async (id: string) => (await t.as<{ d: boolean; p: string }>(sales, 'select package_detail d, unit_price::text p from public.quotation_items where quotation_id = $1 order by line_no', [id])).map((r) => [r.d, Number(r.p)])
    await expect(save(null, [it(1, true), it(2)])).rejects.toThrow(/Item pertama/)
    await expect(save(null, [it(1)], store)).rejects.toThrow(/Akses ditolak/)
    const id = await save(null, [it(5000), it(99, true), it(70)])
    expect(await rows(id)).toEqual([[false, 5000], [true, 0], [false, 70]])
    await save(id, [it(5000), it(99, true), it(70, true)])
    expect(await rows(id)).toEqual([[false, 5000], [true, 0], [true, 0]])
    // versi aplikasi lama (tanpa package_detail) tetap berjalan
    await save(id, [it(5000), it(99)]); expect(await rows(id)).toEqual([[false, 5000], [false, 99]])
    await save(id, [it(5000), it(99, true)])
    await t.rpc(sales, 'quotation_transition', [id, 'Submitted', '', null, '']); await t.rpc(sales, 'quotation_transition', [id, 'Draft', 'revisi', null, ''])
    expect((await t.one<{ items: { package_detail: boolean }[] }>(sales, 'select items from public.quotation_revisions where quotation_id = $1', [id])).items.map((x) => x.package_detail)).toEqual([false, true])
  }
})
