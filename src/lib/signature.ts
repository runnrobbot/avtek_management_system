/* Foto tanda tangan (JPG/PNG) → tinta saja, latar transparan. Seluruhnya diproses di browser. */

export interface Box { x: number; y: number; w: number; h: number }

/** Rata-rata kotak (2r+1)² lewat integral image; hanya piksel dengan mask = 1 bila mask diberikan (−1 bila tidak ada). */
function boxMean(v: Float32Array, w: number, h: number, r: number, mask?: Uint8Array): Float32Array {
  const W = w + 1, S = new Float64Array(W * (h + 1)), N = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) for (let x = 0, s = 0, n = 0; x < w; x++) {
    const i = y * w + x; if (!mask || mask[i]) { s += v[i]; n++ }
    S[(y + 1) * W + x + 1] = S[y * W + x + 1] + s; N[(y + 1) * W + x + 1] = N[y * W + x + 1] + n
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - r) * W, b = Math.min(h, y + r + 1) * W
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - r), q = Math.min(w, x + r + 1); const n = N[b + q] - N[a + q] - N[b + l] + N[a + l]
      out[y * w + x] = n > 0 ? (S[b + q] - S[a + q] - S[b + l] + S[a + l]) / n : -1
    }
  }
  return out
}

/** Ambang Otsu (0–1): batas terbaik antara kertas dan tinta. */
function otsu(v: Float32Array): number {
  const H = new Float64Array(256); for (const x of v) H[Math.min(255, Math.max(0, Math.round(x * 255)))]++
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * H[i]
  let nb = 0, sb = 0, best = -1, t = 0
  for (let i = 0; i < 256; i++) {
    nb += H[i]; if (!nb) continue; const nf = v.length - nb; if (!nf) break
    sb += i * H[i]; const d = sb / nb - (sum - sb) / nf; const k = nb * nf * d * d
    if (k > best) { best = k; t = i }
  }
  return (t + 0.5) / 255
}

/** Ubah piksel RGBA (di tempat): kertas → transparan, tinta tetap berwarna asli. Cahaya tidak rata dibagi dengan warna kertas di sekitarnya.
 *  strength 0–100 (bawaan 50): makin besar makin banyak noda / garis tipis yang dibuang. Mengembalikan kotak tinta, null bila tidak terbaca. */
export function removePaper(px: Uint8ClampedArray, w: number, h: number, strength = 50): Box | null {
  const n = w * h, r = Math.max(8, Math.round(Math.max(w, h) / 10))
  const lum = new Float32Array(n), ch = [0, 1, 2].map(() => new Float32Array(n))
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) ch[c][i] = px[i * 4 + c] * a + 255 * (1 - a)   // PNG transparan → di atas putih
    lum[i] = (ch[0][i] * 3 + ch[1][i] * 6 + ch[2][i]) / 10
  }
  const m1 = boxMean(lum, w, h, r); const paper = new Uint8Array(n); for (let i = 0; i < n; i++) paper[i] = lum[i] >= m1[i] * 0.95 ? 1 : 0
  const ratio = ch.map((v) => { const bg = boxMean(v, w, h, r, paper); return v.map((x, i) => Math.min(1, x / Math.max(1, bg[i] < 0 ? 255 : bg[i]))) })
  const dark = new Float32Array(n); for (let i = 0; i < n; i++) dark[i] = 1 - Math.min(ratio[0][i], ratio[1][i], ratio[2][i])
  const t = Math.min(0.6, Math.max(0.16, otsu(dark)) * (0.5 + strength / 100)); const lo = t * 0.7, hi = t * 1.3
  const alpha = new Float32Array(n); for (let i = 0; i < n; i++) alpha[i] = Math.min(1, Math.max(0, (dark[i] - lo) / (hi - lo)))

  // buang bintik yang jauh lebih kecil, dan bercak bayangan yang jauh lebih pucat, daripada goresan utama
  const label = new Int32Array(n), size = [0], peak = [0], stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (label[s] || alpha[s] <= 0) continue
    const id = size.length; let area = 0, top = 0; label[s] = id; stack.push(s)
    while (stack.length) {
      const i = stack.pop()!; area += alpha[i]; if (dark[i] > top) top = dark[i]; const x = i % w, y = (i - x) / w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue
        const j = Y * w + X; if (!label[j] && alpha[j] > 0) { label[j] = id; stack.push(j) }
      }
    }
    size.push(area); peak.push(top)
  }
  const big = size.reduce((a, b) => Math.max(a, b), 0); if (big < Math.max(20, n * 0.0002)) return null
  const min = Math.max(6, big * 0.004), pale = peak[size.indexOf(big)] * 0.55
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let i = 0; i < n; i++) {
    const a = size[label[i]] >= min && peak[label[i]] >= pale ? alpha[i] : 0; px[i * 4 + 3] = Math.round(a * 255)
    if (!a) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 0; continue }
    for (let c = 0; c < 3; c++) px[i * 4 + c] = Math.round(255 * Math.max(0, (ratio[c][i] - (1 - a)) / a))   // warna kertas dikeluarkan dari tepi goresan
    if (a > 0.15) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }

export const SIGN_TYPES = /^image\/(jpeg|png|webp)$/
export async function loadPhoto(file: File): Promise<HTMLImageElement> {
  if (!SIGN_TYPES.test(file.type)) throw new Error('Format foto harus JPG, JPEG, PNG, atau WEBP.')
  if (file.size > 15 * 1024 * 1024) throw new Error('Ukuran foto maksimal 15 MB.')
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url
  try { await img.decode() } catch { URL.revokeObjectURL(url); throw new Error('Foto tidak dapat dibaca. Coba foto lain.') }
  return img
}

/** Area foto (pecahan 0–1) → PNG transparan yang dipangkas ke goresan; maks. 800×400 dan ±300 KB agar ringan di dokumen. */
export function signatureFromPhoto(img: HTMLImageElement, area: Box, strength: number): string | null {
  const sw = img.naturalWidth * area.w, sh = img.naturalHeight * area.h; const k = Math.min(1, 1200 / Math.max(sw, sh))
  const c = canvas(sw * k, sh * k); const g = c.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(img, img.naturalWidth * area.x, img.naturalHeight * area.y, sw, sh, 0, 0, c.width, c.height)
  const d = g.getImageData(0, 0, c.width, c.height); const b = removePaper(d.data, c.width, c.height, strength); if (!b) return null
  g.putImageData(d, 0, 0)
  const m = 6, x = Math.max(0, b.x - m), y = Math.max(0, b.y - m), w = Math.min(c.width, b.x + b.w + m) - x, h = Math.min(c.height, b.y + b.h + m) - y
  for (let s = Math.min(1, 800 / w, 400 / h); ; s *= 0.8) {
    const o = canvas(w * s, h * s); const og = o.getContext('2d')!; og.imageSmoothingQuality = 'high'; og.drawImage(c, x, y, w, h, 0, 0, o.width, o.height)
    const url = o.toDataURL('image/png'); if (url.length < 390000 || s < 0.1) return url
  }
}
