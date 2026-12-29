/* Foto tanda tangan (JPG/PNG) → tinta saja, latar transparan. Seluruhnya diproses di browser. */

export interface Box { x: number; y: number; w: number; h: number }

/** Rata-rata kotak (2r+1)² lewat integral image; hanya piksel dengan mask = 1 (−1 bila tidak ada). */
function boxMean(v: Float32Array, w: number, h: number, r: number, mask: Uint8Array): Float32Array {
  const W = w + 1, S = new Float64Array(W * (h + 1)), N = new Float64Array(W * (h + 1))
  for (let y = 0; y < h; y++) for (let x = 0, s = 0, n = 0; x < w; x++) {
    const i = y * w + x; if (mask[i]) { s += v[i]; n++ }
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

/** Filter maksimum (sign 1) / minimum (sign −1) kotak (2r+1)², per baris lalu per kolom. */
function extreme(v: Float32Array, w: number, h: number, r: number, sign: 1 | -1): Float32Array {
  const pass = (src: Float32Array, len: number, lines: number, step: number, next: number) => {
    const out = new Float32Array(src.length), q = new Int32Array(len)
    for (let l = 0; l < lines; l++) {
      const o = l * next; let a = 0, b = 0
      for (let i = 0; i < len + r; i++) {
        if (i < len) { const x = src[o + i * step] * sign; while (b > a && src[o + q[b - 1] * step] * sign <= x) b--; q[b++] = i }
        if (i >= r) { while (q[a] < i - 2 * r) a++; out[o + (i - r) * step] = src[o + q[a] * step] }
      }
    }
    return out
  }
  return pass(pass(v, w, h, 1, w), h, w, w, 1)
}
/** Warna kertas tanpa goresan (closing): goresan tipis tertutup, sedangkan batas bayangan, tepi kertas, dan meja tetap pada tempatnya. */
function paperColor(v: Float32Array, w: number, h: number, r: number, inside: Uint8Array): Float32Array {
  const hi = extreme(v.map((x, i) => (inside[i] ? x : 0)), w, h, r, 1)
  return extreme(hi.map((x, i) => (inside[i] ? x : 255)), w, h, r, -1)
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

/** Goresan terpisah: luas, kepekatan tertinggi, ketebalan (jari-jari terbesar), menyentuh tepi, dan kotaknya. */
interface Blob { area: number; top: number; thick: number; edge: boolean; x0: number; y0: number; x1: number; y1: number }
function blobs(alpha: Float32Array, dark: Float32Array, w: number, h: number): { label: Int32Array; list: Blob[] } {
  const n = w * h
  // jarak ke luar goresan (chamfer) → ketebalan; meja, bayangan, dan tepi kertas jauh lebih tebal daripada goresan pena
  const dist = new Float32Array(n)
  const near = (i: number, x: number, y: number, sx: number) => {
    let d = 1e6; if (x - sx >= 0 && x - sx < w) d = Math.min(d, dist[i - sx] + 1)
    const Y = y - sx; if (Y >= 0 && Y < h) { d = Math.min(d, dist[i - sx * w] + 1); if (x > 0) d = Math.min(d, dist[i - sx * w - 1] + 1.4); if (x < w - 1) d = Math.min(d, dist[i - sx * w + 1] + 1.4) }
    return d
  }
  for (let i = 0; i < n; i++) dist[i] = alpha[i] > 0.3 ? near(i, i % w, Math.floor(i / w), 1) : 0
  for (let i = n - 1; i >= 0; i--) if (dist[i]) dist[i] = Math.min(dist[i], near(i, i % w, Math.floor(i / w), -1))
  const label = new Int32Array(n), list: Blob[] = [{ area: 0, top: 0, thick: 0, edge: false, x0: 0, y0: 0, x1: -1, y1: -1 }], stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (label[s] || alpha[s] <= 0) continue
    const id = list.length, b: Blob = { area: 0, top: 0, thick: 0, edge: false, x0: w, y0: h, x1: -1, y1: -1 }; label[s] = id; stack.push(s)
    while (stack.length) {
      const i = stack.pop()!; const x = i % w, y = (i - x) / w
      b.area += alpha[i]; if (dark[i] > b.top) b.top = dark[i]; if (dist[i] > b.thick) b.thick = dist[i]
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) b.edge = true
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue
        const j = Y * w + X; if (!label[j] && alpha[j] > 0) { label[j] = id; stack.push(j) }
      }
    }
    list.push(b)
  }
  return { label, list }
}

