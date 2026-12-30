import { expect, it } from 'vitest'
import { TestDb } from './harness'

interface Track { quote: { no: string }; items: { pn: string; qty: number; received: number }[]; components: { sn: string; jo_no: string | null; rn_no: string; do_no: string | null }[]; docs: { kind: string; no: string; status: string }[] }

it('0144: dokumen terkait RQ / SQ, pilihan nomor di RN, No. SQ tidak wajib, dan Jalur RN PO', async () => {
  const t = await TestDb.create()
  const [mm, store, sales, ppic, prod, buyer, eng] = await Promise.all((['maintenance_manager', 'store', 'sales', 'ppic_workshop', 'production', 'purchasing', 'engineering'] as const).map((r) => t.user(r)))
  const pn = async (p: string) => (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Barang', 'EA', 'ROTABLE') returning id`, [p])).id
  const [unit, part] = [await pn('UNIT-1'), await pn('PART-1')]
  const cust = async (n: string) => (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ($1, 'Jakarta', 'Civil') returning id`, [n])).id
  const [a, b] = [await cust('CUSTOMER A'), await cust('CUSTOMER B')]
  const quote = async (type: string, c: string, p: string) => {
    const id = await t.rpc<string>(sales, 'quotation_save', [null, { type, customer_id: c, subject: 'X', prepared_by_name: 'S', issuer: { name: 'PT' } }, [{ part_number_id: p, qty: 2, unit_price: 987654 }]])
    return { id, no: (await t.one<{ no: string }>(sales, 'select no from public.quotations where id = $1', [id])).no }
  }
  const rq = await quote('RQ', a, unit); const rq2 = await quote('RQ', b, unit); const sq = await quote('SQ', a, part)
  const track = (id: string, u = sales) => t.rpc<Track>(u, 'quote_tracking', [id])

  // pilihan nomor untuk Store: hanya jenisnya, customer yang sama lebih dulu, tanpa yang dibatalkan, tanpa harga
  const opts = (type: string, q = '', c: string | null = null) => t.rpc<{ no: string }[]>(store, 'quote_options', [type, q, c])
  expect((await opts('RQ', '', a)).map((x) => x.no)).toEqual([rq.no, rq2.no]); expect((await opts('RQ', '', b)).map((x) => x.no)).toEqual([rq2.no, rq.no])
  expect((await opts('SQ')).map((x) => x.no)).toEqual([sq.no]); expect((await opts('RQ', 'customer b')).map((x) => x.no)).toEqual([rq2.no])
  await expect(t.rpc(prod, 'quote_options', ['RQ', '', null])).rejects.toThrow(/tidak berwenang/)
  // belum dipakai
  expect(await track(rq.id)).toMatchObject({ items: [{ pn: 'UNIT-1', qty: 2, received: 0 }], components: [], docs: [] })
  for (const u of [prod, buyer, eng]) await expect(track(rq.id, u)).rejects.toThrow(/Akses ditolak/)

  // RQ → RN US → JO → MT → PO → RN PO
  const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: ` ${rq.no.toLowerCase()} R1`, customer_id: a, shop_line: 'Hangar' }, [{ part_number_id: unit, sn: 'S-1', qty: 1, decision: 'Accepted' }]])
  await t.rpc(store, 'rn_create_inspected', [{ source: 'US', quote_ref: rq2.no, customer_id: b }, [{ part_number_id: unit, sn: 'S-9', qty: 1, decision: 'Accepted' }]])
  const us = (await t.one<{ id: string }>(store, 'select id from public.us_components where rn_id = $1', [rn])).id
  expect(await track(rq.id)).toMatchObject({ items: [{ received: 1 }], components: [{ sn: 'S-1', jo_no: null }] })
  const jo = await t.rpc<string>(ppic, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: us, rn_id: rn }])
  const mtPo = async (p: object) => {
    const mt = await t.rpc<string>(p && 'jo_id' in p ? prod : store, 'mt_create', [p, [{ part_number_id: part, qty: 2 }]])
    const mi = (await t.sql<{ id: string }>('select id from public.mt_items where mt_id = $1', [mt]))[0].id
    await t.rpc(store, 'mt_stock_check', [mt, [{ item_id: mi, qty_available: 0 }]]); await t.rpc(mm, 'mt_decide', [mt, 'Approved', ''])
    const po = await t.rpc<string>(buyer, 'po_create', [{ vendor_name: 'VENDOR RAHASIA' }, [{ mt_item_id: mi, qty: 2, unit_price: 1234567 }]])
    return { po, item: (await t.sql<{ id: string }>('select id from public.po_items where po_id = $1', [po]))[0].id }
  }
  const x = await mtPo({ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP', jo_id: jo })
  const recv = (o: { po: string; item: string }, p: object = {}, qty = 1) => t.rpc<string>(store, 'rn_create_inspected', [{ source: 'PO', po_id: o.po, ...p }, [{ po_item_id: o.item, qty, decision: 'Accepted' }]])
  const line = async (id: string) => (await t.sql<{ l: string | null; q: string }>('select shop_line l, quote_ref q from public.receiving_notices where id = $1', [id]))[0]
  // No. SQ tidak wajib; Jalur mengikuti MT Production
  expect(await t.rpc(store, 'po_shop_line', [x.po])).toBe('Workshop')
  const r1 = await recv(x); expect(await line(r1)).toEqual({ l: 'Workshop', q: '' }); expect(await line(rn)).toMatchObject({ l: 'Hangar' })
  const one = await track(rq.id)
  expect(one.docs.map((d) => d.kind)).toEqual(['rn', 'rn', 'jo', 'mt', 'po']); expect(one.components).toHaveLength(1); expect(one.components[0].jo_no).toBeTruthy()
  expect(JSON.stringify(one)).not.toMatch(/987654|1234567|VENDOR RAHASIA/)
  expect((await track(rq2.id)).docs.map((d) => d.kind)).toEqual(['rn'])

  // SQ → RN PO; MT Store tanpa petunjuk jalur → pilihan Store
  const y = await mtPo({ requirement: 'Support', mt_kind: 'Support', source: 'FLOATING', unit_code: 'STR' })
  expect(await t.rpc(store, 'po_shop_line', [y.po])).toBeNull()
  const r2 = await recv(y, { quote_ref: sq.no, shop_line: 'Hangar' }); expect(await line(r2)).toEqual({ l: 'Hangar', q: sq.no })
  const two = await track(sq.id, store); expect(two.docs.map((d) => d.kind)).toEqual(['rn', 'mt', 'po']); expect(two.items[0]).toMatchObject({ qty: 2, received: 1 })
  // MT Inspection (HGR) → Hangar
  const z = await mtPo({ requirement: 'Inspection', mt_kind: 'Inspection', source: 'RQ' }); expect(await t.rpc(store, 'po_shop_line', [z.po])).toBe('Hangar')

  // koreksi: No. SQ boleh dikosongkan, Jalur dapat diubah hanya pada RN PO
  const fix = (id: string, header: object) => t.rpc(mm, 'doc_correct', ['rn', id, { header }, 'perbaikan'])
  await fix(r2, { quote_ref: '', shop_line: 'Workshop' }); expect(await line(r2)).toEqual({ l: 'Workshop', q: '' })
  expect((await track(sq.id)).docs).toEqual([])
  await expect(fix(r2, { shop_line: 'Lain' })).rejects.toThrow(/Jalur wajib/); await expect(fix(rn, { shop_line: 'Workshop' })).rejects.toThrow(/hanya dapat dikoreksi/)
  await expect(fix(rn, { quote_ref: '' })).rejects.toThrow(/No. RQ wajib/)
  // nomor yang hanya mirip tidak dianggap sama
  const hit = async (ref: string, no: string) => (await t.sql<{ h: boolean }>('select public._quote_hit($1, $2) h', [ref, no]))[0].h
  expect(await Promise.all([hit('RQ.1/12/26; RQ.2/12/26', 'RQ.2/12/26'), hit('RQ.1/12/26 R2', 'RQ.1/12/26'), hit('RQ.1/12/261', 'RQ.1/12/26'), hit('', 'RQ.1')])).toEqual([true, true, false, false])
}, 60000)
