import { describe, expect, it } from 'vitest'
import { orNill, orUnk } from '@/lib/format'

describe('isian kosong form JO', () => {
  it('kosong menjadi NILL, isi lain tidak berubah', () => {
    for (const v of ['', '  ', null, undefined, 'NIL', 'nil']) expect(orNill(v)).toBe('NILL')
    expect(orNill('PK-ABC')).toBe('PK-ABC')
  })
  it('A/C Reg dan A/C Hrs: kosong, NIL, atau NILL lama menjadi UNK', () => {
    for (const v of ['', '  ', null, undefined, 'NIL', 'NILL']) expect(orUnk(v)).toBe('UNK')
    expect(orUnk('1500 FH')).toBe('1500 FH')
  })
})
