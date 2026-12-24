import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readXlsxBook, writeXlsx } from '@/lib/xlsx'
import { categoryOf } from '@/lib/masterSheet'
import { dateOf, findStockSheet, missingAltLinks, newMasterPns, planStock, qtyOf, splitPns, stockLots, stockTemplate } from '@/lib/stockImport'
import { findItemSheet, planItems } from '@/lib/itemImport'
import { hoursOf, legacyRows, findLegacySheet } from '@/lib/usLegacyImport'

const HEAD = ['NO', 'DESCRIPTION', 'PART NUMBER', 'ALT. PART NUMBER', 'SERIAL NUMBER', 'QTY. \n(PN.)', 'QTY. \n(ALT.PN)', 'UOM', 'STATUS', 'TYPE', 'EXP. DATE', 'EFF.', 'CUSTOMER', 'LOCATION \nSTORE', 'LOCATION RACK']
const plan = (rows: string[][]) => { const f = findStockSheet([{ name: 'S', rows: [['REKAP STORE'], HEAD, [], ...rows] }])!; return planStock(f.sheet.rows, f.row, f.idx) }

describe('import stok awal (rekap INVENTORY STOCK)', () => {
  it('judul kolom fleksibel; sheet dicari di seluruh workbook', async () => {
    const book = await readXlsxBook(writeXlsx([{ name: 'INCOMING', rows: [['Date', 'Part Number']] }, { name: 'STOK', rows: [['x'], ['', 'Part No', 'Qty', 'Rak']] }]))
    const f = findStockSheet(book)!
    expect(f.sheet.name).toBe('STOK'); expect(f.row).toBe(1); expect(f.idx.pn).toBe(1); expect(f.idx.rack).toBe(3); expect(f.idx.alt_qty).toBe(-1)
    expect(findStockSheet([{ name: 'A', rows: [['PN', 'DESCRIPTION']] }])).toBeNull()
  })
  it('header QTY dan QTY (ALT PN) dikenali', () => {
    expect(findStockSheet([{ name: 'A', rows: [['PART NUMBER', 'ALT PN', 'QTY', 'QTY ( ALT PN )']] }])!.idx).toMatchObject({ pn: 0, alt_pn: 1, qty: 2, alt_qty: 3 })
  })
  it('template = tata letak REKAP STORE BIZHUB; contoh hanya di Petunjuk; kedua import membacanya', async () => {
    const book = await readXlsxBook(writeXlsx(stockTemplate())); const f = findStockSheet(book)!
    const head = f.sheet.rows[f.row].map((h) => h.replace(/\s+/g, ' '))
    expect(head).toEqual(['SO', 'NO', 'DESCRIPTION', 'PART NUMBER', 'ALT. PART NUMBER', 'SERIAL NUMBER', 'QTY. (PN.)', 'QTY. (ALT.PN)', 'UOM', 'STATUS', 'TYPE', 'EXPIRED DATE', 'LOCATION', 'LOCATION RACK'])
    expect(f.sheet.name).toBe('STOK AWAL'); expect(planStock(f.sheet.rows, f.row, f.idx)).toEqual([]); expect(findStockSheet([book[1]])).toBeNull()
    const ex = Object.fromEntries(book[1].rows.map((r) => [r[0], r[3] ?? ''])); const rows = [f.sheet.rows[f.row], [], head.map((h) => ex[h])]
    expect(stockLots(planStock(rows, 0, f.idx))).toMatchObject([{ pn: 'A1636-33', qty: 4, uom: 'Each', condition: 'NEW', expiry_date: '2027-12-31', store_location: 'STORE', rack: 'A3.3' }, { pn: 'MS16625-2225', qty: 2, alt: true }])
    const it = findItemSheet([{ name: 'x', rows }], ['pn', 'description', 'qty', 'alt_pn', 'alt_qty', 'uom', 'sn', 'condition', 'expiry', 'store', 'rack', 'status'])!
    expect(planItems(rows, it.row, it.idx)).toMatchObject([{ pn: 'A1636-33', qty: 4, condition: 'NEW', status: 'Available', expiry: '2027-12-31', store: 'STORE', rack: 'A3.3' }, { pn: 'MS16625-2225', qty: 2, alt: true }])
    // SELF LIVE bukan tanggal ditolak dengan alasan; EXP. DATE didahulukan bila keduanya ada
    const g = findStockSheet([{ name: 'x', rows: [['PART NUMBER', 'QTY', 'SELF LIVE'], ['A', '1', '12 bulan']] }])!
    expect(planStock(g.sheet.rows, 0, g.idx)[0]).toMatchObject({ status: 'error' }); expect(findStockSheet([{ name: 'x', rows: [['PN', 'QTY', 'SELF LIVE', 'EXP. DATE']] }])!.idx.expiry).toBe(3)
  })
  it('angka, tanggal (seri Excel & teks), kategori dari TYPE, beberapa PN alternate dalam satu sel', () => {
    expect([qtyOf('4'), qtyOf('1,5'), qtyOf('-'), qtyOf('1.000'), qtyOf('abc'), qtyOf('-2')]).toEqual([4, 1.5, 0, 1000, null, null])
    expect([dateOf('46063'), dateOf('2026-12-31'), dateOf('31/12/2026'), dateOf('5-Mar-27'), dateOf('Feb-27'), dateOf('-'), dateOf('31/02/2026'), dateOf('kemarin')])
      .toEqual(['2026-02-10', '2026-12-31', '2026-12-31', '2027-03-05', '2027-02-28', '', null, null])
    expect(['EXP', 'rot', 'CON', 'TOOLS', 'Consumable', 'ATK', '-'].map(categoryOf)).toEqual(['EXPENDABLE', 'ROTABLE', 'CONSUMABLE', 'TOOLS', 'CONSUMABLE', null, null])
    expect(splitPns('A1636-36\nMS16624-4025, -')).toEqual(['A1636-36', 'MS16624-4025'])
  })
  it('baris dilewati / error; qty OEM dan qty ALT menjadi lot pada PN masing-masing', () => {
    const r = plan([
      ['1', 'LAMP', '678', '-', '-', '1', '0', 'EA', 'NEW', 'EXP', '-', '-', 'AVTEK', 'PROPELLER', 'P1.7'],
      ['2', 'PACKING', 'MS29513-012', 'M83248/1-012', '-', '3', '5', 'EA', 'NEW', 'EXP', '48760', 'NBO', 'PT. AVTEK', 'PROPELLER', 'K1.6'],
      ['3', 'X', 'NPN', '-', '-', '2', '0', 'EA', 'NEW', 'EXP', '-', '-', 'AVTEK', '-', '-'],
      ['4', 'WHEEL', 'C20626200', '-', 'SN1', '1', '0', 'EA', 'U/S', 'ROT', '-', '-', 'BASARNAS', '-', '-'],
      ['5', 'LAMP', '1970', '-', '-', '0', '0', 'EA', 'NEW', 'EXP', '-', '-', 'AVTEK', '0', '0'],
      ['6', 'SEAL', 'S-1', 'A\nB', '-', '1', '2', 'EA', 'NEW', 'EXP', '-', '-', 'AVTEK', '-', '-'],
      ['7', 'LAMP', '678', '-', '-', '1', '0', 'EA', 'NEW', 'EXP', '-', '-', 'AVTEK', 'PROPELLER', 'P1.7'],
      ['8', 'BOLT', 'B-1', '-', '-', 'dua', '0', 'EA', 'NEW', 'EXP', '-', '-', '-', '-', '-'],
      ['9', 'CAN', 'C-1', '-', '-', '1', '0', 'CAN', '-', '-', 'besok', '-', '-', '-', '-'],
    ])
    expect(r.map((x) => [x.line, x.status])).toEqual([[4, 'ok'], [5, 'ok'], [6, 'skip'], [7, 'skip'], [8, 'skip'], [9, 'error'], [10, 'skip'], [11, 'error'], [12, 'error']])
    expect(r[3].note).toMatch(/Milik customer BASARNAS/); expect(r[6].note).toBe('Sama persis dengan baris 4.')
    expect(r[1]).toMatchObject({ category: 'EXPENDABLE', expiry: '2033-06-30', eff: 'NBO', store: 'PROPELLER', rack: 'K1.6', condition: 'NEW' })
    expect(stockLots(r).map((l) => [l.pn, l.qty, l.alt])).toEqual([['678', 1, false], ['MS29513-012', 3, false], ['M83248/1-012', 5, true]])
    // master: 678 & PN OEM terdaftar (tanpa Alt. PN) → PN alternate baru memakai data baris OEM; OEM dilengkapi Alt. PN
    const known = new Set(['678', 'MS29513-012'])
    expect(newMasterPns(r, known)).toEqual([{ pn: 'M83248/1-012', description: 'PACKING', category: 'EXPENDABLE', uom: 'Each', alt_pn: 'MS29513-012', effectivity: 'NBO', lines: [5] }])
    expect(missingAltLinks(r, new Map([['MS29513-012', { id: 'p1', pn: 'MS29513-012', alt_pn: 'X-9' }]]))).toEqual([{ id: 'p1', pn: 'MS29513-012', alt_pn: 'X-9\nM83248/1-012', add: ['M83248/1-012'] }])
  })

  // contoh file Pak Donny (tidak ikut repo, *.xlsx di .gitignore)
  const donny = path.resolve(import.meta.dirname, '../CONTOH IMPORT INVENTORy & PRODUCTION (1).xlsx')
  it.skipIf(!existsSync(donny))('file contoh Pak Donny: sheet INVENTORY STOCK & INCOMING US dikenali', async () => {
    const book = await readXlsxBook(readFileSync(donny))
    const f = findStockSheet(book)!
    expect(f.sheet.name).toBe('INVENTORY STOCK')
    const r = planStock(f.sheet.rows, f.row, f.idx)
    const n = (s: string) => r.filter((x) => x.status === s).length
    expect(n('ok')).toBeGreaterThan(2000); expect(n('error')).toBeLessThan(50)
    expect(stockLots(r).some((l) => l.alt)).toBe(true)
    const us = findLegacySheet(book)!
    expect(us.sheet.name).toBe('INCOMING US - 2026')
    const lg = legacyRows(us.sheet.rows, us.row, us.idx)
    expect(lg.filter((x) => x.status === 'ok').length).toBeGreaterThan(600)
    expect(hoursOf('17H 30M')).toBe(17.5); expect(hoursOf('69.35')).toBe(69.35); expect(hoursOf('109, 10')).toBeNull()
    expect(lg.find((x) => x.status === 'ok')?.data).toMatchObject({ rn_no: '147/02/26/RN/US', pn: 'C20626200', job_no: '1052-10B26', status: 'SVC', mh_plan: '15', date_input: '2026-02-10' })
  })
})
