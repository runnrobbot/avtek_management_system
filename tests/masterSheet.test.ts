import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { readXlsx, writeXlsx } from '@/lib/xlsx'
import { capOf, companyKey, CUSTOMER_SPEC, findHeader, PN_SPEC, planImport, VENDOR_SPEC, type Rec } from '@/lib/masterSheet'
import { customerLines, parseCsv, placeLine, vendorLines } from '@/lib/rules'

describe('file Excel (.xlsx) tanpa library', () => {
  it('tulis lalu baca kembali: teks khusus, baris baru, sel kosong, dan sheet pertama', async () => {
    const rows = [['', 'MASTER CUSTOMER'], ['', 'CODE', 'COMPANY NAME', 'ADDRESS'], [], ['', 'CS-0001', 'PT. A & B <"Q">', 'Jl. Satu\nJakarta 0812'], ['', '', 'ÜBER Ç 中文', '']]
    const out = await readXlsx(writeXlsx([{ name: 'Data', rows, headerRow: 1, titleRow: 0, freeze: 3 }, { name: 'Petunjuk', rows: [['x']] }]))
    expect(out).toEqual([['', 'MASTER CUSTOMER'], ['', 'CODE', 'COMPANY NAME', 'ADDRESS'], [], ['', 'CS-0001', 'PT. A & B <"Q">', 'Jl. Satu\nJakarta 0812'], ['', '', 'ÜBER Ç 中文', '']])
  })
  it('CSV dengan pemisah tab (file rekap) dikenali', () => {
    expect(parseCsv('pn\tdescription\nA,1\tB;2')).toEqual([['pn', 'description'], ['A,1', 'B;2']])
  })
  // file template asli dari Excel (terkompresi deflate); tidak ikut repo (*.xlsx di .gitignore)
  const dir = path.resolve(import.meta.dirname, '../src/template')
  it.skipIf(!existsSync(dir))('membaca template master asli dan menemukan baris judul kolom', async () => {
    for (const [file, spec] of [['MASTER PART NUMBER', PN_SPEC], ['MASTER CUSTOMER', CUSTOMER_SPEC], ['MASTER VENDOR-SUPPLIER', VENDOR_SPEC]] as const) {
      const p = path.join(dir, `${file}.xlsx`); if (!existsSync(p)) continue
      const table = await readXlsx(readFileSync(p))
      expect(findHeader(spec, table).row).toBe(1)
      const plan = planImport(spec, table, [], false)
      expect(plan.missing).toEqual([])
      expect(plan.rows.filter((r) => r.status === 'new').length).toBeGreaterThan(0)
    }
  })
})

