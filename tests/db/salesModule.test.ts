import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* 0085: saklar sementara Modul Sales (RQ/SQ) oleh Maintenance Manager (keputusan Pak Donny, 17 Des 2026). */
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

describe('Modul Sales on/off', () => {
  it('bawaan ON; hanya Maintenance Manager yang dapat mengubah', async () => {
    expect(await access(u.sales)).toMatchObject({ quotation: true, sales_module: true })
    await fails(t.rpc(u.store, 'sales_module_set', [false]), /tidak berwenang/)
    await fails(t.rpc(u.store, 'do_create', [{ us_component_id: comp, deliver_to: 'X' }, []]), /belum terhubung ke RQ/)   // ON: DO komponen tetap wajib RQ
    await t.rpc(u.maintenance_manager, 'sales_module_set', [false])
    const a = await t.as<{ from_status: string; to_status: string }>(u.maintenance_manager, `select from_status, to_status from public.audit_log where action = 'Update Sales Module'`)
    expect(a).toEqual([{ from_status: 'On', to_status: 'Off' }])
  })
  it('OFF: role Sales tanpa halaman & aksi; RQ/SQ dan Laporan Biaya Proyek tersembunyi untuk semua divisi', async () => {
    const s = await access(u.sales)
    expect(s.sales_module).toBe(false)
    expect(Object.entries(s).filter(([k, v]) => k !== 'sales_module' && v)).toEqual([])
    await fails(t.rpc(u.sales, 'sales_module_set', [true]), /Modul Sales sedang dinonaktifkan/)
    expect(await access(u.maintenance_manager)).toMatchObject({ quotation: false, project_cost: false, mt: true, do: true })
    expect((await t.as<{ ok: boolean }>(u.maintenance_manager, `select public.can_read_doc('quotation') as ok`))[0].ok).toBe(false)
    await fails(t.rpc(u.maintenance_manager, 'project_cost_report', ['', null, null]), /Akses ditolak/)
  })
  it('OFF: RQ/SQ baru dan MT bersumber SQ/RQ ditolak', async () => {
    await fails(t.sql(`insert into public.quotations default values`), /RQ\/SQ baru tidak dapat dibuat/)
    await fails(t.sql(`insert into public.material_tickets (source) values ('SQ')`), /tidak dapat bersumber SQ/)
    await fails(t.sql(`insert into public.material_tickets (source) values ('RQ')`), /tidak dapat bersumber RQ/)
  })
  it('OFF: DO komponen customer merujuk US Component langsung', async () => {
    const opts = (who: string) => t.as<{ id: string; customer_name: string; customer_wo: string }>(who, `select * from public.do_us_options('SN-9')`)
    expect((await opts(u.store)).map((x) => [x.id, x.customer_name, x.customer_wo])).toEqual([[comp, 'PT. Customer US', 'WO-77']])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'X' }, []]), /US Component atau Repair Order/)
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'X', quotation_id: comp }, []]), /tidak ke RQ\/SQ/)
    const d = await t.rpc<string>(u.store, 'do_create', [{ us_component_id: comp }, []])
    const row = await t.one(u.store, 'select kind, deliver_to, your_ref, us_component_id, quotation_id from public.delivery_orders where id = $1', [d])
    expect(row).toEqual({ kind: 'US Component', deliver_to: 'PT. Customer US', your_ref: 'WO-77', us_component_id: comp, quotation_id: null })
    expect(await t.one(u.store, 'select pn, sn, qty::int, uom from public.do_items where do_id = $1', [d])).toEqual({ pn: 'HC-B3TN-3D', sn: 'SN-9', qty: 1, uom: 'Each' })
    expect((await t.one<{ status: string }>(u.store, 'select status from public.us_components where id = $1', [comp])).status).toBe('Delivered')
    expect(await opts(u.store)).toEqual([])
    await fails(t.rpc(u.store, 'do_create', [{ us_component_id: comp }, []]), /sudah dikirim/)
    await fails(opts(u.ppic_workshop), /Akses ditolak/)
  })
  it('ON lagi: semua alur kembali seperti semula', async () => {
    await t.rpc(u.maintenance_manager, 'sales_module_set', [true])
    expect(await access(u.sales)).toMatchObject({ quotation: true, sales_module: true })
    expect(await access(u.maintenance_manager)).toMatchObject({ quotation: true, project_cost: true })
    await fails(t.rpc(u.sales, 'sales_module_set', [false]), /tidak berwenang/)
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'X' }, []]), /RQ, SQ, atau Repair Order/)
  })
})
