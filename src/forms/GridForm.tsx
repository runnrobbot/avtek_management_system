import type { CSSProperties, ReactNode } from 'react'
import { LAYOUTS } from './layoutPatch'
import logoUrl from '../assets/avtek-logo.png'

/* Renderer dokumen cetak berbasis grid workbook AT asli: lebar kolom, tinggi baris, merge cell, border, font, posisi logo/teks
   diambil dari layouts.ts (hasil tools/extract_forms.py). Data diikat lewat `Bound` yang dibangun dari print DTO — bukan dari model form internal. */
export interface Spec {
  key: 'RN' | 'DO' | 'JO' | 'RO' | 'PO' | 'RQ' | 'SQ'
  data: string[]                       // range sel berisi data sampel yang harus dikosongkan sebelum diisi
  items?: { first: number; last: number; mode: 'grow' | 'pages'; styleRow?: number }   // styleRow: baris template (nomor Excel) yang dipakai seragam untuk SEMUA baris item (mode grow)
  head?: [number, number]              // baris header kolom item (diulang di halaman lanjutan)
  logo: string                         // nama gambar logo pada drawing (posisi diambil dari sana)
  textBoxes?: string[]                 // nama textbox yang dirender
  overlays?: Record<string, { from: string; to: string; font?: number; pad?: number; grow?: boolean; align?: 'center' }>   // area teks bebas (mis. Comments) pada koordinat sel; grow = baris terakhir area dipanjangkan bila teks tidak muat
  tbAlign?: Record<string, 'left' | 'center' | 'right'>   // perataan textbox (default center)
  tbBorder?: Record<string, 'left' | 'box'>   // garis textbox (pemisah kotak header seperti di Excel)
  hr?: number[]                         // garis horizontal penuh di atas baris Excel ini (blok atas), mis. pemisah header dan judul
  fit?: string[]                       // sel teks panjang: dibungkus (maks. 3 baris) dan huruf dikecilkan agar muat di sel
  images?: Record<string, { from: string; to: string; dx?: number; h?: number }>   // area gambar (mis. tanda tangan digital) pada koordinat sel (dx = geser ke kanan px, h = tinggi px pengganti); harus di blok bawah bila form memiliki item
  merge?: Record<string, string>       // gabung sel kiri ke kanan (sel → range sebaris, mis. B46 → 'B46:D46'); garis kanan diambil dari sel terakhir
  add?: Record<string, { like: string; to: string; t?: string }>   // sel baru di area yang tertutup merge template (setelah merge dipersempit): gaya disalin dari sel `like`, rentang sampai `to`
  center?: string[]                    // sel yang dipaksa rata tengah (spasi di awal/akhir teks dibuang)
  padLeft?: Record<string, number>     // px tambahan padding kiri sel (mis. menggeser titik tengah teks rata tengah)
  valign?: Record<string, 'top' | 'bottom'>   // perataan vertikal sel (bawaan: tengah)
  nudge?: Record<string, number>       // px: geser teks sel ke bawah (+) / atas (−) tanpa mengubah tinggi baris & garis
  scale?: Record<string, number>       // pengali ukuran huruf label sel supaya huruf kapital muat di kotaknya (cetakan huruf kapital, Firman 30 Des)
  codeUp?: number                      // px (sebelum zoom): naikkan teks "Form AT-xxx" di bawah form (baris kosong terakhir template)
  itemSpan?: string[]                  // kolom item yang digabung ke bawah untuk baris berurutan dengan `_pkg` sama (harga paket RO); teks dari baris pertama di halaman itu
}
/* Baris item dengan kunci `_wide: 'B:G'` digabung dari kolom B sampai G (mis. Notes item RO); teks dari kolom pertama. */
export interface Bound { cells: Record<string, string>; /** pengali huruf per sel untuk dokumen ini (mis. alamat customer yang sangat panjang) */ scale?: Record<string, number>; items: Record<string, string>[]; text?: Record<string, string[]>; overlays?: Record<string, string[]>; images?: Record<string, string | null | undefined> }

