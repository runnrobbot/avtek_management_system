import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PDRDoc } from '@/print/PdrDoc'
import type { Pdr } from '@/lib/types'
import { bindDO, bindRN, RN_SPEC, RQ_SPEC, bindRQ, SQ_SPEC, bindSQ, type POPrint, type SQPrint } from '@/forms/dto'
import { PODoc, poPages } from '@/print/PoDoc'
import { PAGES } from '@/print/pages'
import { Pages } from '@/print/Docs'
import { BOLD, GridForm, MASK, chunkRows, pageZoom, paginate } from '@/forms/GridForm'
import { bindRO, RO_SPEC } from '@/forms/dto'
import { LAYOUTS } from '@/forms/layoutPatch'
import { LAYOUTS as RAW } from '@/forms/layouts'
import { convert, printCurrency, rateLine, ratesNeeded } from '@/lib/currency'

describe('Konversi mata uang cetak', () => {
  it('IDR → USD dan USD → IDR memakai kurs dokumen; tanpa kurs tidak dikonversi', () => {
    const a = printCurrency('IDR', 'USD', null, 16250)
    expect(a).toMatchObject({ cur: 'USD', converted: true }); expect(convert(26182500, a)).toBe(1611.23)
    expect(printCurrency('IDR', 'USD', 16250).cur).toBe('USD')   // data lama: kurs di fx_rate
    const b = printCurrency('USD', 'IDR', 16000); expect(b.cur).toBe('IDR'); expect(convert(10.5, b)).toBe(168000)
    expect(printCurrency('IDR', 'USD', null)).toMatchObject({ cur: 'IDR', converted: false })
    expect(printCurrency('IDR', null, 16000).converted).toBe(false)
    expect(rateLine(a)).toBe('Exchange rate: 1 USD = IDR 16.250')
  })
  it('Konversi silang lewat kurs Rupiah: USD → EUR, IDR → GBP, AUD → SGD', () => {
    const c = printCurrency('USD', 'EUR', 16000, 17600)
    expect(c).toMatchObject({ cur: 'EUR', converted: true }); expect(convert(110, c)).toBe(100)
    expect(rateLine(c)).toBe('Exchange rate: 1 USD = IDR 16.000; 1 EUR = IDR 17.600')
    expect(printCurrency('USD', 'EUR', 16000, null)).toMatchObject({ cur: 'USD', converted: false })   // kurs EUR belum diisi
    expect(convert(41000, printCurrency('IDR', 'GBP', null, 20500))).toBe(2)
    expect(convert(10, printCurrency('AUD', 'SGD', 10500, 12000))).toBe(8.75)
    expect(ratesNeeded('IDR', 'USD')).toEqual(['USD']); expect(ratesNeeded('USD', 'EUR')).toEqual(['USD', 'EUR']); expect(ratesNeeded('EUR', 'EUR')).toEqual([])
  })
  it('cetak RO memakai mata uang dokumen (bukan selalu IDR); SQ USD tampil 2 desimal', () => {
    const r = bindRO({ signerName: 'X', signerTitle: 'Director', no: 'RO.001', date: '2026-01-01', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: 'USD', items: [{ desc: 'A', pn: 'P', sn: '', qty: 2, uom: 'EA', remarks: '', price: 1611.23 }], commentLines: [], discount: 0, vatRate: 0 })
    expect(r.bound.cells.I41.startsWith('USD')).toBe(true)
  })
  it('RO & PO untuk Store (0155): sel harga, total, dan mata uang hitam tanpa angka; sel lain tetap', () => {
    const r = bindRO({ signerName: 'X', signerTitle: 'Director', no: 'RO.001', date: '2026-01-01', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: MASK, items: [{ desc: 'AKTUATOR', pn: 'P', sn: '', qty: 2, uom: 'EA', remarks: '', price: 777 }], commentLines: [], discount: 0, vatRate: 11 })
    const h = renderToStaticMarkup(createElement(GridForm, { spec: RO_SPEC, bound: r.bound, itemsChunk: r.bound.items }))
    expect(h.match(/background:#000/g)?.length).toBe(7); expect(h).not.toMatch(/777|1[.,]554|IDR/); expect(h).toContain('AKTUATOR')
    const d = { no: 'PO.1', date: '2026-01-01', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], attn: '', buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: MASK, items: [{ desc: 'SEAL', pn: 'P', qty: 2, uom: 'EA', cond: 'NE', lead: '', price: 777 }], internalRef: '', commentLines: [], externalRef: '', disc: 0, vatRate: 11, shipping: 0, bank: 0, misc: 0, docs: [], signerName: '', signerTitle: '' }
    const p = renderToStaticMarkup(createElement(PODoc, { d, page: poPages(d).pages[0] }))
    expect(p.match(/background:#000/g)?.length).toBe(9); expect(p).not.toMatch(/777|1[.,]554|USD|IDR/); expect(p).toContain('SEAL')
  })
  it('RQ/SQ harga paket (0147): rincian tanpa nomor, Unit Price + Total digabung setinggi paket (termasuk baris judul), total hanya item utama', () => {
    const base = { no: 'Q.1', date: '2026-12-31', issuer: { name: '', address: '', phone: '', email: '' }, customerLines: [], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', cur: 'IDR', conditions: [], taxRate: 11 }
    const it = (desc: string, unitPrice: number, detail = false, section = '') => ({ desc, pn: 'P', qty: 2, uom: 'EA', unitPrice, tat: '', lead: '', cond: '', detail, section })
    const items = [it('OVERHAUL', 500), it('SUB 1', 0, true), it('SUB 2', 0, true, 'JUDUL'), it('LAIN', 100)]
    for (const [spec, r] of [[RQ_SPEC, bindRQ({ ...base, items })], [SQ_SPEC, bindSQ({ ...base, items })]] as const) {
      const rows = r.bound.items
      expect(rows.map((x) => x.B ?? '-')).toEqual(['1', '', '-', '', '2'])
      expect(rows.map((x) => x._pkg ?? '')).toEqual(['0', '0', '0', '0', ''])
      expect(rows[0].C).toBe('OVERHAUL'); expect(rows[1].C).toBe('SUB 1')
      const n4 = (x: typeof rows) => renderToStaticMarkup(createElement(GridForm, { spec, bound: r.bound, itemsChunk: x })).match(/rowspan="4"/gi)?.length ?? 0
      expect(n4(rows) - n4(rows.map((x) => ({ ...x, _pkg: '' })))).toBe(2)
    }
    expect(bindRQ({ ...base, items }).bound.cells.I55).toMatch(/1[.,]200/)
  })
  it('RO harga paket (0100, contoh RO.034.11.2026): rincian tanpa nomor, harga item utama digabung setinggi paket; total 5 baris', () => {
    const it = (desc: string, price: number, detail = false) => ({ desc, pn: 'P', sn: '', qty: 1, uom: 'EA', remarks: 'PLATTING', price, detail })
    const r = bindRO({ signerName: 'X', signerTitle: 'Director', no: 'RO.034', date: '2026-11-23', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: 'IDR',
      items: [it('CADMIUM PLATTING', 14600000), it('1. Propeller Hub', 0, true), it('2. Mounting Plate', 0, true), it('LAIN', 100)], commentLines: ['NOTE: paket'], discount: 730000, discPct: 5, vatRate: 11 })
    expect(r.bound.items.map((x) => x.A)).toEqual(['1', '', '', '2'])
    expect(r.bound.items.map((x) => x._pkg)).toEqual(['0', '0', '0', ''])
    expect(r.bound.cells).toMatchObject({ E38: 'Discount 5%', E40: 'Tax PPn 11%' })
    expect(r.bound.cells.I39).toMatch(/13[.,]870[.,]100/)
    const h = renderToStaticMarkup(createElement(GridForm, { spec: RO_SPEC, bound: r.bound, itemsChunk: r.bound.items }))
    const n3 = (x: string) => x.match(/rowspan="3"/gi)?.length ?? 0
    const flat = renderToStaticMarkup(createElement(GridForm, { spec: RO_SPEC, bound: r.bound, itemsChunk: r.bound.items.map((x) => ({ ...x, _pkg: '' })) }))
    expect(n3(h) - n3(flat)).toBe(2)   // Unit Price + Total Price item utama
    expect(h).toContain('Grand Total'); expect(h).toContain('>Total<')
    // Notes item (0103): baris kosong, lalu tiap notes satu baris tebal digabung Full Description s.d. Remaks
    const n = bindRO({ ...({ signerName: 'X', signerTitle: 'D', no: 'RO.1', date: '2026-12-22', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: 'IDR', commentLines: [], discount: 0, vatRate: 0 }),
      items: [it('A', 10), it('B', 0, true)], itemNotes: ['  Harga paket termasuk ongkir  ', ' ', 'Notes kedua'] })
    expect(n.bound.items.slice(-2)).toMatchObject([{ A: '', B: BOLD + 'Harga paket termasuk ongkir', H: '', _wide: 'B:G' }, { B: BOLD + 'Notes kedua', _wide: 'B:G' }])
    expect(n.bound.items.at(-3)).toMatchObject({ A: '', B: '', H: '', _pkg: '' })   // satu baris kosong sebelum notes
    expect(n.bound.items).toHaveLength(5)
    const nh = renderToStaticMarkup(createElement(GridForm, { spec: RO_SPEC, bound: n.bound, itemsChunk: n.bound.items }))
    expect(nh.match(/colspan="6"/gi)?.length).toBe(2)   // B..G
    expect(n.bound.items.slice(0, 2).map((x) => x._pkg)).toEqual(['0', '0'])
    // Firman (22 Des): tabel RO tetap punya baris kosong sampai 10 baris template, dengan atau tanpa notes
    expect(paginate(RO_SPEC, n.bound)).toHaveLength(1); expect(paginate(RO_SPEC, n.bound)[0]).toMatchObject({ zoom: pageZoom('RO', false), rows: { length: 10 } })
    const s = bindSQ({ no: 'SQ.1', date: '2026-01-01', issuer: { name: '', address: '', phone: '', email: '' }, customerLines: [], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', cur: 'USD', conditions: [], taxRate: 0, items: [{ desc: 'A', pn: 'P', qty: 1, uom: 'EA', cond: 'NE', unitPrice: 1611.23, lead: '' }] })
    expect(s.bound.cells.I30).toMatch(/1[.,]611[.,]23$/)
  })
})

/* AT-069 mengikuti sheet PO pada "ISIAN FIELD SESUAI DENGAN FORM.xlsx" (komponen PODoc). */
const po = (n: number, p: Partial<POPrint> = {}): POPrint => ({ no: 'PO.0431/11/26', date: '2026-11-23', ref: '3836959', vendorLines: ['WireMasters, Inc.', '1788 Northpointe Road'], billLines: ['PT AVTEK TRANSUTAMA', 'Tax Nbr. 0017776089037000'],
  shipLines: ['PT AVTEK TRANSUTAMA', 'Pergudangan Bizhub, Blok GJ3-5-6', 'exim@avtektransutama.com'], attn: 'Anita Melly', buyer: 'GLH', shipVia: 'DHL Import ACCT#\n956241823', method: 'AIRFREIGHT', terms: 'NET 30', fob: 'FOB USA', cur: 'USD',
  items: Array.from({ length: n }, (_, i) => ({ desc: i === 0 ? 'Cable' : `ITEM ${i + 1}${i % 5 === 4 ? ' dengan deskripsi panjang yang membungkus beberapa baris pada kolom deskripsi' : ''}`, remarks: i === 0 ? 'Packed in 500 FT/ Roll' : '', pn: i === 0 ? 'M22759/18-20-9' : `PN-${i + 1}`, qty: i === 0 ? 2000 : 1, uom: i === 0 ? 'FT' : 'EA', cond: 'NE', lead: 'STOCK', price: i === 0 ? 0.177 : 10 })),
  internalRef: 'SUP/0654/11/26/INT', commentLines: ['Gyro Shop & Stock Store'], externalRef: 'PLEASE RELEASE THE ORDER SHIP COMPLETE.', disc: 0, vatRate: 0, shipping: 0, bank: 0, misc: 0,
  docs: ['Certificate of Conformance', 'FAA Form 8130 / JAR Form 1', 'Packing Slip'], signerName: 'Harjady Halim', signerTitle: 'Director', ...p })
const html = (d: POPrint) => poPages(d).pages.map((page) => renderToStaticMarkup(createElement(PODoc, { d, page })))

describe('cetak AT-069 (PO)', () => {
  it('Notes item (0104): baris kosong lalu tiap notes satu baris tebal, Full Description s.d. Lead Time; ikut di halaman terakhir', () => {
    const d = po(2, { itemNotes: ['  Harga termasuk ongkir  ', ' ', 'Notes kedua'] })
    const [h] = html(d)
    expect(h.match(/colspan="6"/gi)?.length).toBe(2)
    expect(h).toContain('Harga termasuk ongkir'); expect(h).toContain('Notes kedua')
  })
  it('tabel PO selalu 10 baris (item, keterangan, notes, lalu baris kosong)', () => {
    const d = po(2, { itemNotes: ['Notes A', 'Notes B'] })   // 2 item + 1 keterangan + 1 kosong + 2 notes = 6
    expect(poPages(d).pages.map((p) => p.rows.length)).toEqual([6])
    const [h] = html(d); const after = h.slice(h.indexOf('Notes B'), h.indexOf('Comments or Special'))
    expect(after.match(/<tr/g)?.length).toBe(4 + 1)   // 4 baris kosong + baris pertama tabel total
    expect(html(po(30)).join('')).not.toContain('NaN')
    expect(poPages(po(1)).zoom).toBe(1); expect(poPages(po(1, { commentLines: Array.from({ length: 40 }, () => 'x') })).zoom).toBeLessThan(1)
  })
  it('memuat semua isian (1)–(29) seperti contoh: Sub Total, Disc, Shipping Cost, Bank fee, Hazmat, Grand Total, tick box', () => {
    const [h] = html(po(1))
    for (const s of ['PURCHASE ORDER', 'PO.0431/11/26', '23-Nov-26', '3836959', 'WireMasters, Inc.', 'Bill To :', 'Tax Nbr. 0017776089037000', 'SHIP To :', 'Attn :  Anita Melly', 'exim@avtektransutama.com',
      'GLH', 'AIRFREIGHT', 'NET 30', 'FOB USA', 'Cable', 'Packed in 500 FT/ Roll', 'M22759/18-20-9', '2,000', '0.177', '354.00', 'Comments or Special Instruction :', 'Internal REF :', 'SUP/0654/11/26/INT',
      'Gyro Shop &amp; Stock Store', 'Sub Total', 'Disc', 'Shipping Cost', 'Bank fee', 'Misc Charges/ Hazmat Fee', 'Grand Total', 'External Ref :', 'Certificate of Origin', 'Please add exim@avtektransutama.com on generating AWB',
      'Authorized Signature :', 'Harjady Halim', 'Director'])
      expect(h).toContain(s)
    expect(h).not.toContain('Vat (')                                     // Vat 0: baris Vat tidak dicetak (sesuai format)
    expect((h.match(/√/g) ?? []).length).toBe(3)
  })
  it('Grand Total = Sub − Disc + Vat + Shipping + Bank fee + Hazmat; baris Vat hanya bila Vat > 0', () => {
    const [h] = html(po(1, { disc: 4, vatRate: 11, shipping: 25, bank: 10, misc: 35 }))
    expect(h).toContain('Vat (11%)'); expect(h).toContain('38.50')       // (354 − 4) × 11%
    expect(h).toContain('458.50')                                          // 350 + 38.5 + 25 + 10 + 35
    // urutan baris (Firman 18 Des): Sub Total → Disc → Vat → Shipping Cost → Bank fee → Misc Charge → Grand Total
    const at = ['Sub Total', '>Disc<', 'Vat (11%)', 'Shipping Cost', 'Bank fee', 'Misc Charges/ Hazmat Fee', 'Grand Total'].map((s) => h.indexOf(s))
    expect(at.every((x) => x > 0)).toBe(true); expect([...at].sort((a, b) => a - b)).toEqual(at)
  })
  it('Disc persen: Disc = Sub Total × %, label "Disc (x%)"', () => {
    const [h] = html(po(1, { disc: 0, discPct: 10, vatRate: 11 }))   // 354 × 10% = 35,40; (354 − 35,4) × 11% = 35,05
    expect(h).toContain('Disc (10%)'); expect(h).toContain('35.40'); expect(h).toContain('353.65')
  })
  it.each([1, 10, 20, 30, 50])('pagination %i item: semua item tercetak, header dan total di tiap halaman', (n) => {
    const d = po(n); const { pages } = poPages(d)
    expect(pages.flatMap((p) => p.rows).filter((r) => r.kind === 'item').map((r) => (r.kind === 'item' ? r.n : 0))).toEqual(Array.from({ length: n }, (_, i) => i + 1))
    expect(pages).toHaveLength(Math.ceil((n + 1) / 10))   // item pertama punya baris keterangan
    for (const h of html(d)) { expect(h).toContain('Grand Total'); expect(h).toContain('SHIP To :') }
  })
})

const ISS = { name: 'PT. Avtek Transutama', address: 'Jl. Kemukus No. 32', phone: '+6221 6930088', email: 'sales@avtektransutama.com' }
describe('cetak RQ, RN, DO', () => {
  it('RQ multi halaman tetap memuat semua baris', () => {
    const { bound } = bindRQ({ no: 'RQ.1/2026', date: '2026-01-02', issuer: ISS, preparedTitle: '', customerLines: ['NAM AIR'], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: 'Sales', cur: 'IDR', conditions: [], taxRate: 11,
      items: Array.from({ length: 40 }, (_, i) => ({ desc: `D${i}`, pn: `P${i}`, qty: 1, uom: 'EA', unitPrice: 1, tat: '' })) })
    const parts = paginate(RQ_SPEC, bound)
    expect(parts).toHaveLength(4); expect(parts.flatMap((p) => p.rows).map((r) => r.B)).toEqual(Array.from({ length: 40 }, (_, i) => String(i + 1)))
  })
  it('SQ: Lead Time dan Remarks kolom terpisah bersebelahan (J dan K), lebar halaman tetap', () => {
    const { bound } = bindSQ({ ...sq(1), items: [{ desc: 'A', pn: 'P', qty: 1, uom: 'EA', cond: 'NE', unitPrice: 1, lead: '7 Days', note: 'Exchange' }] })
    expect(bound.cells).toMatchObject({ J23: 'Lead Time', K23: 'Remarks' }); expect(bound.items[0]).toMatchObject({ J: '7 Days', K: 'Exchange' })
    const L = LAYOUTS.SQ, R = RAW.SQ
    expect(L.cols.length).toBe(R.cols.length + 1); expect(L.cols.slice(0, 8)).toEqual(R.cols.slice(0, 8)); expect(L.cols[8] + L.cols[9]).toBeCloseTo(R.cols[8], 1)
    expect(L.cells.find((c: any) => c.a === 'K23')?.t).toBe('Remarks')
    expect(L.cells.find((c: any) => c.a === 'J15')?.cs).toBe(2)   // sel di luar tabel item tetap selebar J lama (J:K)
    const html = renderToStaticMarkup(createElement(GridForm, { spec: SQ_SPEC, bound, itemsChunk: bound.items }))
    expect(html).toContain('>Remarks<'); expect(html).toContain('>Exchange<')
  })
  it('RQ: Date di atas Authorized Signature satu teks (tidak menimpa tanggal)', () => {
    const { bound } = bindRQ({ no: 'RQ.1/2026', date: '2026-12-16', issuer: ISS, preparedTitle: '', customerLines: ['NAM AIR'], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: 'Sales', cur: 'IDR', conditions: [], taxRate: 11, items: [{ desc: 'D', pn: 'P', qty: 1, uom: 'EA', unitPrice: 1, tat: '' }] })
    expect(bound.cells.B62).toBe('Date : 16-Dec-26'); expect(bound.cells.C62).toBe(''); expect(RQ_SPEC.merge?.B62).toBe('B62:D62')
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
  it.each([1, 10, 30, 50])('SQ pagination %i item: 10 baris per halaman, total di tiap halaman', (n) => {
    const { bound } = bindSQ(sq(n)); const parts = paginate(SQ_SPEC, bound)
    expect(parts).toHaveLength(Math.ceil(n / 10)); expect(parts.every((p) => p.rows.length === 10)).toBe(true)
    expect(parts.flatMap((p) => p.rows).filter((r) => r.B)).toHaveLength(n)
  })
  it('RN mencetak NIL bila tidak ada missing item dan tidak mencetak data internal', () => {
    const { bound } = bindRN({ no: '001/01/26/RN/SS', supplier: 'Textron', yourRef: 'INV', yourRefDate: '2026-01-05', ourRef: 'PO.001', date: '2026-01-07', items: Array.from({ length: 7 }, (_, i) => ({ desc: 'O-RING', pn: `P${i}`, sn: '', qty: i + 1, uom: 'EA', conform: i !== 2 })), missing: [], docs: { po: true, dn: false, tag: false, other: false }, nonconf: '', suggestion: '', receivedBy: 'Store' })
    expect(bound.cells.J23).toBe('NIL'); expect(paginate(RN_SPEC, bound)).toHaveLength(1)
    expect(bound.overlays?.sigdate).toBeUndefined(); expect(bound.cells.I12).toBe('7.  Date RN')   // tanpa tanggal di samping tanda tangan; (7) Date RN
    expect(bound.cells.L10).toBe('5-Jan-26'); expect(bound.cells.L12).toBe('7-Jan-26')   // (5) tanggal dokumen Your Ref, (7) tanggal RN terbit
    expect(bound.items[2]).toMatchObject({ O: '', P: '√', M: '3 EA' })   // kolom Qty (M–N) di samping Serial No.
    const g = renderToStaticMarkup(createElement(GridForm, { spec: RN_SPEC, bound, itemsChunk: bound.items.slice(0, 5) }))
    expect(g).toMatch(/>Serial No\.</); expect(g).toMatch(/>Qty</)
    expect(JSON.stringify(bound)).not.toMatch(/expiry|shelf|Hold|Accepted/i)
  })
  it('DO menandai dokumen terkirim Yes/No', () => {
    const { bound } = bindDO({ no: '001/01/26/DO', toLines: ['NAM AIR'], yourRef: 'WO', yourRefDate: '2026-01-02', ourRef: '1001-05A26', ourRefDate: '2026-01-03', date: '2026-01-08', shippedBy: 'Idris', receivedBy: 'Budi', receivedDate: '2026-01-10', items: [{ desc: 'BRAKE', pn: 'P', sn: 'S', qty: 1, uom: 'EA', remarks: 'SVC' }], docs: { 'FAA 8130-3': true } })
    expect(bound.cells.F8).toBe(': 02 January 2026'); expect(bound.cells.F10).toBe(': 03 January 2026'); expect(bound.cells.B46.trim()).toBe('Idris'); expect(bound.cells.E46).toBe('Budi'); expect(bound.cells.E39).toBe('Date : 10 January 2026')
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
  it('semua blok form tercetak dengan nilai dan label; No. PDR di atas Jo dan WO; nomor blok (6)–(27) tidak dicetak', () => {
    const h = renderToStaticMarkup(createElement(PDRDoc, { d }))
    for (const s of ['PRODUCT DISCREPANCY REPORT', 'PART REQUISITION NUMBER', 'SUPLIER NAME', 'TOTAL REJECTED', 'AREA', 'DESCRIPTION OF DISCREPANCY', 'RETEST', 'ROUTING TO',
      'LOGISTIC IN CHARGE', 'TEST AND INSPECTION RESULT', 'DISPOSITION', 'CORRECTIVE ACTION', 'QUALITY AND SAFETY', 'STAMP, NAME & SIGNATURE', 'APPROVAL',
      '1001-05A26', 'BRAKE ASSY', '2606672-4', 'BC1047', '0006/01/26/MT/BRK', 'PO.002.01.2026', 'Pin out of limit', 'Engineering', 'Measured 0.52 mm', 'Return to vendor', 'Vendor notified', 'QSM', '21 November 2026'])
      expect(h).toContain(s.replace('&', '&amp;'))
    const at = ['No. PDR', '001/11/26/PDR', '>Jo<', '1001-05A26', '>WO<', 'WO/IN513'].map((s) => h.indexOf(s))
    expect(at.every((x, i) => x > (i ? at[i - 1] : 0))).toBe(true)   // Firman, 25 Des
    expect(h).not.toMatch(/\((?:[6-9]|1\d|2[0-7])\)/)   // nomor blok form tidak dicetak (Pak Donny, 22 Des)
    expect((h.match(/√/g) ?? []).length).toBe(2)                     // RTS + Routing To (terisi)
    expect((h.match(/<col /g) ?? []).length).toBe(21)               // grid 21 kolom sesuai tabel Word
  })
})

it('RQ / SQ: nama dan alamat customer yang panjang turun baris, tidak menabrak kotak QUOTATION', () => {
  const addr = 'Jl. Marsekal Suryadarma No. 8 Selapajang Jaya Kecamatan Neglasari Kota Tangerang Provinsi Banten 15127 Kawasan Bandara Internasional Soekarno Hatta'
  const base = { no: 'X', date: '2027-01-01', issuer: { name: '', address: '', phone: '', email: '' }, customerLines: ['PT. CUSTOMER', addr, 'INDONESIA'], attention: 'Budi', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', cur: 'IDR', conditions: [], taxRate: 0, items: [] }
  const rq = bindRQ(base).bound, sq = bindSQ(base).bound
  for (const [b, rows] of [[rq, [13, 14, 15, 16, 17]], [sq, [14, 15, 16, 17, 18, 19]]] as const) {
    const ls = rows.map((r) => b.cells[`C${r}`]).filter(Boolean)
    expect(ls.join(' ')).toBe(`PT. CUSTOMER ${addr} INDONESIA`); expect(Math.max(...ls.map((l) => l.length))).toBeLessThanOrEqual(70); expect(b.scale).toEqual({})
  }
  expect(rq.cells.C18).toBe('Attn. : Budi'); expect(sq.cells.C20).toBe('Attn : Budi')
  // sangat panjang: huruf dikecilkan, teks tetap utuh
  const long = bindRQ({ ...base, customerLines: ['PT. CUSTOMER', `${addr} ${addr} ${addr}`, 'INDONESIA'] }).bound
  expect([13, 14, 15, 16, 17].map((r) => long.cells[`C${r}`]).join(' ')).toContain('INDONESIA'); expect(long.scale!.C14).toBeLessThan(1)
})

describe('halaman cetak (Firman 1 Jan 2027): 10 baris, header dan footer sama di tiap halaman', () => {
  it('pembagian baris: judul header tidak terpisah dari part-nya, baris kosong pemisah tidak mengawali halaman', () => {
    const r = (n: number) => Array.from({ length: n }, (_, k) => `i${k}`); const o = { head: (x: string) => x === 'H', gap: (x: string) => x === '' }
    expect(chunkRows([...r(9), 'H', 'p'], o).map((p) => p.length)).toEqual([9, 2]); expect(chunkRows([...r(10), '', 'n'], o)).toEqual([r(10), ['n']])
    expect(chunkRows([])).toEqual([[]]); expect(chunkRows(r(20)).map((p) => p.length)).toEqual([10, 10])
  })
  it('semua form: nomor berurut, header + footer tiap halaman, nomor halaman hanya bila lebih dari satu', () => {
    const L = (n: number) => Array.from({ length: n }, (_, k) => k + 1)
    const ord = { no: 'X', date: '2027-01-01', ref: '', vendorLines: ['V'], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: 'IDR', commentLines: [], vatRate: 0, signerName: 'S', signerTitle: '' }
    const q = { no: 'X', date: '2027-01-01', issuer: { name: '', address: '', phone: '', email: '' }, customerLines: [], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', cur: 'IDR', conditions: [], taxRate: 0 }
    const forms: [string, string, string, (n: number) => ReturnType<typeof PAGES.po>][] = [
      ['mt', 'MATERIAL TICKET', 'Approved by', (n) => PAGES.mt({ date: '', no: 'X', requirement: '', jo: '', wo: '', customer: '', description: '', pn: '', sn: '', ecd: '', requestedBy: '', items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', alt: '', sn: '', qty: 1, uom: 'EA', issued: null, bal: null, remarks: '' })) })],
      ['pl', 'PICK LIST NO.', 'PERSON ON DUTY', (n) => PAGES.pl({ no: 'X', name: '', jo: '', date: '', wo: '', takeAt: '', returnAt: '', cats: [], receivedBy: '', onDuty: '', items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', qty: 1, remarks: '' })) })],
      ['po', 'PURCHASE ORDER', 'Authorized Signature', (n) => PAGES.po({ ...ord, attn: '', internalRef: '', externalRef: '', disc: 0, shipping: 0, bank: 0, misc: 0, docs: [], items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', qty: 1, uom: 'EA', cond: '', lead: '', price: 1 })) })],
      ['ro', 'RO #', 'Authorized Signature', (n) => PAGES.ro(bindRO({ ...ord, discount: 0, items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', sn: '', qty: 1, uom: 'EA', remarks: '', price: 1 })) }))],
      ['rq', 'Valid', 'Grand Total', (n) => PAGES.rq(bindRQ({ ...q, items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', qty: 1, uom: 'EA', unitPrice: 1, tat: '' })) }))],
      ['sq', 'Valid', 'Sub Total', (n) => PAGES.sq(bindSQ({ ...q, items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', qty: 1, uom: 'EA', cond: '', unitPrice: 1, lead: '' })) }))],
      ['rn', 'Date RN', 'Received', (n) => PAGES.rn(bindRN({ no: 'X', supplier: '', yourRef: '', yourRefDate: '', ourRef: '', date: '', missing: [], docs: { po: false, dn: false, tag: false, other: false }, nonconf: '', suggestion: '', receivedBy: '', items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', sn: '', qty: 1, conform: true })) }))],
      ['do', 'Deliver To', 'FAA', (n) => PAGES.do(bindDO({ no: 'X', toLines: [], yourRef: '', yourRefDate: '', ourRef: '', ourRefDate: '', date: '', shippedBy: '', receivedBy: '', docs: {}, items: L(n).map((k) => ({ desc: `#${k}#`, pn: '', sn: '', qty: 1, uom: 'EA', remarks: '' })) }))]]
    for (const [key, head, foot, build] of forms) for (const n of [1, 10, 11, 25]) {
      const pages = build(n); expect(pages, key).toHaveLength(Math.ceil(n / 10)); expect(new Set(pages.map((p) => p.zoom)).size).toBe(1)
      const h = pages.map((p) => renderToStaticMarkup(createElement('div', null, p.node)))
      h.forEach((x, k) => { expect(x, `${key} header ${k}`).toContain(head); expect(x, `${key} footer ${k}`).toContain(foot); expect([...x.matchAll(/#(\d+)#/g)].map((m) => Number(m[1]))).toEqual(L(n).slice(k * 10, k * 10 + 10)) })
      if (n > 10) expect(h[1]).toMatch(/>11</)   // nomor melanjutkan halaman sebelumnya
      const doc = renderToStaticMarkup(createElement(Pages, { doc: { title: '', code: 'AT-1', fileName: '', pages } }))
      expect(doc.match(/data-page-no/g)?.length ?? 0).toBe(n > 10 ? pages.length : 0)
    }
  })
})
