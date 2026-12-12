import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'

/* Master Vendor / Supplier: aturan akses, audit, dan tambah cepat sama seperti Master Customer. */
let t: TestDb
const u = {} as Record<Role | 'pending', string>
const fails = async (p: Promise<unknown>, re: RegExp) => { await expect(p).rejects.toThrow(re) }

beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['sales', 'store', 'purchasing', 'production', 'maintenance_manager'] as Role[]) u[r] = await t.user(r, r)
  u.pending = await t.user(null)
}, 120_000)

describe('Master Vendor / Supplier', () => {
  it('dikelola Maintenance Manager; nama & kode unik; normalisasi; audit tercatat', async () => {
    await fails(t.as(u.purchasing, `insert into public.vendors (name) values ('PT. Plating Jaya')`), /row-level security/)
    const v = await t.one<{ id: string; code: string; name: string }>(u.maintenance_manager,
      `insert into public.vendors (code, name, address, contact, country) values (' plt ', '  PT. Plating Jaya ', 'Jl. A\nBekasi', 'Pak Budi', 'Indonesia') returning id, code, name`)
    expect(v).toMatchObject({ code: 'PLT', name: 'PT. Plating Jaya' })
    await fails(t.as(u.maintenance_manager, `insert into public.vendors (name) values ('pt. plating jaya')`), /sudah terdaftar sebagai PT\. Plating Jaya/)
    await fails(t.as(u.maintenance_manager, `insert into public.vendors (code, name) values ('PLT', 'Lain')`), /duplicate key/)
    const a = await t.as<{ action: string }>(u.maintenance_manager, `select action from public.audit_log where doc_type = 'vendor' and doc_id = $1 order by id`, [v.id])
    expect(a.map((x) => x.action)).toEqual(['Create'])
    await t.as(u.maintenance_manager, `update public.vendors set phone = '021-1' where id = $1`, [v.id])
    expect((await t.as(u.maintenance_manager, `select action from public.audit_log where doc_type = 'vendor' and doc_id = $1`, [v.id])).length).toBe(2)
  })
  it('terbaca semua pengguna aktif, tidak oleh akun belum aktif; hanya MM yang dapat mengubah status', async () => {
    for (const r of ['sales', 'store', 'purchasing', 'production'] as Role[]) expect((await t.as(u[r], 'select id from public.vendors')).length).toBeGreaterThan(0)
    expect(await t.as(u.pending, 'select * from public.vendors')).toEqual([])
    const { id } = await t.one<{ id: string }>(u.maintenance_manager, `select id from public.vendors limit 1`)
    await t.as(u.purchasing, 'update public.vendors set active = false where id = $1', [id])   // RLS: tidak ada baris berubah
    expect((await t.sql<{ active: boolean }>('select active from public.vendors where id = $1', [id]))[0].active).toBe(true)
  })
  it('Purchasing menambah vendor baru dari form PO/RO; nama sama memakai data lama; Deactive ditolak', async () => {
    await fails(t.rpc(u.store, 'vendor_quick_create', [{ name: 'PT. Baru' }]), /tidak berwenang/)
    const nv = await t.rpc<string>(u.purchasing, 'vendor_quick_create', [{ name: 'Textron Aviation', address: 'Wichita', contact: 'Ms. Ann', country: 'USA' }])
    expect(await t.rpc<string>(u.purchasing, 'vendor_quick_create', [{ name: ' textron aviation ' }])).toBe(nv)
    expect(await t.one(u.purchasing, 'select country, contact, active from public.vendors where id = $1', [nv])).toEqual({ country: 'USA', contact: 'Ms. Ann', active: true })
    await t.as(u.maintenance_manager, 'update public.vendors set active = false where id = $1', [nv])
    await fails(t.rpc(u.purchasing, 'vendor_quick_create', [{ name: 'TEXTRON AVIATION' }]), /Deactive/)
  })
  it('halaman Master Vendor dapat diatur on/off per divisi; lampiran hanya MM', async () => {
    expect((await t.rpc<Record<string, boolean>>(u.production, 'my_access', [])).vendor).toBe(true)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['production', 'vendor', false])
    expect((await t.rpc<Record<string, boolean>>(u.production, 'my_access', [])).vendor).toBe(false)
    expect((await t.as(u.production, 'select id from public.vendors')).length).toBeGreaterThan(0)   // data tetap terbaca untuk form
    expect(await t.one(u.maintenance_manager, `select public.can_attach_doc('vendor') as ok`)).toEqual({ ok: true })
    expect(await t.one(u.purchasing, `select public.can_attach_doc('vendor') as ok`)).toEqual({ ok: false })
  })
})
