import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* Register Nomor SQ / RQ (0098) dihapus di 0111: halaman tidak ada di akses divisi, data tidak dapat dibaca / ditulis dari aplikasi. */
let t: TestDb
const u = {} as Record<Role, string>
beforeAll(async () => { t = await TestDb.create(); for (const r of ['purchasing', 'maintenance_manager'] as Role[]) u[r] = await t.user(r) })

describe('Register Nomor SQ / RQ dihapus (0111)', () => {
  it('tidak ada di akses halaman; tabel tertutup juga untuk Maintenance Manager', async () => {
    for (const r of ['purchasing', 'maintenance_manager'] as Role[]) {
      expect(await t.rpc<Record<string, boolean>>(u[r], 'my_access', [])).not.toHaveProperty('qnum')
      await expect(t.as(u[r], 'select * from public.quote_numbers')).rejects.toThrow(/permission denied/)
    }
    await expect(t.rpc(u.maintenance_manager, 'role_access_set', ['purchasing', 'qnum', true])).rejects.toThrow()
  })
})
