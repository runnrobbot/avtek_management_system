import { createElement } from 'react'
import { DO_SPEC, JO_SPEC, RN_SPEC, RO_SPEC, RQ_SPEC, SQ_SPEC, type MTPrint, type PLPrint, type POPrint } from '@/forms/dto'
import type { Bound } from '@/forms/GridForm'
import type { Pdr } from '@/lib/types'
import { gridPages, MT_ROWS, MTDoc, mtRowHeights, PL_ROWS, PLDoc, plainPage, plainZoom, plRowHeights, type DocPage } from './Docs'
import { PDRDoc } from './PdrDoc'
import { PODoc, poPages } from './PoDoc'

/* Kode form dan susunan halaman tiap dokumen. Dipakai dokumen sebenarnya (build.ts) dan halaman Preview Form (sample.ts),
   sehingga perubahan tampilan form otomatis sama di keduanya. */
export type DocKind = 'rn' | 'do' | 'jo' | 'po' | 'ro' | 'rq' | 'sq' | 'mt' | 'pl' | 'pdr'
export const FORM_CODE: Record<DocKind, string> = { mt: 'AT-011R2', pl: 'AT-074', rn: 'AT-008-R2', jo: 'AT-009', do: 'AT-031', po: 'AT-069', ro: 'AT-107', rq: 'RQ', sq: 'SQ', pdr: 'AT-059R1' }
/** Tanggal revisi template RN, dicetak permanen di samping kode form (persis seperti template). */
export const RN_REV = '(Dec 16,2026)'
/** Tanggal revisi template MT, dicetak permanen di samping kode form. */
export const MT_REV = '(04 Dec 2026)'
/** Revisi template JO, PDR, dan Pick List; dicetak permanen di samping kode form (Firman 21 Des). */
export const JO_REV = 'R1 (23 Oct 2026)'
export const PDR_REV = '(05 Jun 2024)'
export const PL_REV = 'R1 (04 Dec 2026)'
const REV: Partial<Record<DocKind, string>> = { rn: RN_REV, mt: MT_REV, jo: JO_REV, pdr: PDR_REV, pl: PL_REV }
/** Teks kode form yang tercetak di bawah form (tanpa kata "Form"). */
export const printCode = (kind: DocKind) => [FORM_CODE[kind], REV[kind]].filter(Boolean).join(' ')

/** Kode form mulai dari pojok kiri garis kotak form. */
const atBox = (ps: DocPage[]): DocPage[] => ps.map((p) => ({ ...p, codeAtBox: true }))
/** Bingkai luar form + kode form di pojok kiri bawah garis bingkai (RO, Pak Donny 22 Des). */
const framed = (ps: DocPage[]): DocPage[] => atBox(ps).map((p) => ({ ...p, node: createElement('div', { style: { border: '1px solid #000', padding: '6px 8px' } }, p.node) }))
const times = (n: number, f: (k: number, n: number) => DocPage) => Array.from({ length: Math.max(1, n) }, (_, k) => f(k, Math.max(1, n)))
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
/** Tinggi MT / Pick List tanpa baris item (px; diukur di Chrome, sedikit dilebihkan). */
const MT_H = 310, PL_H = 400
interface Grid { bound: Bound; pages: number }

export const PAGES = {
  rn: (b: Grid) => gridPages(RN_SPEC, b.bound, b.pages),
  do: (b: Grid) => gridPages(DO_SPEC, b.bound, b.pages),
  jo: (b: Grid) => atBox(gridPages(JO_SPEC, b.bound, b.pages)),
  ro: (b: Grid) => framed(gridPages(RO_SPEC, b.bound, b.pages)),
  rq: (b: Grid) => gridPages(RQ_SPEC, b.bound, b.pages),
  sq: (b: Grid) => gridPages(SQ_SPEC, b.bound, b.pages),
  po: (d: POPrint) => { const { pages, zoom } = poPages(d); return pages.map((page) => plainPage('PO', createElement(PODoc, { d, page }), zoom)) },
  mt: (d: MTPrint) => { const n = Math.ceil(d.items.length / MT_ROWS); const z = plainZoom(MT_H + sum(mtRowHeights(d)[0]), n); return atBox(times(n, (page, pages) => plainPage('MT', createElement(MTDoc, { d, page, pages }), z))) },
  pl: (d: PLPrint) => { const n = Math.ceil(d.items.length / PL_ROWS); const z = plainZoom(PL_H + sum(plRowHeights(d)[0]), n); return atBox(times(n, (page, pages) => plainPage('PL', createElement(PLDoc, { d, page, pages }), z))) },
  pdr: (d: Pdr) => atBox([plainPage('PDR', createElement(PDRDoc, { d }))]),
}
