import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BOLD, GridForm, pageZoom, paginateGrow, rowHeights } from '@/forms/GridForm'
import { LAYOUTS } from '@/forms/layouts'
import { bindRQ, bindSQ, formatConditions, RQ_SPEC, SQ_SPEC, workPackageLines, type RQPrint } from '@/forms/dto'
import { CONDITION_TEMPLATES } from '@/lib/quotation'

/* Contoh RQ.459 (Sinar Cemerlang, PI 4Y+1Y HE-4113): catatan ±25 poin, WORK PACKAGE, judul kelompok item, Remarks. */
const NOTES = CONDITION_TEMPLATES.RQ[0].lines
const ISS = { name: 'PT. Avtek Transutama', address: 'Jl. Kemukus', phone: '', email: '' }
const rq459 = (conditions = NOTES): RQPrint => ({
  no: 'RQ.459', date: '2026-11-27', issuer: ISS, preparedTitle: 'Account Manager', customerLines: ['PT Sinar Cemerlang', 'AKR TOWER'], attention: '', reference: 'TBA', validUntil: '2026-12-27',
  paymentTerms: '', preparedBy: 'Benyamin', cur: 'IDR', taxRate: 11, conditions,
  workPackage: { description: 'PI 4Y+1Y', aircraft_model: 'BO-105', registration: 'HE-4113', serial_number: 'N.120/S718', aircraft_owner: 'TNI AL' },
  items: [
    { section: 'Inspection & Maintenance PI 4Y+1Y', desc: 'Labor Cost', pn: '', qty: 1, uom: 'Package', unitPrice: 2603578000, tat: '' },
    { desc: 'Material Consumable and Mandatory Parts', pn: '', qty: 1, uom: 'Package', unitPrice: 14868571492, tat: '', note: 'Estimasi' },
  ],
})
const pageH = (key: 'RQ' | 'SQ') => { const m = LAYOUTS[key].margins; return ((11.69 - (m.top || 0) - (m.bottom || 0)) * 96 / pageZoom(key, false)) * 0.97 }

describe('Catatan dicetak seperti diketik', () => {
  it('judul kapital tebal; bernomor, sub-butir, dan kalimat ":" tanpa tanda; baris lain diberi "- "', () => {
    expect(formatConditions(['NOTE :', '1. TAT 15 days', 'a) hangar fee', 'Term of payment as follows:', 'Franco : Jakarta', '9. WARRANTY', '- sudah bertanda'])).toEqual(
      [BOLD + 'NOTE :', '1. TAT 15 days', 'a) hangar fee', 'Term of payment as follows:', '- Franco : Jakarta', '9. WARRANTY', '- sudah bertanda'])
  })
  it('template lama tetap tercetak dengan tanda "-" seperti sebelumnya', () => {
    expect(formatConditions(CONDITION_TEMPLATES.SQ[0].lines).every((l) => l.startsWith('- '))).toBe(true)
  })
})

describe('RQ.459: catatan panjang muat di cetakan', () => {
  it('kotak Standard Conditions memanjang dan seluruh RQ.459 tetap satu halaman A4 seperti contoh', () => {
    const p = rq459(); const { bound } = bindRQ(p)
    expect(bound.overlays!.conditions.length).toBe(NOTES.length)
    const base = LAYOUTS.RQ.rows as number[]; const grown = rowHeights(RQ_SPEC, bound)
    const total = (a: number[]) => a.reduce((x, y) => x + y, 0)
    expect(total(grown) - total(base)).toBeGreaterThan(300)                 // ±30 baris teks → kotak jauh lebih tinggi dari 5 baris template
    const parts = paginateGrow(RQ_SPEC, bound, pageZoom('RQ', false))
    expect(parts).toHaveLength(1)
    const html = renderToStaticMarkup(createElement(GridForm, { spec: RQ_SPEC, bound, part: parts[0] }))
    const m = /data-overlay="conditions"[^>]*font-size:([\d.]+)px/.exec(html)!
    expect(Number(m[1])).toBeGreaterThanOrEqual(9); expect(Number(m[1])).toBeLessThanOrEqual(11)   // dirapatkan sedikit agar satu halaman, tetap terbaca
    expect(html).toContain('c) Warranty will be covered for any fault caused by Avtek Transutama work man ship only.')
    expect(html).toMatch(/font-weight:700[^>]*>NOTE :/)
  })
  it('catatan sangat panjang: blok bawah tidak melebihi satu halaman; huruf mengecil secukupnya, total & tanda tangan tetap ada', () => {
    const many = Array.from({ length: 6 }, () => NOTES).flat()
    const { bound } = bindRQ(rq459(many))
    const RH = rowHeights(RQ_SPEC, bound); const r1 = LAYOUTS.RQ.area.r1
    const bottom = RH.slice(RQ_SPEC.items!.last - r1 + 1).reduce((x, y) => x + y, 0)
    expect(bottom).toBeLessThan(pageH('RQ'))
    const parts = paginateGrow(RQ_SPEC, bound, pageZoom('RQ', false))
    const last = renderToStaticMarkup(createElement(GridForm, { spec: RQ_SPEC, bound, part: parts[parts.length - 1] }))
    expect(last).toContain('Grand Total'); expect(last).toContain('Benyamin')
  })
  it('WORK PACKAGE tercetak di bawah customer; judul kelompok tanpa nomor; kolom Remarks', () => {
    const { bound } = bindRQ(rq459())
    expect(bound.overlays!.workpkg).toEqual(workPackageLines(rq459().workPackage))
    expect(bound.overlays!.workpkg[0]).toBe(BOLD + 'WORK PACKAGE')
    expect(bound.overlays!.workpkg).toContain(BOLD + 'Registration : HE-4113')
    expect(bound.items.map((r) => [r.B ?? '', r.C])).toEqual([['', BOLD + 'Inspection & Maintenance PI 4Y+1Y'], ['1', 'Labor Cost'], ['2', 'Material Consumable and Mandatory Parts']])
    expect(bound.cells.J22).toBe('Remarks'); expect(bound.items[2].J).toBe('Estimasi')
    const html = renderToStaticMarkup(createElement(GridForm, { spec: RQ_SPEC, bound, part: paginateGrow(RQ_SPEC, bound, pageZoom('RQ', false))[0] }))
    expect(html).toContain('data-overlay="workpkg"'); expect(html).toContain('<b>Inspection &amp; Maintenance PI 4Y+1Y</b>')
    expect(bindRQ({ ...rq459(), workPackage: {} }).bound.overlays!.workpkg).toEqual([])
  })
  it('SQ: catatan panjang juga memanjang; tanpa catatan ukuran template tidak berubah', () => {
    const sq = { ...rq459(), items: [{ desc: 'Garmin', pn: 'P', qty: 1, uom: 'Unit', cond: 'NE', unitPrice: 1, lead: '7 Days' }] }
    const long = bindSQ(sq).bound; const short = bindSQ({ ...sq, conditions: [] }).bound
    expect(rowHeights(SQ_SPEC, short)).toEqual(LAYOUTS.SQ.rows)
    expect(rowHeights(SQ_SPEC, long).reduce((x, y) => x + y, 0)).toBeGreaterThan((LAYOUTS.SQ.rows as number[]).reduce((x, y) => x + y, 0) + 300)
    expect(bindSQ(sq).bound.cells.J23).toBe('Lead Time')
  })
})
