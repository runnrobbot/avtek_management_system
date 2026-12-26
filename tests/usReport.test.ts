import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { ProgressCategory, UsComponent } from '@/lib/types'
import { readXlsxBook } from '@/lib/xlsx'
import { usIssues, usReportCsvText, usReportRows, usReportSheets, usReportXlsx, usTrend, type UsLink, type UsReportContext, type UsReportData } from '@/lib/usReport'

const BRAKE: ProgressCategory = { id: 'brake', name: 'Brake', sort_no: 1, active: true, updated_at: '', weights: { 'Preliminary Inspection': 5, Disassembly: 10, Cleaning: 10, Inspection: 30, 'NDT Inspection': 0, Repair: 15, Painting: 5, Assembly: 15, Testing: 10 } }
const comp = (o: Partial<UsComponent>): UsComponent => ({
  id: 'x', received_date: '2026-10-01', rn_id: 'r', rn_item_id: 'i', customer_id: null, customer_name: 'NAM AIR', civ_mil: 'Civil', description: 'MAIN WHEEL BRAKE ASSY', pn: '2606672-4', sn: 'B-1021', manufacturer: 'HONEYWELL', reason: 'LEAK', docs_attached: [],
  manual_ref: 'CMM 32-40-08, Rev. 15', capability: 'Capable', shop: 'Brake', shop_line: 'Workshop', scope: 'Overhaul', status: 'WIP', svc: 'Not Assessed', svc_date: null, svc_note: '', release_docs_by: null, release_docs_at: null, release_auth_by: null, release_auth_at: null,
  mh_plan: 24, mh_actual: 10.5, production_stages: {}, target_svc: null, project_code: '', customer_wo: 'WO/IN513', jo_id: 'j', stage_note: '', created_at: '', updated_at: '', progress_category_id: null, ...o,
})
const link = (id: string, o: Partial<UsLink> = {}): UsLink => ({ id, rn_no: 'RN.US.0012/10/26', jo_no: `JO.${id}/10/26`, jo_date: '2026-10-03', jo_ecd: '2026-12-10', jo_status: 'Open', main_work: 'Overhaul', mt_total: 0, mt_open: 0, po_open: 0, pdr_open: 0, ros: [], dos: [], ...o })
const full = Object.fromEntries(Object.keys(BRAKE.weights).map((s) => [s, { pct: 100 }]))

const list = [
  comp({ id: 'a', target_svc: '2026-12-10', progress_category_id: 'brake', stage_note: 'Tunggu O-ring', status: 'WAP', production_stages: { 'Preliminary Inspection': { pct: 100, plan: 2, actual: 1.5 }, Disassembly: { pct: 100, plan: 4, actual: 3 }, Cleaning: { pct: 80 } } }),
  comp({ id: 'b', description: 'FUEL PUMP', pn: '0123-4', sn: '', shop: 'Accessories', target_svc: '2026-12-30', production_stages: { Repair: { pct: 90 } } }),
  comp({ id: 'c', description: 'NOSE WHEEL', status: 'At Store', jo_id: null, customer_name: 'TNI AU', civ_mil: 'Military', shop: '', received_date: '2026-12-20', mh_plan: 0, mh_actual: 0 }),
  comp({ id: 'd', description: 'ACTUATOR', status: 'Delivered', svc: 'SVC', svc_date: '2026-11-20', target_svc: '2026-11-25', production_stages: full }),
  comp({ id: 'e', description: 'VALVE <A&B>', status: 'Completed', svc: 'U/S', svc_date: '2026-12-01', target_svc: '2026-11-25', svc_note: 'BER', production_stages: full }),
]
const data: UsReportData = {
  links: [link('a', { mt_total: 3, mt_open: 1, po_open: 1, pdr_open: 1, mts: [{ id: 'm1', no: 'MT.0001/10/26/BRK', status: 'Closed' }, { id: 'm2', no: 'MT.0002/11/26/RO', status: 'Approved' }], ros: [{ id: 'r1', no: 'RO.0007/11/26', vendor: 'PLATING VENDOR', status: 'Issued' }] }), link('b'), link('c', { jo_no: null, jo_date: null, jo_ecd: null, jo_status: null, main_work: null }), link('d', { jo_status: 'Closed', dos: [{ no: 'DO.0003/11/26', date: '2026-11-22' }] }), link('e')],
  history: [
    { id: 'a', at: '2026-11-05T03:00:00Z', by: 'PPIC A', from: 'WIP', to: 'WIP', progress: 15, mh_actual: 3, note: 'Disassembly selesai' }, { id: 'a', at: '2026-12-18T03:00:00Z', by: 'PPIC B', from: 'WIP', to: 'WAP', progress: 23, mh_actual: 10.5, note: 'Tunggu O-ring' },
    { id: 'lain', at: '2026-12-18T03:00:00Z', by: 'PPIC B', from: 'WIP', to: 'WIP', progress: 1, mh_actual: null, note: 'bukan bagian laporan' },
  ],
}
const ctx: UsReportContext = { today: '2026-12-22', now: '22 Des 2026 14:05', by: 'Tester', period: 'semua tanggal', filter: 'semua', categories: new Map([['brake', BRAKE]]), origin: 'https://avims.test' }
const rows = usReportRows(list, data, ctx); const by = (id: string) => rows.find((r) => r.c.id === id)!
const logo = new Uint8Array(readFileSync(path.resolve(import.meta.dirname, '../src/assets/avtek-logo.png')))