const colN = (s: string) => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
const split = (a: string) => { const m = /^([A-Z]+)(\d+)$/.exec(a)!; return { c: colN(m[1]), r: +m[2], col: m[1] } }
function expand(ranges: string[]): Set<string> {
  const out = new Set<string>()
  const n2c = (n: number) => { let s = ''; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) } return s }
  ranges.forEach((rg) => { const [a, b] = rg.split(':'); const A = split(a), B = b ? split(b) : A; for (let r = A.r; r <= B.r; r++) for (let c = A.c; c <= B.c; c++) out.add(n2c(c) + r) })
  return out
}
const BORDER: Record<string, string> = { thin: '1px solid #000', medium: '2px solid #000', thick: '3px solid #000', hair: '1px dotted #000', dotted: '1px dotted #000', dashed: '1px dashed #000', double: '3px double #000', mediumDashed: '2px dashed #000', dashDot: '1px dashed #000' }
const FAM: Record<string, string> = { Calibri: 'Calibri, Carlito, Arial, sans-serif', Arial: 'Arial, "Liberation Sans", Helvetica, sans-serif', 'Times New Roman': '"Times New Roman", "Liberation Serif", serif' }
function css(st: Record<string, any>): CSSProperties {
  const o: CSSProperties = { fontSize: `${(st.sz || 11) * 96 / 72}px`, fontFamily: FAM[st.fam] || `"${st.fam}", Arial, sans-serif`, lineHeight: 1.15, padding: '0 3px', boxSizing: 'border-box' }
  if (st.b) o.fontWeight = 700; if (st.i) o.fontStyle = 'italic'; if (st.u) o.textDecoration = 'underline'; if (st.col) o.color = st.col; if (st.fill) o.background = st.fill
  if (st.bl) o.borderLeft = BORDER[st.bl] || '1px solid #000'; if (st.br) o.borderRight = BORDER[st.br] || '1px solid #000'; if (st.bt) o.borderTop = BORDER[st.bt] || '1px solid #000'; if (st.bb) o.borderBottom = BORDER[st.bb] || '1px solid #000'
  o.textAlign = st.h === 'center' || st.h === 'centerContinuous' ? 'center' : st.h === 'right' ? 'right' : 'left'
  o.verticalAlign = st.v === 'center' ? 'middle' : st.v === 'top' ? 'top' : 'bottom'
  if (st.wrap) { o.whiteSpace = 'pre-wrap'; o.wordBreak = 'break-word' } else { o.whiteSpace = 'pre'; o.overflow = 'visible' }
  if (st.ind) o.paddingLeft = 3 + st.ind * 9
  if (st.pt) o.paddingTop = st.pt
  return o
}
/** Penanda teks tebal di awal baris (judul catatan, judul kelompok item). */
export const BOLD = '\u0002'
/** Nominal yang digelapkan: seluruh sel dicetak hitam tanpa angka (PO/RO untuk Store, 0155). Dipakai sebagai mata uang dokumen. */
export const MASK = '\u0003'
const renderText = (v: string): ReactNode => {
  if (v === MASK) return null
  if (v.startsWith(BOLD)) return <b>{v.slice(1)}</b>
  if (v.includes('\u0001')) { const [sym, n] = v.split('\u0001'); return <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}><span>{sym}</span><span>{n}</span></span> }
  return v
}

/* Margin kiri-kanan (inci) yang menggantikan pageMargins workbook: RN (kiri 0,25" kanan 0) dan JO (kiri-kanan 0) di Excel menempel ke
   tepi kertas sehingga tercetak terlalu ke kiri / terpotong area tak-tercetak printer. Dibuat simetris; isi form diletakkan di tengah. */
