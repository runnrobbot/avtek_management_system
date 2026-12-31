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

it('0148: PN item RQ boleh kosong (Description wajib), tidak diajukan ke Engineering, dan dapat dikirim ke customer; SQ tetap wajib PN', async () => {
  const t = await TestDb.create()
  const [mm, sales] = await Promise.all((['maintenance_manager', 'sales'] as const).map((r) => t.user(r)))
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const save = (type: string, items: object[]) => t.rpc<string>(sales, 'quotation_save', [null, { type, customer_id: cust, subject: 'X', prepared_by_name: 'S', issuer: { name: 'PT' } }, items])
  await expect(save('RQ', [{ pn: '', description: ' ', qty: 1 }])).rejects.toThrow(/masih kosong/)
  await expect(save('SQ', [{ pn: '', description: 'JASA', qty: 1 }])).rejects.toThrow(/Part Number wajib diisi/)
  const go = (id: string) => t.rpc(sales, 'quotation_transition', [id, 'Submitted', '', null, ''])
  const a = await save('RQ', [{ pn: '  ', description: 'JASA OVERHAUL', qty: 1, unit_price: 500 }, { description: 'JASA 2', qty: 1, package_detail: true }])
  expect(await t.as(sales, 'select pn, description, pn_status, pn_request_id from public.quotation_items where quotation_id = $1 order by line_no', [a]))
    .toEqual([{ pn: '', description: 'JASA OVERHAUL', pn_status: 'OK', pn_request_id: null }, { pn: '', description: 'JASA 2', pn_status: 'OK', pn_request_id: null }])
  expect((await t.sql<{ n: number }>('select count(*)::int n from public.pn_requests'))[0].n).toBe(0)
  await go(a); await t.rpc(sales, 'quotation_transition', [a, 'Approved', '', '2099-01-01', 'WO-1'])
  await t.rpc(sales, 'quote_tracking', [a])
  // SQ (0152): PN diketik bebas juga tidak menunggu Engineering
  await go(await save('SQ', [{ pn: 'BARU-1', description: 'SEAL', qty: 1 }]))
})

it('0149: Notes item RQ/SQ dengan UOM, Qty, Unit Price; daftar teks lama tetap diterima; ikut arsip revisi', async () => {
  const t = await TestDb.create()
  const [mm, sales] = await Promise.all((['maintenance_manager', 'sales'] as const).map((r) => t.user(r)))
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const id = await t.rpc<string>(sales, 'quotation_save', [null, { type: 'RQ', customer_id: cust, prepared_by_name: 'S', issuer: { name: 'PT' } }, [{ pn: '', description: 'JASA', qty: 1 }]])
  const set = (n: unknown) => t.rpc(sales, 'quotation_set_item_notes', [id, n]); const get = () => t.one<{ n: string[]; r: object[] }>(sales, 'select item_notes n, item_note_rows r from public.quotations where id = $1', [id])
  await set([{ text: ' Ongkir ', qty: 2, uom: 'LOT', unit_price: 50 }, { text: '' }, { text: 'Catatan' }])
  const rows = [{ text: 'Ongkir', qty: 2, uom: 'LOT', unit_price: 50 }, { text: 'Catatan', qty: 0, uom: '', unit_price: 0 }]
  expect(await get()).toEqual({ n: ['Ongkir', 'Catatan'], r: rows })
  await expect(set([{ text: 'X', unit_price: 5 }])).rejects.toThrow(/Qty wajib/); await expect(set([{ text: ' ', qty: 1 }])).rejects.toThrow(/teks notes wajib/)
  await expect(set([{ text: 'X', qty: -1 }])).rejects.toThrow(/tidak boleh negatif/)
  await t.rpc(sales, 'quotation_transition', [id, 'Submitted', '', null, '']); await expect(set(['Lain'])).rejects.toThrow(/berstatus Draft/)
  await t.rpc(sales, 'quotation_transition', [id, 'Draft', 'revisi', null, ''])
  expect((await t.one<{ r: object[] }>(sales, `select header -> 'item_note_rows' r from public.quotation_revisions where quotation_id = $1`, [id])).r).toEqual(rows)
  await set(['Teks lama']); expect(await get()).toEqual({ n: ['Teks lama'], r: [{ text: 'Teks lama', qty: 0, uom: '', unit_price: 0 }] })
  await set([]); expect(await get()).toEqual({ n: [], r: [] })
})

