import { describe, expect, it } from 'vitest'
import { mtBalance, mtItemState, NO_PRICE_COLS, parseCsv, poOutstanding, poTotalRows, poTotals, purchaseNeed, quoteTotals, returnable, roTotals, searchTerm, vendorLines } from '@/lib/rules'
import { canDo, canRead, hidePrice, READ } from '@/lib/roles'
import type { MtItem } from '@/lib/types'

const item = (p: Partial<MtItem>): MtItem => ({ id: 'i', mt_id: 'm', line_no: 1, part_number_id: 'p', pn: 'X', description: 'X', alt_pn: '', sn: '', uom: 'EA', qty_request: 10, qty_available: null, qty_issued: 0, qty_returned: 0, qty_ordered: 0, qty_received: 0, supplier: '', remarks: '', pn_status: 'OK', pn_request_id: null, ...p })

describe('aturan MT', () => {
  it('kebutuhan pembelian = request − tersedia saat check − sudah dipesan', () => {
    expect(purchaseNeed(item({ qty_available: 4 }))).toBe(6)
    expect(purchaseNeed(item({ qty_available: 4, qty_ordered: 6 }))).toBe(0)
    expect(purchaseNeed(item({ qty_available: 12 }))).toBe(0)
  })
  it('Qty Bal. = request − issued', () => { expect(mtBalance(item({ qty_issued: 3 }))).toBe(7) })
  it('status item mengikuti tahapan', () => {
    expect(mtItemState(item({}))).toBe('Menunggu Stock Check')
    expect(mtItemState(item({ qty_available: 10 }))).toBe('Tersedia')
    expect(mtItemState(item({ qty_available: 0 }))).toBe('Perlu Pembelian')
    expect(mtItemState(item({ qty_available: 0, qty_ordered: 10 }))).toBe('Dipesan')
    expect(mtItemState(item({ qty_available: 0, qty_ordered: 10, qty_received: 4 }))).toBe('Diterima Sebagian')
    expect(mtItemState(item({ qty_available: 10, qty_issued: 10 }))).toBe('Terpenuhi')
  })
})

describe('outstanding PO & return', () => {
  it('Rejected tidak mengurangi outstanding; Pending/Hold/Accepted mengurangi', () => {
    const rn = [{ po_item_id: 'a', qty: 3, inspection_status: 'Accepted' as const }, { po_item_id: 'a', qty: 2, inspection_status: 'Hold' as const }, { po_item_id: 'a', qty: 4, inspection_status: 'Rejected' as const }, { po_item_id: 'b', qty: 9, inspection_status: 'Pending' as const }]
    expect(poOutstanding({ id: 'a', qty: 10 }, rn)).toBe(5)
  })
  it('return dibatasi issued − return sebelumnya', () => { expect(returnable(10, 3)).toBe(7); expect(returnable(3, 5)).toBe(0) })
})

describe('total dokumen mengikuti rumus sel workbook', () => {
  it('AT-069: Total = Sub Total + Vat; Other tidak dijumlahkan', () => {
    expect(poTotals([{ qty: 100, unit_price: 2.5 }, { qty: 4, unit_price: 10 }], 11, 50)).toEqual({ sub: 290, other: 50, vat: 26.4, shipping: 0, bank: 0, misc: 0, total: 266.4 })   // (290 − 50) + 11%
    // AT-069: Grand Total = (Sub − Disc) + Vat + Shipping + Bank fee + Misc/Hazmat; harga 4 desimal (2000 × 0,177)
    expect(poTotals([{ qty: 2000, unit_price: 0.177 }], 0, 4, { shipping: 25.5, bank: 10, misc: 35 })).toEqual({ sub: 354, other: 4, vat: 0, shipping: 25.5, bank: 10, misc: 35, total: 420.5 })
    // Disc persen (0093): 10% × 1.000 = 100; (1.000 − 100) + 11% + 5 + 2 + 3
    const t = poTotals([{ qty: 4, unit_price: 250 }], 11, 999, { shipping: 5, bank: 2, misc: 3, discPct: 10 })
    expect(t).toEqual({ sub: 1000, other: 100, vat: 99, shipping: 5, bank: 2, misc: 3, total: 1009 })
    // urutan baris: Sub Total → Disc → Vat → Shipping Cost → Bank fee → Misc Charge (Vat cetak hanya bila > 0)
    expect(poTotalRows(t, 11, 10).map(([k]) => k)).toEqual(['Sub Total', 'Disc (10%)', 'Vat (11%)', 'Shipping Cost', 'Bank fee', 'Misc Charges / Hazmat Fee'])
    expect(poTotalRows(t, 0, null).map(([k]) => k)).toEqual(['Sub Total', 'Disc', 'Shipping Cost', 'Bank fee', 'Misc Charges / Hazmat Fee'])
  })
  it('AT-TBA: Grand Total = Sub Total + PPN; Discount tidak dikurangkan', () => {
    expect(roTotals([{ qty: 1, unit_price: 1000 }], 11, 100)).toEqual({ sub: 1000, discount: 100, ppn: 99, grand: 999 })        // (1000 − 100) + 11%
  })
  it('RQ: Grand Total = Sub Total + Vat, pembulatan 2 desimal', () => {
    expect(quoteTotals([{ qty: 3, unit_price: 33.335 }], 11)).toEqual({ sub: 100.01, tax: 11, grand: 111.01 })
  })
})