const H_MARGIN: Partial<Record<Spec['key'], number>> = { RN: 0.3, JO: 0.3 }
/** Margin halaman efektif (inci) sebuah form grid. */
export function marginsOf(key: Spec['key']): { left: number; right: number; top: number; bottom: number } {
  const m = LAYOUTS[key].margins as { left?: number; right?: number; top?: number; bottom?: number }; const h = H_MARGIN[key]
  return { left: h ?? (m.left || 0), right: h ?? (m.right || 0), top: m.top || 0, bottom: m.bottom || 0 }
}
/** zoom agar area cetak muat di halaman A4 (margin dari pageMargins); fitToPage ⇒ selalu muat lebar; fixed ⇒ muat satu halaman. */
export function pageZoom(key: Spec['key'], fixed: boolean) {
  const L = LAYOUTS[key]; const m = marginsOf(key); const pw = (8.27 - (m.left || 0) - (m.right || 0)) * 96, ph = (11.69 - (m.top || 0) - (m.bottom || 0)) * 96
  let z = L.fitToPage ? pw / L.widthPx : Math.min(L.scale / 100, pw / L.widthPx)
  if (fixed) z = Math.min(z, ph / L.heightPx)
  return Math.round(z * 1000) / 1000
}

const OV_LH = 1.18, OV_CW = 0.52   // lebar rata-rata huruf KAPITAL Calibri ≈ 0,48 em (diukur di Chrome) + sedikit cadangan (cetakan huruf kapital sejak 30 Des)
const OV_MIN = 9                    // huruf overlay terkecil saat dirapatkan agar tetap satu halaman
const indentOf = (s: string) => (/^\s*[a-z][.)]\s/.test(s) ? 14 : 0)
/** Perkiraan jumlah baris teks terbungkus pada area overlay (lebar w px, huruf fs px). */
export const overlayLines = (lines: string[], w: number, fs: number) =>
  lines.reduce((n, s) => n + Math.max(1, Math.ceil((s.replace(BOLD, '').length * fs * OV_CW) / Math.max(20, w - 6 - indentOf(s)))), 0)
const sumW = (L: any, a: string, b: string) => { const A = split(a), B = split(b); return L.cols.slice(A.c - L.area.c1, B.c - L.area.c1 + 1).reduce((x: number, y: number) => x + y, 0) }
/** Tinggi tiap baris setelah area overlay "grow" dipanjangkan agar teks muat dengan huruf normal.
    Blok bawah dibatasi agar tetap muat satu halaman bersama header tabel; bila lebih, huruf overlay dikecilkan.
    maxBottom (opsional): batas tinggi blok bawah agar seluruh dokumen muat satu halaman; hanya dipakai bila huruf tetap ≥ OV_MIN. */
export function rowHeights(spec: Spec, bound: Bound, maxBottom?: number): number[] {
  const L = LAYOUTS[spec.key]; const rows = [...L.rows] as number[]; const r1 = L.area.r1
  const entries = Object.entries(spec.overlays || {}).filter(([k, o]) => o.grow && bound.overlays?.[k]?.length)
  if (!entries.length) return rows
  const sum = (a: number, b: number) => rows.slice(a, b).reduce((x, y) => x + y, 0)
  const m = L.margins; const page = ((11.69 - (m.top || 0) - (m.bottom || 0)) * 96 / pageZoom(spec.key, spec.items?.mode !== 'grow')) * 0.97
  const last = spec.items ? spec.items.last - r1 : rows.length - 1
  const hS = spec.head ? spec.head[0] - r1 : 0, hE = spec.head ? spec.head[1] - r1 : -1
  for (const [k, o] of entries) {
    const A = split(o.from), B = split(o.to); const w = sumW(L, o.from, o.to); const h = sum(A.r - r1, B.r - r1 + 1)
    const base = o.font ?? 10; const need = overlayLines(bound.overlays![k], w, base) * base * OV_LH + 6
    if (need <= h) continue
    const end = B.r - r1; let extra = need - h
    if (end > last) extra = Math.min(extra, Math.max(0, page - sum(hS, hE + 1) - sum(last + 1, rows.length) - (rows[last] || 20) - 8))   // blok bawah + header + 1 baris item
    else extra = Math.min(extra, 420)
    if (maxBottom !== undefined && end > last) {
      const over = sum(last + 1, rows.length) + extra - maxBottom
      if (over > 0) { const hNew = h + extra - over; if (hNew >= h && (hNew - 6) / (need - 6) * base >= OV_MIN) extra -= over }
    }
    rows[end] += extra
  }
  return rows
}

