import { describe, expect, it } from 'vitest'
import { toTsv } from '@/lib/csv'

describe('ekspor rekap (TSV untuk Excel)', () => {
  it('header + baris dipisah tab; nilai kosong, tab, baris baru, dan tanda kutip di-escape', () => {
    const rows = [{ a: 'PO.001', b: 'DHL\tExpress', c: null, d: 'baris 1\nbaris 2 "x"', n: 5 }]
    const out = toTsv(rows, [
      { header: 'PO Number', value: (r) => r.a }, { header: 'Shipper', value: (r) => r.b }, { header: 'AWB', value: (r) => r.c },
      { header: 'Catatan Exim', value: (r) => r.d }, { header: 'Qty', value: (r) => r.n },
    ])
    expect(out).toBe('PO Number\tShipper\tAWB\tCatatan Exim\tQty\r\nPO.001\t"DHL\tExpress"\t\t"baris 1\nbaris 2 ""x"""\t5')
  })
})
