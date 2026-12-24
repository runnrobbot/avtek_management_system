import { describe, expect, it } from 'vitest'
import { bindJO } from '@/forms/dto'
import { LAYOUTS } from '@/forms/layoutPatch'

describe('Form JO AT-009 R1', () => {
  it('nomor 1-14 sesuai contoh, dan setiap nilai menempati sel yang ada di form', () => {
    const L = LAYOUTS.JO; const label = L.cells.map((c: { t: string | null }) => (c.t ?? '').trim()).filter((t: string) => /^\d+\. /.test(t))
    expect([...label].sort((a, b) => parseInt(a) - parseInt(b))).toEqual(['1. JO. No.', '2. ECD', '3. Customer', '4. Customer Order No.', '5. Amend No.', '6. Part Name', '7. P/N.', '8. S/N.', '9. Qty.', '10. A/C Reg', '11. MSN', '12. A/C Hrs', '13. Main Request', '14. Additional Request'])
    const c = bindJO({ no: 'N', issuedBy: 'X', ecd: '', customer: 'C', custRo: 'RO', amend: 'NIL', part: 'P', pn: 'PN', sn: 'SN', qty: '1', acReg: 'PK-ABC', msn: '123', acHours: '1500 FH', main: 'M', add: 'A', date: '' }).bound.cells
    expect(c).toMatchObject({ F5: 'RO', F7: 'PK-ABC', I7: '123', L7: '1500 FH', F8: 'M', F10: 'A' })
    const cells = new Set(L.cells.map((x: { a: string }) => x.a)); expect(Object.keys(c).filter((a) => !cells.has(a))).toEqual([])
    // tidak ada sel yang tumpang tindih
    const seen = new Set<string>()
    for (const x of L.cells) for (let r = 0; r < x.rs; r++) for (let k = 0; k < x.cs; k++) { const key = `${x.r + r},${x.c + k}`; expect(seen.has(key), x.a).toBe(false); seen.add(key) }
  })
})
