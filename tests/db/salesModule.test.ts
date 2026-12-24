import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* 0117: saklar Modul Sales (0085) dihapus, modul selalu aktif. Migration dijalankan ulang di atas saklar yang tersimpan OFF. */
let t: TestDb
const u = {} as Record<Role, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
const access = async (uid: string) => (await t.rpc<Record<string, boolean>>(uid, 'my_access', []))
let comp = ''
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['sales', 'store', 'ppic_workshop', 'maintenance_manager'] as Role[]) u[r] = await t.user(r)
  // komponen customer siap kirim (Completed & SVC); RN dilewati (replica) karena yang diuji hanya DO
  await t.sql(`set session_replication_role = replica`)
  comp = (await t.sql<{ id: string }>(`insert into public.us_components (rn_id, rn_item_id, customer_name, civ_mil, description, pn, sn, status, svc, customer_wo, created_by)
    values (gen_random_uuid(), gen_random_uuid(), 'PT. Customer US', 'Civil', 'PROPELLER ASSY', 'HC-B3TN-3D', 'SN-9', 'Completed', 'SVC', 'WO-77', $1) returning id`, [u.store]))[0].id
  await t.sql(`set session_replication_role = origin`)
})

describe('Modul Sales selalu aktif', () => {
  it('saklar yang tersimpan OFF tidak berpengaruh lagi dan fungsinya hilang', async () => {
    await t.sql(`insert into public.app_settings (key, enabled) values ('sales_module', false)`)
    expect(await access(u.sales)).toMatchObject({ quotation: true, sales_module: true })
    for (const q of readFileSync('supabase/migrations/20260101011700_drop_sales_module_toggle.sql', 'utf8').replace(/^--.*$/gm, '').split(/;\s*\n/).filter((x) => x.trim())) await t.sql(q)
    expect(await t.sql(`select 1 from public.app_settings where key = 'sales_module'`)).toEqual([])
    expect(await access(u.maintenance_manager)).toMatchObject({ quotation: true, sales_module: true })
    await fails(t.rpc(u.maintenance_manager, 'sales_module_set', [false]), /does not exist/)
  })
  it('DO komponen customer merujuk US Component langsung (0112)', async () => {
    const opts = (who: string) => t.as<{ id: string; customer_name: string; customer_wo: string }>(who, `select * from public.do_us_options('SN-9')`)
    expect((await opts(u.store)).map((x) => [x.id, x.customer_name, x.customer_wo])).toEqual([[comp, 'PT. Customer US', 'WO-77']])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'X' }, []]), /US Component atau Repair Order/)
    const d = await t.rpc<string>(u.store, 'do_create', [{ us_component_id: comp }, []])
    const row = await t.one(u.store, 'select kind, deliver_to, your_ref, us_component_id from public.delivery_orders where id = $1', [d])
    expect(row).toEqual({ kind: 'US Component', deliver_to: 'PT. Customer US', your_ref: 'WO-77', us_component_id: comp })
    expect(await t.one(u.store, 'select pn, sn, qty::int, uom from public.do_items where do_id = $1', [d])).toEqual({ pn: 'HC-B3TN-3D', sn: 'SN-9', qty: 1, uom: 'Each' })
    expect(await opts(u.store)).toEqual([])   // DO menunggu approval: komponen tidak ditawarkan lagi
    await t.rpc(u.maintenance_manager, 'do_decide', [d, 'Approved', ''])
    expect((await t.one<{ status: string }>(u.store, 'select status from public.us_components where id = $1', [comp])).status).toBe('Delivered')
    expect(await opts(u.store)).toEqual([])
    await fails(t.rpc(u.store, 'do_create', [{ us_component_id: comp }, []]), /sudah dikirim/)
    await fails(opts(u.ppic_workshop), /Akses ditolak/)
  })
})