it.each(['RQ', 'SQ'])('0151/0152: PN %s diketik bebas: tanpa pengajuan ke Engineering, dapat dikirim; PN yang ada di Master tertaut dengan Description ketikan', async (type) => {
  const t = await TestDb.create()
  const [mm, sales] = await Promise.all((['maintenance_manager', 'sales'] as const).map((r) => t.user(r)))
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('UNIT-1', 'BARANG MASTER', 'EA', 'ROTABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const id = await t.rpc<string>(sales, 'quotation_save', [null, { type, subject: 'X', customer_id: cust, prepared_by_name: 'S' }, [{ pn: ' MANUAL-1 ', description: 'BEBAS', qty: 1 }, { pn: 'unit-1', description: 'KETIKAN', qty: 1 }, { part_number_id: pn, qty: 1 }, { part_number_id: pn, description: 'TERSIMPAN', qty: 1 }]])
  expect(await t.as(sales, 'select pn, description, part_number_id p, pn_status s, pn_request_id r from public.quotation_items where quotation_id = $1 order by line_no', [id]))
    .toEqual([{ pn: 'MANUAL-1', description: 'BEBAS', p: null, s: 'OK', r: null }, { pn: 'UNIT-1', description: 'KETIKAN', p: pn, s: 'OK', r: null }, { pn: 'UNIT-1', description: 'BARANG MASTER', p: pn, s: 'OK', r: null }, { pn: 'UNIT-1', description: 'TERSIMPAN', p: pn, s: 'OK', r: null }])
  expect((await t.sql<{ n: number }>('select count(*)::int n from public.pn_requests'))[0].n).toBe(0)
  await t.rpc(sales, 'quotation_save', [id, { type, subject: 'X', customer_id: cust, prepared_by_name: 'S' }, [{ pn: 'MANUAL-1', description: '', qty: 1 }]])   // Description tidak wajib (0154)
  await t.rpc(sales, 'quotation_transition', [id, 'Submitted', '', null, '']); await t.rpc(sales, 'quotation_transition', [id, 'Approved', '', '2099-01-01', 'WO-1'])
})

it('0154: item per header: batas header tersimpan, juga tanpa judul; aplikasi lama tetap berjalan', async () => {
  const t = await TestDb.create()
  const [mm, sales] = await Promise.all((['maintenance_manager', 'sales'] as const).map((r) => t.user(r)))
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const save = (items: object[]) => t.rpc<string>(sales, 'quotation_save', [null, { type: 'RQ', customer_id: cust, prepared_by_name: 'S' }, items.map((x) => ({ qty: 1, ...x }))])
  const rows = async (id: string) => (await t.as<{ h: boolean; d: boolean; p: number }>(sales, 'select header_start h, package_detail d, unit_price::float8 p from public.quotation_items where quotation_id = $1 order by line_no', [id])).map((r) => [r.h, r.d, r.p])
  expect(await rows(await save([{ pn: 'A', section: 'WHEEL', unit_price: 5, header_start: true }, { pn: 'B', unit_price: 3, header_start: false }, { pn: 'C', unit_price: 9, header_start: true }, { pn: 'D', unit_price: 7, package_detail: true, header_start: false }])))
    .toEqual([[true, false, 5], [false, false, 3], [true, false, 9], [false, true, 0]])
  expect(await rows(await save([{ pn: 'A' }, { pn: 'B' }, { pn: 'C', package_detail: true }]))).toEqual([[true, false, 0], [true, false, 0], [false, true, 0]])
  await save([{ section: 'JASA OVERHAUL', unit_price: 5 }])   // judul saja cukup
  await expect(save([{ pn: 'A' }, { qty: 1 }])).rejects.toThrow(/Baris 2 masih kosong/)
})
