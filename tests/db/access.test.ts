import { NO_PRICE_COLS } from '@/lib/rules'
import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* Akses halaman per divisi: saklar on/off oleh Maintenance Manager, ditegakkan di RLS (bukan hanya menu). */
let t: TestDb
const u = {} as Record<Role, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['production', 'store', 'maintenance_manager', 'quality'] as Role[]) u[r] = await t.user(r)
})
const access = async (uid: string) => (await t.rpc<Record<string, boolean>>(uid, 'my_access', []))

describe('akses halaman per divisi', () => {
  it('default mengikuti matriks bawaan', async () => {
    const p = await access(u.production)
    expect(p).toMatchObject({ mt: true, pl: true, po: false, qs: false })
    expect((await access(u.quality)).qs).toBe(true)
    // Store: halaman PO & RO tampil (0155); semua kolom tanpa harga yang dipakai aplikasi ada di tabelnya
    expect(await access(u.store)).toMatchObject({ po: true, ro: true, quotation: false })
    for (const [tb, c] of [['purchase_orders', NO_PRICE_COLS.po], ['po_items', NO_PRICE_COLS.po_items], ['repair_orders', NO_PRICE_COLS.ro], ['ro_items', NO_PRICE_COLS.ro_items]]) await t.as(u.store, `select ${c} from public.${tb}`)
    expect(Object.values(await access(u.maintenance_manager)).every(Boolean)).toBe(true)
  })
  it('hanya Maintenance Manager yang dapat mengatur; akses MM tidak dapat diubah', async () => {
    await fails(t.rpc(u.store, 'role_access_set', ['production', 'po', true]), /Akses ditolak|tidak berwenang/)
    await fails(t.rpc(u.maintenance_manager, 'role_access_set', ['maintenance_manager', 'po', false]), /tidak dapat diubah/)
    await fails(t.rpc(u.maintenance_manager, 'role_access_set', ['production', 'admin', true]), /tidak dikenal/)
    await fails(t.rpc(u.store, 'role_access_matrix', []), /Akses ditolak|tidak berwenang/)
  })
  it('mematikan halaman menutup data di database, menyalakan memberi akses baca saja', async () => {
    // Production: matikan Stock, nyalakan Quality System
    await t.rpc(u.maintenance_manager, 'role_access_set', ['production', 'pl', false])
    await t.rpc(u.maintenance_manager, 'role_access_set', ['production', 'qs', true])
    expect(await access(u.production)).toMatchObject({ pl: false, qs: true, mt: true })
    await t.as(u.maintenance_manager, `insert into public.qs_trainings (name, training_name) values ('Eko', 'OJT')`)
    expect(await t.as(u.production, 'select * from public.qs_trainings')).toHaveLength(1)
    await fails(t.as(u.production, `insert into public.qs_trainings (name, training_name) values ('X', 'Y')`), /row-level security/)
    const pol = await t.as<{ ok: boolean }>(u.production, `select public.can_read_doc('pl') as ok`)
    expect(pol[0].ok).toBe(false)
    expect((await t.as<{ ok: boolean }>(u.store, `select public.can_read_doc('pl') as ok`))[0].ok).toBe(true)   // divisi lain tidak terpengaruh
  })
  it('matriks menandai perubahan dari default; audit tercatat; reset kembali ke default', async () => {
    const rows = await t.as<{ page: string; enabled: boolean; is_default: boolean }>(u.maintenance_manager, `select page, enabled, is_default from public.role_access_matrix() where role = 'production' and page in ('pl', 'qs', 'mt') order by page`)
    expect(rows).toEqual([{ page: 'mt', enabled: true, is_default: true }, { page: 'pl', enabled: false, is_default: false }, { page: 'qs', enabled: true, is_default: false }])
    const a = await t.as<{ action: string; from_status: string; to_status: string }>(u.maintenance_manager, `select action, from_status, to_status from public.audit_log where action = 'Update Page Access' order by id`)
    expect(a).toEqual([{ action: 'Update Page Access', from_status: 'On', to_status: 'Off' }, { action: 'Update Page Access', from_status: 'Off', to_status: 'On' }])
    // menyalakan kembali ke nilai default = baris override dihapus
    await t.rpc(u.maintenance_manager, 'role_access_set', ['production', 'pl', true])
    expect((await t.sql<{ n: number }>(`select count(*)::int n from public.role_access where role = 'production'`))[0].n).toBe(1)
    await t.rpc(u.maintenance_manager, 'role_access_reset', ['production'])
    expect(await access(u.production)).toMatchObject({ pl: true, qs: false, stock: false })
  })
})

describe('trigger deferred & hak fungsi', () => {
  // Trigger DEFERRED dijalankan saat COMMIT sebagai role `authenticated` (di luar konteks RPC security definer).
  // Fungsinya wajib security definer, jika tidak: "permission denied for function _mt_ro_auto" untuk semua role (termasuk MM).
  it('setiap fungsi constraint trigger deferred adalah security definer', async () => {
    const rows = await t.sql<{ fn: string; definer: boolean }>(`select p.proname fn, p.prosecdef definer from pg_trigger g join pg_proc p on p.oid = g.tgfoid
      where g.tgdeferrable and not g.tgisinternal`)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => !r.definer)).toEqual([])
  })
})
