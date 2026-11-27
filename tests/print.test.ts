import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PDRDoc } from '@/print/PdrDoc'
import type { Pdr } from '@/lib/types'
import { bindDO, bindPO, bindRN, PO_SPEC, RQ_SPEC, bindRQ, SQ_SPEC, bindSQ, type POPrint, type SQPrint } from '@/forms/dto'
import { paginateGrow, pageZoom } from '@/forms/GridForm'
import { bindRO } from '@/forms/dto'
import { convert, printCurrency, rateLine } from '@/lib/currency'

describe('Konversi mata uang cetak', () => {
  it('IDR → USD dan USD → IDR memakai kurs dokumen; tanpa kurs atau EUR tidak dikonversi', () => {
    const a = printCurrency('IDR', 'USD', 16250)
    expect(a).toMatchObject({ cur: 'USD', converted: true }); expect(convert(26182500, a)).toBe(1611.23)
    const b = printCurrency('USD', 'IDR', 16000); expect(b.cur).toBe('IDR'); expect(convert(10.5, b)).toBe(168000)
    expect(printCurrency('IDR', 'USD', null)).toMatchObject({ cur: 'IDR', converted: false })
    expect(printCurrency('EUR', 'USD', 17000)).toMatchObject({ cur: 'EUR', converted: false })
    expect(printCurrency('IDR', null, 16000).converted).toBe(false)
    expect(rateLine(a)).toBe('Exchange rate: 1 USD = IDR 16.250')
  })
  it('cetak RO memakai mata uang dokumen (bukan selalu IDR); SQ USD tampil 2 desimal', () => {
    const r = bindRO({ signerName: 'X', signerTitle: 'Director', no: 'RO.001', date: '2026-01-01', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: 'USD', items: [{ desc: 'A', pn: 'P', sn: '', qty: 2, uom: 'EA', remarks: '', price: 1611.23 }], commentLines: [], discount: 0, vatRate: 0 })
    expect(r.bound.cells.I40.startsWith('USD')).toBe(true)
    const s = bindSQ({ no: 'SQ.1', date: '2026-01-01', issuer: { name: '', address: '', phone: '', email: '' }, customerLines: [], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', cur: 'USD', conditions: [], taxRate: 0, items: [{ desc: 'A', pn: 'P', qty: 1, uom: 'EA', cond: 'NE', unitPrice: 1611.23, lead: '' }] })
    expect(s.bound.cells.I30).toMatch(/1[.,]611[.,]23$/)
  })
})

/* Mesin cetak dipertahankan dari prototype v5; test ini memastikan pengikatan data & pagination tetap benar
   setelah DTO dilepas dari model mock dan diisi dari baris database. */
const po = (n: number): POPrint => ({ attn: 'Logistic Bizhub', signerName: 'Budi Direktur', signerTitle: 'Director', no: 'PO.001.01.2026', date: '2026-01-06', ref: '', vendorLines: ['Textron Aviation'], buyer: 'NR', shipVia: 'DHL', method: '', terms: '', fob: '', cur: 'USD', other: 0, vatRate: 11, internalRef: '0001/01/26/MT/BRK', commentLines: ['MT 0001/01/26/MT/BRK'],
  items: Array.from({ length: n }, (_, i) => ({ desc: `ITEM ${i + 1}${i % 5 === 4 ? ' dengan deskripsi panjang yang membungkus beberapa baris pada kolom deskripsi' : ''}`, pn: `PN-${i + 1}`, qty: 1, uom: 'EA', cond: 'NEW', lead: '', price: 10 })) })

describe('cetak AT-069 (PO)', () => {
  it('mengikat nomor, vendor, dan total sesuai sel workbook', () => {
    const { bound } = bindPO(po(2))
    expect(bound.cells.J18).toBe('Attn : Logistic Bizhub'); expect(bound.cells.D54).toBe('Budi Direktur')   // bukan isi sampel (Riky Setiawan / Harjady Halim)
    expect(bound.cells.K4).toBe('PO.001.01.2026')
    expect(bound.cells.D14).toBe('Textron Aviation')
    expect(bound.cells.K46).toBe('USD\u000122.20')                  // 20 + 11%
    expect(bound.items).toHaveLength(2)
  })
  it.each([1, 10, 20, 30, 50])('pagination %i item: semua item tercetak, total hanya di halaman terakhir', (n) => {
    const { bound } = bindPO(po(n))
    const parts = paginateGrow(PO_SPEC, bound, pageZoom('PO', false))
    expect(parts.reduce((s, p) => s + (p.hi - p.lo), 0)).toBe(n)
    expect(parts.at(-1)!.kind === 'last' || parts.at(-1)!.kind === 'only').toBe(true)
    expect(parts.filter((p) => p.kind === 'last' || p.kind === 'only')).toHaveLength(1)
    if (n >= 30) expect(parts.length).toBeGreaterThan(1)
  })
})

const ISS = { name: 'PT. Avtek Transutama', address: 'Jl. Kemukus No. 32', phone: '+6221 6930088', email: 'sales@avtektransutama.com' }
describe('cetak RQ, RN, DO', () => {
  it('RQ multi halaman tetap memuat semua baris', () => {
    const { bound } = bindRQ({ no: 'RQ.1/2026', date: '2026-01-02', issuer: ISS, preparedTitle: '', customerLines: ['NAM AIR'], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: 'Sales', cur: 'IDR', conditions: [], taxRate: 11,
      items: Array.from({ length: 40 }, (_, i) => ({ desc: `D${i}`, pn: `P${i}`, qty: 1, uom: 'EA', unitPrice: 1, tat: '' })) })
    const parts = paginateGrow(RQ_SPEC, bound, pageZoom('RQ', false))
    expect(parts.reduce((s, p) => s + (p.hi - p.lo), 0)).toBe(40)
  })
  const sq = (n: number): SQPrint => ({ no: 'SQ.001/2026', date: '2026-10-15', issuer: ISS, preparedTitle: 'Account Manager', preparedSig: 'data:image/png;base64,AAAA', customerName: 'Bapak Donny', customerSig: 'data:image/png;base64,BBBB', customerLines: ['PT. AIRFAST INDONESIA', 'Jl. Marsekal Suryadarma No. 8'], attention: 'Bapak Donny', reference: 'by Email', validUntil: '2026-11-14', paymentTerms: 'Cash In Advance', preparedBy: 'Doti', cur: 'IDR', conditions: ['Franco : Jakarta'], taxRate: 11,
    items: Array.from({ length: n }, (_, i) => ({ desc: `Garmin AERA 660 #${i + 1}`, pn: '010-01518-02', qty: 1, uom: 'Unit', cond: 'NE', unitPrice: 26182500, lead: '7 Days' })) })
  it('SQ mengikat sel form SQ.151 dan total mengikuti rumus workbook', () => {
    const { bound } = bindSQ(sq(1))
    expect(bound.cells.J15).toBe('SQ.001/2026'); expect(bound.cells.J16).toBe('15 October 2026'); expect(bound.cells.J18).toBe('14 November 2026')
    expect(bound.cells.C14).toBe('PT. AIRFAST INDONESIA'); expect(bound.cells.C20).toBe('Attn : Bapak Donny')
    expect(bound.cells.I29).toBe('IDR\u00012,880,075'); expect(bound.cells.I30).toBe('IDR\u000129,062,575')   // sama dengan I29/I30 pada SQ.151
    expect(bound.items[0]).toMatchObject({ D: '010-01518-02', G: 'NE', J: '7 Days' })
    expect(bound.cells).toMatchObject({ B6: 'PT. Avtek Transutama', B8: 'Telp: +6221 6930088', B9: 'Email : sales@avtektransutama.com', C42: 'Doti', C43: 'Account Manager', I42: '( Bapak Donny )' })
    expect(bound.images).toEqual({ preparedSig: 'data:image/png;base64,AAAA', customerSig: 'data:image/png;base64,BBBB' })
  })
  it.each([1, 10, 30, 50])('SQ pagination %i item: semua item tercetak, total hanya di halaman terakhir', (n) => {
    const { bound } = bindSQ(sq(n))
    const parts = paginateGrow(SQ_SPEC, bound, pageZoom('SQ', false))
    expect(parts.reduce((s, p) => s + (p.hi - p.lo), 0)).toBe(n)
    expect(parts.filter((p) => p.kind === 'last' || p.kind === 'only')).toHaveLength(1)
    if (n >= 30) expect(parts.length).toBeGreaterThan(1)
  })
  it('RN mencetak NIL bila tidak ada missing item dan tidak mencetak data internal', () => {
    const { bound, pages } = bindRN({ no: '001/01/26/RN/SS', supplier: 'Textron', yourRef: 'INV', yourRefDate: '2026-01-05', ourRef: 'PO.001', date: '2026-01-07', items: Array.from({ length: 7 }, (_, i) => ({ desc: 'O-RING', pn: `P${i}`, sn: '', conform: i !== 2 })), missing: [], docs: { po: true, dn: false, tag: false, other: false }, nonconf: '', suggestion: '', receivedBy: 'Store' })
    expect(bound.cells.J23).toBe('NIL'); expect(pages).toBe(2)
    expect(bound.overlays?.sigdate).toContain('Date : 7-Jan-26')                          // tanggal pengisian di blok tanda tangan
    expect(bound.cells.L10).toBe('5-Jan-26'); expect(bound.cells.L12).toBe('7-Jan-26')   // (5) tanggal dokumen Your Ref, (7) tanggal RN terbit
    expect(bound.items[2]).toMatchObject({ O: '', P: '√' })
    expect(JSON.stringify(bound)).not.toMatch(/expiry|shelf|Hold|Accepted/i)
  })
  it('DO menandai dokumen terkirim Yes/No', () => {
    const { bound } = bindDO({ no: '001/01/26/DO', toLines: ['NAM AIR'], yourRef: 'WO', yourRefDate: '2026-01-02', ourRef: '1001-05A26', ourRefDate: '2026-01-03', date: '2026-01-08', shippedBy: 'Idris', receivedBy: 'Budi', items: [{ desc: 'BRAKE', pn: 'P', sn: 'S', qty: 1, uom: 'EA', remarks: 'SVC' }], docs: { 'FAA 8130-3': true } })
    expect(bound.cells.F8).toBe(': 02 January 2026'); expect(bound.cells.F10).toBe(': 03 January 2026'); expect(bound.cells.B46.trim()).toBe('Idris'); expect(bound.cells.E46).toBe('Budi')
    expect(bound.cells.D33.startsWith('☑ Yes')).toBe(true); expect(bound.cells.D31.startsWith('☐ Yes')).toBe(true)
  })
})

describe('PDR AT-059R1', () => {
  const d = {
    id: 'x', no: '001/11/26/PDR', pdr_date: '2026-11-21', status: 'Closed', rn_id: null, rn_item_id: null, po_id: null, jo_id: null, us_component_id: null, part_number_id: null,
    jo_no: '1001-05A26', wo_no: 'WO/IN513', part_name: 'BRAKE ASSY', pn: '2606672-4', sn: 'BC1047', part_req_no: '0006/01/26/MT/BRK', supplier: 'BENDIX', buyer_code: 'FRM',
    po_no: 'PO.002.01.2026', total_received: 2, total_rejected: 1, inspection_stamp: 'INS-07', area: 'Receiving', description: 'Pin out of limit',
    rec_retest: false, rec_rts: true, rec_scrap: false, rec_cust_disp: false, rec_completed: false, routing_to: 'Engineering',
    test_result: 'Measured 0.52 mm', disposition: 'Return to vendor', corrective_action: 'Vendor notified',
    qs_name: 'Andi', qs_signature: null, qs_at: null, logistic_name: 'Idris', logistic_signature: null, logistic_at: null,
    qa_name: 'QSM', qa_signature: null, qa_date: '2026-11-21', add_name: '', add_signature: null, add_date: null, cancel_reason: '', created_at: '', updated_at: '',
  } as Pdr
  it('semua blok form tercetak dengan nilai, label, dan nomor form; nomor PDR sistem tidak dicetak', () => {
    const h = renderToStaticMarkup(createElement(PDRDoc, { d }))
    for (const s of ['PRODUCT DISCREPANCY REPORT', 'PART REQUISITION NUMBER(6)', 'SUPLIER NAME (7)', 'TOTAL REJECTED (11)', 'AREA (13)', 'DESCRIPTION OF DISCREPANCY', 'RETEST', '(17)', 'ROUTING TO', '(22)',
      'LOGISTIC IN CHARGE', 'TEST AND INSPECTION RESULT', 'DISPOSITION', 'CORRECTIVE ACTION', 'QUALITY AND SAFETY', '(24)', 'STAMP, NAME & SIGNATURE', 'APPROVAL (26)', '(27)', 'Form No. AT – 059R1 (Juny 05, 2024)',
      '1001-05A26', 'BRAKE ASSY', '2606672-4', 'BC1047', '0006/01/26/MT/BRK', 'PO.002.01.2026', 'Pin out of limit', 'Engineering', 'Measured 0.52 mm', 'Return to vendor', 'Vendor notified', 'QSM', '21 November 2026'])
      expect(h).toContain(s.replace('&', '&amp;'))
    expect(h).not.toContain('001/11/26/PDR')
    expect((h.match(/√/g) ?? []).length).toBe(2)                     // RTS + Routing To (terisi)
    expect((h.match(/<col /g) ?? []).length).toBe(21)               // grid 21 kolom sesuai tabel Word
  })
})
