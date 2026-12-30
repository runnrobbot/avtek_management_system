import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TestDb } from './harness'

/* 0129: approval MM untuk DO dihapus. Database dibuat sampai 0128, diisi DO yang masih menunggu approval, lalu 0129 dijalankan. */
const FILE = '20260101012900_do_without_mm_approval.sql'

describe('Approval DO dihapus (0129)', () => {
  it('DO menunggu approval terbit otomatis; yang tidak memenuhi syarat menjadi Rejected; DO yang pernah ditolak tetap', async () => {
    const t = await TestDb.create(FILE)
    const store = await t.user('store'); const mm = await t.user('maintenance_manager'); const ppic = await t.user('ppic_workshop'); const eng = await t.user('engineering')
    const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Pump', 'EA', 'ROTABLE') returning id`)).id
    const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('NAM AIR', 'Jakarta', 'Civil') returning id`)).id
    const comp = async (sn: string) => {
      const rn = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: 'RQ-1', customer_id: cust }, [{ part_number_id: pn, sn, qty: 1, decision: 'Accepted' }]])
      const c = (await t.one<{ id: string }>(store, 'select id from public.us_components where rn_id = $1', [rn])).id
      await t.rpc(ppic, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: c, rn_id: rn }])
      await t.rpc(eng, 'us_set_svc', [c, 'SVC', '', null]); return c
    }
    const [a, b, c] = [await comp('S-1'), await comp('S-2'), await comp('S-3')]
    const mk = (x: string) => t.rpc<string>(store, 'do_create', [{ us_component_id: x }, []])
    const [da, db, dc] = [await mk(a), await mk(b), await mk(c)]
    await t.rpc(ppic, 'us_update_progress', [b, 'WPT', null, null, ''])   // tertahan pembayaran
    await t.rpc(mm, 'do_decide', [dc, 'Rejected', 'Alamat salah'])

    const sql = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')
    // dijalankan sebagai role pemilik, seperti SQL Editor Supabase
    const run = () => t.db.exec(process.env.DB_NONSUPER ? `set role supa_owner;\n${sql}\nreset role;` : sql)
    await run()
    const doc = (x: string) => t.one(store, 'select status, approval_note n from public.delivery_orders where id = $1', [x])
    const st = async (x: string) => (await t.one<{ status: string }>(store, 'select status from public.us_components where id = $1', [x])).status
    expect(await doc(da)).toEqual({ status: 'Approved', n: '' }); expect(await st(a)).toBe('Delivered')
    expect(await doc(db)).toEqual({ status: 'Rejected', n: expect.stringMatching(/Tidak dapat diterbitkan otomatis: .*WPT/) }); expect(await st(b)).toBe('WPT')
    expect(await doc(dc)).toEqual({ status: 'Rejected', n: 'Alamat salah' }); expect(await st(c)).toBe('Completed')
    // DO baru untuk komponen yang gagal / pernah ditolak langsung terbit; file aman dijalankan ulang
    await t.rpc(ppic, 'us_update_progress', [b, 'WSP', null, null, '']); await mk(b); await mk(c)
    expect([await st(b), await st(c)]).toEqual(['Delivered', 'Delivered'])
    await run(); expect(await doc(da)).toEqual({ status: 'Approved', n: '' })
  }, 60000)
})
