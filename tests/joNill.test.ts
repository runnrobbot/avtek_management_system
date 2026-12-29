import { describe, expect, it } from 'vitest'
import { orNill } from '@/lib/format'

describe('isian kosong form JO', () => {
  it('kosong menjadi NILL, isi lain tidak berubah', () => {
    for (const v of ['', '  ', null, undefined, 'NIL', 'nil']) expect(orNill(v)).toBe('NILL')
    expect(orNill('PK-ABC')).toBe('PK-ABC')
  })
})
