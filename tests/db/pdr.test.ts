import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* PDR · AT-059R1: diisi dan ditandatangani Store (dikonfirmasi: Quality tidak ikut alur, hanya melihat). MM dapat membatalkan. */
let t: TestDb
const u = {} as Record<Role, string>
const id = {} as Record<string, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
const SIG = 'data:image/png;base64,iVBORw0KGgo='
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['store', 'quality', 'purchasing', 'engineering', 'production', 'maintenance_manager'] as Role[]) u[r] = await t.user(r)
  const [pn] = await t.as<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, category, uom) values ('101-4083-1', 'KIT- ATTACH BOLT', 'CONSUMABLE', 'KIT') returning id`)
  id.pn = pn.id
  const mt = await t.rpc<string>(u.store, 'mt_create', [{ requirement: 'Procure', source: 'FLOATING', mt_kind: 'Support', unit_code: 'AVI' }, [{ part_number_id: id.pn, qty: 2 }]])
  expect((await t.one<{ no: string }>(u.store, 'select no from public.material_tickets where id = $1', [mt])).no).toMatch(/^MT\.SUP\.\d{4}\/\d\d\/\d\d\/AVI$/)   // MT stok: seri SUP
  await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
  const [mi] = await t.as<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1', [mt])
  id.po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Textron Aviation', buyer: 'FRM' }, [{ mt_item_id: mi.id, qty: 2 }]])
  const [pi] = await t.as<{ id: string }>(u.store, 'select id from public.po_items where po_id = $1', [id.po])
  id.rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'PO', po_id: id.po }, [{ po_item_id: pi.id, qty: 1, sn: '' }]])
  expect((await t.one<{ no: string }>(u.store, 'select no from public.receiving_notices where id = $1', [id.rn])).no).toMatch(/^RN\.\d{4}\/\d\d\/\d\d\/SS$/)
  const [ri] = await t.as<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [id.rn])
  id.ri = ri.id
  const [pi2] = await t.as<{ id: string }>(u.store, 'select id from public.po_items where po_id = $1', [id.po])
  const rn2 = await t.rpc<string>(u.store, 'rn_create', [{ source: 'PO', po_id: id.po }, [{ po_item_id: pi2.id, qty: 0.5 }]])
  id.ri2 = (await t.as<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn2]))[0].id
  await t.rpc(u.store, 'rn_inspect', [id.ri, 'Hold', 'Bolt thread damaged', '', ''])
})

describe('PDR · AT-059R1', () => {
  it('dibuat dari item RN: PN, nama part, PO, dan supplier tersalin; nomor PDR otomatis', async () => {
    await fails(t.rpc(u.production, 'pdr_save', [null, { rn_item_id: id.ri, description: 'x' }]), /Akses ditolak|tidak berwenang/)
    await fails(t.rpc(u.store, 'pdr_save', [null, { rn_item_id: id.ri, description: '  ' }]), /Description of Discrepancy/)
    await fails(t.rpc(u.store, 'pdr_save', [null, { rn_item_id: id.ri, description: 'x', total_received: 2, total_rejected: 3 }]), /Total Rejected/)
    id.pdr = await t.rpc<string>(u.store, 'pdr_save', [null, { rn_item_id: id.ri, description: 'Thread damaged on 2 bolts', supplier: 'Textron Aviation', total_received: 2, total_rejected: 2, area: 'Receiving', rec_rts: true }])
    const d = await t.one<{ no: string; pn: string; part_name: string; po_no: string; status: string; rn_id: string }>(u.quality, 'select no, pn, part_name, po_no, status, rn_id from public.pdrs where id = $1', [id.pdr])
    expect(d).toMatchObject({ pn: '101-4083-1', part_name: 'KIT- ATTACH BOLT', status: 'Open', rn_id: id.rn })
    expect(d.po_no).toMatch(/^PO\./); expect(d.no).toMatch(/^PDR\.0001\/\d\d\/\d\d$/)
    await fails(t.rpc(u.store, 'pdr_save', [null, { rn_item_id: id.ri, description: 'duplikat' }]), /sudah memiliki PDR aktif/)
  })
  it('sumber PDR hanya RN atau JO; data RN dapat diubah, nomor RN masuk kolom (1) JO', async () => {
    await fails(t.rpc(u.store, 'pdr_save', [null, { part_name: 'X', pn: 'TYPED', description: 'x' }]), /Pilih sumber PDR/)
    const rnNo = (await t.one<{ no: string }>(u.store, 'select no from public.receiving_notices where id = (select rn_id from public.rn_items where id = $1)', [id.ri2])).no
    const e = await t.rpc<string>(u.store, 'pdr_save', [null, { rn_item_id: id.ri2, pn: 'alt-555', part_name: 'BOLT ALT', jo_no: rnNo, description: 'Wrong PN' }])
    expect(await t.one(u.quality, 'select pn, part_name, jo_no, part_number_id from public.pdrs where id = $1', [e])).toEqual({ pn: 'ALT-555', part_name: 'BOLT ALT', jo_no: rnNo, part_number_id: null })
    await t.rpc(u.store, 'pdr_cancel', [e, 'uji']).catch(() => t.rpc(u.maintenance_manager, 'pdr_cancel', [e, 'uji']))
    // PDR lama (Master PN / NPN) tetap dapat disimpan
    const a = await t.rpc<string>(u.store, 'pdr_save', [null, { part_number_id: id.pn, description: 'Corrosion', jo_no: '1001-05A26' }])
    const b = await t.rpc<string>(u.store, 'pdr_save', [null, { npn: true, part_name: 'Bracket', description: 'Crack', sn: 'NSN' }])
    const r = await t.as<{ pn: string }>(u.quality, 'select pn from public.pdrs where id = any($1::uuid[]) order by no', [[a, b]])
    expect(r.map((x) => x.pn)).toEqual(['101-4083-1', 'NPN'])
  })
  it('tanda tangan per blok sesuai PIC; blok 24 menutup PDR dan mengunci isi', async () => {
    await fails(t.rpc(u.quality, 'pdr_sign', [id.pdr, 'logistic', 'Idris', SIG, null]), /Akses ditolak|tidak berwenang/)
    await fails(t.rpc(u.quality, 'pdr_sign', [id.pdr, 'qa', 'QSM', SIG, null]), /Akses ditolak|tidak berwenang/)
    await t.rpc(u.store, 'pdr_sign', [id.pdr, 'logistic', 'Idris', SIG, null])
    await t.rpc(u.store, 'pdr_sign', [id.pdr, 'qs', 'Andi (Inspector)', SIG, null])
    await fails(t.rpc(u.store, 'pdr_sign', [id.pdr, 'qa', 'QSM', 'javascript:alert(1)', null]), /tidak valid/)
    await t.rpc(u.store, 'pdr_sign', [id.pdr, 'qa', 'Q&S Manager', SIG, '2026-11-21'])
    const d = await t.one<{ status: string; qa_date: string }>(u.store, 'select status, qa_date::text from public.pdrs where id = $1', [id.pdr])
    expect(d).toEqual({ status: 'Closed', qa_date: '2026-11-21' })
    await fails(t.rpc(u.store, 'pdr_save', [id.pdr, { rn_item_id: id.ri, description: 'ubah' }]), /Closed/)
    await t.rpc(u.store, 'pdr_sign', [id.pdr, 'additional', 'Customer Rep', SIG, '2026-11-22'])     // persetujuan tambahan tetap boleh setelah Closed
    const a = await t.as<{ action: string }>(u.quality, `select action from public.audit_log where doc_type = 'pdr' and doc_id = $1 order by id`, [id.pdr])
    expect(a.map((x) => x.action)).toEqual(['Create', 'Sign (16) Logistic', 'Sign (15) Quality & Safety', 'Sign (24) Quality & Safety — Closed', 'Sign (26) Additional Approval'])
  })
  it('rekomendasi wajib sebelum blok 24; pembatalan oleh Store/MM; stok tidak berubah', async () => {
    const x = await t.rpc<string>(u.store, 'pdr_save', [null, { npn: true, part_name: 'Seal', description: 'Leak' }])
    await fails(t.rpc(u.store, 'pdr_sign', [x, 'qa', 'QSM', null, null]), /minimal satu rekomendasi/)
    await fails(t.rpc(u.quality, 'pdr_cancel', [x, 'salah input']), /Akses ditolak|tidak berwenang/)
    await t.rpc(u.store, 'pdr_cancel', [x, 'salah input'])
    expect((await t.sql<{ n: number }>(`select count(*)::int n from public.stock_ledger where doc_type = 'pdr' or movement = 'RECEIPT'`))[0].n).toBe(0)   // PDR tidak menggerakkan stok
  })
  it('PDR menempel pada RN: selama PDR Open, item RN tidak dapat di-Accept ke stok', async () => {
    const x = await t.rpc<string>(u.store, 'pdr_save', [null, { rn_item_id: id.ri2, description: 'Qty kurang 1' }])
    await fails(t.rpc(u.store, 'rn_inspect', [id.ri2, 'Accepted', '', '', '']), /PDR yang masih Open/)
    await t.rpc(u.store, 'pdr_save', [x, { rn_item_id: id.ri2, description: 'Qty kurang 1', rec_completed: true }])
    await t.rpc(u.store, 'pdr_sign', [x, 'qa', 'QSM', null, null])
    await t.rpc(u.store, 'rn_inspect', [id.ri2, 'Accepted', 'Dikonfirmasi pengirim', '', ''])
  })
  it('hak baca mengikuti akses halaman; Production tidak melihat PDR secara default', async () => {
    expect(await t.as(u.production, 'select * from public.pdrs')).toHaveLength(0)
    expect((await t.as(u.store, 'select * from public.pdrs')).length).toBeGreaterThan(0)
    expect(await t.as(u.engineering, 'select * from public.pdrs')).toHaveLength(0)   // bawaan: PDR = Store & Quality
  })
})
