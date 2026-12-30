import { expect, it } from 'vitest'
import { TestDb } from './harness'

it('0138: MT Unapproved langsung dapat diedit pembuatnya; perubahan qty dan MOQ tercatat di Remarks', async () => {
  const t = await TestDb.create()
  const [mm, store, prod, pur, eng] = [await t.user('maintenance_manager'), await t.user('store'), await t.user('production'), await t.user('purchasing'), await t.user('engineering')]
  const pn = async (n: string) => (await t.one<{ id: string }>(eng, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Seal', 'Each', 'CONSUMABLE') returning id`, [n])).id
  const [a, b] = [await pn('UE-1'), await pn('UE-2')]
  const mt = await t.rpc<string>(prod, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: a, qty: 3, remarks: 'Untuk brake' }, { part_number_id: b, qty: 2, remarks: 'Cadangan' }]])
  const items = () => t.as<{ id: string; pn: string; q: number; r: string }>(prod, 'select id, pn, qty_request::float q, remarks r from public.mt_items where mt_id = $1 order by line_no', [mt])
  const rem = async () => (await items()).map((i) => i.r)
  const [i1, i2] = await items()
  const edit = async (who: string, qty: number, r?: string) => { const now = await items(); await t.rpc(who, 'mt_update', [mt, {}, [{ id: i1.id, qty, remarks: r ?? now[0].r }, { id: i2.id, qty: 2, remarks: now[1].r }]]) }

  await t.rpc(store, 'mt_stock_check', [mt, []]); await t.rpc(mm, 'mt_decide', [mt, 'Approved', ''])
  await expect(edit(prod, 5)).rejects.toThrow(/Ajukan edit/)
  await t.rpc(mm, 'mt_unapprove', [mt, 'MOQ vendor'])
  await expect(edit(store, 5)).rejects.toThrow(/bukan untuk Anda/)
  await expect(edit(pur, 5)).rejects.toThrow(/bukan untuk Anda/)

  await edit(prod, 3); expect(await rem()).toEqual(['Untuk brake', 'Cadangan'])                                    // tanpa perubahan qty: tidak ada catatan
  await edit(prod, 5); expect(await rem()).toEqual(['Untuk brake; MOQ: qty 3 → 5 Each', 'Cadangan'])
  await edit(prod, 10); expect(await rem()).toEqual(['Untuk brake; MOQ: qty 3 → 10 Each', 'Cadangan'])              // diganti, tidak menumpuk
  await edit(mm, 3); expect(await rem()).toEqual(['Untuk brake', 'Cadangan'])                                       // kembali ke qty awal
  await edit(prod, 4, ''); expect((await rem())[0]).toBe('MOQ: qty 3 → 4 Each')
  await edit(prod, 3, 'Untuk brake')

  // approve kembali mengunci; pengajuan MOQ Purchasing tercatat saat disetujui MM
  await t.rpc(mm, 'mt_decide', [mt, 'Approved', '']); await expect(edit(prod, 5)).rejects.toThrow(/Ajukan edit/)
  const moq = async (q: number, reason: string, d: string) => { const c = await t.rpc<string>(pur, 'mt_item_change_request', [i1.id, { po_qty: q, reason }]); await t.rpc(mm, 'mt_item_change_decide', [c, d, d === 'Rejected' ? 'tidak' : '']) }
  await moq(10, 'MOQ vendor', 'Rejected'); expect((await rem())[0]).toBe('Untuk brake')
  await moq(10, 'MOQ vendor\n10 EA', 'Approved'); expect((await rem())[0]).toBe('Untuk brake; MOQ: qty pembelian 10 Each (kebutuhan 3) - MOQ vendor 10 EA')
  await moq(12, 'MOQ naik', 'Approved'); expect(await rem()).toEqual(['Untuk brake; MOQ: qty pembelian 12 Each (kebutuhan 3) - MOQ naik', 'Cadangan'])

  // pembuat dapat membatalkan MT Unapproved
  await t.rpc(mm, 'mt_unapprove', [mt, 'cek']); await t.rpc(prod, 'mt_cancel', [mt, 'tidak jadi'])

  // MT jenis RO: dapat diedit, tanpa catatan MOQ
  const ro = await t.rpc<string>(prod, 'mt_create', [{ requirement: 'RO', mt_kind: 'RO', source: 'PRODUCTION', unit_code: 'RO' }, [{ part_number_id: a, qty: 1, remarks: 'Servis' }]])
  await t.rpc(mm, 'mt_decide', [ro, 'Approved', '']); await t.rpc(mm, 'mt_unapprove', [ro, 'cek'])
  const r = await t.one<{ id: string }>(prod, 'select id from public.mt_items where mt_id = $1', [ro])
  await t.rpc(prod, 'mt_update', [ro, {}, [{ id: r.id, qty: 2, remarks: 'Servis' }]])
  expect(await t.one(prod, 'select qty_request::float q, remarks r from public.mt_items where id = $1', [r.id])).toEqual({ q: 2, r: 'Servis' })
}, 60000)
