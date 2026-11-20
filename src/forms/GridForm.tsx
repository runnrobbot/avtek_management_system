import type { CSSProperties, ReactNode } from 'react'
import { LAYOUTS } from './layouts'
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
  overlays?: Record<string, { from: string; to: string; font?: number; pad?: number }>   // area teks bebas (mis. Comments) pada koordinat sel
  images?: Record<string, { from: string; to: string }>   // area gambar (mis. tanda tangan digital) pada koordinat sel; harus di blok bawah bila form memiliki item
}
export interface Bound { cells: Record<string, string>; items: Record<string, string>[]; text?: Record<string, string[]>; overlays?: Record<string, string[]>; images?: Record<string, string | null | undefined> }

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
  return o
}
const renderText = (v: string): ReactNode => {
  if (v.includes('\u0001')) { const [sym, n] = v.split('\u0001'); return <span style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}><span>{sym}</span><span>{n}</span></span> }
  return v
}

export const getLayout = (key: Spec['key']) => LAYOUTS[key]
/** zoom agar area cetak muat di halaman A4 (margin dari pageMargins); fitToPage ⇒ selalu muat lebar; fixed ⇒ muat satu halaman. */
export function pageZoom(key: Spec['key'], fixed: boolean) {
  const L = LAYOUTS[key]; const m = L.margins; const pw = (8.27 - (m.left || 0) - (m.right || 0)) * 96, ph = (11.69 - (m.top || 0) - (m.bottom || 0)) * 96
  let z = L.fitToPage ? pw / L.widthPx : Math.min(L.scale / 100, pw / L.widthPx)
  if (fixed) z = Math.min(z, ph / L.heightPx)
  return Math.round(z * 1000) / 1000
}

export type PartKind = 'only' | 'first' | 'mid' | 'last'
export interface Part { kind: PartKind; lo: number; hi: number; pad?: number }
const colLetter = (a: string) => a.replace(/\d+/g, '')
/** Estimasi tinggi tiap baris item (px, sebelum zoom): baris template atau jumlah baris teks terbungkus × tinggi huruf, mana yang lebih besar. */
export function itemHeights(spec: Spec, bound: Bound): number[] {
  const L = LAYOUTS[spec.key]; const f = spec.items!.first - L.area.r1, cap = spec.items!.last - L.area.r1 - f + 1
  const fs = (c: any) => (L.styles[c.s].sz || 11) * 96 / 72
  return bound.items.map((it, i) => {
    const tr = spec.items!.styleRow ? spec.items!.styleRow - L.area.r1 : f + Math.min(i, cap - 1); let h = L.rows[tr]
    L.cells.filter((c: any) => c.r === tr).forEach((c: any) => { const txt = (it[colLetter(c.a)] || '').replace('\u0001', ' '); if (!txt) return; const px = fs(c); const w = L.cols.slice(c.c, c.c + c.cs).reduce((x: number, y: number) => x + y, 0) - 8; const cpl = Math.max(4, Math.floor(w / (px * 0.6))); const lines = txt.split('\n').reduce((n: number, s: string) => n + Math.max(1, Math.ceil(s.length / cpl)), 0); h = Math.max(h, lines * px * 1.22 + 3) })
    return h
  })
}
/** Pemisahan halaman eksplisit untuk form "grow" (PO, RO, RQ). Header tabel diulang tiap halaman; blok bawah (total, tanda tangan) selalu utuh di halaman terakhir. */
export function paginateGrow(spec: Spec, bound: Bound, zoom: number): Part[] {
  const L = LAYOUTS[spec.key]; const r1 = L.area.r1; const f = spec.items!.first - r1, l = spec.items!.last - r1, cap = l - f + 1
  const hS = spec.head![0] - r1, hE = spec.head![1] - r1
  const sum = (a: number, b: number) => L.rows.slice(a, b).reduce((x: number, y: number) => x + y, 0)
  const Ht = sum(0, hS), Hh = sum(hS, hE + 1), Hb = sum(l + 1, L.rows.length)
  const m = L.margins; const A = ((11.69 - (m.top || 0) - (m.bottom || 0)) * 96 / zoom) * 0.97
  const h = itemHeights(spec, bound); const n = h.length
  const rowL = L.rows[l]; const core = Ht + Hh + h.reduce((x, y) => x + y, 0) + Hb       // tanpa baris kosong
  if (core <= A) return [{ kind: 'only', lo: 0, hi: n, pad: Math.max(0, Math.min(cap - n, Math.floor((A - core) / rowL))) }]
  // Isi halaman secara berurutan (halaman 1 membawa blok atas); halaman terakhir harus memuat blok bawah utuh.
  const parts: Part[] = []; let i = 0, first = true, used = 0
  while (i < n) { used = (first ? Ht : 0) + Hh; const lo = i; while (i < n && (i === lo || used + h[i] <= A)) { used += h[i]; i++ } parts.push({ kind: first ? 'first' : 'mid', lo, hi: i }); first = false }
  const lastP = parts[parts.length - 1]
  if (used + Hb <= A) lastP.kind = 'last'
  else if (lastP.hi - lastP.lo > 1) { lastP.hi -= 1; parts.push({ kind: 'last', lo: lastP.hi, hi: n }) }      // pindahkan satu item agar total tidak sendirian
  else parts.push({ kind: 'last', lo: n, hi: n })
  return parts
}