/** Semua form bertabel item: 10 baris per halaman, selalu tampil 10 (sisanya kosong); header dan footer lengkap di tiap halaman (Firman 1 Jan 2027). */
export const ITEM_ROWS = 10
/** Bagi baris per 10. head = baris yang tidak boleh terpisah dari baris sesudahnya (judul header); gap = baris kosong pemisah, dibuang bila jatuh di awal halaman. */
export function chunkRows<T>(rows: T[], o: { head?: (r: T) => boolean; gap?: (r: T) => boolean } = {}): T[][] {
  const out: T[][] = [[]]
  rows.forEach((r, i) => {
    let p = out[out.length - 1]
    if (p.length === ITEM_ROWS || (p.length === ITEM_ROWS - 1 && i < rows.length - 1 && o.head?.(r))) out.push(p = [])
    if (!p.length && out.length > 1 && o.gap?.(r)) return
    p.push(r)
  })
  return out
}
/** Tinggi baris tiap halaman disamakan jumlahnya supaya letak footer sama di semua halaman. */
export function evenRows(pages: number[][]): number[][] {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0); const max = Math.max(...pages.map(sum))
  return pages.map((p) => p.map((h) => h + (max - sum(p)) / p.length))
}
/** Ruang nomor halaman di tepi bawah kertas (px); tanpa nomor halaman cukup tepi yang tidak tercetak printer. */
export const PAGE_NO_SPACE = 28
const EDGE = 20
/** Satu halaman form: baris itemnya, tinggi tiap baris (hanya bila lebih dari satu halaman), zoom, dan batas tinggi blok bawah. */
export interface Part { rows: Record<string, string>[]; heights?: number[]; zoom: number; fitBottom?: number }
const colLetter = (a: string) => a.replace(/\d+/g, '')
/** Baris template untuk baris item ke-i dari n: baris terakhir memakai baris template terakhir (garis penutup tabel). */
const templateRow = (i: number, n: number, f: number, l: number) => (i === n - 1 ? l : Math.min(f + i, Math.max(f, l - 1)))
/** Estimasi tinggi tiap baris item (px, sebelum zoom): baris template atau jumlah baris teks terbungkus × tinggi huruf, mana yang lebih besar. */
export function itemHeights(spec: Spec, bound: Bound, rows = bound.items): number[] {
  const L = LAYOUTS[spec.key]; const f = spec.items!.first - L.area.r1, l = spec.items!.last - L.area.r1
  const fs = (c: any) => (L.styles[c.s].sz || 11) * 96 / 72; const RH = rowHeights(spec, bound)
  return rows.map((it, i) => {
    const tr = spec.items!.styleRow ? spec.items!.styleRow - L.area.r1 : templateRow(i, rows.length, f, l); let h = RH[tr]
    const wd = it._wide ? it._wide.split(':').map(colN) : null
    L.cells.filter((c: any) => c.r === tr).forEach((c: any) => { const txt = (it[colLetter(c.a)] || '').replace('\u0001', ' ').replace(BOLD, ''); if (!txt || spec.fit?.includes(c.a)) return; const px = fs(c); const span = wd && colN(colLetter(c.a)) === wd[0] ? wd[1] - wd[0] + 1 : c.cs; const w = L.cols.slice(c.c, c.c + span).reduce((x: number, y: number) => x + y, 0) - 8; const cpl = Math.max(4, Math.floor(w / (px * 0.64))); const lines = txt.split('\n').reduce((n: number, s: string) => n + Math.max(1, Math.ceil(s.length / cpl)), 0); h = Math.max(h, lines * px * 1.22 + 3) })
    return h
  })
}
/** Halaman form bertabel item: 10 baris per halaman dengan header dan footer lengkap. Bila teks panjang membuat satu halaman tidak muat di A4,
    catatan dirapatkan dulu (huruf ≥ OV_MIN), lalu seluruh form dikecilkan; zoom sama di semua halaman. */
