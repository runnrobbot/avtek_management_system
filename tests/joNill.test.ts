import { describe, expect, it } from 'vitest'
import { orNill } from '@/lib/format'

describe('isian 10–12 form JO', () => {
  it('kosong menjadi NILL, isi lain tidak berubah', () => {
    for (const v of ['', '  ', null, undefined]) expect(orNill(v)).toBe('NILL')
    expect(orNill('PK-ABC')).toBe('PK-ABC')
  })
})