export function GridForm({ spec, bound, itemsChunk, part }: { spec: Spec; bound: Bound; itemsChunk?: Record<string, string>[]; part?: Part }) {
  const L = LAYOUTS[spec.key]; const r1 = L.area.r1
  const data = expand(spec.data)
  const byRC: Record<string, any> = {}; const covered = new Set<string>()
  L.cells.forEach((c: any) => { byRC[c.r + ',' + c.c] = c; for (let i = 0; i < c.rs; i++) for (let j = 0; j < c.cs; j++) if (i || j) covered.add(c.r + i + ',' + (c.c + j)) })
  const ncols = L.cols.length
  const all = itemsChunk ?? bound.items
  const f = spec.items ? spec.items.first - r1 : -1, l = spec.items ? spec.items.last - r1 : -1, cap = l - f + 1
  const grow = spec.items?.mode === 'grow'
  const p: Part = part ?? { kind: 'only', lo: 0, hi: all.length }
  const showTop = p.kind === 'only' || p.kind === 'first', showBottom = p.kind === 'only' || p.kind === 'last'
  const shown = grow ? all.slice(p.lo, p.hi) : all
  const count = spec.items ? (grow ? shown.length + (p.kind === 'only' ? (p.pad ?? Math.max(0, cap - shown.length)) : 0) : cap) : 0
  const hStart = spec.head ? spec.head[0] - r1 : f, hEnd = spec.head ? spec.head[1] - r1 : f - 1
  const styleCache: Record<string, CSSProperties> = {}
  const sty = (id: string) => (styleCache[id] ||= css(L.styles[id]))
  const cellText = (c: any, itemIdx?: number): string => {
    const col = colLetter(c.a)
    if (itemIdx !== undefined) return shown[itemIdx]?.[col] ?? ''
    if (c.a in bound.cells) return bound.cells[c.a]
    if (data.has(c.a)) return ''
    return c.t ?? ''
  }
  const row = (tr: number, key: string, itemIdx?: number) => (
    <tr key={key} style={{ height: L.rows[tr] }}>
      {Array.from({ length: ncols }, (_, ci) => ci).filter((ci) => !covered.has(tr + ',' + ci)).map((ci) => {
        const c = byRC[tr + ',' + ci]
        if (!c) return <td key={'e' + ci} style={{ padding: 0 }} />
        const txt = cellText(c, itemIdx)
        const st = { ...sty(c.s) }
        if (itemIdx !== undefined) { st.whiteSpace = 'pre-wrap'; st.wordBreak = 'break-word'; st.overflow = 'hidden' }
        if (txt.includes('\u0001')) { st.whiteSpace = 'nowrap'; st.overflow = 'hidden' }
        return <td key={c.a} rowSpan={c.rs > 1 ? c.rs : undefined} colSpan={c.cs > 1 ? c.cs : undefined} style={st}>{renderText(txt)}</td>
      })}
    </tr>
  )
  const colgroup = <colgroup>{L.cols.map((w: number, i: number) => <col key={i} style={{ width: w }} />)}</colgroup>
  const tbl = (children: ReactNode, k: string) => <table key={k} style={{ borderCollapse: 'collapse', tableLayout: 'fixed', width: L.widthPx }}>{colgroup}{children}</table>
  const rowsOf = (a: number, b: number, pre: string) => Array.from({ length: Math.max(0, b - a) }, (_, i) => row(a + i, pre + (a + i)))
  const cum = (arr: number[], n: number) => arr.slice(0, n).reduce((x, y) => x + y, 0)
  const cellBox = (a: string) => { const q = split(a); return { x: cum(L.cols, q.c - L.area.c1), y: cum(L.rows, q.r - r1) } }
  const img = (name: string) => L.images.find((i: any) => i.name === name)
  const lg = img(spec.logo)
  const decor = (
    <>
      {lg && <img src={logoUrl} alt="AVTEK" style={{ position: 'absolute', left: lg.x, top: lg.y, width: lg.w, height: lg.h, objectFit: 'contain' }} />}
      {(spec.textBoxes || []).map((n) => {
        const tb = img(n); if (!tb) return null
        const paras: { runs: any[]; al?: string }[] = bound.text?.[n] ? bound.text[n].map((t) => ({ runs: [{ t, sz: tb.paras[0]?.runs[0]?.sz || 10, b: 0 }], al: tb.paras[0]?.al })) : tb.paras
        return <div key={n} data-textbox={n} style={{ position: 'absolute', left: tb.x, top: tb.y, width: tb.w, height: tb.h, fontFamily: FAM.Arial, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', paddingTop: 2, textAlign: (paras[0]?.al === 'l' ? 'left' : paras[0]?.al === 'r' ? 'right' : 'center') as any }}>
          {paras.map((q, i) => <div key={i} style={{ lineHeight: 1.12, whiteSpace: 'pre-wrap' }}>{q.runs.map((r: any, k: number) => <span key={k} style={{ fontSize: `${r.sz * 96 / 72}px`, fontWeight: r.b ? 700 : 400, fontStyle: r.i ? 'italic' : 'normal' }}>{r.t}</span>)}</div>)}
        </div>
      })}
    </>
  )
  const bottomY0 = cum(L.rows, l + 1)
  const overlays = Object.entries(spec.overlays || {}).map(([k, o]) => {
    const lines = bound.overlays?.[k] || []; if (!lines.length) return null
    const A = cellBox(o.from), B = cellBox(o.to); const w = B.x - A.x + L.cols[split(o.to).c - L.area.c1], h = B.y - A.y + L.rows[split(o.to).r - r1]
    const base = o.font ?? 10; const lh = 1.18; const fs = Math.min(base, Math.floor((h - 4) / (lines.reduce((n, s) => n + Math.max(1, Math.ceil((s.length * base * 0.52) / (w - 6))), 0) * lh)))
    return <div key={k} data-overlay={k} style={{ position: 'absolute', left: A.x + (o.pad ?? 3), top: A.y - (spec.items ? bottomY0 : 0) + 1, width: w - 6, height: h, overflow: 'hidden', fontFamily: FAM.Calibri, fontSize: `${Math.max(6.5, fs)}px`, lineHeight: lh, whiteSpace: 'pre-wrap' }}>{lines.join('\n')}</div>
  })
  const pics = Object.entries(spec.images || {}).map(([k, o]) => {
    const src = bound.images?.[k]; if (!src) return null
    const A = cellBox(o.from), B = cellBox(o.to); const w = B.x - A.x + L.cols[split(o.to).c - L.area.c1], h = B.y - A.y + L.rows[split(o.to).r - r1]
    return <img key={k} data-image={k} src={src} alt="" style={{ position: 'absolute', left: A.x + 2, top: A.y - (spec.items ? bottomY0 : 0) + 2, width: w - 4, height: h - 4, objectFit: 'contain', objectPosition: 'center' }} />
  })
  if (!spec.items) return <div style={{ position: 'relative', width: L.widthPx, color: '#000' }}>{tbl(<tbody>{rowsOf(0, L.rows.length, 'r')}</tbody>, 'one')}{decor}{pics}</div>
  return (
    <div style={{ width: L.widthPx, color: '#000' }}>
      {showTop && <div style={{ position: 'relative' }}>{tbl(<tbody>{rowsOf(0, hStart, 'r')}</tbody>, 'top')}{decor}</div>}
      {tbl(<><thead>{rowsOf(hStart, hEnd + 1, 'h')}</thead><tbody>{Array.from({ length: count }, (_, i) => row(spec.items!.styleRow ? spec.items!.styleRow - r1 : f + Math.min(i, cap - 1), 'i' + i, i))}</tbody></>, 'items')}
      {showBottom && <div style={{ position: 'relative' }} data-part="bottom">{tbl(<tbody>{rowsOf(l + 1, L.rows.length, 'b')}</tbody>, 'bottom')}{overlays}{pics}</div>}
    </div>
  )
}
export { logoUrl }