describe('utilitas input', () => {
  it('parseCsv mendukung kutip, koma dalam kutip, dan titik koma', () => {
    expect(parseCsv('pn,description\n"A,1","O-RING ""X"""\nB,C\n')).toEqual([['pn', 'description'], ['A,1', 'O-RING "X"'], ['B', 'C']])
    expect(parseCsv('pn;qty\r\nX;5')).toEqual([['pn', 'qty'], ['X', '5']])
  })
  it('searchTerm membuang karakter sintaks filter PostgREST', () => { expect(searchTerm('a,b(c)*%')).toBe('a b c') })
})

describe('matriks role (cermin RLS)', () => {
  it('hanya Engineering mengelola PN; hanya MM mengelola customer & approve MT', () => {
    expect(canDo('engineering', 'pn.manage')).toBe(true); expect(canDo('sales', 'pn.manage')).toBe(false)
    expect(canDo('maintenance_manager', 'customer.manage')).toBe(true); expect(canDo('store', 'mt.approve')).toBe(false)
  })
  it('akses bawaan per divisi sesuai pembagian tugas MM', () => {
    expect(canRead('production', 'po')).toBe(false)
    expect(READ.stock).toEqual(['store', 'purchasing', 'maintenance_manager'])
    expect(canRead('production', 'mt')).toBe(true); expect(canRead('production', 'pl')).toBe(true); expect(canRead('production', 'us')).toBe(false)
    // Store melihat PO & RO tanpa harga (0155); Dashboard Exim berisi biaya, tetap tertutup walau saklar PO aktif
    expect(canRead('store', 'po')).toBe(true); expect(canRead('store', 'ro')).toBe(true); expect(canRead('store', 'quotation')).toBe(false)
    expect(hidePrice('store')).toBe(true); expect(hidePrice('purchasing')).toBe(false); expect(hidePrice('maintenance_manager')).toBe(false)
    expect(canRead('store', 'exim', { po: true })).toBe(false); expect(canRead('purchasing', 'exim', { po: true })).toBe(true); expect(canRead('purchasing', 'exim', { po: false })).toBe(false)
    expect(Object.values(NO_PRICE_COLS).join(',')).not.toMatch(/price|currency|rate\b(?<!vat_rate)|cost|fee|charges|discount|disc_pct|amount/)
    expect(canRead(null, 'mt')).toBe(false)
    // peta akses dari server (saklar MM) mengalahkan matriks bawaan; admin & halaman umum tidak terpengaruh
    expect(canRead('production', 'po', { po: true })).toBe(true)
    expect(canRead('production', 'stock', { stock: false })).toBe(false)
    expect(canRead('production', 'admin', { admin: true } as never)).toBe(false)
    expect(canRead('quality', 'qs')).toBe(true); expect(canRead('production', 'any', {})).toBe(true)
  })
})

describe('alamat vendor untuk cetak PO/RO', () => {
  it('nama, alamat per baris, negara bila belum tertulis, Attn PIC; maks. 5 baris', () => {
    expect(vendorLines({ name: 'Textron', address: 'One Cessna Blvd\nWichita KS', country: 'USA', contact: 'Ann' })).toEqual(['Textron', 'One Cessna Blvd', 'Wichita KS', 'USA', 'Attn : Ann'])
    expect(vendorLines({ name: 'PT A', address: 'Jakarta, Indonesia', country: 'Indonesia', contact: '' })).toEqual(['PT A', 'Jakarta, Indonesia'])
    expect(vendorLines({ name: 'X', address: 'a\nb\nc\nd\ne', country: 'Y', contact: 'Z' })).toHaveLength(5)
  })
})
