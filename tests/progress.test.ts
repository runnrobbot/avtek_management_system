import { describe, expect, it } from 'vitest'
import { PROD_STAGES, stageLabel, stagePct } from '@/components/ProgressChart'

// Sama dengan _stage_pct(p, w) di database (0090) dan tes DB pekerjaan lama.
const BRAKE = { 'Preliminary Inspection': 5, Disassembly: 10, Cleaning: 10, Inspection: 25, 'NDT Inspection': 5, Repair: 15, Painting: 5, Assembly: 15, Testing: 10 }
const S = { 'Preliminary Inspection': { pct: 100 }, Disassembly: { pct: 100 }, Repair: { pct: 70 } }

describe('progress produksi', () => {
  it('9 tahap bernomor sesuai tabel Pak Donny', () => {
    expect(PROD_STAGES.map(stageLabel)).toEqual(['1. Preliminary Inspection', '2. Disassembly', '3. Cleaning', '4. Inspection', '5. NDT Inspection', '6. Repair', '7. Painting', '8. Assembly', '9. Testing'])
  })
  it('tanpa jenis = rata-rata 9 tahap; dengan jenis = Σ % × bobot', () => {
    expect(stagePct(S)).toBe(30)
    expect(stagePct(S, BRAKE)).toBe(25.5)
    expect(stagePct(Object.fromEntries(PROD_STAGES.map((s) => [s, { pct: 100 }])), BRAKE)).toBe(100)
    expect(stagePct({ Repair: { pct: 150 } }, BRAKE)).toBe(15)   // % dibatasi 0–100
  })
})