export function paginate(spec: Spec, bound: Bound): Part[] {
  const L = LAYOUTS[spec.key]; const r1 = L.area.r1; const f = spec.items!.first - r1, l = spec.items!.last - r1
  const grow = spec.items!.mode === 'grow'
  const pages = chunkRows(bound.items, { head: (r) => !!r._head, gap: (r) => !!r._gap }).map((p) => [...p, ...Array.from({ length: ITEM_ROWS - p.length }, () => ({}))])
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const heights = evenRows(pages.map((p) => itemHeights(spec, bound, p)))
  const RH = rowHeights(spec, bound); const fixed = sum(RH.slice(0, f)) + sum(heights[0]); let bottom = sum(RH.slice(l + 1))
  const m = marginsOf(spec.key); let zoom = pageZoom(spec.key, !grow)
  const code = ['RN', 'DO', 'RO'].includes(spec.key) ? Math.max(0, 16 - (spec.codeUp ?? 0)) + (spec.key === 'RO' ? 14 : 0) : 0   // teks "Form AT-xxx" dan bingkai RO
  const avail = ((11.69 - m.top - m.bottom) * 96 - code - Math.max(0, (pages.length > 1 ? PAGE_NO_SPACE : EDGE) - m.bottom * 96)) * (grow ? 0.97 : 1)
  let fitBottom: number | undefined
  if ((fixed + bottom) * zoom > avail) {
    const room = avail / zoom - fixed; const fitted = sum(rowHeights(spec, bound, room).slice(l + 1))
    if (fitted < bottom) { fitBottom = room; bottom = fitted }
    zoom = Math.min(zoom, Math.floor((avail / (fixed + bottom)) * 1000) / 1000)
  }
  return pages.map((rows, k) => ({ rows, zoom, fitBottom, heights: pages.length > 1 ? heights[k] : undefined }))
}

