import { describe, expect, it } from 'vitest'
import { TestDb } from './harness'

describe('tanpa mock data', () => {
  it('migration tidak mengisi tabel apa pun dengan data contoh, user, atau transaksi', async () => {
    const t = await TestDb.create()
    const tables = await t.sql<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public'`)
    // Data referensi (bukan data contoh): daftar UOM baku permintaan AVTEK; bobot progress 6 jenis komponen (tabel Pak Donny, 0090).
    const REF: Record<string, number> = { uoms: 19, progress_categories: 6 }
    for (const { tablename } of tables) {
      const [{ n }] = await t.sql<{ n: number }>(`select count(*)::int as n from public.${tablename}`)
      if (tablename in REF) { expect({ tablename, n }).toEqual({ tablename, n: REF[tablename] }); continue }
      expect({ tablename, n }).toEqual({ tablename, n: 0 })
    }
    expect((await t.sql(`select * from auth.users`)).length).toBe(0)
  })
})
