import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { TestDb } from './db/harness'
import { at, cellValue, CYCLE, hasRef, loadReport, refFilter, REPORTS, reportXlsx, type FetchTable, type ReportResult, type Row } from '@/lib/reports'
import { readXlsxBook } from '@/lib/xlsx'

const WO = 'RQ.0459/12/26 - WO-9'; const by = (k: string) => REPORTS.find((r) => r.key === k)!
const ALL = { from: '', to: '' }; const ctx = { period: ALL, now: '-', by: 'MM', logo: new Uint8Array(readFileSync('src/assets/avtek-logo.png')), origin: 'https://app.test' }
const cell = (key: string, r: Row, k: string) => cellValue(r, by(key).cols.find((c) => c.k === k)!)

describe('Pusat Laporan: satu siklus pekerjaan', () => {
  let t: TestDb; let mm = ''; let joNo = ''; const id: Record<string, string> = {}; const rows: Record<string, Row[]> = {}
  const get: FetchTable = async (table, order) => (await t.as<{ j: Row }>(mm, `select to_jsonb(x) j from public.${table} x order by x.${order}`)).map((x) => x.j)

  beforeAll(async () => {
    t = await TestDb.create(); mm = await t.user('maintenance_manager')
    const [store, ppic, prod, pur] = [await t.user('store'), await t.user('ppic_workshop'), await t.user('production'), await t.user('purchasing')]
    const pn = async (no: string) => (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Part', 'EA', 'ROTABLE') returning id`, [no])).id
    const [unit, seal] = [await pn('UNIT-1'), await pn('SEAL-1')]
    const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
    const one = async <T extends object>(sql: string, a: unknown[]) => (await t.sql<T>(sql, a))[0]
    const rnUs = (ref: string, sn: string, rq = 'RQ-1') => t.rpc<string>(store, 'rn_create_inspected', [{ source: 'US', quote_ref: rq, customer_id: cust, your_ref: ref }, [{ part_number_id: unit, sn, qty: 1, decision: 'Accepted' }]])
    const comp = async (rn: string) => (await one<{ id: string }>('select id from public.us_components where rn_id = $1', [rn])).id
    id.rnUs = await rnUs(WO, 'S-1'); await rnUs('WO-LAIN', 'S-2', 'RQ-2'); id.us = await comp(id.rnUs)
    id.jo = await t.rpc<string>(ppic, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: id.us, rn_id: id.rnUs }])
    joNo = (await one<{ jo_no: string }>('select jo_no from public.job_orders where id = $1', [id.jo])).jo_no
    // MT PRP → PO → RN PO → Pick List → PDR
    id.mt = await t.rpc<string>(prod, 'mt_create', [{ source: 'PRODUCTION', mt_kind: 'Repair', requirement: 'Repair', unit_code: 'PRP', jo_id: id.jo }, [{ part_number_id: seal, qty: 2 }]])
    const mi = (await one<{ id: string }>('select id from public.mt_items where mt_id = $1', [id.mt])).id
    await t.rpc(store, 'mt_stock_check', [id.mt, [{ id: mi, qty_available: 0 }]]); await t.rpc(mm, 'mt_decide', [id.mt, 'Approved', ''])
    id.po = await t.rpc<string>(pur, 'po_create', [{ vendor_name: 'VENDOR A' }, [{ mt_item_id: mi, qty: 2 }]])
    const pi = (await one<{ id: string }>('select id from public.po_items where po_id = $1', [id.po])).id
    id.rnPo = await t.rpc<string>(store, 'rn_create_inspected', [{ source: 'PO', quote_ref: 'SQ.0151', po_id: id.po, your_ref: 'SURAT-JALAN' }, [{ po_item_id: pi, qty: 2, decision: 'Accepted' }]])
    const ri = (await one<{ id: string }>('select id from public.rn_items where rn_id = $1', [id.rnPo])).id
    const lot = (await one<{ id: string }>('select id from public.stock_lots where part_number_id = $1', [seal])).id
    await t.rpc(store, 'pl_issue', [id.mt, { name: 'Andi' }, [{ mt_item_id: mi, lot_id: lot, qty: 1 }]])
    await t.rpc(store, 'pdr_save', [null, { rn_item_id: ri, jo_no: 'RN.0002/12/26/SS', part_name: 'Part', pn: 'SEAL-1', description: 'Cacat' }])
    // MT RO → RO → DO vendor
    id.mtRo = await t.rpc<string>(prod, 'mt_create', [{ source: 'PRODUCTION', mt_kind: 'RO', requirement: 'RO', jo_id: id.jo }, [{ part_number_id: seal, qty: 1 }]])
    const mr = (await one<{ id: string }>('select id from public.mt_items where mt_id = $1', [id.mtRo])).id
    await t.rpc(mm, 'mt_decide', [id.mtRo, 'Approved', ''])
    id.ro = await t.rpc<string>(pur, 'ro_create', [{ vendor_name: 'VENDOR B' }, [{ mt_item_id: mr, qty: 1 }]])
    id.doRo = await t.rpc<string>(store, 'do_create', [{ ro_id: id.ro, deliver_to: 'VENDOR B' }, [{ part_number_id: seal, qty: 1 }]])
    for (const k of CYCLE) rows[k] = await loadReport(by(k), ALL, get)
  }, 120000)

  it.each(['us', 'mt', 'pl', 'po', 'ro', 'do', 'pdr'])('%s: JO dan WO terisi', (k) => {
    const mine = rows[k].filter((r) => k !== 'us' || r.id === id.us); expect(mine.length).toBeGreaterThan(0)
    for (const r of mine) expect([cell(k, r, 'ref_jo'), cell(k, r, 'ref_wo')]).toEqual([joNo, WO])
  })
  it('JO: WO dari Customer RO/WO; RN: komponen dan barang PO terlacak, Your Ref vendor bukan WO', () => {
    expect(cell('jo', rows.jo[0], 'ref_wo')).toBe(WO)
    const rn = (x: string) => { const r = rows.rn.find((v) => at(v, 'h.id') === x)!; return [cell('rn', r, 'ref_jo'), cell('rn', r, 'ref_wo')] }
    expect(rn(id.rnUs)).toEqual([joNo, WO]); expect(rn(id.rnPo)).toEqual([joNo, WO])
    expect(rows.rn.map((r) => cell('rn', r, 'ref_wo')).sort()).toEqual([WO, WO, 'WO-LAIN'].sort())
  })
  it('pencarian nomor RQ hanya memuat dokumen pekerjaan itu; nomor RQ juga menemukan WO yang dicatat Sales', () => {
    const n = (q: string, quotes: Row[] = []) => { const f = refFilter(q, quotes); return CYCLE.map((k) => rows[k].filter((r) => f(by(k), r)).length) }
    const total = CYCLE.map((k) => rows[k].length); const own = n('rq.0459')
    expect(own).toEqual(total.map((v, i) => (['us', 'rn'].includes(CYCLE[i]) ? v - 1 : CYCLE[i] === 'production' ? own[i] : v)))
    expect(n(joNo)).toEqual(own); expect(n('TIDAK-ADA').every((v) => v === 0)).toBe(true)
    expect(n('RQ.7', [{ no: 'RQ.7', customer_approval_ref: 'wo-lain' }])[CYCLE.indexOf('us')]).toBe(1)
    expect(REPORTS.filter(hasRef).map((r) => r.key).sort()).toEqual([...CYCLE, 'rq', 'sq'].sort())
  })
  it('No. RQ (RN US) dan No. SQ (RN PO) tampil di laporan dan dapat dicari (0142)', async () => {
    const rn = (x: string) => { const r = rows.rn.find((v) => at(v, 'h.id') === x)!; return [cell('rn', r, 'ref_rq'), cell('rn', r, 'ref_sq')] }
    expect(rn(id.rnUs)).toEqual(['RQ-1', '']); expect(rn(id.rnPo)).toEqual(['', 'SQ.0151'])
    expect(cell('jo', rows.jo[0], 'ref_rq')).toBe('RQ-1'); expect(cell('us', rows.us.find((r) => r.id === id.us)!, 'ref_rq')).toBe('RQ-1')
    const [rns, jos] = [await get('receiving_notices', 'id'), await get('job_orders', 'id')]
    const n = (q: string) => { const f = refFilter(q, [], rns, jos); return Object.fromEntries(CYCLE.map((k) => [k, rows[k].filter((r) => f(by(k), r)).length])) }
    expect(n('RQ-1')).toEqual(Object.fromEntries(CYCLE.map((k) => [k, rows[k].length - (['us', 'rn', 'production'].includes(k) ? 1 : 0)])))   // RQ-2 tidak ikut
    expect(n('sq.0151')).toEqual({ ...Object.fromEntries(CYCLE.map((k) => [k, 0])), rn: 1, po: 1 })
    expect((await t.rpc<{ links: { id: string; rq_no: string }[] }>(mm, 'us_component_report', [])).links.find((l) => l.id === id.us)?.rq_no).toBe('RQ-1')
  })
  it('urutan sheet dari JO; nomor dokumen menuju baris di sheet lain atau halaman AVIMS', async () => {
    const list: ReportResult[] = [...REPORTS].filter((r) => CYCLE.includes(r.key) || r.key === 'part').map((report) => ({ report, cols: report.cols, rows: rows[report.key] ?? [] }))
    const file = reportXlsx(list, ctx); const names = (await readXlsxBook(file)).map((s) => s.name)
    expect(names).toEqual(['Ringkasan', ...CYCLE.map((k) => by(k).sheet), 'Master Part Number'])
    const raw = new TextDecoder('latin1').decode(file)
    const sheet = (k: string) => raw.split(`xl/worksheets/sheet${names.indexOf(by(k).sheet) + 1}.xml`)[1]
    expect(sheet('po')).toMatch(/location="'Job Order'!B8"/); expect(sheet('po')).toMatch(/location="'Material Ticket'!B\d+"/); expect(sheet('po')).toMatch(/r:id="rIdL1"/)
    expect(raw).toContain(`https://app.test/purchasing/po/${id.po}`); expect(raw).toContain(`https://app.test/jo/${id.jo}`)
    const po = new TextDecoder('latin1').decode(reportXlsx(list.filter((x) => x.report.key === 'po'), ctx))   // JO tidak ikut diunduh: menuju halaman AVIMS
    expect(po).toContain(`https://app.test/jo/${id.jo}`); expect(po).not.toContain("'Job Order'!")
  })
})