export function GridForm({ spec, bound, itemsChunk, part }: { spec: Spec; bound: Bound; itemsChunk?: Record<string, string>[]; part?: Part }) {
  const L = LAYOUTS[spec.key]; const r1 = L.area.r1; const RH = rowHeights(spec, bound, part?.fitBottom)
  const data = expand(spec.data)
  const byRC: Record<string, any> = {}; const covered = new Set<string>()
  const extraStyles: Record<string, any> = {}
  const cells = L.cells.map((c: any) => {
    const rg = spec.merge?.[c.a]; if (!rg) return c
    const cs = split(rg.split(':')[1]).c - split(rg.split(':')[0]).c + 1
    const lastCell = L.cells.find((x: any) => x.r === c.r && x.c === c.c + cs - 1)
    const id = `m:${c.a}`; extraStyles[id] = { ...L.styles[c.s], br: lastCell ? L.styles[lastCell.s].br : L.styles[c.s].br }
    return { ...c, cs, s: id }
  })
  Object.entries(spec.add ?? {}).forEach(([a, o]) => {
    const like = L.cells.find((x: any) => x.a === o.like); const A = split(a), B = split(o.to)
    cells.push({ a, r: A.r - r1, c: A.c - L.area.c1, rs: B.r - A.r + 1, cs: B.c - A.c + 1, t: o.t ?? null, s: like.s, nf: 0 })
  })
  cells.forEach((c: any) => { byRC[c.r + ',' + c.c] = c; for (let i = 0; i < c.rs; i++) for (let j = 0; j < c.cs; j++) if (i || j) covered.add(c.r + i + ',' + (c.c + j)) })
  const ncols = L.cols.length
  const f = spec.items ? spec.items.first - r1 : -1, l = spec.items ? spec.items.last - r1 : -1
  const shown = part?.rows ?? itemsChunk ?? bound.items
  const count = Math.max(ITEM_ROWS, shown.length)
  const hStart = spec.head ? spec.head[0] - r1 : f, hEnd = spec.head ? spec.head[1] - r1 : f - 1
  // harga paket: baris item berurutan dengan _pkg sama digabung (rowSpan) pada kolom itemSpan, per halaman
  const spanOf: Record<number, number> = {}; const spanHidden = new Set<number>()
  if (spec.itemSpan) for (let i = 0; i < shown.length; i++) {
    const g = shown[i]._pkg; if (!g || (i > 0 && shown[i - 1]._pkg === g)) continue
    let j = i; while (j + 1 < shown.length && shown[j + 1]._pkg === g) j++
    if (j > i) { spanOf[i] = j - i + 1; for (let k = i + 1; k <= j; k++) spanHidden.add(k) }
  }
  const styleCache: Record<string, CSSProperties> = {}
  const sty = (id: string) => (styleCache[id] ||= css(extraStyles[id] ?? L.styles[id]))
  const cellText = (c: any, itemIdx?: number): string => {
    const col = colLetter(c.a)
    if (itemIdx !== undefined) return shown[itemIdx]?.[col] ?? ''
    if (c.a in bound.cells) return bound.cells[c.a]
    if (data.has(c.a)) return ''
    return c.t ?? ''
  }
  const row = (tr: number, key: string, itemIdx?: number) => (
    <tr key={key} style={{ height: (itemIdx !== undefined ? part?.heights?.[itemIdx] : undefined) ?? RH[tr] }}>
      {Array.from({ length: ncols }, (_, ci) => ci).filter((ci) => !covered.has(tr + ',' + ci)).map((ci) => {
        const c = byRC[tr + ',' + ci]
        if (!c) return <td key={'e' + ci} style={{ padding: 0 }} />
        const span = itemIdx !== undefined && !!spec.itemSpan?.includes(colLetter(c.a))
        if (span && spanHidden.has(itemIdx)) return null
        const wide = itemIdx !== undefined && shown[itemIdx]?._wide ? shown[itemIdx]._wide.split(':').map(colN) : null
        const cn = colN(colLetter(c.a))
        if (wide && cn > wide[0] && cn <= wide[1]) return null
        const wideCs = wide && cn === wide[0] ? wide[1] - wide[0] + 1 : 0
        const centered = itemIdx === undefined && !!spec.center?.includes(c.a)
        const txt = centered ? cellText(c, itemIdx).trim() : cellText(c, itemIdx)
        const st = { ...sty(c.s) }
        if (txt === MASK) st.background = '#000'
        if (wideCs) { const last = byRC[tr + ',' + (ci + wideCs - 1)]; if (last) st.borderRight = sty(last.s).borderRight }
        if (centered) st.textAlign = 'center'
        if (itemIdx === undefined && spec.scale?.[c.a]) st.fontSize = `${(parseFloat(String(st.fontSize)) * spec.scale[c.a]).toFixed(1)}px`
        if (itemIdx === undefined && bound.scale?.[c.a]) st.fontSize = `${(parseFloat(String(st.fontSize)) * bound.scale[c.a]).toFixed(1)}px`
        if (itemIdx === undefined && spec.padLeft?.[c.a]) st.paddingLeft = 3 + spec.padLeft[c.a]
        if (itemIdx === undefined && spec.valign?.[c.a]) { st.verticalAlign = spec.valign[c.a]; if (spec.valign[c.a] === 'bottom') st.paddingBottom = 2 }
        if (itemIdx !== undefined) { st.whiteSpace = 'pre-wrap'; st.wordBreak = 'break-word'; st.overflow = 'hidden' }
        if (spec.fit?.includes(c.a) && txt) {
          // teks panjang (mis. JO-HR.0001/CGK/HR3604360/12/26, nama customer panjang): turun baris lalu dikecilkan bila perlu
          const w = L.cols.slice(ci, ci + (c.cs || 1)).reduce((x: number, y: number) => x + y, 0) - 8
          const h = RH.slice(tr, tr + (c.rs || 1)).reduce((x: number, y: number) => x + y, 0) - 2
          const base = parseFloat(String(st.fontSize)) || 14; let fs = base
          const k = itemIdx !== undefined ? 0.75 : st.fontWeight === 700 ? 0.6 : 0.55   // sel item (mis. SN di RN): perkiraan lebih longgar agar tinggi baris tetap
          const lines = (f: number) => Math.ceil((txt.length * f * k) / Math.max(20, w))
          while (fs > base * 0.55 && (lines(fs) * fs * 1.1 > h || (itemIdx !== undefined && lines(fs) > 2))) fs -= 0.5
          Object.assign(st, { fontSize: `${fs}px`, lineHeight: 1.1, whiteSpace: 'pre-wrap', wordBreak: 'normal', overflow: 'hidden', overflowWrap: 'anywhere' })
        }
        if (txt.includes('\u0001')) {
          st.whiteSpace = 'nowrap'; st.overflow = 'hidden'
          // angka panjang (mis. IDR 19,394,085,936 tebal) dikecilkan agar tidak terpotong di sel
          const w = L.cols.slice(ci, ci + (c.cs || 1)).reduce((x: number, y: number) => x + y, 0) - 8
          const fsz = parseFloat(String(st.fontSize)) || 14; const need = (txt.length + 1) * fsz * (st.fontWeight === 700 ? 0.6 : 0.55)
          if (need > w) st.fontSize = `${Math.max(fsz * 0.7, (fsz * w) / need).toFixed(1)}px`
        }
        const dy = itemIdx === undefined ? spec.nudge?.[c.a] : undefined
        if (span && spanOf[itemIdx!]) st.verticalAlign = 'middle'
        return <td key={c.a} rowSpan={span && spanOf[itemIdx!] ? spanOf[itemIdx!] : c.rs > 1 ? c.rs : undefined} colSpan={wideCs > 1 ? wideCs : c.cs > 1 ? c.cs : undefined} style={st}>{dy ? <span style={{ position: 'relative', top: dy }}>{renderText(txt)}</span> : renderText(txt)}</td>
      })}
    </tr>
  )
  const colgroup = <colgroup>{L.cols.map((w: number, i: number) => <col key={i} style={{ width: w }} />)}</colgroup>
  const tbl = (children: ReactNode, k: string) => <table key={k} style={{ borderCollapse: 'collapse', tableLayout: 'fixed', width: L.widthPx }}>{colgroup}{children}</table>
  const rowsOf = (a: number, b: number, pre: string) => Array.from({ length: Math.max(0, b - a) }, (_, i) => row(a + i, pre + (a + i)))
  const cum = (arr: number[], n: number) => arr.slice(0, n).reduce((x, y) => x + y, 0)
  const cellBox = (a: string) => { const q = split(a); return { x: cum(L.cols, q.c - L.area.c1), y: cum(RH, q.r - r1) } }
  const img = (name: string) => L.images.find((i: any) => i.name === name)
  const lg = img(spec.logo)
  const decor = (
    <>
      {lg && <img src={logoUrl} alt="AVTEK" style={{ position: 'absolute', left: lg.x, top: lg.y, width: lg.w, height: lg.h, objectFit: 'contain' }} />}
      {(spec.hr || []).map((r) => <div key={'hr' + r} style={{ position: 'absolute', left: 0, width: L.widthPx, top: cum(RH, r - r1) - 0.5, borderTop: '1px solid #000' }} />)}
      {(spec.textBoxes || []).map((n) => {
        const tb = img(n); if (!tb) return null
        const hrBelow = (spec.hr || []).map((r) => cum(RH, r - r1)).filter((y) => y >= tb.y + tb.h - 8).sort((a, b) => a - b)[0]
        const paras: { runs: any[]; al?: string }[] = bound.text?.[n] ? bound.text[n].map((t) => ({ runs: [{ t, sz: tb.paras[0]?.runs[0]?.sz || 10, b: 0 }], al: tb.paras[0]?.al })) : tb.paras
        return <div key={n} data-textbox={n} style={{ position: 'absolute', left: tb.x, top: tb.y, width: tb.w, height: spec.tbBorder?.[n] === 'left' && hrBelow ? hrBelow - tb.y : tb.h, fontFamily: FAM.Arial, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', paddingTop: 2, boxSizing: 'border-box', ...(spec.tbBorder?.[n] === 'box' ? { border: '1px solid #000' } : spec.tbBorder?.[n] === 'left' ? { borderLeft: '1px solid #000' } : {}), paddingLeft: spec.tbAlign?.[n] === 'left' ? 4 : 0, textAlign: (spec.tbAlign?.[n] ?? (paras[0]?.al === 'l' ? 'left' : paras[0]?.al === 'r' ? 'right' : 'center')) as any }}>
          {paras.map((q, i) => <div key={i} style={{ lineHeight: 1.12, whiteSpace: 'pre-wrap', fontSize: `${Math.max(...q.runs.map((r: any) => r.sz || 10)) * 96 / 72}px` }}>{q.runs.map((r: any, k: number) => <span key={k} style={{ fontSize: `${r.sz * 96 / 72}px`, fontWeight: r.b ? 700 : 400, fontStyle: r.i ? 'italic' : 'normal' }}>{r.t}</span>)}</div>)}
        </div>
      })}
    </>
  )
  const bottomY0 = cum(RH, l + 1)
  const hStartRow = spec.head ? spec.head[0] - r1 : f
  const overlayNode = (inTop: boolean) => Object.entries(spec.overlays || {}).map(([k, o]) => {
    const lines = bound.overlays?.[k] || []; if (!lines.length) return null
    if (spec.items && (split(o.from).r - r1 < hStartRow) !== inTop) return null
    const A = cellBox(o.from), B = cellBox(o.to); const w = B.x - A.x + L.cols[split(o.to).c - L.area.c1], h = B.y - A.y + RH[split(o.to).r - r1]
    const base = o.font ?? 10; const fit = Math.floor(((h - 4) / (overlayLines(lines, w, base) * OV_LH)) * 10) / 10
    const fs = Math.max(6.5, Math.min(base, fit))
    return <div key={k} data-overlay={k} style={{ position: 'absolute', left: A.x + (o.pad ?? 3), top: A.y - (spec.items && !inTop ? bottomY0 : 0) + 1, width: w - 6, height: h, overflow: 'hidden', fontFamily: FAM.Calibri, fontSize: `${fs}px`, lineHeight: OV_LH, whiteSpace: 'pre-wrap', textAlign: o.align ?? 'left' }}>
      {lines.map((s, i) => <div key={i} style={{ fontWeight: s.startsWith(BOLD) ? 700 : 400, paddingLeft: indentOf(s) }}>{(indentOf(s) ? s.replace(BOLD, '').trim() : s.replace(BOLD, '').trimEnd()) || '\u00a0'}</div>)}
    </div>
  })
  const overlays = overlayNode(false)
  // form tanpa tabel item (JO): dipatok dari bawah agar tanda tangan ikut turun saat teks panjang memperlebar baris di atasnya
  const pics = Object.entries(spec.images || {}).map(([k, o]) => {
    const src = bound.images?.[k]; if (!src) return null
    const A = cellBox(o.from), B = cellBox(o.to); const w = B.x - A.x + L.cols[split(o.to).c - L.area.c1], h = o.h ?? B.y - A.y + L.rows[split(o.to).r - r1]
    return <img key={k} data-image={k} src={src} alt="" style={{ position: 'absolute', left: A.x + 2 + (o.dx ?? 0), ...(spec.items ? { top: A.y - bottomY0 + 2 } : { bottom: cum(RH, RH.length) - A.y - h + 2 }), width: w - 4, height: h - 4, objectFit: 'contain', objectPosition: 'center' }} />
  })
  if (!spec.items) return <div style={{ position: 'relative', width: L.widthPx, color: '#000' }}>{tbl(<tbody>{rowsOf(0, L.rows.length, 'r')}</tbody>, 'one')}{decor}{overlays}{pics}</div>
  return (
    <div style={{ width: L.widthPx, color: '#000' }}>
      <div style={{ position: 'relative' }}>{tbl(<tbody>{rowsOf(0, hStart, 'r')}</tbody>, 'top')}{decor}{overlayNode(true)}</div>
      {tbl(<><thead>{rowsOf(hStart, hEnd + 1, 'h')}</thead><tbody>{Array.from({ length: count }, (_, i) => row(spec.items!.styleRow ? spec.items!.styleRow - r1 : templateRow(i, count, f, l), 'i' + i, i))}</tbody></>, 'items')}
      <div style={{ position: 'relative' }} data-part="bottom">{tbl(<tbody>{rowsOf(l + 1, L.rows.length, 'b')}</tbody>, 'bottom')}{overlays}{pics}</div>
    </div>
  )
}
export { logoUrl }
