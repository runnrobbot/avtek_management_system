import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* Register Nomor SQ / RQ (0098): akses halaman 'qnum' (bawaan MM), nomor unik per jenis, detail penggunaan, audit. */
let t: TestDb
const u = {} as Record<Role, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['sales', 'purchasing', 'maintenance_manager'] as Role[]) u[r] = await t.user(r)
})

describe('Register Nomor SQ / RQ', () => {
  it('bawaan hanya Maintenance Manager; divisi lain setelah dibuka MM', async () => {
    expect((await t.rpc<Record<string, boolean>>(u.purchasing, 'my_access', [])).qnum).toBe(false)
    await fails(t.as(u.purchasing, `insert into public.quote_numbers (type, no) values ('SQ', 'SQ.0001/12/26')`), /row-level security/)
    await t.as(u.maintenance_manager, `insert into public.quote_numbers (type, no, customer, doc_date) values ('SQ', ' SQ.0001/12/26 ', 'TNI AU', '2026-12-22')`)
    expect(await t.as(u.purchasing, 'select * from public.quote_numbers')).toHaveLength(0)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['purchasing', 'qnum', true])
    expect(await t.as<{ no: string }>(u.purchasing, 'select no from public.quote_numbers')).toEqual([{ no: 'SQ.0001/12/26' }])
    await t.as(u.purchasing, `insert into public.quote_numbers (type, no) values ('RQ', '151/2026')`)
  })
  it('nomor unik per jenis (kapital/spasi diabaikan); jenis lain boleh nomor sama', async () => {
    await fails(t.as(u.maintenance_manager, `insert into public.quote_numbers (type, no) values ('SQ', 'sq.0001/12/26')`), /duplicate key|unique/)
    await t.as(u.maintenance_manager, `insert into public.quote_numbers (type, no) values ('SQ', '151/2026')`)
    await fails(t.as(u.maintenance_manager, `insert into public.quote_numbers (type, no) values ('PO', 'X')`), /check constraint/)
  })
  it('detail penggunaan: nomor yang sudah dipakai tidak dapat diganti atau dihapus; hanya MM yang menghapus', async () => {
    const n = await t.one<{ id: string }>(u.maintenance_manager, `select id from public.quote_numbers where type = 'SQ' and no = 'SQ.0001/12/26'`)
    const doc = '00000000-0000-0000-0000-000000000001'
    await fails(t.as(u.maintenance_manager, `select public._qnum_use($1, 'po', $2, 'PO.0001/12/26')`, [n.id, doc]), /permission denied/)   // hanya dari fungsi server
    await t.sql(`select public._qnum_use($1, 'po', $2, 'PO.0001/12/26')`, [n.id, doc])
    await t.sql(`select public._qnum_use($1, 'po', $2, 'PO.0001/12/26')`, [n.id, doc])   // idempoten
    expect(await t.as(u.purchasing, 'select doc_type, doc_no from public.quote_number_uses where number_id = $1', [n.id])).toEqual([{ doc_type: 'po', doc_no: 'PO.0001/12/26' }])
    await fails(t.as(u.maintenance_manager, `update public.quote_numbers set no = 'SQ.0009/12/26' where id = $1`, [n.id]), /sudah dipakai dokumen lain/)
    await t.as(u.maintenance_manager, `update public.quote_numbers set customer = 'TNI AU (Lanud)' where id = $1`, [n.id])   // isian lain tetap boleh
    expect(await t.as(u.maintenance_manager, 'delete from public.quote_numbers where id = $1 returning id', [n.id])).toHaveLength(0)
    const free = await t.one<{ id: string }>(u.maintenance_manager, `select id from public.quote_numbers where type = 'RQ' and no = '151/2026'`)
    expect(await t.as(u.purchasing, 'delete from public.quote_numbers where id = $1 returning id', [free.id])).toHaveLength(0)
    expect(await t.as(u.maintenance_manager, 'delete from public.quote_numbers where id = $1 returning id', [free.id])).toHaveLength(1)
    await t.sql(`select public._qnum_unuse(null, 'po', $1)`, [doc])
    expect(await t.as(u.maintenance_manager, 'delete from public.quote_numbers where id = $1 returning id', [n.id])).toHaveLength(1)
  })
  it('perubahan tercatat di audit trail (Create / Update / Delete)', async () => {
    const a = await t.as<{ action: string }>(u.maintenance_manager, `select action from public.audit_log where doc_type = 'qnum' and doc_no = 'SQ SQ.0001/12/26' order by id`)
    expect(a.map((x) => x.action)).toEqual(['Create', 'Update', 'Delete'])
  })
})
