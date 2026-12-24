import { describe, expect, it } from 'vitest'
import { findItemSheet, itemTemplate, mapItemHeader, planItems, priceOf, type ItemField } from '@/lib/itemImport'
import { mergeImported } from '@/components/ItemImport'

const RQ: ItemField[] = ['pn', 'description', 'qty', 'uom', 'unit_price', 'cond', 'tat', 'remarks', 'section', 'cost_price', 'markup_pct', 'category', 'manufacturer']
const SO: ItemField[] = ['pn', 'description', 'qty', 'uom', 'sn', 'batch', 'condition', 'expiry', 'store', 'rack', 'status']

describe('Import item dokumen dari Excel', () => {
  it('judul kolom dicari di 20 baris teratas, lewat nama / alias; wajib PART NUMBER & QTY', () => {
    const book = [{ name: 'Kosong', rows: [['x']] }, { name: 'RFQ', rows: [['RFQ CUSTOMER'], [], ['No', 'P/N', 'Nama Barang', 'Jumlah', 'Satuan', 'Harga']] }]
    const f = findItemSheet(book, RQ)!
    expect(f.sheet.name).toBe('RFQ'); expect(f.row).toBe(2)
    expect(f.idx).toMatchObject({ pn: 1, description: 2, qty: 3, uom: 4, unit_price: 5, cond: -1 })
    expect(mapItemHeader(['PART NUMBER', 'DESCRIPTION'], RQ).ok).toBe(false)
    // nama kolom CSV Saldo Awal yang lama tetap dikenali
    expect(mapItemHeader(['pn', 'qty', 'uom', 'sn', 'batch_lot', 'condition', 'expiry_date', 'store_location', 'rack', 'status'], SO).idx)
      .toMatchObject({ pn: 0, qty: 1, uom: 2, sn: 3, batch: 4, condition: 5, expiry: 6, store: 7, rack: 8, status: 9 })
  })
  it('baris: qty & harga dibaca, UOM dinormalkan, baris kosong dilewati, error per baris', () => {
    const rows = [['PART NUMBER', 'DESCRIPTION', 'QTY', 'UOM', 'UNIT PRICE', 'KATEGORI'],
      ['23081-018', 'FILTER', '2', 'ea', '1.250.000', 'EXP'],
      [],
      ['MS20995C32', '', '1,5', 'BTL', '', 'XYZ'],
      ['', 'TANPA PN', '1', '', '', ''],
      ['AN960C10', 'WASHER', '0', '', 'abc', '']]
    const r = planItems(rows, 0, mapItemHeader(rows[0], RQ).idx)
    expect(r).toHaveLength(4)
    expect(r[0]).toMatchObject({ line: 2, pn: '23081-018', qty: 2, uom: 'Each', unit_price: 1250000, category: 'EXPENDABLE' })
    expect(r[0].error).toBeUndefined()
    expect(r[1]).toMatchObject({ line: 4, qty: 1.5, uom: 'BTL', unit_price: null, category: '' })
    expect(r[1].warn).toMatch(/UOM "BTL" tidak ada di daftar/); expect(r[1].warn).toMatch(/Kategori "XYZ"/)
    expect(r[2].error).toMatch(/Part Number kosong/)
    expect(r[3].error).toMatch(/Qty tidak valid/); expect(r[3].error).toMatch(/UNIT PRICE bukan angka/)
  })
  it('tanggal, status lot Hold, dan angka harga berbagai format', () => {
    const rows = [['PN', 'QTY', 'EXP. DATE', 'STATUS'], ['A-1', '3', '31/12/2026', 'hold'], ['A-2', '1', 'besok', '']]
    const r = planItems(rows, 0, mapItemHeader(rows[0], SO).idx)
    expect(r[0]).toMatchObject({ expiry: '2026-12-31', status: 'Hold' }); expect(r[1].error).toMatch(/EXP\. DATE tidak dikenali/)
    expect([priceOf('1500'), priceOf('1,500,000.50'), priceOf('1.500,50'), priceOf('12,5'), priceOf('Rp 2.000.000'), priceOf('USD 10.25'), priceOf('x')]).toEqual([1500, 1500000.5, 1500.5, 12.5, 2000000, 10.25, null])
  })
  it('Saldo Awal: header QTY dan QTY (ALT PN) menjadi dua baris; form lain mengabaikannya', () => {
    const F: ItemField[] = [...SO, 'alt_pn', 'alt_qty']
    const rows = [['PART NUMBER', 'ALT PN', 'QTY', 'QTY ( ALT PN )', 'RACK'], ['A-1', 'B-1', '3', '5', 'R1'], ['A-2', 'B-2', '0', '4', ''], ['A-3', '-', '2', '-', ''], ['A-4', '', '1', '2', ''], ['A-5', 'B-5', '1', 'dua', ''], ['A-6', 'X\nY', '0', '1', ''], ['A-7', 'B-7', '0', '0', '']]
    const r = planItems(rows, 0, mapItemHeader(rows[0], F).idx)
    expect(r.filter((x) => !x.error).map((x) => [x.line, x.pn, x.qty, !!x.alt, x.rack])).toEqual([[2, 'A-1', 3, false, 'R1'], [2, 'B-1', 5, true, 'R1'], [3, 'B-2', 4, true, ''], [4, 'A-3', 2, false, ''], [5, 'A-4', 1, false, '']])
    expect(r.filter((x) => x.error).map((x) => [x.line, !!x.alt])).toEqual([[5, true], [6, false], [7, true], [8, false]])
    expect(planItems(rows, 0, mapItemHeader(rows[0], RQ).idx).some((x) => x.alt)).toBe(false)
  })
  it('template: kolom sesuai form + sheet petunjuk; hasil import mengganti baris kosong', () => {
    const t = itemTemplate(['pn', 'qty', 'uom'], 'RQ')
    expect(t[0].rows[0]).toEqual(['PART NUMBER', 'QTY', 'UOM']); expect(t[1].name).toBe('Petunjuk')
    expect(mergeImported([{ pn: '' }, { pn: 'X' }], (l) => !l.pn, [{ pn: 'A' }, { pn: 'B' }])).toEqual([{ pn: 'X' }, { pn: 'A' }, { pn: 'B' }])
  })
})
