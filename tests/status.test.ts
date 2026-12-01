import { describe, expect, it } from 'vitest'
import { toDbError } from '@/services/db'
import { statusOf } from '@/components/ui/StatusPage'

describe('kode status halaman dari error data', () => {
  it('single() tanpa baris dan ID bukan UUID → 404', () => {
    expect(statusOf(toDbError({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: 'The result contains 0 rows' } as never))).toBe(404)
    expect(statusOf(toDbError({ code: '22P02', message: 'invalid input syntax for type uuid: "abc"' }))).toBe(404)
  })
  it('akses ditolak → 403, sesi habis → 401, aturan bisnis bukan halaman status', () => {
    expect(statusOf(toDbError({ code: '42501', message: 'permission denied' }))).toBe(403)
    expect(statusOf(toDbError({ code: 'PGRST301', message: 'JWT expired' }))).toBe(401)
    expect(statusOf(toDbError({ code: 'P0001', message: 'Komponen sudah dikirim.' }))).toBeNull()
    expect(statusOf(toDbError({ code: 'PGRST116', message: 'multiple rows', details: 'The result contains 2 rows' } as never))).toBeNull()
  })
})