/** Ubah piksel RGBA (di tempat): kertas → transparan, tinta tetap berwarna asli. Cahaya tidak rata dibagi dengan warna kertas di tempat yang sama.
 *  Piksel yang sudah transparan = di luar foto. strength 0–100 (bawaan 50): makin besar makin banyak noda / garis tipis yang dibuang.
 *  Mengembalikan kotak goresan tanda tangan, null bila tidak terbaca. */
export function removePaper(px: Uint8ClampedArray, w: number, h: number, strength = 50): Box | null {
  const n = w * h, r = Math.max(6, Math.round(Math.max(w, h) * 0.025))
  const inside = new Uint8Array(n); let ch: Float32Array[] = [0, 1, 2].map(() => new Float32Array(n))
  for (let i = 0; i < n; i++) {
    inside[i] = px[i * 4 + 3] > 250 ? 1 : 0; for (let c = 0; c < 3; c++) ch[c][i] = px[i * 4 + c]
  }
  ch = ch.map((v) => boxMean(v, w, h, 1, inside))   // redam bintik kamera (foto remang)
  const ratio = ch.map((v) => {
    const bg = paperColor(v, w, h, r, inside); const q = v.map((x, i) => x / Math.max(1, bg[i]))
    const mid = [...q.filter((_, i) => inside[i] && i % 7 === 0)].sort((x, y) => x - y); const m = mid[mid.length >> 1] || 1   // bintik membuat kertas sedikit di bawah 1
    return q.map((x) => Math.min(1, x / m))
  })
  const dark = new Float32Array(n); for (let i = 0; i < n; i++) dark[i] = inside[i] ? 1 - Math.min(ratio[0][i], ratio[1][i], ratio[2][i]) : 0
  const ramp = (t: number) => dark.map((d) => Math.min(1, Math.max(0, (d - t * 0.7) / (t * 0.6))))
  const maxThick = Math.max(6, Math.min(w, h) * 0.045)
  // goresan utama = luas dan pekat; lipatan kertas panjang tetapi pucat, benda di tepi foto dikurangi bobotnya
  const score = (b: Blob) => (b.thick <= maxThick ? b.area * b.top * b.top * (b.edge ? 0.2 : 1) : 0)
  const main = (l: Blob[]) => l.reduce((a, b) => (score(b) > score(a) ? b : a), l[0])

  // 1) kira-kira dulu untuk mengetahui kepekatan tinta; 2) ambang mengikuti kepekatan itu sehingga tekstur kertas dan bayangan tidak ikut
  const t0 = Math.max(0.16, otsu(dark)); let first: ReturnType<typeof blobs> | null = null, m0: Blob | null = null, best = 0
  for (const k of [1, 1.35, 1.8, 2.4]) {   // bintik kamera & tekstur pecah di banyak tempat; tanda tangan menonjol sebagai goresan utama
    const b = blobs(ramp(t0 * k), dark, w, h), m = main(b.list); if (m.area < Math.max(20, n * 0.0002)) continue
    const share = score(m) / b.list.reduce((x, y) => x + (y.thick <= maxThick ? y.area * y.top * y.top : 0), 0)
    if (share > best * 1.15) { best = share; first = b; m0 = m }
  }
  if (!first || !m0) return null
  const id0 = first.list.indexOf(m0); const hist = new Uint32Array(101); let cnt = 0
  for (let i = 0; i < n; i++) if (first.label[i] === id0) { hist[Math.round(dark[i] * 100)]++; cnt++ }
  let ink = 100; for (let c = 0; ink > 0 && c + hist[ink] < cnt * 0.3; ink--) c += hist[ink]
  const alpha = ramp(Math.max(0.1, (ink / 100) * (0.25 + 0.45 * (strength / 100))))
  const { label, list } = blobs(alpha, dark, w, h); const big = main(list); if (big.area < 20) return null
  const gx = (big.x1 - big.x0) * 0.6 + 10, gy = (big.y1 - big.y0) * 0.9 + 10   // coretan lain harus berdekatan dengan goresan utama
  const keep = list.map((b) => b === big || (b.area >= Math.max(6, big.area * 0.004) && b.top >= big.top * 0.55 && b.thick <= maxThick && !(b.edge && b.area < big.area * 0.3)
    && b.x1 >= big.x0 - gx && b.x0 <= big.x1 + gx && b.y1 >= big.y0 - gy && b.y0 <= big.y1 + gy))
  keep[0] = false
  for (let i = 0; i < n; i++) {
    const a = keep[label[i]] ? alpha[i] : 0; px[i * 4 + 3] = Math.round(a * 255)
    for (let c = 0; c < 3; c++) px[i * 4 + c] = a ? Math.round(255 * Math.max(0, (ratio[c][i] - (1 - a)) / a)) : 0   // warna kertas dikeluarkan dari tepi goresan
  }
  const k = list.filter((_, i) => keep[i]); const x0 = Math.min(...k.map((b) => b.x0)), y0 = Math.min(...k.map((b) => b.y0))
  return { x: x0, y: y0, w: Math.max(...k.map((b) => b.x1)) - x0 + 1, h: Math.max(...k.map((b) => b.y1)) - y0 + 1 }
}

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c }
const ctx = (c: HTMLCanvasElement) => { const g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; return g }

