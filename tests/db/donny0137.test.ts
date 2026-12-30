import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb } from './harness'

describe('0137: Type PN, foto PN, No. RQ / SQ, revisi RN', () => {
  let t: TestDb; const u: Record<string, string> = {}; const id: Record<string, string> = {}
  const one = <T extends object>(q: string, a: unknown[]) => t.one<T>(u.mm, q, a)
  beforeAll(async () => {
    t = await TestDb.create()
    for (const r of ['store', 'engineering', 'ppic_workshop', 'purchasing'] as const) u[r] = await t.user(r)
    u.store2 = await t.user('store'); u.mm = await t.user('maintenance_manager')
    id.cust = (await t.one<{ id: string }>(u.mm, `insert into public.customers (name, address, category) values ('CUSTOMER A', 'Jakarta', 'Civil') returning id`)).id
    id.pn = (await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('UNIT-1', 'Brake', 'EA', 'ROTABLE') returning id`)).id
  }, 120000)

  it('Type terisi untuk semua kategori, ikut berubah, dan tidak dapat diisi sendiri', async () => {
    const want = { ROTABLE: 'ROT', CONSUMABLE: 'CON', EXPENDABLE: 'EXP', 'RAW MATERIAL': 'RAW', CHEMICAL: 'CHEM', TOOLS: 'TOOLS' }
    for (const [c, type] of Object.entries(want))
      expect(await t.one(u.engineering, `insert into public.part_numbers (pn, description, uom, category, type_code) values ($1, 'X', 'EA', $2, 'SALAH') returning type_code`, [`T-${type}`, c])).toEqual({ type_code: type })
    expect(await t.one(u.engineering, `update public.part_numbers set category = 'CHEMICAL' where pn = 'T-RAW' returning type_code`)).toEqual({ type_code: 'CHEM' })
    expect(await one(`select type_code from public.v_stock_summary where pn = 'T-CHEM'`, [])).toEqual({ type_code: 'CHEM' })
  })

  it('foto PN: Engineering saja, path harus milik PN itu', async () => {
    const q = 'update public.part_numbers set photo_path = $2 where id = $1 returning id'
    expect((await t.as(u.engineering, q, [id.pn, `part_number/${id.pn}/foto-1.jpg`])).length).toBe(1)
    expect((await t.as(u.store, q, [id.pn, ''])).length).toBe(0)
    await expect(t.as(u.engineering, q, [id.pn, 'rn/x/foto.jpg'])).rejects.toThrow(/part_numbers_photo_check/)
  })

  it('RN US wajib No. RQ / SQ', async () => {
    const item = [{ part_number_id: id.pn, sn: 'S-1', qty: 1, decision: 'Accepted' }]
    await expect(t.rpc(u.store, 'rn_create_inspected', [{ source: 'US', customer_id: id.cust, quote_ref: ' ' }, item])).rejects.toThrow(/No. RQ \/ SQ wajib/)
    id.rn = await t.rpc<string>(u.store, 'rn_create_inspected', [{ source: 'US', customer_id: id.cust, quote_ref: 'RQ.0001', your_ref: 'WO-1' }, item])
    id.item = (await one<{ id: string }>('select id from public.rn_items where rn_id = $1', [id.rn])).id
    id.comp = (await one<{ id: string }>('select id from public.us_components where rn_id = $1', [id.rn])).id
    id.jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CS', shop: 'Workshop', main_work: 'Repair', us_component_id: id.comp, rn_id: id.rn }])
    expect(await one('select quote_ref from public.receiving_notices where id = $1', [id.rn])).toEqual({ quote_ref: 'RQ.0001' })
  })

  const state = () => one('select r.quote_ref, r.your_ref, r.corrected_at is not null as c, i.sn, u.sn as us_sn, u.customer_wo, j.sn as jo_sn, j.cust_ro from public.receiving_notices r join public.rn_items i on i.rn_id = r.id join public.us_components u on u.rn_id = r.id join public.job_orders j on j.id = $2 where r.id = $1', [id.rn, id.jo])
  const before = { quote_ref: 'RQ.0001', your_ref: 'WO-1', c: false, sn: 'S-1', us_sn: 'S-1', customer_wo: 'WO-1', jo_sn: 'S-1', cust_ro: 'WO-1' }
  const p = () => ({ header: { quote_ref: 'RQ.0002', your_ref: 'WO-2', missing_items: [{ pn: 'BARU-1', desc: 'Washer', qty: '1' }] }, items: [{ id: id.item, sn: 'S-2' }] })

  it('Store tidak dapat langsung mengubah RN; pengajuan tidak mengubah apa pun', async () => {
    await expect(t.rpc(u.store, 'doc_correct', ['rn', id.rn, p(), 'x'])).rejects.toThrow(/disetujui Maintenance Manager/)
    await expect(t.rpc(u.store, '_doc_correct', ['rn', id.rn, p(), 'x'])).rejects.toThrow(/permission denied/)
    await expect(t.rpc(u.store2, 'rn_revision_request', [id.rn, p(), 'x'])).rejects.toThrow(/pembuat RN/)
    await expect(t.rpc(u.ppic_workshop, 'rn_revision_request', [id.rn, p(), 'x'])).rejects.toThrow(/tidak berwenang/)
    await expect(t.rpc(u.store, 'rn_revision_request', [id.rn, { items: [{ id: id.item, qty: 5 }] }, 'x'])).rejects.toThrow(/tidak dapat dikoreksi/)
    await expect(t.rpc(u.store, 'rn_revision_request', [id.rn, { header: { quote_ref: '' } }, 'x'])).rejects.toThrow(/No. RQ \/ SQ wajib/)
    await expect(t.rpc(u.store, 'rn_revision_request', [id.rn, p(), ' '])).rejects.toThrow(/Alasan/)
    id.rev = await t.rpc<string>(u.store, 'rn_revision_request', [id.rn, p(), 'Salah S/N'])
    expect(await state()).toEqual(before)
    expect(await t.sql(`select 1 from public.pn_requests`)).toEqual([])
    expect(await t.sql(`select 1 from public.audit_log where action = 'Koreksi'`)).toEqual([])
    const r = await t.one<{ changes: { field: string; from: unknown; to: unknown }[] }>(u.ppic_workshop, 'select changes from public.rn_revisions where id = $1', [id.rev])
    expect(r.changes.map((c) => c.field).sort()).toEqual(['missing_items', 'quote_ref', 'sn', 'your_ref'])
    expect(r.changes.find((c) => c.field === 'sn')).toMatchObject({ from: 'S-1', to: 'S-2' })
    await expect(t.rpc(u.store, 'rn_revision_request', [id.rn, p(), 'lagi'])).rejects.toThrow(/menunggu persetujuan/)
    expect(await t.as(u.purchasing, 'select 1 from public.rn_revisions')).toHaveLength(1)   // Purchasing membaca data RN
    await expect(t.as(u.store, `update public.rn_revisions set status = 'Approved'`)).rejects.toThrow(/permission denied/)
  })

  it('tolak, batalkan, lalu setujui: RN, US Component, dan JO baru berubah saat disetujui', async () => {
    await expect(t.rpc(u.store, 'rn_revision_decide', [id.rev, 'Approved', ''])).rejects.toThrow(/tidak berwenang/)
    await expect(t.rpc(u.mm, 'rn_revision_decide', [id.rev, 'Rejected', ''])).rejects.toThrow(/Alasan penolakan/)
    await t.rpc(u.mm, 'rn_revision_decide', [id.rev, 'Rejected', 'Cek ulang']); expect(await state()).toEqual(before)
    const r2 = await t.rpc<string>(u.store, 'rn_revision_request', [id.rn, p(), 'Salah S/N'])
    await expect(t.rpc(u.mm, 'rn_revision_cancel', [r2])).rejects.toThrow(/Hanya pengaju/)
    await t.rpc(u.store, 'rn_revision_cancel', [r2]); expect(await state()).toEqual(before)
    const r3 = await t.rpc<string>(u.store, 'rn_revision_request', [id.rn, p(), 'Salah S/N'])
    await t.rpc(u.mm, 'rn_revision_decide', [r3, 'Approved', ''])
    expect(await state()).toEqual({ quote_ref: 'RQ.0002', your_ref: 'WO-2', c: true, sn: 'S-2', us_sn: 'S-2', customer_wo: 'WO-2', jo_sn: 'S-2', cust_ro: 'WO-2' })
    expect(await one('select pn, requested_by, rn_id from public.pn_requests', [])).toEqual({ pn: 'BARU-1', requested_by: u.store, rn_id: id.rn })
    await expect(t.rpc(u.mm, 'rn_revision_decide', [r3, 'Approved', ''])).rejects.toThrow(/sudah Approved/)
    await t.rpc(u.mm, 'doc_correct', ['rn', id.rn, { header: { our_ref: 'X' } }, 'langsung'])   // MM tetap dapat langsung
  })
})
