import { describe, expect, it } from 'vitest'
import { matchUom, normUom, UOM_DEFAULTS } from '@/lib/uom'
import { PN_SPEC } from '@/lib/masterSheet'

describe('UOM (daftar baku & singkatan)', () => {
  it('nama daftar tanpa beda huruf, singkatan umum dikenali; selain itu null', () => {
    expect(matchUom(UOM_DEFAULTS, 'each')).toBe('Each')
    expect(['EA', 'LTR', 'GAL', 'GLN', 'GALL', 'KG', 'FT', 'M', 'QRT', 'KITS', 'KLG', 'ROLL'].map((s) => matchUom(UOM_DEFAULTS, s)))
      .toEqual(['Each', 'Liter', 'Galon', 'Galon', 'Galon', 'Kg', 'Feet', 'Meter', 'QT', 'Kit', 'Can', 'Rol'])
    expect(matchUom(UOM_DEFAULTS, 'BTL')).toBeNull()
    expect(matchUom(UOM_DEFAULTS, '')).toBeNull()
    expect(normUom(UOM_DEFAULTS, ' btl ')).toBe('btl')   // dokumen: teks bebas tetap disimpan
  })
  it('import Master PN: UOM di luar daftar ditolak, singkatan dinormalkan', () => {
    const row = (uom: string) => PN_SPEC.parse((f) => ({ pn: 'P-1', description: 'X', category: 'CONSUMABLE', uom } as Record<string, string>)[f] ?? '')
    expect(row('ltr')).toMatchObject({ uom: 'Liter' })
    expect(row('')).not.toHaveProperty('uom')
    expect(row('BTL')).toMatch(/UOM "BTL" tidak ada di daftar UOM/)
  })
})