export const SIGN_TYPES = /^image\/(jpeg|png|webp)$/
/** Foto → canvas berlatar putih (PNG transparan ikut terbaca), sisi terpanjang maks. 2400 px. */
export async function loadPhoto(file: File): Promise<HTMLCanvasElement> {
  if (!SIGN_TYPES.test(file.type)) throw new Error('Format foto harus JPG, JPEG, PNG, atau WEBP.')
  if (file.size > 15 * 1024 * 1024) throw new Error('Ukuran foto maksimal 15 MB.')
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url
  try { await img.decode() } catch { throw new Error('Foto tidak dapat dibaca. Coba foto lain.') } finally { URL.revokeObjectURL(url) }
  const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight)); const c = canvas(img.naturalWidth * k, img.naturalHeight * k); const g = ctx(c)
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
  return c
}

/** Bingkai template tanda tangan 3 : 1, mengikuti kolom tanda tangan pada form (JO, RN, MT). Posisi: pusat (px foto), lebar bingkai (px foto), putaran (derajat). */
export const SIGN_RATIO = 3
export interface Frame { cx: number; cy: number; w: number; rot: number }
/** Gambar foto sesuai bingkai; bingkai menempati W × H di tengah canvas g. */
export function drawFramed(g: CanvasRenderingContext2D, photo: HTMLCanvasElement, f: Frame, W: number) {
  const k = W / f.w; g.save(); g.translate(g.canvas.width / 2, g.canvas.height / 2); g.scale(k, k); g.rotate((f.rot * Math.PI) / 180); g.drawImage(photo, -f.cx, -f.cy); g.restore()
}
/** Cari tanda tangan di foto lalu paskan bingkainya (sekitar 90% terisi); tanpa hasil → seluruh foto. */
export function autoFrame(photo: HTMLCanvasElement, rot = 0): Frame {
  const a = (rot * Math.PI) / 180, C = Math.abs(Math.cos(a)), S = Math.abs(Math.sin(a)); const pw = photo.width * C + photo.height * S, ph = photo.width * S + photo.height * C
  const k = Math.min(1, 800 / Math.max(pw, ph)); const c = canvas(pw * k, ph * k); const g = ctx(c)
  drawFramed(g, photo, { cx: photo.width / 2, cy: photo.height / 2, w: pw, rot }, pw * k)
  const d = g.getImageData(0, 0, c.width, c.height); const b = removePaper(d.data, c.width, c.height)
  if (!b) return { cx: photo.width / 2, cy: photo.height / 2, w: Math.max(pw, ph * SIGN_RATIO), rot }
  const dx = (b.x + b.w / 2 - c.width / 2) / k, dy = (b.y + b.h / 2 - c.height / 2) / k   // putar balik ke koordinat foto
  return { cx: photo.width / 2 + dx * Math.cos(a) + dy * Math.sin(a), cy: photo.height / 2 - dx * Math.sin(a) + dy * Math.cos(a), w: Math.max(b.w, b.h * SIGN_RATIO) / k / 0.9, rot }
}

/** Isi bingkai → PNG transparan 900×300 seukuran template, persis seperti di bingkai; ±300 KB agar ringan di dokumen. null bila tidak terbaca. */
export function signatureFromPhoto(photo: HTMLCanvasElement, f: Frame, strength: number): string | null {
  const W = 900, H = W / SIGN_RATIO; const c = canvas(W, H); const g = ctx(c); drawFramed(g, photo, f, W)
  const d = g.getImageData(0, 0, W, H); if (!removePaper(d.data, W, H, strength)) return null
  g.putImageData(d, 0, 0)
  for (let s = 1; ; s *= 0.8) {
    const o = canvas(W * s, H * s); ctx(o).drawImage(c, 0, 0, o.width, o.height)
    const url = o.toDataURL('image/png'); if (url.length < 390000 || s < 0.2) return url
  }
}
