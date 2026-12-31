import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0146: JO.H, material hangar tanpa RN lewat Pick List tanpa mengubah stok, daftar Capability / Shop', async () => {
  const t = await TestDb.create()
  const [mm, hangar, ws, store, prod, sales] = await Promise.all((['maintenance_manager', 'ppic_hangar', 'ppic_workshop', 'store', 'production', 'sales'] as const).map((r) => t.user(r)))
  const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('BOLT-1', 'Bolt', 'EA', 'CONSUMABLE') returning id`)).id
  const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
  const base = { main_work: 'Inspection', customer_id: cust, jo_date: '2026-12-31' }

  // JO.H: tanpa RN, kode lokasi, dan A/C Reg; urutan sendiri. JO-HR tetap dengan aturannya.
  const jo = await t.rpc<string>(hangar, 'jo_create', [{ ...base, jo_type: 'HH', shop: 'Workshop' }])
  const jo2 = await t.rpc<string>(hangar, 'jo_create', [{ ...base, jo_type: 'HH', shop: 'Workshop' }])
  const no = async (id: string) => (await t.one<{ jo_no: string }>(hangar, 'select jo_no from public.job_orders where id = $1', [id])).jo_no
  expect([await no(jo), await no(jo2)]).toEqual(['JO.H0001/31/12/26', 'JO.H0002/31/12/26'])
  await expect(t.rpc(hangar, 'jo_create', [{ ...base, jo_type: 'HS', shop: 'Hangar' }])).rejects.toThrow(/Kode lokasi/)
  await expect(t.rpc(hangar, 'jo_create', [{ ...base, jo_type: 'HS', shop: 'Hangar', location_code: 'CGK', ac_reg: 'PK-ABC' }])).rejects.toThrow(/wajib merujuk RN/)
  await expect(t.rpc(ws, 'jo_create', [{ ...base, jo_type: 'HH', shop: 'Hangar' }])).rejects.toThrow(/Jenis JO Hangar wajib/)   // jalur Workshop sejak 0153
  await t.rpc(mm, 'admin_set_counter', ['JO-H:2026', 40])
  expect(await no(await t.rpc<string>(hangar, 'jo_create', [{ ...base, jo_type: 'HH', shop: 'Workshop' }]))).toBe('JO.H0041/31/12/26')

  // terima langsung → saldo → Pick List
  const recv = (u: string, j = jo, it: object = { part_number_id: pn, qty: 10, batch_lot: 'B1' }) => t.rpc(u, 'hangar_receive', [j, null, [it]])
  for (const u of [store, prod, sales]) await expect(recv(u)).rejects.toThrow(/tidak berwenang/)
  await expect(recv(hangar, jo, { part_number_id: pn, qty: 0 })).rejects.toThrow(/lebih dari 0/)
  await expect(recv(hangar, jo, { qty: 1 })).rejects.toThrow(/Master Part Number/)
  const wjo = await t.rpc<string>(ws, 'jo_create', [{ ...base, jo_type: 'INT', shop: 'Workshop' }])
  await expect(recv(hangar, wjo)).rejects.toThrow(/bukan JO Hangar/)
  const { id: hs } = (await t.sql<{ id: string }>(`insert into public.job_orders (jo_no, customer_id, customer_name, main_work, shop, jo_type, created_by) select 'JO-HR.TEST', customer_id, customer_name, 'x', 'Hangar', 'HS', created_by from public.job_orders where id = '${wjo}' returning id`))[0]
  await expect(recv(ws, hs)).rejects.toThrow(/tidak berwenang/); await recv(hangar, hs); await recv(ws, jo2)   // JO Hangar: PPIC Hangar; JO.H: juga PPIC Workshop
  await recv(hangar)
  const mat = () => t.one<{ id: string; qty: string; taken: string; balance: string }>(hangar, 'select id, qty::float8 qty, taken::float8 taken, balance::float8 balance from public.v_hangar_material where jo_id = $1 order by created_at limit 1', [jo])
  const m = await mat(); expect(m).toMatchObject({ qty: 10, taken: 0, balance: 10 })
  const issue = (qty: number, p: object = { name: 'Budi' }, j = jo) => t.rpc<string>(hangar, 'hangar_issue', [j, p, [{ receipt_id: m.id, qty }]])
  await expect(issue(11)).rejects.toThrow(/melebihi sisa/); await expect(issue(1, {})).rejects.toThrow(/NAME/); await expect(issue(1, { name: 'B' }, jo2)).rejects.toThrow(/tidak ditemukan/)
  const pl = await issue(4)
  expect(await mat()).toMatchObject({ taken: 4, balance: 6 })
  expect((await t.one<{ no: string }>(hangar, 'select no from public.pick_lists where id = $1', [pl])).no).toMatch(/^PL\.0001\//)   // terbaca untuk dicetak
  const pli = (await t.one<{ id: string }>(store, 'select id from public.pick_list_items where pick_list_id = $1', [pl])).id
  expect(await t.sql('select 1 from public.stock_lots')).toHaveLength(0); expect(await t.sql('select 1 from public.stock_ledger')).toHaveLength(0)
  await expect(t.rpc(store, 'pl_return_create', [pl, {}, [{ ref_item_id: pli, qty: 1 }]])).rejects.toThrow(/material hangar/)
  // batal hanya sebelum diambil
  await expect(t.rpc(hangar, 'hangar_receipt_cancel', [m.id, 'salah'])).rejects.toThrow(/sudah diambil/)
  await recv(mm); const b = (await t.one<{ id: string }>(hangar, 'select id from public.v_hangar_material where jo_id = $1 and taken = 0', [jo])).id
  await expect(t.rpc(hangar, 'hangar_receipt_cancel', [b, ' '])).rejects.toThrow(/Alasan/)
  await t.rpc(hangar, 'hangar_receipt_cancel', [b, 'salah input'])
  expect((await t.one<{ balance: number }>(hangar, 'select balance::float8 balance from public.v_hangar_material where id = $1', [b])).balance).toBe(0)

  // MT milik JO hangar: item harus dari JO yang sama
  const mt = await t.rpc<string>(hangar, 'mt_create', [{ source: 'RQ', mt_kind: 'Inspection', requirement: 'Inspection', jo_id: jo }, [{ part_number_id: pn, qty: 3, remarks: 'x' }]])
  const mi = (await t.one<{ id: string }>(hangar, 'select id from public.mt_items where mt_id = $1', [mt])).id
  await recv(hangar, jo, { part_number_id: pn, qty: 3, mt_item_id: mi }); await expect(recv(hangar, jo2, { part_number_id: pn, qty: 3, mt_item_id: mi })).rejects.toThrow(/tidak sesuai/)
  await t.sql(`update public.job_orders set status = 'Closed' where id = $1`, [jo]); await expect(recv(hangar)).rejects.toThrow(/sudah ditutup/)

  // daftar pilihan
  const opts = async (k: string) => (await t.as<{ label: string }>(hangar, 'select label from public.jo_options where kind = $1 order by created_at, id', [k])).map((x) => x.label)
  expect((await opts('capability')).sort()).toEqual(['Cap Civil', 'Cap Military', 'No Cap']); expect(await opts('shop')).toHaveLength(6)
  for (const u of [hangar, store, prod]) await expect(t.rpc(u, 'jo_option_add', ['shop', 'STRUCTURE'])).rejects.toThrow(/tidak berwenang/)
  await t.rpc(ws, 'jo_option_add', ['shop', 'STRUCTURE']); await t.rpc(mm, 'jo_option_add', ['capability', 'Cap EASA'])
  await expect(t.rpc(ws, 'jo_option_add', ['shop', ' structure '])).rejects.toThrow(/sudah ada/)
  await t.rpc(ws, 'jo_set_extra', [jo2, { capability: 'Cap EASA', shop_name: 'STRUCTURE' }])
  const sid = (await t.one<{ id: string }>(ws, `select id from public.jo_options where label = 'STRUCTURE'`)).id
  await expect(t.rpc(hangar, 'jo_option_remove', [sid])).rejects.toThrow(/tidak berwenang/)
  await t.rpc(ws, 'jo_option_remove', [sid]); expect(await opts('shop')).not.toContain('STRUCTURE')
  expect(await t.one(ws, 'select capability, shop_name from public.job_orders where id = $1', [jo2])).toEqual({ capability: 'Cap EASA', shop_name: 'STRUCTURE' })   // JO lama tidak berubah
}, 120000)
