import EN from './en.json'

/* Terjemahan ID → EN berbasis kamus (src/i18n/en.json, dibuat dari tools/i18n/extract.mjs).
   Teks dicocokkan utuh; teks dengan nilai dinamis memakai pola {0}, {1}. Data pengguna (nama customer, PN, deskripsi)
   tidak ada di kamus sehingga tidak ikut berubah. Tidak ada data yang dikirim ke layanan luar. */

const DICT = EN as Record<string, string>
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
const EXACT = new Map<string, string>()
const PATTERNS: { re: RegExp; order: number[]; out: string; fixed: number }[] = []
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

for (const [k, v] of Object.entries(DICT)) {
  const key = norm(k)
  if (!/\{\d+\}/.test(key)) { EXACT.set(key, v); continue }
  const order: number[] = []
  const src = key.split(/(\{\d+\})/).map((part) => {
    const m = /^\{(\d+)\}$/.exec(part)
    if (m) { order.push(+m[1]); return '(.+?)' }
    return escape(part)
  }).join('')
  PATTERNS.push({ re: new RegExp(`^${src}$`, 's'), order, out: v, fixed: key.replace(/\{\d+\}/g, '').length })
}
// pola dengan teks tetap terpanjang dicoba lebih dulu (lebih spesifik)
PATTERNS.sort((a, b) => b.fixed - a.fixed)

const MONTHS: Record<string, string> = { Mei: 'May', Agu: 'Aug', Okt: 'Oct', Des: 'Dec' }
const fixDates = (s: string) => s.replace(/\b(\d{1,2}) (Mei|Agu|Okt|Des) (\d{4})\b/g, (_, d: string, m: string, y: string) => `${d} ${MONTHS[m]} ${y}`)

const cache = new Map<string, string>()
function translateCore(text: string, depth = 0): string | null {
  const hit = EXACT.get(text)
  if (hit !== undefined) return hit
  if (depth > 1) return null
  for (const p of PATTERNS) {
    const m = p.re.exec(text)
    if (!m) continue
    const vals: string[] = []
    p.order.forEach((idx, i) => { const v = m[i + 1]; vals[idx] = translateCore(v, depth + 1) ?? v })
    return p.out.replace(/\{(\d+)\}/g, (_, i: string) => vals[+i] ?? '')
  }
  // teks gabungan "A · B · C" (mis. subjudul halaman): terjemahkan per bagian
  if (depth === 0 && text.includes(' · ')) {
    const parts = text.split(' · ')
    const done = parts.map((x) => translateCore(x.trim(), 1) ?? x)
    if (done.some((x, i) => x !== parts[i])) return done.join(' · ')
  }
  return null
}

/** Menerjemahkan satu teks tampilan ke EN. Spasi di awal/akhir dipertahankan; teks yang tidak dikenal dikembalikan apa adanya. */
export function tr(text: string): string {
  const core = norm(text)
  if (!core || !/[A-Za-z]/.test(core)) return text
  let out = cache.get(core)
  if (out === undefined) {
    out = fixDates(translateCore(core) ?? core)
    if (cache.size > 5000) cache.clear()
    cache.set(core, out)
  }
  if (out === core) return text
  const lead = /^\s*/.exec(text)![0], trail = /\s*$/.exec(text)![0]
  return lead + out + trail
}
