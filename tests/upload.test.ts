import { describe, expect, it } from 'vitest'
import { limiter, prepareFile, SMALL } from '@/lib/upload'

describe('unggah lampiran bersamaan', () => {
  it('tidak pernah melebihi batas; semua selesai walau ada yang gagal', async () => {
    const slot = limiter(3); let on = 0, max = 0
    const r = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => slot(async () => {
      max = Math.max(max, ++on); await new Promise((ok) => setTimeout(ok, 5)); on--
      if (i % 4 === 0) throw new Error('gagal')
      return i
    })))
    expect(max).toBe(3); expect(on).toBe(0); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(9)
  })
  it('selain foto besar, file dikirim apa adanya; foto yang tidak terbaca memakai file asli', async () => {
    const big = new Uint8Array(SMALL + 1)
    for (const f of [new File([big], 'a.pdf', { type: 'application/pdf' }), new File(['x'], 'b.jpg', { type: 'image/jpeg' }), new File([big], 'rusak.jpg', { type: 'image/jpeg' })]) expect(await prepareFile(f)).toBe(f)
  })
})
