import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { TestDb } from './db/harness'
import { DIVISIONS, loadReport, reportFile, REPORTS, reportXlsx, statusText, type FetchTable, type ReportContext, type Row } from '@/lib/reports'
import { canRead, ROLES } from '@/lib/roles'
import { readXlsxBook } from '@/lib/xlsx'

const logo = new Uint8Array(readFileSync('src/assets/avtek-logo.png'))
const ctx: ReportContext = { period: { from: '', to: '' }, now: '27 Des 2026 10:00', by: 'MM', logo }
const by = (k: string) => REPORTS.find((r) => r.key === k)!

describe('Pusat Laporan: definisi cocok dengan database', () => {
  let t: TestDb; let mm = ''; let schema: Map<string, Map<string, string>>
  /** Seperti fetchTable di halaman: baris tabel dibaca sebagai Maintenance Manager (RLS berlaku). */
  const fetchTable: FetchTable = async (table, order, range) => {
    if (table === 'rpc:stock_price_list') return (await t.rpc<{ rows: Row[] }>(mm, 'stock_price_list', [{ filter: 'all', size: 1000 }])).rows
    const w = [range?.from && `${range.col} >= '${range.from}'`, range?.to && `${range.col} <= '${range.to}'`].filter(Boolean)
    return (await t.as<{ j: Row }>(mm, `select to_jsonb(x) j from public.${table} x ${w.length ? 'where ' + w.join(' and ') : ''} order by x.${order}`)).map((x) => x.j)
  }
  beforeAll(async () => {
    t = await TestDb.create(); mm = await t.user('maintenance_manager'); const store = await t.user('store')
    schema = new Map()
    for (const r of await t.sql<{ t: string; c: string; d: string }>(`select table_name t, column_name c, data_type d from information_schema.columns where table_schema = 'public'`)) schema.set(r.t, (schema.get(r.t) ?? new Map()).set(r.c, r.d))
    const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Seal', 'EA', 'EXPENDABLE') returning id`)).id
    await t.rpc(store, 'stock_opening_create', [{ reference: 'BA-1', so_date: '2026-12-01' }, [{ part_number_id: pn, qty: 2, uom: 'EA', condition: 'NEW', status: 'Available' }]])
  }, 60000)

  it('semua tabel, join, dan kolom ada, dan tipe tanggal / angka sesuai', () => {
    const wrong: string[] = []
    for (const r of REPORTS) {
      const tables = new Map<string, string>([['', r.table], ...(r.joins ?? []).map((x) => [x.as, x.table] as [string, string])])
      const type = (k: string) => { const p = k.split('.'); const own = p.length === 1 || !tables.has(p[0]); return schema.get(tables.get(own ? '' : p[0])!)?.get(own ? p[0] : p[1]) }
      if (r.table.startsWith('rpc:')) continue
      if (!type(r.order ?? 'id')) wrong.push(`${r.key}: urutan`)
      for (const x of r.joins ?? []) if (!type(x.on) || !schema.get(x.table)?.has(x.by ?? 'id')) wrong.push(`${r.key}: join ${x.as}`)
      for (const k of [...r.sort, ...(r.status ? [r.status] : []), ...(r.date ? [r.date.k] : []), ...Object.keys(r.eq ?? {})]) if (!type(k)) wrong.push(`${r.key}: ${k}`)
      if (r.date && type(r.date.k) !== (r.date.ts ? 'timestamp with time zone' : 'date')) wrong.push(`${r.key}: periode ${r.date.k}`)
      for (const c of r.cols) {
        if (c.f) continue
        const d = type(c.k); const ok = c.t === 'date' ? d === 'date' : c.t === 'ts' ? d === 'timestamp with time zone' : c.t === 'bool' ? d === 'boolean' : c.t === 'text' ? !!d && !/^(date|timestamp|boolean|numeric)/.test(d) : /numeric|integer|bigint/.test(d ?? '')
        if (!ok) wrong.push(`${r.key}: ${c.k} (${c.t}) = ${d}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('semua laporan dapat diambil Maintenance Manager; periode menyaring tanggal dokumen saja', async () => {
    for (const r of REPORTS) await loadReport(r, { from: '2026-01-01', to: '2026-12-31' }, fetchTable)
    expect((await loadReport(by('so'), { from: '2026-12-01', to: '2026-12-01' }, fetchTable)).length).toBe(1)
    expect((await loadReport(by('so'), { from: '2026-12-02', to: '' }, fetchTable)).length).toBe(0)
    expect((await loadReport(by('stock'), { from: '2030-01-01', to: '' }, fetchTable)).map((x) => x.pn)).toEqual(['P-1'])
    expect((await loadReport(by('stock_price'), { from: '', to: '' }, fetchTable)).length).toBe(1)
  }, 30000)
})

describe('Pusat Laporan: file', () => {
  const tables: Record<string, Row[]> = {
    quotation_items: [{ id: 'i1', quotation_id: 'q1', line_no: 1, pn: 'A', qty: 2, unit_price: 10.5 }, { id: 'i2', quotation_id: 'q2', line_no: 1, pn: 'B', qty: 1, unit_price: 5 }],
    quotations: [{ id: 'q1', no: 'RQ.1', type: 'RQ', quote_date: '2026-12-05', status: 'Draft', customer_snapshot: { name: 'NAM AIR' } }, { id: 'q2', no: 'SQ.1', type: 'SQ', quote_date: '2026-11-05', status: 'Approved', customer_snapshot: { name: 'TNI' } }],
    po_items: [2, 1].map((n) => ({ id: `p${n}`, po_id: 'o1', line_no: n, pn: `=P${n}`, qty: 3, uom: 'EA', unit_price: 1.25 })), purchase_orders: [{ id: 'o1', no: 'PO.1', po_date: '2026-12-10', status: 'Issued', currency: 'USD' }],
  }
  const get: FetchTable = async (n) => tables[n] ?? []
  const load = (keys: string[], period = ctx.period) => Promise.all(keys.map(async (k) => ({ report: by(k), cols: by(k).cols, rows: await loadReport(by(k), period, get) })))

  it('nama sheet unik dan sah, semua divisi punya laporan, kunci kolom unik', () => {
    expect(new Set(REPORTS.map((r) => r.sheet.toLowerCase())).size).toBe(REPORTS.length)
    for (const r of REPORTS) { expect(r.sheet).toMatch(/^[^[\]:*?/\\]{1,31}$/); expect(new Set(r.cols.map((c) => c.k)).size).toBe(r.cols.length) }
    for (const d of DIVISIONS) expect(REPORTS.some((r) => r.div === d)).toBe(true)
  })
  it('RQ dan SQ dipisah, item digabung dengan dokumennya, total dan periode benar', async () => {
    const [rq, sq, po] = await load(['rq', 'sq', 'po'])
    expect(rq.rows.map((r) => r.pn)).toEqual(['A']); expect(sq.rows.map((r) => r.pn)).toEqual(['B']); expect(po.rows.map((r) => r.line_no)).toEqual([1, 2]); expect(statusText(po)).toBe('Issued 2')
    expect((await load(['rq'], { from: '2026-12-06', to: '' }))[0].rows).toEqual([])
    const book = await readXlsxBook(reportXlsx([rq, sq, po], ctx)); expect(book.map((s) => s.name)).toEqual(['Ringkasan', 'Purchase Order', 'RQ', 'SQ'])
    const text = JSON.stringify(book[2].rows); expect(text).toContain('NAM AIR'); expect(text).toContain('"21"')
    expect(JSON.stringify(book[0].rows)).toContain('Purchase Order (AT-069)')
  })
  it('format per divisi dan CSV dibungkus ZIP; satu laporan CSV langsung satu file', async () => {
    const all = await load(['rq', 'sq', 'po'])
    expect(reportFile(all, 'xlsx_div', ctx, '2026-12-27').name).toBe('Rekap Laporan AVIMS 2026-12-27.zip')
    expect(reportFile(all.slice(0, 1), 'csv', ctx, '2026-12-27').name).toBe('Rekap Laporan AVIMS 2026-12-27 - RQ.csv')
    const z = new TextDecoder('latin1').decode(reportFile(all, 'csv', ctx, '2026-12-27').data); for (const f of ['Sales/RQ.csv', 'Sales/SQ.csv', 'Purchasing/Purchase Order.csv']) expect(z).toContain(f)
  })
  it('halaman: Pusat Laporan hanya MM, Harga Stok hanya Purchasing dan MM walau saklar akses berubah', () => {
    expect(ROLES.filter((r) => canRead(r, 'admin'))).toEqual(['maintenance_manager'])
    expect(ROLES.filter((r) => canRead(r, 'stock_price', { stock: true, po: true }))).toEqual(['purchasing', 'maintenance_manager'])
  })
})
