import { describe, expect, it } from 'vitest'
import { findItemSheet, planItems } from '@/lib/itemImport'
import { matchCustomer, parseRnBook, RN_ITEM_FIELDS, rnItemSheets, rnTemplate } from '@/lib/rnImport'

const T = '2026-12-24'
const head = (rows: string[][]) => ({ name: 'RN', rows: [['KOLOM', 'ISIAN', 'KETERANGAN'], ...rows] })

describe('Import satu RN US Component', () => {
  it('template kosong: tidak ada error dan tidak ada baris contoh yang ikut terimpor', () => {
    const book = rnTemplate().map((s) => ({ name: s.name, rows: s.rows.map((r) => r.map((c) => String(c ?? ''))) }))
    const b = parseRnBook(book, T)
    expect(b).toMatchObject({ customer: '', head: {}, docs: {}, others: '', missing: [], errors: [] })
    const s = findItemSheet(rnItemSheets(book), RN_ITEM_FIELDS)!
    expect(s.sheet.name).toBe('Item'); expect(planItems(s.sheet.rows, s.row, s.idx)).toEqual([])
    expect(RN_ITEM_FIELDS.every((f) => s.idx[f] >= 0)).toBe(true)
  })
  it('header, dokumen, dan missing item terbaca; teks menjadi huruf kapital seperti di form', () => {
    const b = parseRnBook([head([['CUSTOMER', 'Pt. Baru Jaya'], ['EMAIL CUSTOMER', 'a@baru.co'], ['JALUR', 'hangar'], ['YOUR REF', 'wo-1'], ['DATE YOUR REF', '20/12/2026'], ['DOKUMEN DELIVERY NOTE', 'v'], ['DOKUMEN OTHER', 'N'], ['SUGGESTION', 'cek']]),
      { name: 'Missing Item', rows: [['PART NUMBER', 'DESCRIPTION', 'QTY'], ['m-1', 'washer', '2'], ['', '', '']] }], T)
    expect(b.errors).toEqual([])
    expect(b.newCustomer).toMatchObject({ name: 'PT. BARU JAYA', email: 'a@baru.co', country: 'Indonesia' })
    expect(b.head).toEqual({ shop_line: 'Hangar', your_ref: 'WO-1', your_ref_date: '2026-12-20', suggestion: 'CEK' })
    expect(b.docs).toEqual({ dn: true, other: false }); expect(b.missing).toEqual([{ line: 2, pn: 'M-1', desc: 'WASHER', qty: '2' }])
  })
  it('isian salah dilaporkan', () => {
    const e = parseRnBook([head([['JALUR', 'gudang'], ['DATE YOUR REF', '25/12/2026'], ['DOKUMEN PO/RO/WO', 'mungkin']]),
      { name: 'Missing Item', rows: [['PART NUMBER', 'DESCRIPTION', 'QTY'], ...Array.from({ length: 7 }, (_, i) => [`M-${i}`, 'X', i ? '1' : ''])] }], T).errors.join(' ')
    for (const x of [/JALUR/, /lewat hari ini/, /harus Y atau N/, /baris 2: Qty kosong/, /maksimal 6/]) expect(e).toMatch(x)
  })
  it('item: conform dan hasil inspeksi; Hold / Reject wajib catatan', () => {
    const rows = [['PART NUMBER', 'QTY', 'CONFORM', 'HASIL INSPEKSI', 'CATATAN INSPEKSI'], ['A', '1', '', 'accept', ''], ['B', '1', 'N', 'Reject', 'rusak'], ['C', '1', '', 'hold', ''], ['D', '1', '?', 'ok', '']]
    const s = findItemSheet([{ name: 'Item', rows }], RN_ITEM_FIELDS)!; const r = planItems(rows, s.row, s.idx)
    expect(r[0]).toMatchObject({ conform: true, decision: 'Accepted' }); expect(r[0].error).toBeUndefined()
    expect(r[1]).toMatchObject({ conform: false, decision: 'Rejected', insp_note: 'rusak' }); expect(r[1].error).toBeUndefined()
    expect(r[2].error).toMatch(/CATATAN INSPEKSI wajib/); expect(r[3].error).toMatch(/CONFORM.*HASIL INSPEKSI/)
  })
  it('customer dicocokkan tanpa membedakan huruf dan tanda baca', () => {
    const all = [{ name: 'PT. Garuda Maintenance', active: true }, { name: 'PT Lama', active: false }]
    expect(matchCustomer(all, 'pt garuda  maintenance')).toBe(all[0]); expect(matchCustomer(all, 'PT. LAMA')).toBe(all[1]); expect(matchCustomer(all, 'PT Lain')).toBeNull()
  })
})
