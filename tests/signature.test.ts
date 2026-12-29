import { describe, expect, it } from 'vitest'
import { removePaper } from '@/lib/signature'

const W = 300, H = 160
/** Foto tiruan: kertas dengan bayangan kiri→kanan dan derau; goresan biru tua opsional. */
function photo(ink: boolean) {
  const px = new Uint8ClampedArray(W * H * 4); let s = 7; const noise = () => ((s = (s * 16807) % 2147483647) % 13) - 6
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, l = 235 - (x / W) * 125; const on = ink && x >= 60 && x < 240 && Math.abs(y - (80 + 30 * Math.sin(x / 15))) < 3
    const c = on ? [l * 0.15, l * 0.2, l * 0.6] : [l, l * 0.97, l * 0.9]; const d = noise(); for (let k = 0; k < 3; k++) px[i + k] = c[k] + d; px[i + 3] = 255
  }
  return px
}
const at = (p: Uint8ClampedArray, x: number, y: number) => Array.from(p.slice((y * W + x) * 4, (y * W + x) * 4 + 4))

describe('foto tanda tangan → latar transparan', () => {
  it('kertas berbayang hilang, tinta tetap berwarna dan pekat di sisi terang maupun gelap', () => {
    const p = photo(true); const b = removePaper(p, W, H)!
    expect(b.x).toBeGreaterThanOrEqual(56); expect(b.x + b.w).toBeLessThanOrEqual(244); expect(b.y).toBeGreaterThan(40); expect(b.h).toBeLessThan(75)
    for (const [x, y] of [[5, 5], [295, 5], [5, 155], [295, 155], [20, 80], [280, 80]]) expect(at(p, x, y)[3]).toBe(0)
    for (const x of [70, 150, 230]) { const [r, , bl, a] = at(p, x, Math.round(80 + 30 * Math.sin(x / 15))); expect(a).toBeGreaterThan(230); expect(bl).toBeGreaterThan(r + 40) }
  })
  it('bercak bayangan yang pucat dibuang', () => {
    const p = photo(true); for (let y = 130; y < 145; y++) for (let x = 100; x < 125; x++) for (let k = 0; k < 3; k++) p[(y * W + x) * 4 + k] *= 0.7
    removePaper(p, W, H, 0); expect(at(p, 112, 137)[3]).toBe(0); expect(at(p, 150, Math.round(80 + 30 * Math.sin(10)))[3]).toBeGreaterThan(230)
  })
  it('kertas kosong tidak dianggap tanda tangan', () => expect(removePaper(photo(false), W, H)).toBeNull())
})
