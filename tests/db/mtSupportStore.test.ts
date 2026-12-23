import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* 0118: MT Store (floating stock) jenis Support selesai di PO, tanpa Pick List. */
let t: TestDb
const u = {} as Record<Role, string>; const pn: string[] = []
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
interface Mt { mt: string; i: string[] }
const mk = async (qty: number[], src = 'FLOATING'): Promise<Mt> => {
  const mt = await t.rpc<string>(src === 'FLOATING' ? u.store : u.production, 'mt_create', [{ requirement: 'Support', mt_kind: 'Support', source: src, unit_code: 'BRK' }, qty.map((q, k) => ({ part_number_id: pn[k], qty: q }))])
  return { mt, i: (await t.as<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])).map((x) => x.id) }
}
const check = (m: Mt) => t.rpc(u.store, 'mt_stock_check', [m.mt, []])
const ok = (m: Mt) => t.rpc(u.maintenance_manager, 'mt_decide', [m.mt, 'Approved', ''])
const stage = async (m: Mt) => (await t.one<{ stage: string }>(u.store, 'select stage from public.material_tickets where id = $1', [m.mt])).stage
const po = (items: [string, number][]) => t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'V' }, items.map(([mt_item_id, qty]) => ({ mt_item_id, qty }))])
const poItem = async (id: string) => (await t.as<{ id: string }>(u.purchasing, 'select id from public.po_items where po_id = $1 order by line_no', [id]))[0].id
const stock = () => t.one(u.store, 'select qty_available::int av, qty_onhand::int phy, qty_locked_mt::int mt from public.v_stock_summary where part_number_id = $1', [pn[0]])
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['store', 'purchasing', 'production', 'engineering', 'maintenance_manager'] as Role[]) u[r] = await t.user(r)
  for (const p of ['SUP-A', 'SUP-B']) pn.push((await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('${p}', 'Support', 'EA', 'CONSUMABLE') returning id`)).id)
  await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO' }, [{ part_number_id: pn[0], qty: 2 }]])
})

describe('MT Store (floating stock) jenis Support (0118)', () => {
  let a: Mt; let p1 = ''
  it('stock check dan approval MM tetap wajib; Pick List ditolak', async () => {
    a = await mk([5, 4])
    await fails(ok(a), /tidak sedang menunggu approval/)
    await check(a); expect(await stage(a)).toBe('Pending Approval')
    await fails(po([[a.i[0], 3]]), /disetujui Maintenance Manager/)
    await ok(a); expect(await stage(a)).toBe('Approved')
    await fails(t.rpc(u.store, 'pl_issue', [a.mt, { name: 'Andi' }, [{ mt_item_id: a.i[0], qty: 1 }]]), /tidak memakai Pick List/)
  })
  it('Closed setelah seluruh kekurangan dibuatkan PO; kunci stok lepas', async () => {
    p1 = await po([[a.i[0], 3], [a.i[1], 1]])
    expect(await stage(a)).toBe('Approved'); expect(await stock()).toEqual({ av: 0, phy: 2, mt: 2 })
    await po([[a.i[1], 3]])
    expect(await stage(a)).toBe('Closed'); expect(await stock()).toEqual({ av: 2, phy: 2, mt: 0 })
    const h = await t.as<{ action: string; to_status: string }>(u.maintenance_manager, `select action, to_status from public.audit_log where doc_type = 'mt' and doc_id = $1 order by id desc limit 1`, [a.mt])
    expect(h[0]).toEqual({ action: 'Auto Close', to_status: 'Closed' })
  })
  it('PO dibatalkan: kembali Approved, lalu Closed lagi setelah dibuatkan PO', async () => {
    await t.rpc(u.purchasing, 'po_cancel', [p1, 'vendor batal']); expect(await stage(a)).toBe('Approved')
    p1 = await po([[a.i[0], 3], [a.i[1], 1]]); expect(await stage(a)).toBe('Closed')
  })
  it('qty PO dikurangi: kembali Approved; dikembalikan: Closed', async () => {
    const b = await mk([4]); await check(b); await ok(b)
    const p = await po([[b.i[0], 2]]); const it = await poItem(p); expect(await stage(b)).toBe('Closed')
    await t.rpc(u.purchasing, 'po_update', [p, {}, [{ id: it, qty: 1, unit_price: 0 }]]); expect(await stage(b)).toBe('Approved')
    await t.rpc(u.purchasing, 'po_update', [p, {}, [{ id: it, qty: 2, unit_price: 0 }]]); expect(await stage(b)).toBe('Closed')
    // MOQ sesudah Closed tetap dapat diajukan; ganti PN tidak
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [b.i[0], { new_part_number_id: pn[1], reason: 'x' }]), /hanya untuk MT Approved/)
    const c = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [b.i[0], { po_qty: 10, reason: 'MOQ 10' }])
    await t.rpc(u.maintenance_manager, 'mt_item_change_decide', [c, 'Approved', ''])
    await t.rpc(u.purchasing, 'po_update', [p, {}, [{ id: it, qty: 10, unit_price: 0, moq_note: 'MOQ 10' }]]); expect(await stage(b)).toBe('Closed')
  })
  it('barang PO diterima masuk stok bebas walau MT sudah Closed', async () => {
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'PO', po_id: p1 }, [{ po_item_id: await poItem(p1), qty: 3 }]])
    const [ri] = await t.as<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn])
    await t.rpc(u.store, 'rn_inspect', [ri.id, 'Accepted', '', '', ''])
    expect(await stock()).toEqual({ av: 5, phy: 5, mt: 0 }); expect(await stage(a)).toBe('Closed')
  })
  it('stok sudah cukup: langsung Closed saat MM approve', async () => {
    const b = await mk([5]); await check(b); await ok(b); expect(await stage(b)).toBe('Closed'); expect(await stock()).toEqual({ av: 5, phy: 5, mt: 0 })
  })
  it('MT Support dari Production tidak berubah: tetap Pick List', async () => {
    const b = await mk([1], 'PRODUCTION'); await check(b); await ok(b); expect(await stage(b)).toBe('Approved')
    await t.rpc(u.store, 'pl_issue', [b.mt, { name: 'Andi' }, [{ mt_item_id: b.i[0], qty: 1 }]]); expect(await stage(b)).toBe('Closed')
  })
})
