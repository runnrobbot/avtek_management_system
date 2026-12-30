import { expect, it } from 'vitest'
import { TestDb } from './harness'

/* 0141: PIC Sales dan PIC Shop diisi pada JO dan terbaca di monitor produksi; pekerjaan lama tanpa JO = kosong. */
it('PIC Sales / PIC Shop tersimpan lewat jo_set_extra dan tampil di production_monitor', async () => {
  const t = await TestDb.create()
  const [mm, ppic, sales] = [await t.user('maintenance_manager'), await t.user('ppic_workshop'), await t.user('sales')]
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const jo = await t.rpc<string>(ppic, 'jo_create', [{ jo_type: 'INT', customer_id: cust, main_work: 'REPAIR' }])
  const row = () => t.one(ppic, 'select shop_name, pic_sales, pic_shop from public.production_monitor($1)', ['Open'])
  expect(await row()).toEqual({ shop_name: '', pic_sales: '', pic_shop: '' })
  await t.rpc(ppic, 'jo_set_extra', [jo, { shop_name: 'BRAKE', pic_sales: 'ANDI', pic_shop: 'BUDI' }])
  expect(await row()).toEqual({ shop_name: 'BRAKE', pic_sales: 'ANDI', pic_shop: 'BUDI' })
  await t.rpc(ppic, 'jo_set_extra', [jo, { scope: 'X' }])   // kunci yang tidak dikirim tidak berubah
  expect(await row()).toEqual({ shop_name: 'BRAKE', pic_sales: 'ANDI', pic_shop: 'BUDI' })
  await expect(t.rpc(sales, 'production_monitor', ['Open'])).rejects.toThrow(/Akses ditolak/)
  expect(await t.as(ppic, 'select pic_sales, pic_shop from public.v_production_progress')).toEqual([])
})