describe('laporan progress US Component', () => {
  it('progress berbobot, tahap terakhir, jadwal, dan umur', () => {
    expect(by('a')).toMatchObject({ pct: 23, stage: '3. Cleaning', schedule: 'late', left: -12, age: 82, updatedBy: 'PPIC B' })
    expect(by('b')).toMatchObject({ pct: 10, stage: '6. Repair', schedule: 'soon', left: 8 })
    expect(by('c')).toMatchObject({ pct: 0, stage: 'Belum mulai', schedule: 'none', left: null, age: 2 })
    expect(by('d')).toMatchObject({ stage: 'Semua tahap selesai', schedule: 'done_ok', age: 52, active: false })   // sampai tanggal DO
    expect(by('e').schedule).toBe('done_late')
  })
  it('tindak lanjut hanya untuk komponen yang masih dikerjakan', () => {
    expect(usIssues(by('a'), ctx.today)).toEqual(['Lewat target SVC', 'Ada PDR terbuka'])
    expect(usIssues(by('b'), ctx.today)).toEqual(['Target SVC sudah dekat', 'Progress lama tidak diperbarui'])
    expect(usIssues(by('c'), ctx.today)).toEqual(['Belum ada JO', 'Target SVC belum diisi'])
    expect(usIssues(by('e'), ctx.today)).toEqual([])
  })
  it('Excel: semua sheet, isi register lengkap, logo tertanam', async () => {
    const file = usReportXlsx(rows, data.history, ctx, logo); if (process.env.OUT_XLSX) writeFileSync(process.env.OUT_XLSX, file)
    const book = await readXlsxBook(file)
    expect(book.map((s) => s.name)).toEqual(['Ringkasan', 'Register Komponen', 'Progress per Tahap', 'Man-hours per Tahap', 'Perlu Tindak Lanjut', 'Riwayat Progress', 'Keterangan'])
    const reg = book[1].rows; const head = reg.findIndex((r) => r[0] === 'No.'); const cell = (row: number, h: string) => reg[head + row][reg[head].indexOf(h)]
    expect(reg.slice(head + 1, head + 6).map((r) => r[2])).toEqual(list.map((c) => c.description))
    expect(cell(2, 'P/N')).toBe('0123-4'); expect(cell(1, 'Progress')).toBe('0.23'); expect(cell(1, 'Repair Order')).toBe('RO.0007/11/26 (PLATING VENDOR, Issued)'); expect(cell(4, 'DO No.')).toBe('DO.0003/11/26')
    // satu MT per kolom; nomor RN, MT, dan RO sendiri yang dapat diklik
    expect([cell(1, 'Material Ticket'), cell(1, 'Material Ticket 2'), cell(2, 'Material Ticket') ?? '']).toEqual(['MT.0001/10/26/BRK (Closed)', 'MT.0002/11/26/RO (Approved)', '']); expect(reg[head]).not.toContain('Repair Order 2')
    const sheets = usReportSheets(rows, data.history, ctx); const S = sheets[1]; const row1 = S.links.filter((l) => l.r === head + 1).map((l) => [S.cells[l.r][l.c].v, l.url])
    expect(row1).toEqual([['RN.US.0012/10/26', 'https://avims.test/receiving/r'], ['MT.0001/10/26/BRK (Closed)', 'https://avims.test/mt/m1'], ['MT.0002/11/26/RO (Approved)', 'https://avims.test/mt/m2'], ['RO.0007/11/26 (PLATING VENDOR, Issued)', 'https://avims.test/purchasing/ro/r1']])
    // keempat grafik ada di Ringkasan dan merujuk tabel yang benar
    expect(sheets.map((x) => x.charts.length)).toEqual([4, 0, 0, 0, 0, 0, 0]); const val = (c: number, k: 'cats' | number) => { const x = k === 'cats' ? sheets[0].charts[c].cats : sheets[0].charts[c].series[k].values; return Array.from({ length: x.r2 - x.r1 + 1 }, (_, n) => x.sheet.cells[x.r1 + n][x.c].v) }
    const { points } = usTrend(rows, data.history, ctx.today)
    expect(val(0, 'cats')).toEqual(points.map((p) => p.label)); expect(val(0, 0)).toEqual(points.map((p) => p.progress ?? '-')); expect([val(1, 0), val(1, 1), val(1, 2)]).toEqual([points.map((p) => p.received), points.map((p) => p.completed), points.map((p) => p.delivered)])
    expect(val(2, 'cats')[0]).toBe('1. Preliminary Inspection'); expect(val(2, 'cats')).toHaveLength(9); expect(val(3, 'cats')).toEqual(['At Store', 'WIP', 'WAP', 'WPT', 'WSP', 'At Vendor', 'Completed', 'Delivered']); expect(val(3, 0)).toEqual([1, 1, 1, 0, 0, 0, 1, 1])
    expect(Number(cell(6, 'Plan'))).toBe(96)      // baris total
    const sum = Object.fromEntries(book[0].rows.map((r) => [r[0], r])); expect(sum['WAP'].slice(1, 5)).toEqual(['1', '0.2', '0.23', '1']); expect(sum['NAM AIR'].slice(1, 3)).toEqual(['4', '2']); expect(sum['Belum diisi'][1]).toBe('1')
    expect(book[4].rows.filter((r) => /^\d+$/.test(r[0] ?? '')).map((r) => r[2])).toEqual(['MAIN WHEEL BRAKE ASSY', 'FUEL PUMP', 'NOSE WHEEL'])
    expect(book[5].rows.filter((r) => r[9]).map((r) => r[9])).toEqual(['Remarks PPIC', 'Tunggu O-ring', 'Disassembly selesai'])
    expect(Buffer.from(file).includes(Buffer.from(logo))).toBe(true)
    for (const n of [1, 2, 3, 4]) expect(Buffer.from(file).includes(`xl/charts/chart${n}.xml`)).toBe(true)
  })
  it('tren: per minggu untuk data sampai 12 minggu, per bulan untuk data lebih lama', () => {
    const w = usTrend(rows, data.history, ctx.today); expect(w.weekly).toBe(true); expect(w.points).toHaveLength(12)
    const last = w.points[11]; expect(last).toMatchObject({ end: '2026-12-22', received: 1, completed: 0, delivered: 0 }); expect(last.progress).toBeCloseTo((23 + 10 + 0 + 100 + 100) / 500)
    // 10 Nov: a = 15 (riwayat 5 Nov); b, d, e punya progress tanpa riwayat, c belum masuk
    expect(w.points.find((p) => p.end === '2026-11-10')!.progress).toBeCloseTo(0.15)
    expect(w.points.reduce((n, p) => n + p.received, 0)).toBe(5); expect(w.points.reduce((n, p) => n + p.completed, 0)).toBe(2); expect(w.points.reduce((n, p) => n + p.delivered, 0)).toBe(1)
    const old = usReportRows([comp({ id: 'a', received_date: '2025-06-15' }), ...list.slice(1)], data, ctx); const m = usTrend(old, data.history, ctx.today)
    expect(m.weekly).toBe(false); expect(m.points).toHaveLength(12); expect([m.points[0].end, m.points[10].end, m.points[11].end]).toEqual(['2026-01-31', '2026-11-30', '2026-12-22'])
    expect(m.points[11].label).toBe('Des 2026'); expect(usTrend(old, data.history, '2026-12-05').points[11].label).toBe('Des 2026')
    expect(m.points.map((p) => p.received).slice(-3)).toEqual([3, 0, 1])
  })
  it('CSV: satu baris per komponen, kolom sama banyak; tren dan grafik teks di bawahnya', () => {
    const [main, trend, stage, status] = usReportCsvText(rows, data.history, ctx.today, ctx.origin).split('\r\n\r\n')
    expect(trend.split('\r\n')).toHaveLength(14); expect(trend.split('\r\n')[0]).toBe('Tren per minggu (6 Okt 2026 - 22 Des 2026)'); expect(trend.split('\r\n')[6]).toMatch(/^3 Nov\t0\t/); expect(stage.split('\r\n')).toHaveLength(11); expect(status).toContain('WIP\t1\t' + '█'.repeat(20))
    const lines = main.split('\r\n').map((l) => l.split('\t')); const col = (h: string) => lines[0].indexOf(h)
    expect(lines).toHaveLength(6); expect(new Set(lines.map((l) => l.length)).size).toBe(1); expect(new Set(lines[0]).size).toBe(lines[0].length)
    expect([lines[1][col('Link MT')], lines[1][col('Link MT 2')], lines[1][col('Link RO')], lines[2][col('Link MT')]]).toEqual(['"=HYPERLINK(""https://avims.test/mt/m1"")"', '"=HYPERLINK(""https://avims.test/mt/m2"")"', '"=HYPERLINK(""https://avims.test/purchasing/ro/r1"")"', ''])
    expect([lines[1][col('Progress %')], lines[1][col('3. Cleaning %')], lines[1][col('5. NDT Inspection %')], lines[1][col('Jadwal')], lines[4][col('Tgl DO')]]).toEqual(['23', '80', '', 'Lewat target', '2026-11-22'])
  })
})