describe('impor master: preview per baris', () => {
  const head = [['', 'MASTER CUSTOMER'], ['', 'CODE', 'COMPANY NAME', 'ADDRESS', 'COUNTRY', 'CITY', 'PROVINCE / STATE', 'PHONE', 'EMAIL', 'PIC NAME'], []]
  const existing = [
    { id: '1', code: 'CS-0001', name: 'PT. AIRFAST INDONESIA', address: 'Jl. Marsekal', country: 'INDONESIA', city: 'TANGERANG', province: 'BANTEN', phone: '', email: '', contact: 'Mr. Wage' },
    { id: '2', code: 'CS-0002', name: 'PT. LAMA', address: '', country: '', city: '', province: '', phone: '', email: '', contact: '' },
  ] as Rec[]
  const table = [...head,
    ['', 'CS-0009', 'PT. GUNUNG SELATAN', 'JL. R. E. Martadinata', 'INDONESIA', 'NABIRE', 'PAPUA', '(+62) 882', '', 'Mr. NANDA'],
    ['', 'cs-0001', ' pt. airfast indonesia ', 'Jl. Marsekal', 'INDONESIA', 'TANGERANG', 'BANTEN', '', '', 'Mr. Wage'],
    ['', '', 'PT. LAMA', '', '', 'JAKARTA', '', '', '', ''],
    [],
    ['', '', '', 'tanpa nama'],
    ['', '', 'pt. gunung selatan'],
    ['', 'CS-0002', 'PT. BARU', '', '', '', '', '', 'bukan-email', ''],
    ['', 'CS-0002', 'PT. BARU 2'],
  ]
  it('baris judul di baris 2, data mulai baris 4; status Baru / Dilewati / Error dengan nomor baris Excel', () => {
    const { rows, missing } = planImport(CUSTOMER_SPEC, table, existing, false)
    expect(missing).toEqual([])
    expect(rows.map((r) => [r.line, r.status])).toEqual([[4, 'new'], [5, 'exists'], [6, 'exists'], [8, 'error'], [9, 'error'], [10, 'error'], [11, 'error']])
    expect(rows[0].data).toMatchObject({ code: 'CS-0009', name: 'PT. GUNUNG SELATAN', city: 'NABIRE', province: 'PAPUA', contact: 'Mr. NANDA' })
    expect(rows[3].note).toBe('Nama perusahaan kosong.')
    expect(rows[4].note).toBe('COMPANY NAME sama dengan baris 4.')
    expect(rows[5].note).toBe('Email "bukan-email" tidak valid.')
    expect(rows[6].note).toBe('CODE CS-0002 sudah dipakai PT. LAMA.')
  })
  it('opsi perbarui: hanya kolom yang berubah; data sama ditandai Tidak berubah', () => {
    const { rows } = planImport(CUSTOMER_SPEC, table.slice(0, 6), existing, true)
    expect(rows.map((r) => r.status)).toEqual(['new', 'same', 'update'])
    expect(rows[2]).toMatchObject({ id: '2', note: 'Berubah: CITY', data: { city: 'JAKARTA' } })   // CODE kosong di file: kode lama tetap
    expect(rows[2].data).toEqual({ city: 'JAKARTA' })
  })
  it('nama perusahaan: tanda baca & spasi ganda diabaikan; PN tetap dicocokkan persis', () => {
    expect(companyKey(' pt.  Airfast,Indonesia ')).toBe('PT AIRFAST INDONESIA')
    const p = planImport(CUSTOMER_SPEC, [...head, ['', '', 'PT AIRFAST  INDONESIA'], ['', '', 'PT.LAMA'], ['', '', 'P T BARU'], ['', '', 'P.T. BARU']], existing, false)
    expect(p.rows.map((r) => [r.status, r.note])).toEqual([
      ['exists', 'Sudah terdaftar sebagai PT. AIRFAST INDONESIA; dilewati.'], ['exists', 'Sudah terdaftar sebagai PT. LAMA; dilewati.'],
      ['new', undefined], ['error', 'COMPANY NAME sama dengan baris 6.']])
    const pn = planImport(PN_SPEC, [['PART NUMBER', 'DESCRIPTION', 'MATERIAL CATEGORY'], ['2606672-4', 'A', 'TOOLS'], ['26066724', 'B', 'TOOLS'], [' 2606672-4 ', 'C', 'TOOLS']], [], false)
    expect(pn.rows.map((r) => r.status)).toEqual(['new', 'new', 'error'])
  })
  it('kolom yang tidak ada di file tidak ikut diubah; kolom wajib hilang dilaporkan', () => {
    const p = planImport(VENDOR_SPEC, [['VENDOR NAME', 'CITY'], ['PT. LAMA', 'BEKASI']], existing, true)
    expect(p.rows[0]).toMatchObject({ status: 'update', data: { city: 'BEKASI' } })
    expect(planImport(VENDOR_SPEC, [['NAMA', 'KOTA']], [], false).missing).toEqual([])
    expect(planImport(PN_SPEC, [['PART NUMBER', 'DESCRIPTION']], [], false).missing).toEqual(['MATERIAL CATEGORY'])
  })
  it('Master PN: NO. dan TYPE diabaikan; kategori dirapikan; Cap Y; header CSV lama tetap dikenali', () => {
    const p = planImport(PN_SPEC, [['', 'NO.', 'DESCRIPTION', 'PART NUMBER', 'ALT. PART NUMBER', 'MATERIAL CATEGORY', 'TYPE', 'MANUFACTURE', 'EFFECTIVITY', 'CAP CIVIL', 'CAP MILITARY', 'REMARKS'],
      ['', '1', 'LINK PIN UNIT', 'A-1464', '', 'raw_material', 'CON', 'HARTZELL', '', 'y', '', 'PROP'], ['', '2', 'X', 'B-1', '', 'SPAREPART']], [], false)
    expect(p.rows[0]).toMatchObject({ status: 'new', data: { pn: 'A-1464', description: 'LINK PIN UNIT', category: 'RAW MATERIAL', manufacturer: 'HARTZELL', cap_civil: true, cap_military: false, remarks: 'PROP' } })
    expect(p.rows[0].data).not.toHaveProperty('type_code')
    expect(p.rows[1]).toMatchObject({ status: 'error', note: 'Material Category "SPAREPART" tidak valid.' })
    expect(planImport(PN_SPEC, [['pn', 'description', 'category'], ['A', 'B', 'TOOLS']], [], false).rows[0].status).toBe('new')
  })
  it('Master PN: MIN STOCK "-" / N/A = kosong; UOM ASSY / KIT / EA dikenali', () => {
    const p = planImport(PN_SPEC, [['PART NUMBER', 'DESCRIPTION', 'MATERIAL CATEGORY', 'UOM', 'MIN STOCK'], ['HC-1', 'PROP', 'ROTABLE', 'ASSY', '-'], ['HC-2', 'KIT', 'CONSUMABLE', 'KIT', 'N/A'], ['A-1', 'BOLT', 'CONSUMABLE', 'EA', '5']], [], false)
    expect(p.rows.map((r) => r.status)).toEqual(['new', 'new', 'new'])
    expect(p.rows.map((r) => [r.data?.uom, r.data?.min_stock])).toEqual([['Assy', undefined], ['Kit', undefined], ['Each', 5]])
  })
  it('isian centang Cap: berbagai tanda centang dikenali, checkbox Excel (TRUE/FALSE = 1/0), selain itu Error', () => {
    for (const v of ['Y', 'ya', 'v', 'X', '✓', '√', '1', 'TRUE', 'Benar']) expect(capOf(v)).toBe(true)
    for (const v of ['', 'N', 'tidak', '0', 'false', '-']) expect(capOf(v)).toBe(false)
    expect(capOf('mungkin')).toBeNull()
    const head = ['PART NUMBER', 'DESCRIPTION', 'MATERIAL CATEGORY', 'CAP CIVIL', 'CAP MILITARY']
    const p = planImport(PN_SPEC, [head, ['A', 'B', 'TOOLS', '√', ''], ['C', 'D', 'TOOLS', 'ada', 'Y']], [], false)
    expect(p.rows[0].data).toMatchObject({ cap_civil: true, cap_military: false })
    expect(p.rows[1]).toMatchObject({ status: 'error', note: 'CAP CIVIL "ada" tidak dikenal; isi Y (dicentang) atau N (tidak dicentang).' })
  })
})

describe('blok alamat cetak dengan kota & provinsi', () => {
  it('kota, provinsi, negara dalam satu baris; yang sudah tertulis di alamat tidak diulang', () => {
    expect(placeLine({ city: 'West Melbourne', province: 'Florida', country: 'United States' }, ['4175 West New Haven Ave'])).toBe('West Melbourne, Florida, United States')
    expect(placeLine({ city: 'Jakarta', country: 'Indonesia' }, ['Jl. Kemukus 32 Jakarta'])).toBe('Indonesia')
    expect(vendorLines({ name: 'V', address: 'Jl. A', country: 'USA', city: 'Wichita', province: 'Kansas', contact: 'Ann' })).toEqual(['V', 'Jl. A', 'Wichita, Kansas, USA', 'Attn : Ann'])
    expect(customerLines({ name: 'C', address: 'Jl. B\nBlok 2', country: 'INDONESIA', city: 'NABIRE', province: 'PAPUA' })).toEqual(['C', 'Jl. B', 'Blok 2', 'NABIRE, PAPUA, INDONESIA'])
  })
})
