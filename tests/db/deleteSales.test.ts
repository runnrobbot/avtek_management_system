import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TestDb } from './harness'

/* 0113: penghapusan permanen data RQ/SQ lama. Database dibuat sampai 0112, diisi data lama, lalu 0113 dijalankan. */
const FILE = '20260101011300_delete_sales_data.sql'
const mig = () => readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations', FILE), 'utf8')

describe('Hapus data RQ/SQ lama (0113)', () => {
  it('RQ/SQ dan tautannya terhapus; MT, JO, PO, stok, dan PN tetap; dijalankan ulang tidak menghapus RQ/SQ baru', async () => {
    const t = await TestDb.create(FILE)
    const sales = await t.user('sales'); const store = await t.user('store'); const eng = await t.user('engineering'); const mm = await t.user('maintenance_manager')
    const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('P-1', 'Part', 'EA', 'CONSUMABLE') returning id`)).id
    const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('NAM AIR', 'Jakarta', 'Civil') returning id`)).id
    await t.rpc(store, 'stock_opening_create', [{ reference: 'SO' }, [{ part_number_id: pn, qty: 5 }]])
    const H = { prepared_by_name: 'Sales', issuer: { name: 'PT. Avtek' }, customer_id: cust, subject: 'x' }
    const save = (type: string, items: unknown[]) => t.rpc<string>(sales, 'quotation_save', [null, { ...H, type }, items])
    const sq = await save('SQ', [{ part_number_id: pn, qty: 2, unit_price: 1 }])
    const rq = await save('RQ', [{ pn: 'NEW-A', description: 'A', qty: 1 }, { pn: 'NEW-B', description: 'B', qty: 1 }, { pn: 'NEW-C', description: 'C', qty: 1 }])
    await t.rpc(sales, 'quotation_transition', [sq, 'Submitted', '', null, '']); await t.rpc(sales, 'quotation_transition', [sq, 'Draft', 'revisi', null, ''])
    // NEW-A ditolak Engineering, NEW-B dipakai MT, NEW-C hanya milik quotation
    await t.rpc(eng, 'pn_request_resolve', [(await t.sql<{ id: string }>(`select id from public.pn_requests where pn = 'NEW-A'`))[0].id, 'reject', null, 'x'])
    const mt = await t.rpc<string>(store, 'mt_create', [{ requirement: 'Sales', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR' }, [{ part_number_id: pn, qty: 1 }, { new_pn: { pn: 'NEW-B', description: 'B' }, qty: 1 }]])
    await t.sql('update public.material_tickets set quotation_id = $1, sq_id = $1 where id = $2', [sq, mt])
    await t.sql(`insert into public.quotation_forwards (quotation_id, target_role, forwarded_by) values ($1, 'ppic_workshop', $2)`, [rq, sales])
    await t.sql(`insert into public.stock_reservations (part_number_id, quotation_id, uom, qty) values ($1, $2, 'Each', 2)`, [pn, sq])

    await t.db.exec(mig())
    const n = async (sql: string) => (await t.sql<{ n: number }>(`select count(*)::int n from ${sql}`))[0].n
    expect(await n('public.quotations')).toBe(0); expect(await n('public.quotation_items')).toBe(0); expect(await n('public.quotation_revisions')).toBe(0)
    expect(await n(`information_schema.tables where table_schema = 'public' and table_name in ('stock_reservations', 'stock_borrows', 'quotation_forwards')`)).toBe(0)
    expect(await n(`information_schema.columns where table_schema = 'public' and column_name in ('sq_id', 'rq_id', 'forward_id')`)).toBe(0)
    expect(await t.sql(`select pn, status, source, quotation_id from public.pn_requests order by pn`)).toEqual([
      { pn: 'NEW-A', status: 'Rejected', source: 'quotation', quotation_id: null }, { pn: 'NEW-B', status: 'Open', source: 'mt', quotation_id: null }])
    expect(await n('public.material_tickets')).toBe(1); expect(await n('public.mt_items')).toBe(2)
    expect(await t.one(store, 'select qty_available::int a, qty_onhand::int o from public.v_stock_summary where part_number_id = $1', [pn])).toEqual({ a: 5, o: 5 })
    // Engineering tetap dapat memproses pengajuan yang dipakai MT
    await t.rpc(eng, 'pn_request_resolve', [(await t.sql<{ id: string }>(`select id from public.pn_requests where pn = 'NEW-B'`))[0].id, 'reject', null, 'x'])
    // RQ baru berfungsi dengan nomor lanjutan, dan aman bila file dijalankan lagi
    const baru = await save('RQ', [{ pn: 'NEW-D', description: 'D', qty: 1 }])
    expect((await t.one<{ no: string }>(sales, 'select no from public.quotations where id = $1', [baru])).no).toMatch(/^RQ\.0002\//)
    await t.db.exec(mig())
    expect(await n('public.quotations')).toBe(1); expect(await n(`public.pn_requests where status = 'Open'`)).toBe(1)
  }, 60000)
})
