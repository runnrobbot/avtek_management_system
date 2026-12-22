import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'

/* Uji alur AVTEK end-to-end di PostgreSQL (PGlite) memakai migration & RPC asli.
   Urutan test berurutan dan saling bergantung (satu database per file). */
let t: TestDb
const u = {} as Record<Role | 'pending', string>
const QH = { prepared_by_name: 'Doti Tri Prasetio', prepared_by_title: 'Account Manager', issuer: { name: 'PT. Avtek Transutama', address: 'Jakarta', phone: '021', email: 'sales@avtektransutama.com' } }
const id = {} as Record<string, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
/** Inspeksi Store: semua item RN Pending â†’ Accepted (JO hanya dari item RN yang Accepted). */
/** Item MT jenis RO yang sudah disetujui MM (sumber Repair Order). */
const roMtItem = async (pn: string, qty = 1, jo?: string) => {
  const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'RO', mt_kind: 'RO', source: 'PRODUCTION', unit_code: 'RO', ...(jo ? { jo_id: jo } : {}) }, [{ part_number_id: id[pn], qty }]])
  // MT RO tanpa stock check Store, menunggu approval MM (0109)
  expect((await t.one<{ stage: string }>(u.production, 'select stage::text from public.material_tickets where id = $1', [m])).stage).toBe('Pending Approval')
  await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
  return (await t.one<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1', [m])).id
}
/** Engineering mendaftarkan semua PN baru yang masih diajukan dari quotation (syarat kirim ke customer). */
const approvePn = async (q: string) => {
  for (const r of await t.sql<{ id: string; pn: string; description: string; uom: string }>(`select distinct r.id, r.pn, r.description, r.uom from public.pn_requests r join public.quotation_items i on i.pn_request_id = r.id where i.quotation_id = $1 and r.status = 'Open'`, [q])) {
    const pn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ($1, $2, $3, 'CONSUMABLE') returning id`, [r.pn, r.description, r.uom])
    await t.rpc(u.engineering, 'pn_request_resolve', [r.id, 'register', pn.id, ''])
  }
}
/** RN US baru (item Accepted, belum ber-JO): satu RN hanya sekali di-issue JO (0106). */
const freshRn = async (sn: string) => { const r = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ part_number_id: id['2606672-4'], sn, qty: 1 }]]); await acceptRn(r); return r }
const acceptRn = async (rn: string) => { for (const r of await t.as<{ id: string }>(u.store, `select id from public.rn_items where rn_id = $1 and inspection_status = 'Pending'`, [rn])) await t.rpc(u.store, 'rn_inspect', [r.id, 'Accepted', '', '', '']) }

beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'maintenance_manager'] as Role[]) u[r] = await t.user(r)
  u.pending = await t.user(null, 'pending')
})

describe('autentikasi, role, dan RLS', () => {
  it('anon tidak dapat membaca data apa pun', async () => {
    await fails(t.as(null, 'select * from public.part_numbers'), /permission denied/)
  })
  it('akun belum aktif tidak melihat data dan tidak dapat memanggil RPC', async () => {
    expect(await t.as(u.pending, 'select * from public.customers')).toEqual([])
    await fails(t.rpc(u.pending, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'FLOATING', unit_code: 'STR' }, [{}]]), /belum aktif/)
  })
  it('hanya Maintenance Manager yang mengaktifkan user dan tidak dapat menurunkan dirinya sendiri', async () => {
    await fails(t.rpc(u.store, 'admin_set_user', [u.pending, 'production', true, null]), /tidak berwenang/)
    await fails(t.rpc(u.maintenance_manager, 'admin_set_user', [u.maintenance_manager, 'store', true, null]), /akun sendiri/)
    await t.rpc(u.maintenance_manager, 'admin_set_user', [u.pending, 'production', true, 'Mechanic'])
    expect((await t.sql('select role, active from public.profiles where id = $1', [u.pending]))[0]).toEqual({ role: 'production', active: true })
    await t.rpc(u.maintenance_manager, 'admin_set_user', [u.pending, null, false, null])
  })
  it('klien tidak dapat menulis langsung ke tabel transaksi, ledger, atau audit', async () => {
    await fails(t.as(u.store, `insert into public.stock_ledger (part_number_id) values (gen_random_uuid())`), /permission denied/)
    await fails(t.as(u.store, `update public.material_tickets set stage = 'Approved'`), /permission denied/)
    await fails(t.as(u.maintenance_manager, `delete from public.audit_log`), /permission denied/)
    await fails(t.as(u.purchasing, `insert into public.doc_counters values ('PO:2099', 1)`), /permission denied/)
  })
  it('fungsi internal tidak dapat dipanggil klien', async () => {
    await fails(t.as(u.store, `select public._lot_move(gen_random_uuid(), 'RECEIPT', 5, 'Available', 'x', gen_random_uuid(), 'x')`), /permission denied/)
    await fails(t.as(u.store, `select public._next_no('PO:2026')`), /permission denied/)
  })
})

describe('Master Data', () => {
  it('hanya Engineering yang membuat PN; Type ROT/CON diturunkan, kategori lain null', async () => {
    await fails(t.as(u.sales, `insert into public.part_numbers (pn, description, category) values ('X1', 'X', 'ROTABLE')`), /row-level security/)
    const rows = await t.as<{ id: string; pn: string; type_code: string | null }>(u.engineering, `insert into public.part_numbers (pn, description, category, uom) values
      ('M83248/1-012', 'O-RING', 'CONSUMABLE', 'ea'), ('2606672-4', 'BRAKE ASSY', 'ROTABLE', 'EA'), ('MOBIL JET OIL II', 'SYNTHETIC OIL', 'CHEMICAL', 'CAN'),
      ('LPS 2', 'HEAVY DUTY LUBRICANT', 'CHEMICAL', 'CAN') returning id, pn, type_code`)
    expect(rows.map((r) => r.type_code)).toEqual(['CON', 'ROT', null, null])
    rows.forEach((r) => (id[r.pn] = r.id))
    const audit = await t.sql(`select count(*)::int as n from public.audit_log where doc_type = 'part_number' and action = 'Create'`)
    expect(audit[0].n).toBe(4)
  })
  it('mencegah duplikasi PN (abaikan kapital/spasi)', async () => {
    await fails(t.as(u.engineering, `insert into public.part_numbers (pn, description, category) values (' m83248/1-012 ', 'dup', 'CONSUMABLE')`), /duplicate key/)
  })
  it('created_by tidak dapat dipalsukan', async () => {
    const r = await t.one<{ created_by: string }>(u.engineering, `insert into public.part_numbers (pn, description, category, created_by) values ('AN737TW74', 'CLAMP', 'CONSUMABLE', $1) returning created_by`, [u.sales])
    expect(r.created_by).toBe(u.engineering)
    id['AN737TW74'] = (await t.sql<{ id: string }>(`select id from public.part_numbers where pn = 'AN737TW74'`))[0].id
  })
  it('Master Customer dikelola Maintenance Manager dengan pencegahan duplikasi', async () => {
    await fails(t.as(u.sales, `insert into public.customers (name, category) values ('NAM AIR', 'Civil')`), /row-level security/)
    const c = await t.one<{ id: string; code: string }>(u.maintenance_manager, `insert into public.customers (code, name, category, address, contact) values ('nam', 'NAM AIR', 'Civil', 'Jakarta', 'Bapak A') returning id, code`)
    expect(c.code).toBe('NAM'); id.cust = c.id
    id.mil = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.customers (name, category) values ('PNGDF', 'Military') returning id`)).id
    await fails(t.as(u.maintenance_manager, `insert into public.customers (name, category) values ('nam air', 'Civil')`), /sudah terdaftar sebagai NAM AIR/)
  })
})

describe('Sales RQ/SQ â†’ approval customer â†’ penerusan', () => {
  it('Sales membuat RQ dengan PN master dan PN yang belum terdaftar; nomor RQ.0001/MM/YY', async () => {
    await fails(t.rpc(u.store, 'quotation_save', [null, {}, []]), /tidak berwenang/)
    id.rq = await t.rpc<string>(u.sales, 'quotation_save', [null,
      { ...QH, type: 'RQ', customer_id: id.cust, subject: 'Repair brake', shop: 'Workshop', tax_rate: 11, conditions: ['Warranty 3 month'] },
      [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 1500000 }, { pn: 'NEW-PN-1', description: 'SEAL KIT', qty: 2, unit_price: 50000, category: 'CONSUMABLE', manufacturer: 'GOODRICH', pn_note: 'IPC 32-42' }]])
    const q = await t.one<{ no: string; status: string; customer_snapshot: { name: string } }>(u.sales, 'select no, status, customer_snapshot from public.quotations where id = $1', [id.rq])
    expect(q.no).toMatch(/^RQ\.0001\/\d\d\/\d\d$/); expect(q.status).toBe('Draft'); expect(q.customer_snapshot.name).toBe('NAM AIR')
  })
  it('quotation tidak masuk inventory/produksi dan tidak dapat diteruskan sebelum approval', async () => {
    expect((await t.sql('select count(*)::int n from public.stock_ledger'))[0].n).toBe(0)
    await fails(t.rpc(u.sales, 'quotation_forward', [id.rq, '']), /belum disetujui customer/)
    await fails(t.rpc(u.sales, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'RQ', unit_code: 'SLS', quotation_id: id.rq }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /tidak berwenang/)   // halaman MT Sales tidak aktif
    await fails(t.rpc(u.ppic_hangar, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Inspection', source: 'RQ', unit_code: 'BRK', quotation_id: id.rq }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /belum disetujui/)
    // pembuat MT = divisi dengan halaman MT aktif (kecuali Engineering); dimatikan di User & Roles â†’ ditolak
    await fails(t.rpc(u.ppic_workshop, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Inspection', source: 'RQ', unit_code: 'BRK', quotation_id: id.rq }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /belum disetujui/)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['ppic_workshop', 'mt', false])
    await fails(t.rpc(u.ppic_workshop, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Inspection', source: 'RQ', unit_code: 'BRK', quotation_id: id.rq }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /Akses ditolak/)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['ppic_workshop', 'mt', true])
    await fails(t.rpc(u.ppic_hangar, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PPIC_HANGAR', unit_code: 'BRK' }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /Sumber permintaan wajib/)
    await fails(t.rpc(u.engineering, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'FLOATING', unit_code: 'BRK' }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /Akses ditolak/)
  })
  it('PN baru langsung diajukan ke Engineering saat disimpan; kirim ke customer menunggu PN terdaftar', async () => {
    expect(await t.as(u.engineering, 'select pn, status, source, quotation_id, category::text, manufacturer, request_note from public.pn_requests')).toEqual([{ pn: 'NEW-PN-1', status: 'Open', source: 'quotation', quotation_id: id.rq, category: 'CONSUMABLE', manufacturer: 'GOODRICH', request_note: expect.stringMatching(/^Dari RQ\.0001\/\d\d\/\d\d IPC 32-42$/) }])
    expect(await t.as(u.sales, 'select pn, pn_status, part_number_id from public.quotation_items where quotation_id = $1 order by line_no', [id.rq]))
      .toEqual([{ pn: '2606672-4', pn_status: 'OK', part_number_id: id['2606672-4'] }, { pn: 'NEW-PN-1', pn_status: 'Pending', part_number_id: null }])
    await fails(t.rpc(u.sales, 'quotation_transition', [id.rq, 'Submitted', '', null, '']), /NEW-PN-1.*belum disetujui|belum disetujui.*NEW-PN-1/)
    // simpan ulang Draft: pengajuan terbuka untuk PN yang sama dipakai lagi, tidak dobel
    await t.rpc(u.sales, 'quotation_save', [id.rq, { ...QH, type: 'RQ', customer_id: id.cust, shop: 'Workshop', tax_rate: 11, conditions: ['Warranty 3 month'] },
      [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 1500000 }, { pn: ' new-pn-1 ', description: 'SEAL KIT', qty: 2, unit_price: 50000 }]])
    expect((await t.sql('select count(*)::int n from public.pn_requests'))[0].n).toBe(1)
    // Sales tidak dapat membuat PN; Engineering mendaftarkan â†’ baris quotation otomatis tertaut
    await fails(t.as(u.sales, `insert into public.part_numbers (pn, description, category) values ('NEW-PN-1', 'SEAL KIT', 'CONSUMABLE')`), /row-level security/)
    const pn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('NEW-PN-1', 'SEAL KIT ASSY', 'KIT', 'CONSUMABLE') returning id`)
    const req = await t.one<{ id: string }>(u.engineering, 'select id from public.pn_requests')
    await t.rpc(u.engineering, 'pn_request_resolve', [req.id, 'register', pn.id, 'OK'])
    await fails(t.rpc(u.engineering, 'pn_request_resolve', [req.id, 'register', pn.id, 'OK']), /sudah diproses/)
    expect(await t.one(u.sales, `select pn, description, uom, pn_status, part_number_id from public.quotation_items where quotation_id = $1 and line_no = 2`, [id.rq]))
      .toEqual({ pn: 'NEW-PN-1', description: 'SEAL KIT ASSY', uom: 'Kit', pn_status: 'OK', part_number_id: pn.id })
  })
  it('transisi status tercatat', async () => {
    await fails(t.rpc(u.sales, 'quotation_transition', [id.rq, 'Approved', '', '2026-01-01', '']), /tidak diizinkan/)
    await t.rpc(u.sales, 'quotation_transition', [id.rq, 'Submitted', '', null, ''])
    await fails(t.rpc(u.sales, 'quotation_save', [id.rq, { ...QH, customer_id: id.cust, subject: 'x' }, [{ pn: 'A', description: 'B', qty: 1 }]]), /tidak dapat diubah/)
    await fails(t.rpc(u.sales, 'quotation_transition', [id.rq, 'Approved', '', '2099-01-01', ' ']), /No\. WO Customer/)
    await fails(t.rpc(u.sales, 'quotation_transition', [id.rq, 'Approved', '', null, 'PO-CUST-01']), /Tanggal WO/)
    await t.rpc(u.sales, 'quotation_transition', [id.rq, 'Approved', '', '2099-01-01', 'PO-CUST-01'])
    const hist = await t.as(u.sales, `select from_status, to_status from public.audit_log where doc_id = $1 and action <> 'Update Draft' order by id`, [id.rq])
    expect(hist).toEqual([{ from_status: null, to_status: 'Draft' }, { from_status: 'Draft', to_status: 'Submitted' }, { from_status: 'Submitted', to_status: 'Approved' }])
  })
  it('PN baru ditolak Engineering: quotation tertahan sampai baris diubah; PN yang ternyata ada di Master langsung tertaut', async () => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust }, [{ pn: 'TYPO-Q-1', description: 'X', qty: 1 }, { pn: 'new-pn-1', description: 'diketik', qty: 1 }]])
    expect(await t.as(u.sales, 'select pn, pn_status from public.quotation_items where quotation_id = $1 order by line_no', [q])).toEqual([{ pn: 'TYPO-Q-1', pn_status: 'Pending' }, { pn: 'NEW-PN-1', pn_status: 'OK' }])
    const r = await t.one<{ id: string }>(u.engineering, `select id from public.pn_requests where pn = 'TYPO-Q-1'`)
    await fails(t.rpc(u.sales, 'pn_request_resolve', [r.id, 'reject', null, 'x']), /tidak berwenang/)
    await t.rpc(u.engineering, 'pn_request_resolve', [r.id, 'reject', null, 'Salah ketik, maksudnya NEW-PN-1'])
    expect((await t.one<{ pn_status: string }>(u.sales, 'select pn_status from public.quotation_items where quotation_id = $1 and line_no = 1', [q])).pn_status).toBe('Rejected')
    await fails(t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, '']), /ditolak Engineering/)
    await t.rpc(u.sales, 'quotation_save', [q, { ...QH, type: 'RQ', customer_id: id.cust }, [{ pn: 'NEW-PN-1', description: 'X', qty: 1 }]])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
  })
  it('penerusan ke PPIC setelah approval', async () => {
    id.fwd = await t.rpc<string>(u.sales, 'quotation_forward', [id.rq, 'Mohon diproses'])
    await fails(t.rpc(u.sales, 'quotation_forward', [id.rq, '']), /sudah diteruskan/)
  })
  it('PPIC jalur lain tidak dapat menerima; PPIC dapat mengembalikan untuk input ulang lalu Sales meneruskan lagi', async () => {
    await fails(t.rpc(u.ppic_hangar, 'forward_return', [id.fwd, 'x']), /jalur lain/)
    await t.rpc(u.ppic_workshop, 'forward_return', [id.fwd, 'Scope belum jelas'])
    id.fwd = await t.rpc<string>(u.sales, 'quotation_forward', [id.rq, 'Scope diperjelas'])
  })
  it('SQ dibuat dengan nomor SQ.0001/MM/YY', async () => {
    id.sq = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.mil, subject: 'Pengadaan O-ring' }, [{ part_number_id: id['M83248/1-012'], qty: 10, unit_price: 1000, cond: ' ne ', tat: '7 Days' }]])
    expect((await t.one<{ no: string }>(u.sales, 'select no from public.quotations where id = $1', [id.sq])).no).toMatch(/^SQ\.0001\/\d\d\/\d\d$/)
    expect(await t.one<{ cond: string; tat: string }>(u.sales, 'select cond, tat from public.quotation_items where quotation_id = $1', [id.sq])).toEqual({ cond: 'NE', tat: '7 Days' })
  })
  it('nomor manual, Prepared By manual, PT penerbit, dan customer baru dari form quotation', async () => {
    const item = [{ part_number_id: id['M83248/1-012'], qty: 1, unit_price: 1 }]
    await fails(t.rpc(u.sales, 'quotation_save', [null, { type: 'SQ', customer_id: id.mil, subject: 'x', issuer: QH.issuer }, item]), /Prepared By wajib/)
    await fails(t.rpc(u.production, 'customer_quick_create', [{ name: 'PT. BARU' }]), /tidak berwenang/)
    const nc = await t.rpc<string>(u.sales, 'customer_quick_create', [{ name: 'PT. Airfast Indonesia', address: 'Tangerang', contact: 'Bapak Donny', country: 'Indonesia' }])
    expect(await t.rpc<string>(u.sales, 'customer_quick_create', [{ name: ' pt. airfast indonesia ' }])).toBe(nc)
    expect(await t.one(u.sales, 'select category, country, contact from public.customers where id = $1', [nc])).toEqual({ category: null, country: 'Indonesia', contact: 'Bapak Donny' })
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: nc, subject: 'Garmin', no: 'SQ.151', prepared_signature: 'data:image/png;base64,AAAA' }, item])
    expect(await t.one(u.sales, 'select no, prepared_by_name, prepared_by_title, prepared_signature, issuer ->> \'name\' as pt from public.quotations where id = $1', [q]))
      .toEqual({ no: 'SQ.151', prepared_by_name: 'Doti Tri Prasetio', prepared_by_title: 'Account Manager', prepared_signature: 'data:image/png;base64,AAAA', pt: 'PT. Avtek Transutama' })
    await fails(t.rpc(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: nc, subject: 'dup', no: 'SQ.151' }, item]), /sudah dipakai/)
    await fails(t.rpc(u.sales, 'quotation_customer_sign', [q, 'Bapak Donny', 'data:image/png;base64,BBBB']), /Submitted\/Approved/)
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_customer_sign', [q, 'Bapak Donny', 'data:image/png;base64,BBBB'])
    expect(await t.one(u.sales, 'select customer_signer_name, customer_signature from public.quotations where id = $1', [q])).toEqual({ customer_signer_name: 'Bapak Donny', customer_signature: 'data:image/png;base64,BBBB' })
    expect((await t.one<{ s: { country: string } }>(u.sales, 'select customer_snapshot as s from public.quotations where id = $1', [q])).s.country).toBe('Indonesia')
    // Deactive: hanya MM yang mengubah status; customer Deactive tidak dapat dipakai lagi
    await t.as(u.sales, 'update public.customers set active = false where id = $1', [nc])   // RLS: tidak ada baris yang berubah
    expect((await t.sql<{ active: boolean }>('select active from public.customers where id = $1', [nc]))[0].active).toBe(true)
    await t.as(u.maintenance_manager, 'update public.customers set active = false where id = $1', [nc])
    await fails(t.rpc(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: nc, subject: 'x' }, item]), /Deactive/)
    await fails(t.rpc(u.sales, 'customer_quick_create', [{ name: 'PT. AIRFAST INDONESIA' }]), /Deactive/)
    await t.as(u.maintenance_manager, 'update public.customers set active = true where id = $1', [nc])
  })
})

describe('US Component â†’ JO', () => {
  it('RN sumber US mencatat komponen customer tanpa menambah stok', async () => {
    id.rnUs = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust, your_ref: 'WO/IN513', docs_received: { po: true, tag: true } },
      [{ part_number_id: id['2606672-4'], sn: 'BC1047', qty: 1, manufacturer: 'BENDIX', reason: 'DT PIN OUT OFF LIMIT' }]])
    const rn = await t.one<{ no: string; status: string }>(u.store, 'select no, status from public.receiving_notices where id = $1', [id.rnUs])
    expect(rn.no).toMatch(/^RN\.0001\/\d\d\/\d\d\/US$/); expect(rn.status).toBe('Pending Inspection')   // US juga diinspeksi Store
    const c = await t.one<{ id: string; status: string; docs_attached: string[]; civ_mil: string }>(u.ppic_workshop, 'select id, status, docs_attached, civ_mil from public.us_components')
    expect(c.status).toBe('At Store'); expect(c.docs_attached).toEqual(['PO/RO/WO', 'Unserviceable Tag']); expect(c.civ_mil).toBe('Civil'); id.comp = c.id
    expect((await t.sql('select count(*)::int n from public.stock_lots'))[0].n).toBe(0)
    const it0 = await t.one<{ pn: string; description: string; part_number_id: string }>(u.store, 'select pn, description, part_number_id from public.rn_items where rn_id = $1', [id.rnUs])
    expect(it0).toEqual({ pn: '2606672-4', description: 'BRAKE ASSY', part_number_id: id['2606672-4'] })
    await acceptRn(id.rnUs)
  })
  it('RN US diinspeksi Store / Material Inspector: PDR menahan Accept, tanpa stok, status komponen tercatat', async () => {
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ part_number_id: id['2606672-4'], sn: 'INS-US-1', qty: 1 }]])
    const it1 = await t.one<{ id: string; inspection_status: string }>(u.store, 'select id, inspection_status from public.rn_items where rn_id = $1', [rn])
    expect(it1.inspection_status).toBe('Pending')
    const pdr = await t.rpc<string>(u.store, 'pdr_save', [null, { rn_item_id: it1.id, description: 'Tag tidak lengkap' }])
    await fails(t.rpc(u.store, 'rn_inspect', [it1.id, 'Accepted', '', 'Gudang US', 'R-1']), /PDR yang masih Open/)
    await t.rpc(u.store, 'pdr_cancel', [pdr, 'Dokumen sudah lengkap'])
    await t.rpc(u.store, 'rn_inspect', [it1.id, 'Accepted', '', 'Gudang US', 'R-1'])
    expect(await t.one(u.store, 'select status from public.receiving_notices where id = $1', [rn])).toEqual({ status: 'Completed' })
    expect(await t.one(u.ppic_workshop, 'select location, location_rack from public.us_components where rn_id = $1', [rn])).toEqual({ location: 'Gudang US', location_rack: 'R-1' })
    expect((await t.sql('select count(*)::int n from public.stock_lots'))[0].n).toBe(0)   // barang customer bukan stok
  })
  it('RN US Component: PN baru tanpa Description ditolak (PN baru diajukan ke Engineering, 0096)', async () => {
    await fails(t.rpc(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ pn: 'TYPED-1', qty: 1 }]]), /isi Description untuk mengajukannya ke Engineering/)
  })
  it('JO hanya dari RQ yang diteruskan ke jalur PPIC yang benar; nomor JO otomatis per jenis', async () => {
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ shop: 'Workshop', jo_type: 'CS', ecd: '2026-12-31', quotation_id: id.rq, rn_id: id.rnUs, main_work: 'Repair' }]), /jalur lain/)
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ ecd: '2026-12-31', quotation_id: id.rq, us_component_id: id.comp, main_work: 'Repair' }]), /Jenis JO wajib dipilih/)
    id.jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CS', jo_no: 'DIABAIKAN', ecd: '2026-12-31', quotation_id: id.rq, us_component_id: id.comp, main_work: 'Repair' }])
    const j = await t.one<{ jo_no: string; jo_type: string; rn_id: string; civ_mil: string }>(u.store, 'select jo_no, jo_type, rn_id, civ_mil from public.job_orders where id = $1', [id.jo])
    expect(j.jo_no).toMatch(/^JO\.0001\/\d\d\/\d\d\/\d\d$/);   // Workshop Civil Caplist: JO.0001/DD/MM/YY (0087)
    expect(j).toMatchObject({ jo_type: 'CS', rn_id: id.rnUs, civ_mil: 'Civil' })
    const c = await t.one<{ status: string; jo_id: string }>(u.store, 'select status, jo_id from public.us_components where id = $1', [id.comp])
    expect(c).toEqual({ status: 'WIP', jo_id: id.jo })
    // PDR dari JO (temuan saat produksi): PN, part, dan komponen diambil dari JO
    const pdr = await t.rpc<string>(u.store, 'pdr_save', [null, { jo_id: id.jo, description: 'Crack found during strip' }])
    const pj = await t.one<{ pn: string; jo_no: string; us_component_id: string; ok_pn: boolean }>(u.store, `select d.pn, d.jo_no, d.us_component_id, d.pn = j.pn as ok_pn from public.pdrs d join public.job_orders j on j.id = d.jo_id where d.id = $1`, [pdr])
    expect(pj).toMatchObject({ us_component_id: id.comp, ok_pn: true }); expect(pj.jo_no).toMatch(/^JO\.0001\//)
    expect((await t.one<{ status: string }>(u.sales, 'select status from public.quotation_forwards where id = $1', [id.fwd])).status).toBe('Accepted')
  })
})

describe('JO dari RN: PPIC membaca RN untuk isi otomatis', () => {
  it('PPIC Workshop & Hangar membaca header dan item RN US (customer, PN, S/N), menu RN tetap tertutup', async () => {
    for (const r of ['ppic_workshop', 'ppic_hangar'] as const) {
      const h = await t.one<{ customer_id: string }>(u[r], 'select customer_id from public.receiving_notices where id = $1', [id.rnUs])
      expect(h.customer_id).toBe(id.cust)
      expect((await t.as(u[r], 'select pn, sn from public.rn_items where rn_id = $1', [id.rnUs])).length).toBeGreaterThan(0)
      expect((await t.rpc<Record<string, boolean>>(u[r], 'my_access', [])).rn).toBe(false)
    }
  })
})

describe('JO dari RN: PPIC membaca RN untuk isi otomatis', () => {
  it('PPIC Workshop & Hangar membaca header dan item RN US (customer, PN, S/N), menu RN tetap tertutup', async () => {
    for (const r of ['ppic_workshop', 'ppic_hangar'] as const) {
      const h = await t.one<{ customer_id: string }>(u[r], 'select customer_id from public.receiving_notices where id = $1', [id.rnUs])
      expect(h.customer_id).toBe(id.cust)
      expect((await t.as(u[r], 'select pn, sn from public.rn_items where rn_id = $1', [id.rnUs])).length).toBeGreaterThan(0)
      expect((await t.rpc<Record<string, boolean>>(u[r], 'my_access', [])).rn).toBe(false)
    }
  })
})

describe('JO dari RN: PPIC membaca RN untuk isi otomatis', () => {
  it('PPIC Workshop & Hangar membaca header dan item RN US (customer, PN, S/N), menu RN tetap tertutup', async () => {
    for (const r of ['ppic_workshop', 'ppic_hangar'] as const) {
      const h = await t.one<{ customer_id: string }>(u[r], 'select customer_id from public.receiving_notices where id = $1', [id.rnUs])
      expect(h.customer_id).toBe(id.cust)
      expect((await t.as(u[r], 'select pn, sn from public.rn_items where rn_id = $1', [id.rnUs])).length).toBeGreaterThan(0)
      expect((await t.rpc<Record<string, boolean>>(u[r], 'my_access', [])).rn).toBe(false)
    }
  })
})

describe('RQ tanpa Perihal & Jalur pekerjaan', () => {
  it('RQ dapat disimpan tanpa subject (disimpan kosong); SQ tetap wajib', async () => {
    const rq = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust, shop: 'Workshop', subject: 'diabaikan' }, [{ pn: 'A', description: 'B', qty: 1 }]])
    expect((await t.one<{ subject: string }>(u.sales, 'select subject from public.quotations where id = $1', [rq])).subject).toBe('')
    await fails(t.rpc(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust }, [{ pn: 'A', description: 'B', qty: 1 }]]), /Perihal wajib/)
    const rq2 = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust }, [{ pn: 'A', description: 'B', qty: 1 }]])   // tanpa Jalur pekerjaan
    expect((await t.one<{ shop: string | null }>(u.sales, 'select shop from public.quotations where id = $1', [rq2])).shop).toBeNull()
  })
})

describe('JO sebelum approval customer (dikonfirmasi)', () => {
  it('PPIC dapat menerbitkan JO dari RQ yang belum disetujui dan belum diteruskan', async () => {
    const rq = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust, subject: 'Inspection', shop: 'Hangar' }, [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 1 }]])
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'HLP', ac_reg: 'PK-ABC', quotation_id: rq, main_work: 'Inspection' }]), /JO wajib merujuk RN/)
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'CS', location_code: 'HLP', ac_reg: 'PK-ABC', quotation_id: rq, rn_id: id.rnUs, main_work: 'Inspection' }]), /Cap Civil atau Cap Military/)   // Hangar: jenis Sipil / Militer
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', ac_reg: 'PK-ABC', quotation_id: rq, rn_id: id.rnUs, main_work: 'Inspection' }]), /Kode lokasi/)
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'HLP', quotation_id: rq, rn_id: id.rnUs, main_work: 'Inspection' }]), /Register pesawat/)
    // 0106: RN id.rnUs sudah di-issue JO (komponennya ber-JO) → tidak dapat di-issue JO lagi
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'hlp', ac_reg: 'pk-abc', quotation_id: rq, rn_id: id.rnUs, main_work: 'Inspection' }]), /sudah diterbitkan JO/)
    const jo = await t.rpc<string>(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'hlp', ac_reg: 'pk-abc', quotation_id: rq, rn_id: await freshRn('HGR-1'), main_work: 'Inspection' }])   // ECD opsional
    const hj = await t.one<{ jo_no: string; ecd: string | null; ac_reg: string; location_code: string }>(u.ppic_hangar, 'select jo_no, ecd, ac_reg, location_code from public.job_orders where id = $1', [jo])
    expect(hj.jo_no).toMatch(/^JO-HR\.0001\/HLP\/PK-ABC\/\d\d\/\d\d$/); expect(hj).toMatchObject({ ecd: null, ac_reg: 'PK-ABC', location_code: 'HLP' })
    expect((await t.one<{ shop: string }>(u.ppic_hangar, 'select shop from public.job_orders where id = $1', [jo])).shop).toBe('Hangar')
  })
})

describe('JO tanpa RQ (produksi dapat berjalan tanpa RQ/SQ)', () => {
  it('tanpa RQ dan tanpa komponen: customer wajib dipilih dari Master Customer', async () => {
    // 0088: JO Internal boleh tanpa RN; customer wajib dari Master Customer
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'INT', ecd: '2026-12-31', main_work: 'Inspection' }]), /Customer wajib dipilih/)
    const ji = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'INT', ecd: '2026-12-31', customer_id: id.cust, main_work: 'Inspection', part_description: 'Tool', pn: 'T-1' }])
    expect(await t.one(u.ppic_workshop, 'select rn_id, customer_id, jo_no ~ \'^JO\\.I\\d{4}/\' as no_ok from public.job_orders where id = $1', [ji])).toEqual({ rn_id: null, customer_id: id.cust, no_ok: true })
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'CN', ecd: '2026-12-31', customer_id: id.cust, main_work: 'Inspection' }]), /JO wajib merujuk RN/)   // jenis lain tetap wajib RN
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'MC', ecd: '2026-12-31', customer_id: id.mil, main_work: 'Inspection 100 FH' }]), /JO wajib merujuk RN/)   // Workshop juga wajib RN
    const rnMil = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.mil }, [{ part_number_id: id['2606672-4'], sn: 'AX-2301', qty: 1 }]])
    await acceptRn(rnMil)
    const jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'MC', ecd: '2026-12-31', rn_id: rnMil, main_work: 'Inspection 100 FH', part_description: 'CN-235', sn: 'AX-2301' }])
    const j = await t.one<{ quotation_id: string | null; customer_id: string; civ_mil: string; part_description: string; sn: string; shop: string }>(u.ppic_hangar,
      'select quotation_id, customer_id, civ_mil, part_description, sn, shop from public.job_orders where id = $1', [jo])
    expect(j).toEqual({ quotation_id: null, customer_id: id.mil, civ_mil: 'Military', part_description: 'CN-235', sn: 'AX-2301', shop: 'Workshop' })
    const rnH = await freshRn('HGR-2')
    const h = await t.rpc<string>(u.ppic_hangar, 'jo_create', [{ jo_type: 'HM', location_code: 'CGK', ac_reg: 'HR3604360', ecd: '2026-12-31', rn_id: rnH, main_work: 'PI 4Y+1Y', part_description: 'BO-105 HE-4113' }])
    expect(await t.one(u.ppic_hangar, 'select customer_id, shop, rn_id, civ_mil, jo_no ~ \'^JO-HR\\.\\d{4}/CGK/HR3604360/\\d\\d/\\d\\d$\' as no_ok from public.job_orders where id = $1', [h])).toEqual({ customer_id: id.cust, shop: 'Hangar', rn_id: rnH, civ_mil: 'Military', no_ok: true })   // customer dari RN; Militer
  })
  it('tanpa RQ dengan US Component: customer dan part diambil dari komponen', async () => {
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ part_number_id: id['2606672-4'], sn: 'NORQ-1', qty: 1 }]])
    const c0 = await t.one<{ id: string }>(u.store, 'select id from public.us_components where rn_id = $1', [rn])
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'CS', ecd: '2026-12-31', us_component_id: c0.id, main_work: 'Repair' }]), /belum lolos inspeksi/)   // JO setelah inspeksi
    await acceptRn(rn)
    const c = await t.one<{ id: string }>(u.store, 'select id from public.us_components where rn_id = $1', [rn])
    const jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CS', ecd: '2026-12-31', us_component_id: c.id, customer_id: id.mil, main_work: 'Repair' }])
    const j = await t.one<{ customer_id: string; pn: string; sn: string; qty_text: string }>(u.ppic_workshop, 'select customer_id, pn, sn, qty_text from public.job_orders where id = $1', [jo])
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'INT', ecd: '2026-12-31', rn_id: id.rnUs, main_work: Array(1001).fill('kata').join(' ') }]), /maksimal 1000 kata/)
    expect(j).toEqual({ customer_id: id.cust, pn: '2606672-4', sn: 'NORQ-1', qty_text: '1 EA' })
    expect((await t.one<{ status: string; jo_id: string }>(u.store, 'select status, jo_id from public.us_components where id = $1', [c.id]))).toEqual({ status: 'WIP', jo_id: jo })
  })
})

describe('Material Ticket â†’ PO â†’ RN â†’ stok', () => {
  it('sumber MT dibatasi per role', async () => {
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'FLOATING', unit_code: 'STR' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /tidak tersedia untuk sumber FLOATING/)
    await fails(t.rpc(u.store, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Inspection', source: 'FLOATING', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /tidak tersedia untuk sumber FLOATING/)
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Sales', source: 'RQ', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /tidak tersedia untuk sumber RQ/)   // Sales hanya Project SQ
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'brk1' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Kode unit/)
    await fails(t.rpc(u.production, 'mt_create', [{ mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Requirement wajib dipilih/)   // AT-011R2: (3) Requirement wajib
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Others', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Others wajib diisi/)   // Others diketik manual
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Procure', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Requirement wajib dipilih/)   // pilihan = Jenis MT + Others
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Jenis MT wajib dipilih/)   // jenis MT tanpa nilai bawaan
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', source: 'PRODUCTION', mt_kind: 'Support', unit_code: 'SUP' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Seri SUP tidak dipakai/)   // stok lewat jenis, bukan seri SUP
    await fails(t.rpc(u.production, 'mt_create', [{ requirement: 'Repair', source: 'PRODUCTION', mt_kind: 'X', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]]), /Repair, Support, Inspection, Sales, atau RO/)
  })
  it('Production membuat MT untuk JO; Store stock check; MM approve', async () => {
    id.mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK', jo_id: id.jo, priority: 'Urgent' },
      [{ part_number_id: id['M83248/1-012'], qty: 100, remarks: 'Perlu C of C' }, { part_number_id: id['AN737TW74'], qty: 4 }]])
    const m = await t.one<{ no: string; header_pn: string }>(u.production, 'select no, header_pn from public.material_tickets where id = $1', [id.mt])
    expect(m.no).toMatch(/^MT\.0001\/\d\d\/\d\d\/BRK$/); expect(m.header_pn).toBe('2606672-4')
    const mo = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Others', requirement_other: 'Kalibrasi', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]])
    expect(await t.one(u.production, 'select requirement, requirement_other from public.material_tickets where id = $1', [mo])).toEqual({ requirement: 'Others', requirement_other: 'Kalibrasi' })
    await t.rpc(u.production, 'mt_cancel', [mo, 'uji'])
    for (const [kind, ser] of [['RO', 'RO']]) {   // seri dikunci per jenis
      const k = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: kind, source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]])
      expect((await t.one<{ no: string }>(u.production, 'select no from public.material_tickets where id = $1', [k])).no).toMatch(new RegExp(`^MT\\.\\d{4}/\\d\\d/\\d\\d/${ser}$`))
      await t.rpc(u.production, 'mt_cancel', [k, 'uji'])
    }
    // AT-011R2: (3) Requirement tersimpan; (5) Customer & (6) Description terisi dari JO bila tidak diisi
    const r2 = await t.one<{ requirement: string; ok_cust: boolean; ok_desc: boolean }>(u.production, `select m.requirement, m.header_customer = j.customer_name and m.header_customer <> '' as ok_cust, m.header_description = j.part_description as ok_desc
      from public.material_tickets m join public.job_orders j on j.id = m.jo_id where m.id = $1`, [id.mt])
    expect(r2).toEqual({ requirement: 'Repair', ok_cust: true, ok_desc: true })
    await fails(t.rpc(u.maintenance_manager, 'mt_decide', [id.mt, 'Approved', '']), /tidak sedang menunggu approval/)
    await fails(t.rpc(u.production, 'mt_stock_check', [id.mt, []]), /tidak berwenang/)
    await t.rpc(u.store, 'mt_stock_check', [id.mt, []])
    const items = await t.as<{ qty_available: string }>(u.store, 'select qty_available from public.mt_items where mt_id = $1 order by line_no', [id.mt])
    expect(items.map((i) => Number(i.qty_available))).toEqual([0, 0])
    await fails(t.rpc(u.maintenance_manager, 'mt_decide', [id.mt, 'Rejected', '']), /Alasan/)
    await t.rpc(u.maintenance_manager, 'mt_decide', [id.mt, 'Approved', 'OK'])
    await fails(t.rpc(u.maintenance_manager, 'mt_decide', [id.mt, 'Approved', 'OK']), /tidak sedang menunggu approval/)
  })
  it('PO dari MT dibatasi kebutuhan pembelian; nomor PO.<nnnn>/<MM>/<YY>', async () => {
    const mi = await t.as<{ id: string; pn: string }>(u.purchasing, 'select id, pn from public.mt_items where mt_id = $1 order by line_no', [id.mt])
    id.mi1 = mi[0].id; id.mi2 = mi[1].id
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'Textron' }, [{ mt_item_id: id.mi1, qty: 101, unit_price: 1 }]]), /melebihi kebutuhan/)
    id.po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Textron Aviation', vat_rate: 11, currency: 'USD' },
      [{ mt_item_id: id.mi1, qty: 100, unit_price: 2.5 }, { mt_item_id: id.mi2, qty: 4, unit_price: 10 }]])
    const po = await t.one<{ no: string; internal_ref: string }>(u.purchasing, 'select no, internal_ref from public.purchase_orders where id = $1', [id.po])
    expect(po.no).toMatch(/^PO\.0001\/\d\d\/\d\d$/); expect(po.internal_ref).toMatch(/\/BRK\b/)
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'X' }, [{ mt_item_id: id.mi1, qty: 1 }]]), /sudah dipesan seluruhnya/)
    await fails(t.as(u.production, 'select 1 from public.purchase_orders').then((r) => { if (!r.length) throw new Error('hidden') }), /hidden/)
  })
  it('PO AT-069: Disc, Shipping Cost, Bank fee, Hazmat masuk Grand Total & biaya; harga 4 desimal; isian cetak Bill/Ship To & tick box', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK', jo_id: id.jo },
      [{ part_number_id: id['M83248/1-012'], qty: 2000 }]])
    await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const [mi] = await t.as<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1', [mt])
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'WireMasters', bank_fee: -1 }, [{ mt_item_id: mi.id, qty: 1 }]]), /tidak boleh negatif/)
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'WireMasters', currency: 'IDR', other_amount: 4, shipping_cost: 25, bank_fee: 10, misc_charges: 35 },
      [{ mt_item_id: mi.id, qty: 2000, unit_price: 0.177, remarks: 'Packed in 500 FT/ Roll' }]])
    const o = await t.one<{ bill_lines: string[]; ship_lines: string[]; delivery_docs: string[]; external_ref: string }>(u.purchasing, 'select bill_lines, ship_lines, delivery_docs, external_ref from public.purchase_orders where id = $1', [po])
    expect(o.bill_lines.at(-1)).toBe('Tax Nbr. 0017776089037000'); expect(o.ship_lines.at(-1)).toBe('exim@avtektransutama.com')
    expect(o.delivery_docs).toEqual(['Certificate of Conformance', 'FAA Form 8130 / JAR Form 1', 'Packing Slip']); expect(o.external_ref).toMatch(/^PLEASE RELEASE/)
    const it = await t.one<{ unit_price: string; remarks: string }>(u.purchasing, 'select unit_price::text, remarks from public.po_items where po_id = $1', [po])
    expect(Number(it.unit_price)).toBe(0.177); expect(it.remarks).toBe('Packed in 500 FT/ Roll')
    // Grand Total IDR = 2000 Ã— 0,177 âˆ’ 4 + 25 + 10 + 35 = 420
    const c = await t.rpc<{ total: number; charges: number; total_idr: number }>(u.purchasing, 'po_ro_cost', ['po', po])
    expect(Number(c.charges)).toBe(70); expect(Number(c.total)).toBe(420); expect(Number(c.total_idr)).toBe(420)
    // isian cetak: hanya kunci yang dikirim yang berubah; dokumen di luar form ditolak
    await t.rpc(u.purchasing, 'po_ro_set_print_fields', ['po', po, { delivery_docs: ['Packing Slip', 'Certificate of Origin'], ship_lines: ['GUDANG X', ' ', 'x@y.com'] }])
    const o2 = await t.one<{ ship_lines: string[]; delivery_docs: string[]; bill_lines: string[] }>(u.purchasing, 'select ship_lines, delivery_docs, bill_lines from public.purchase_orders where id = $1', [po])
    expect(o2.delivery_docs).toEqual(['Certificate of Origin', 'Packing Slip']); expect(o2.ship_lines).toEqual(['GUDANG X', 'x@y.com']); expect(o2.bill_lines).toEqual(o.bill_lines)
    await fails(t.rpc(u.purchasing, 'po_ro_set_print_fields', ['po', po, { delivery_docs: ['Invoice'] }]), /tidak ada pada form/)
    await t.rpc(u.purchasing, 'po_cancel', [po, 'test AT-069'])
  })
  it('item dari vendor berbeda terbit sebagai PO terpisah per vendor; qty item dapat dipecah; total tidak melebihi kebutuhan', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK', jo_id: id.jo },
      [{ part_number_id: id['M83248/1-012'], qty: 10 }, { part_number_id: id['AN737TW74'], qty: 6 }]])
    await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const [a1, a2] = await t.as<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])
    const va = await t.rpc<string>(u.purchasing, 'vendor_quick_create', [{ name: 'Vendor A Multi' }])
    const vb = await t.rpc<string>(u.purchasing, 'vendor_quick_create', [{ name: 'Vendor B Multi' }])
    await fails(t.rpc(u.purchasing, 'po_create', [{}, [{ mt_item_id: a1.id, qty: 1 }]]), /Vendor wajib diisi/)
    // vendor berbeda = PO terpisah: tiap PO bernomor sendiri, satu vendor, hanya item vendor itu; qty item kedua dipecah ke vendor A dan B
    await fails(t.rpc(u.purchasing, 'po_create_many', [[{ p: { vendor_id: va, vendor_name: 'Vendor A Multi' }, items: [{ mt_item_id: a1.id, qty: 10 }] }, { p: { vendor_id: vb, vendor_name: 'Vendor B Multi' }, items: [{ mt_item_id: a1.id, qty: 1 }] }]]), /sudah dipesan seluruhnya/)
    expect(await t.as(u.purchasing, 'select qty_ordered::text from public.mt_items where mt_id = $1 order by line_no', [mt])).toEqual([{ qty_ordered: '0.000' }, { qty_ordered: '0.000' }])   // gagal = tidak ada PO yang terbit
    const ids = await t.rpc<string[]>(u.purchasing, 'po_create_many', [[
      { p: { vendor_id: va, vendor_name: 'Vendor A Multi' }, items: [{ mt_item_id: a1.id, qty: 10, unit_price: 1 }, { mt_item_id: a2.id, qty: 4, unit_price: 2 }] },
      { p: { vendor_id: vb, vendor_name: 'Vendor B Multi', currency: 'USD', vat_rate: 11 }, items: [{ mt_item_id: a2.id, qty: 2, unit_price: 3 }] }]])
    expect(ids).toHaveLength(2)
    // Vat dan currency dapat berbeda per vendor
    expect(await t.as(u.purchasing, 'select currency, vat_rate::text from public.purchase_orders where id = any($1::uuid[]) order by no', [ids])).toEqual([{ currency: 'IDR', vat_rate: '0.00' }, { currency: 'USD', vat_rate: '11.00' }])
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'X' }, [{ mt_item_id: a2.id, qty: 1 }]]), /sudah dipesan seluruhnya/)
    const pos = await t.as<{ no: string; vendor_id: string; vendor_name: string; items: number }>(u.purchasing, 'select o.no, o.vendor_id, o.vendor_name, (select count(*)::int from public.po_items i where i.po_id = o.id and i.vendor_id = o.vendor_id) as items from public.purchase_orders o where o.id = any($1::uuid[]) order by o.no', [ids])
    expect(pos.map((x) => [x.vendor_id, x.vendor_name, x.items])).toEqual([[va, 'Vendor A Multi', 2], [vb, 'Vendor B Multi', 1]])
    expect(new Set(pos.map((x) => x.no)).size).toBe(2)
    const pb = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_id: vb, vendor_name: 'Vendor B Multi' }, [{ mt_item_id: a1.id, qty: 0.001 }]]).catch((e: Error) => e.message)
    expect(String(pb)).toMatch(/sudah dipesan seluruhnya/)
    expect(await t.as(u.purchasing, 'select qty_ordered::text from public.mt_items where mt_id = $1 order by line_no', [mt])).toEqual([{ qty_ordered: '10.000' }, { qty_ordered: '6.000' }])
  })
  it('edit MT: pemilik mengajukan, MM membuka akses, pemilik mengedit, MM approve lagi; MM bebas mengedit semua MT', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' },
      [{ part_number_id: id['M83248/1-012'], qty: 2 }, { part_number_id: id['AN737TW74'], qty: 1 }]])
    await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const [a1, a2] = await t.as<{ id: string }>(u.production, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])
    const edit = [{ id: a1.id, qty: 5, sn: 'SN-1', remarks: 'tambah' }, { part_number_id: id['LPS 2'], qty: 1 }]
    await fails(t.rpc(u.production, 'mt_update', [mt, {}, edit]), /Ajukan edit/)
    await fails(t.rpc(u.store, 'mt_edit_request', [mt, 'ubah']), /milik sendiri/)
    await t.rpc(u.production, 'mt_edit_request', [mt, 'Qty kurang'])
    await fails(t.rpc(u.production, 'mt_edit_open', [mt, '']), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'mt_edit_open', [mt, ''])
    await fails(t.rpc(u.store, 'mt_update', [mt, {}, edit]), /bukan untuk Anda/)
    await t.rpc(u.production, 'mt_update', [mt, { customer: 'PT EDIT' }, edit])
    expect(await t.as(u.production, 'select line_no, pn, qty_request::text, sn from public.mt_items where mt_id = $1 order by line_no', [mt]))
      .toEqual([{ line_no: 1, pn: 'M83248/1-012', qty_request: '5.000', sn: 'SN-1' }, { line_no: 2, pn: 'LPS 2', qty_request: '1.000', sn: '' }])
    expect(await t.one(u.production, 'select header_customer, stage::text, edit_open from public.material_tickets where id = $1', [mt])).toEqual({ header_customer: 'PT EDIT', stage: 'Pending Approval', edit_open: true })
    expect(a2.id).toBeTruthy()
    await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    await fails(t.rpc(u.production, 'mt_update', [mt, {}, edit]), /Ajukan edit/)
    // MM mengedit langsung tanpa pengajuan; status tetap
    const [b1] = await t.as<{ id: string }>(u.maintenance_manager, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])
    await t.rpc(u.maintenance_manager, 'mt_update', [mt, { ecd: '2027-01-31' }, [{ id: b1.id, qty: 4 }]])
    expect(await t.one(u.maintenance_manager, `select stage::text, ecd::text, (select count(*)::int from public.mt_items where mt_id = $1) as n from public.material_tickets where id = $1`, [mt]))
      .toEqual({ stage: 'Approved', ecd: '2027-01-31', n: 1 })
    await t.rpc(u.production, 'mt_cancel', [mt, 'uji']).catch(() => undefined)
  })
  it('MOQ: qty PO melebihi kebutuhan MT wajib diajukan & disetujui MM; ganti PN oleh Purchasing wajib approval Engineering + MM', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK', jo_id: id.jo },
      [{ part_number_id: id['M83248/1-012'], qty: 3 }, { part_number_id: id['AN737TW74'], qty: 2 }]])
    await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const [a1, a2] = await t.as<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])
    // tanpa approval: kelebihan MOQ ditolak walau alasan diisi
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'V MOQ' }, [{ mt_item_id: a1.id, qty: 10 }]]), /alasan MOQ/)
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'V MOQ' }, [{ mt_item_id: a1.id, qty: 10, moq_note: 'MOQ vendor 10 EA' }]]), /disetujui Maintenance Manager \(disetujui: 0\)/)
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 3, reason: 'x' }]), /tidak perlu pengajuan/)
    const ch = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 10, reason: 'MOQ vendor 10 EA' }])
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 12, reason: 'lagi' }]), /menunggu approval/)
    await fails(t.rpc(u.engineering, 'mt_item_change_decide', [ch, 'Approved', '']), /hanya disetujui Maintenance Manager/)
    await fails(t.rpc(u.purchasing, 'mt_item_change_decide', [ch, 'Approved', '']), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'mt_item_change_decide', [ch, 'Approved', ''])
    expect(await t.one(u.purchasing, 'select status, moq_extra::text from public.mt_item_changes c join public.mt_items i on i.id = c.mt_item_id where c.id = $1', [ch])).toEqual({ status: 'Approved', moq_extra: '7.000' })
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'V MOQ' }, [{ mt_item_id: a1.id, qty: 11, moq_note: 'MOQ' }]]), /disetujui: 7/)
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'V MOQ' }, [{ mt_item_id: a1.id, qty: 10, moq_note: 'MOQ vendor 10 EA' }, { mt_item_id: a2.id, qty: 2, moq_note: 'abaikan' }]])
    expect(await t.as(u.purchasing, 'select qty::text, mt_qty::text, moq_note from public.po_items where po_id = $1 order by line_no', [po]))
      .toEqual([{ qty: '10.000', mt_qty: '3.000', moq_note: 'MOQ vendor 10 EA' }, { qty: '2.000', mt_qty: '2.000', moq_note: '' }])
    expect(await t.as(u.purchasing, 'select qty_request::text, qty_ordered::text, moq_extra::text from public.mt_items where mt_id = $1 order by line_no', [mt]))
      .toEqual([{ qty_request: '3.000', qty_ordered: '3.000', moq_extra: '0.000' }, { qty_request: '2.000', qty_ordered: '2.000', moq_extra: '0.000' }])   // approval MOQ sekali pakai
    // MT yang sudah punya PO terkunci untuk edit; item yang sudah dipesan tidak dapat diganti PN
    await fails(t.rpc(u.maintenance_manager, 'mt_edit_open', [mt, '']), /sudah memiliki PO/)
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { new_part_number_id: id['LPS 2'], reason: 'x' }]), /sudah dikeluarkan \/ dipesan/)
    await t.rpc(u.purchasing, 'po_cancel', [po, 'Ganti PN'])
    expect(await t.as(u.purchasing, 'select qty_ordered::text from public.mt_items where mt_id = $1 order by line_no', [mt])).toEqual([{ qty_ordered: '0.000' }, { qty_ordered: '0.000' }])
    // jalur lama Purchasing ditutup
    await fails(t.rpc(u.purchasing, 'mt_edit_request', [mt, 'PN pengganti dari vendor']), /Ajukan perubahan item/)
    await fails(t.rpc(u.purchasing, 'mt_item_interchange', [a1.id, id['LPS 2'], '']), /Ajukan perubahan item/)
    // ganti PN: Engineering + MM (urutan bebas); selama menunggu, item tidak dapat di-PO; nomor MT tetap, MT tetap Approved
    const no = (await t.one<{ no: string }>(u.purchasing, 'select no from public.material_tickets where id = $1', [mt])).no
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { new_part_number_id: id['M83248/1-012'], reason: 'x' }]), /sama dengan PN/)
    const c2 = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [a1.id, { new_part_number_id: id['LPS 2'], reason: 'Interchangeable (IPC)' }])
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'V MOQ' }, [{ mt_item_id: a1.id, qty: 1 }]]), /sedang diajukan ganti PN/)
    await t.rpc(u.maintenance_manager, 'mt_item_change_decide', [c2, 'Approved', ''])
    expect(await t.one(u.purchasing, 'select pn from public.mt_items where id = $1', [a1.id])).toEqual({ pn: 'M83248/1-012' })   // masih menunggu Engineering
    await fails(t.rpc(u.maintenance_manager, 'mt_item_change_decide', [c2, 'Approved', '']), /sudah menyetujui/)
    await t.rpc(u.engineering, 'mt_item_change_decide', [c2, 'Approved', 'OK per IPC'])
    expect(await t.one(u.purchasing, 'select pn, original_pn, qty_request::text, qty_available::text from public.mt_items where id = $1', [a1.id]))
      .toEqual({ pn: 'LPS 2', original_pn: 'M83248/1-012', qty_request: '3.000', qty_available: '0.000' })
    expect(await t.one(u.purchasing, 'select no, stage::text, edit_open from public.material_tickets where id = $1', [mt])).toEqual({ no, stage: 'Approved', edit_open: false })
    // ditolak salah satu = selesai; alasan wajib; pengaju dapat membatalkan
    const c3 = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [a2.id, { new_part_number_id: id['LPS 2'], po_qty: 5, reason: 'Alternatif + MOQ' }])
    await fails(t.rpc(u.engineering, 'mt_item_change_decide', [c3, 'Rejected', '']), /Alasan penolakan/)
    await t.rpc(u.engineering, 'mt_item_change_decide', [c3, 'Rejected', 'Tidak interchangeable'])
    expect(await t.one(u.purchasing, 'select status, eng_by_name <> \'\' as eng from public.mt_item_changes where id = $1', [c3])).toEqual({ status: 'Rejected', eng: true })
    const c4 = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [a2.id, { po_qty: 6, reason: 'MOQ' }])
    await t.rpc(u.purchasing, 'mt_item_change_cancel', [c4])
    expect(await t.one(u.purchasing, 'select status from public.mt_item_changes where id = $1', [c4])).toEqual({ status: 'Cancelled' })
  })
  it('RN tidak boleh melebihi outstanding PO (termasuk barang yang masih diinspeksi)', async () => {
    const pis = await t.as<{ id: string; pn: string }>(u.store, 'select id, pn from public.po_items where po_id = $1 order by line_no', [id.po])
    id.pi1 = pis[0].id; id.pi2 = pis[1].id
    await fails(t.rpc(u.store, 'rn_create', [{ source: 'PO', po_id: id.po }, [{ po_item_id: id.pi1, qty: 60 }, { po_item_id: id.pi1, qty: 41 }]]), /melebihi outstanding/)
    id.rn1 = await t.rpc<string>(u.store, 'rn_create', [{ source: 'PO', po_id: id.po, your_ref: 'INV-1', missing_items: [{ part_number_id: id['M83248/1-012'], qty: '1' }] },
      [{ po_item_id: id.pi1, qty: 99, expiry_date: '2099-01-01' }, { po_item_id: id.pi2, qty: 4 }]])
    await fails(t.rpc(u.store, 'rn_create', [{ source: 'PO', po_id: id.po }, [{ po_item_id: id.pi1, qty: 2 }]]), /melebihi outstanding PO \(1\)/)
    const mi = await t.one<{ m: { pn: string; desc: string; qty: string }[] }>(u.store, 'select missing_items as m from public.receiving_notices where id = $1', [id.rn1])
    expect(mi.m[0]).toMatchObject({ pn: 'M83248/1-012', desc: 'O-RING', qty: '1' })
    await fails(t.rpc(u.store, 'rn_create', [{ source: 'PO', po_id: id.po, missing_items: [{ pn: 'X-1', qty: '1' }] }, [{ po_item_id: id.pi2, qty: 1 }]]), /isi Description untuk mengajukannya/)
  })
  it('Hold tidak dihitung available; Accepted menambah stok & ledger; tidak dapat diinspeksi ganda', async () => {
    const its = await t.as<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1 order by line_no', [id.rn1])
    await fails(t.rpc(u.store, 'rn_inspect', [its[0].id, 'Hold', '', '', '']), /Catatan wajib/)
    await t.rpc(u.store, 'rn_inspect', [its[0].id, 'Hold', 'Menunggu C of C', 'BIZHUB', ''])
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(0)
    await fails(t.rpc(u.store, 'rn_inspect', [its[0].id, 'Hold', 'x', '', '']), /sudah diproses/)
    await t.rpc(u.store, 'rn_inspect', [its[0].id, 'Accepted', 'C of C diterima', 'BIZHUB', 'H2.4'])
    await t.rpc(u.store, 'rn_inspect', [its[1].id, 'Accepted', '', 'BIZHUB', 'K1.6'])
    await fails(t.rpc(u.store, 'rn_inspect', [its[1].id, 'Accepted', '', '', '']), /sudah diproses/)
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(99)
    const po = await t.one<{ status: string }>(u.store, 'select status from public.purchase_orders where id = $1', [id.po])
    expect(po.status).toBe('Partially Received')
    const rn = await t.one<{ status: string }>(u.store, 'select status from public.receiving_notices where id = $1', [id.rn1])
    expect(rn.status).toBe('Completed')
    const led = await t.as<{ movement: string; qty: string }>(u.store, `select movement, qty from public.stock_ledger where part_number_id = $1 order by id`, [id['M83248/1-012']])
    expect(led.map((l) => [l.movement, Number(l.qty)])).toEqual([['RECEIPT_HOLD', 99], ['HOLD_RELEASE', 0]])
  })
  it('Rejected tidak masuk stok dan membebaskan outstanding PO', async () => {
    const rn2 = await t.rpc<string>(u.store, 'rn_create', [{ source: 'PO', po_id: id.po }, [{ po_item_id: id.pi1, qty: 1 }]])
    const it = await t.one<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn2])
    await t.rpc(u.store, 'rn_inspect', [it.id, 'Rejected', 'Damaged', '', ''])
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(99)
    const out = await t.one<{ qty_outstanding: string }>(u.store, 'select qty_outstanding from public.v_po_outstanding where po_item_id = $1', [id.pi1])
    expect(Number(out.qty_outstanding)).toBe(1)
  })
  it('Edit PO sekaligus: header, biaya, item (qty/hapus/tambah dari MT), isian cetak, tambahan, Exim; setelah RN qty/harga/vendor terkunci', async () => {
    // stock check MT memakai stok bebas (0073): stok Available − cadangan/janji MT lain
    const freeOf = async (pn: string) => Number((await t.sql<{ f: string }>(`select public._stock_free($1, 'Each', (select quotation_id from public.job_orders where id = $2), null)::text f`, [id[pn], id.jo]))[0].f)
    const s1 = await freeOf('M83248/1-012'); const s2 = await freeOf('AN737TW74')
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK', jo_id: id.jo },
      [{ part_number_id: id['M83248/1-012'], qty: s1 + 10 }, { part_number_id: id['AN737TW74'], qty: s2 + 4 }]])   // kebutuhan pembelian 10 dan 4
    await t.rpc(u.store, 'mt_stock_check', [mt, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const [a1, a2] = await t.as<{ id: string }>(u.purchasing, 'select id from public.mt_items where mt_id = $1 order by line_no', [mt])
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Edit Vendor' }, [{ mt_item_id: a1.id, qty: 10, unit_price: 5 }, { mt_item_id: a2.id, qty: 4, unit_price: 2 }]])
    const items = () => t.as<{ id: string; line_no: number; qty: string; unit_price: string; mt_item_id: string; remarks: string }>(u.purchasing, 'select id, line_no, qty, unit_price, mt_item_id, remarks from public.po_items where po_id = $1 order by line_no', [po])
    const ordered = async (mi: string) => Number((await t.one<{ qty_ordered: string }>(u.purchasing, 'select qty_ordered from public.mt_items where id = $1', [mi])).qty_ordered)
    const [i1, i2] = await items()
    // qty melebihi kebutuhan MT tanpa MOQ disetujui MM ditolak
    await fails(t.rpc(u.purchasing, 'po_update', [po, {}, [{ id: i1.id, qty: 12, unit_price: 5, moq_note: 'MOQ 12' }, { id: i2.id, qty: 4, unit_price: 2 }]]), /disetujui Maintenance Manager/)
    // 0084: kebutuhan sudah dipesan penuh (10/10) → MOQ tetap dapat diajukan; qty pembelian = total untuk item (12 → kelebihan 2)
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 10, reason: 'x' }]), /tidak perlu pengajuan/)
    const moq = await t.rpc<string>(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 12, reason: 'MOQ vendor 12 EA' }])
    await t.rpc(u.maintenance_manager, 'mt_item_change_decide', [moq, 'Approved', ''])
    expect((await t.one<{ m: string }>(u.purchasing, 'select moq_extra::text m from public.mt_items where id = $1', [a1.id])).m).toBe('2.000')
    await t.rpc(u.purchasing, 'po_update', [po, {}, [{ id: i1.id, qty: 12, unit_price: 5, moq_note: 'MOQ 12' }, { id: i2.id, qty: 4, unit_price: 2 }]])
    expect(await ordered(a1.id)).toBe(10)
    await fails(t.rpc(u.purchasing, 'mt_item_change_request', [a1.id, { po_qty: 12, reason: 'x' }]), /tidak perlu pengajuan/)   // kelebihan 2 sudah terpakai di PO
    // semua sekaligus: qty 10 â†’ 6, item 2 dihapus, harga 4 desimal, header, biaya, isian cetak, tambahan, Exim
    await t.rpc(u.purchasing, 'po_update', [po, {
      header: { buyer: 'GLH', ship_via: 'DHL\nACCT 1', other_amount: 1, shipping_cost: 2, bank_fee: 3, misc_charges: 4, vat_rate: 0 },
      print: { ship_attn: 'Anita', delivery_docs: ['Packing Slip'] }, extra: { project_name: 'PRJ-X' } },
      [{ id: i1.id, qty: 6, unit_price: 0.1234, remarks: 'Packed' }]])
    const after = await items()
    expect(after).toHaveLength(1); expect(after[0]).toMatchObject({ line_no: 1, remarks: 'Packed' }); expect(Number(after[0].qty)).toBe(6); expect(Number(after[0].unit_price)).toBe(0.1234)
    expect(await ordered(a1.id)).toBe(6); expect(await ordered(a2.id)).toBe(0)
    const o = await t.one<{ buyer: string; ship_via: string; shipping_cost: string; ship_attn: string; delivery_docs: string[]; project_name: string }>(u.purchasing,
      'select buyer, ship_via, shipping_cost, ship_attn, delivery_docs, project_name from public.purchase_orders where id = $1', [po])
    expect(o).toMatchObject({ buyer: 'GLH', ship_via: 'DHL\nACCT 1', ship_attn: 'Anita', delivery_docs: ['Packing Slip'], project_name: 'PRJ-X' }); expect(Number(o.shipping_cost)).toBe(2)
    // tambah kembali item MT 2 sebagai item baru; minimal satu item
    await t.rpc(u.purchasing, 'po_update', [po, {}, [{ id: i1.id, qty: 6, unit_price: 0.1234 }, { mt_item_id: a2.id, qty: 4, unit_price: 2 }]])
    expect((await items()).map((i) => i.line_no)).toEqual([1, 2]); expect(await ordered(a2.id)).toBe(4)
    await fails(t.rpc(u.purchasing, 'po_update', [po, {}, []]), /minimal berisi satu item/)
    await fails(t.rpc(u.store, 'po_update', [po, { header: { buyer: 'X' } }, null]), /Akses ditolak/)
    // PO yang sudah ada RN: qty/harga/vendor/currency terkunci, isian lain tetap dapat diedit
    const [p1] = await t.as<{ id: string; qty: string; unit_price: string }>(u.purchasing, 'select id, qty, unit_price from public.po_items where po_id = $1 order by line_no', [id.po])
    await fails(t.rpc(u.purchasing, 'po_update', [id.po, {}, [{ id: p1.id, qty: Number(p1.qty) - 1, unit_price: Number(p1.unit_price) }]]), /sudah ada penerimaan/)
    await fails(t.rpc(u.purchasing, 'po_update', [id.po, { header: { currency: 'EUR' } }, null]), /sudah ada penerimaan/)
    await t.rpc(u.purchasing, 'po_update', [id.po, { header: { terms: 'NET 30' } }, null])
    expect((await t.one<{ terms: string }>(u.purchasing, 'select terms from public.purchase_orders where id = $1', [id.po])).terms).toBe('NET 30')
    // 0093: Disc persen dari Sub Total (6 × 0,1234 + 4 × 2 = 8,7404) ikut menyesuaikan saat item berubah; kembali ke nominal
    const disc = async () => t.one<{ p: string | null; a: string }>(u.purchasing, 'select disc_pct::text p, other_amount::text a from public.purchase_orders where id = $1', [po])
    await fails(t.rpc(u.purchasing, 'po_set_disc_pct', [po, 101, null]), /0–100/)
    await fails(t.rpc(u.store, 'po_set_disc_pct', [po, 10, null]), /Akses ditolak/)
    await t.rpc(u.purchasing, 'po_set_disc_pct', [po, 10, null])
    expect(Number((await disc()).a)).toBe(0.87)
    const [, j2] = await items()
    await t.rpc(u.purchasing, 'po_update', [po, { header: { other_amount: 99 } }, [{ id: i1.id, qty: 6, unit_price: 0.1234 }, { id: j2.id, qty: 3, unit_price: 2 }]])
    expect(Number((await disc()).a)).toBe(0.67)   // 6,7404 × 10%; nominal dari header diabaikan selama mode persen
    await t.rpc(u.purchasing, 'po_set_disc_pct', [po, null, 5])
    expect(await disc()).toMatchObject({ p: null }); expect(Number((await disc()).a)).toBe(5)
    await t.rpc(u.purchasing, 'po_update', [po, {}, [{ id: i1.id, qty: 6, unit_price: 0.1234 }, { id: j2.id, qty: 4, unit_price: 2 }]])
    expect(Number((await disc()).a)).toBe(5)   // mode nominal tidak dihitung ulang
    // 0104: Notes item PO (skema sama dengan RO), dirapikan, tercatat di audit, tidak untuk Store; terkunci setelah PO dibatalkan
    await fails(t.rpc(u.store, 'po_set_item_notes', [po, ['x']]), /Akses ditolak/)
    await t.rpc(u.purchasing, 'po_set_item_notes', [po, [' Harga termasuk ongkir ', '', 'Notes kedua']])
    expect((await t.one<{ item_notes: string[] }>(u.purchasing, 'select item_notes from public.purchase_orders where id = $1', [po])).item_notes).toEqual(['Harga termasuk ongkir', 'Notes kedua'])
    expect((await t.one<{ n: number }>(u.purchasing, `select count(*)::int n from public.audit_log where doc_id = $1 and details ->> 'field' = 'item_notes'`, [po])).n).toBe(1)
    await t.rpc(u.purchasing, 'po_cancel', [po, 'test edit'])
    await fails(t.rpc(u.purchasing, 'po_set_item_notes', [po, ['lain']]), /dibatalkan/)
    await fails(t.rpc(u.purchasing, 'po_update', [po, { header: { buyer: 'Y' } }, null]), /dibatalkan/)
  })
})

describe('Pick List, Material Return, Stock Ledger', () => {
  it('Issue mengurangi stok FEFO, tidak boleh melebihi saldo MT atau stok', async () => {
    await fails(t.rpc(u.store, 'pl_issue', [id.mt, { name: 'Bayu' }, [{ mt_item_id: id.mi1, qty: 101 }]]), /melebihi saldo MT/)
    await fails(t.rpc(u.store, 'pl_issue', [id.mt, { name: 'Bayu' }, [{ mt_item_id: id.mi1, qty: 100 }]]), /tidak cukup: diminta 100, tersedia 99/)
    await fails(t.rpc(u.ppic_hangar, 'pl_issue', [id.mt, { name: 'Bayu' }, [{ mt_item_id: id.mi1, qty: 1 }]]), /tidak berwenang/)
    id.pl = await t.rpc<string>(u.store, 'pl_issue', [id.mt, { name: 'Bayu', wo: 'WO-1', categories: ['SPARE PART'] }, [{ mt_item_id: id.mi1, qty: 10 }, { mt_item_id: id.mi2, qty: 4 }]])
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(89)
    const mi = await t.one<{ qty_issued: string }>(u.store, 'select qty_issued from public.mt_items where id = $1', [id.mi1])
    expect(Number(mi.qty_issued)).toBe(10)
    const led = await t.one<{ jo_id: string }>(u.store, `select jo_id from public.stock_ledger where movement = 'ISSUE' limit 1`)
    expect(led.jo_id).toBe(id.jo)
  })
  it('Return dibatasi qty issue âˆ’ return sebelumnya; verifikasi Store menambah stok sekali', async () => {
    const it = await t.as<{ id: string; pn: string }>(u.production, `select i.id, i.pn from public.pick_list_items i where pick_list_id = $1 order by line_no`, [id.pl])
    await fails(t.rpc(u.production, 'pl_return_create', [id.pl, {}, [{ ref_item_id: it[0].id, qty: 11 }]]), /melebihi yang dapat dikembalikan \(10\)/)
    const r1 = await t.rpc<string>(u.production, 'pl_return_create', [id.pl, { note: 'Sisa' }, [{ ref_item_id: it[0].id, qty: 3 }]])
    expect((await t.one<{ no: string }>(u.store, 'select no from public.pick_lists where id = $1', [r1])).no).toMatch(/^PL\.R\.\d{4}\/\d\d\/\d\d$/)   // return
    await fails(t.rpc(u.production, 'pl_return_create', [id.pl, {}, [{ ref_item_id: it[0].id, qty: 8 }]]), /melebihi yang dapat dikembalikan \(7\)/)
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(89)
    await fails(t.rpc(u.production, 'pl_return_verify', [r1, 'Available', '']), /tidak berwenang/)
    await t.rpc(u.store, 'pl_return_verify', [r1, 'Available', ''])
    await fails(t.rpc(u.store, 'pl_return_verify', [r1, 'Available', '']), /sudah diverifikasi/)
    expect(Number(await t.rpc(u.store, 'stock_available', [id['M83248/1-012']]))).toBe(92)
  })
  it('MT tertutup otomatis setelah seluruh qty dikeluarkan; komponen Awaiting Parts kembali WIP', async () => {
    await fails(t.rpc(u.ppic_workshop, 'us_update_progress', [id.comp, 'WIP', null, { Repair: { pct: 120 } }, '']), /maksimal 100%/)
    await fails(t.rpc(u.ppic_workshop, 'us_update_progress', [id.comp, 'WIP', null, { Repair: { pct: '50' } }, '']), /tidak valid/)
    await t.rpc(u.ppic_workshop, 'us_update_progress', [id.comp, 'Awaiting Parts', 10, { Disassembly: { plan: 4, actual: 3, pct: 100 }, Cleaning: { pct: 80 } }, 'Tunggu O-ring'])
    // progress komponen = rata-rata % 9 tahap: (100 + 80) / 9
    expect(await t.one(u.ppic_workshop, `select pct::text, stage_note from public.v_production_progress where kind = 'us' and id = $1`, [id.comp])).toEqual({ pct: '20.0', stage_note: 'Tunggu O-ring' })
    await t.rpc(u.production, 'pl_issue', [id.mt, { name: 'Bayu', on_duty: 'Store A' }, [{ mt_item_id: id.mi1, qty: 90 }]])   // Production juga dapat menerbitkan Pick Slip
    expect((await t.one<{ stage: string }>(u.store, 'select stage from public.material_tickets where id = $1', [id.mt])).stage).toBe('Closed')
    expect((await t.one<{ status: string }>(u.store, 'select status from public.us_components where id = $1', [id.comp])).status).toBe('WIP')
    await fails(t.rpc(u.store, 'pl_issue', [id.mt, { name: 'Bayu' }, [{ mt_item_id: id.mi1, qty: 1 }]]), /sudah disetujui \(saat ini Closed\)/)
  })
  it('saldo setiap lot sama dengan jumlah pergerakan ledger dan tidak ada stok negatif', async () => {
    const bad = await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')
    expect(bad).toEqual([])
    expect((await t.sql('select count(*)::int n from public.stock_lots where qty < 0'))[0].n).toBe(0)
    const sum = await t.one<{ s: string }>(u.store, `select sum(qty) s from public.stock_ledger where part_number_id = $1`, [id['M83248/1-012']])
    expect(Number(sum.s)).toBe(2)
  })
  it('saldo awal (stock opname) wajib referensi dan masuk ledger OPENING', async () => {
    await fails(t.rpc(u.store, 'stock_opening_create', [{ reference: '' }, [{ part_number_id: id['LPS 2'], qty: 5 }]]), /Referensi/)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'REF S/O 06/03/2024' }, [{ part_number_id: id['LPS 2'], qty: 5, expiry_date: '2000-01-01' }, { part_number_id: id['LPS 2'], qty: 2 }]])
    expect(Number(await t.rpc(u.store, 'stock_available', [id['LPS 2']]))).toBe(2)   // lot kedaluwarsa tidak dihitung
    const s = await t.one<{ qty_expired: string }>(u.store, 'select qty_expired from public.v_stock_summary where part_number_id = $1', [id['LPS 2']])
    expect(Number(s.qty_expired)).toBe(5)
  })
})

describe('US Component: RO, SVC, release, Delivery', () => {
  it('RO terpisah dari PO; komponen At Vendor lalu kembali WIP setelah RN RO Accepted', async () => {
    // RO ditarik dari MT jenis RO; US Component tertaut otomatis lewat JO pada MT
    const mi = await roMtItem('2606672-4', 1, id.jo)
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_name: 'Precision Rewind' }, [{ mt_item_id: mi, qty: 2 }]]), /melebihi sisa MT/)
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'X' }, [{ mt_item_id: mi, qty: 1 }]]), /MT jenis RO dibuatkan Repair Order/)
    id.ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'Precision Rewind', scope: 'Overhaul' },
      [{ mt_item_id: mi, sn: 'BC1047', qty: 1, unit_price: 1000 }]])
    expect(await t.one(u.purchasing, `select no ~ '^RO\\.0001/\\d\\d/\\d\\d$' as ok, us_component_id, (select mt_item_id from public.ro_items where ro_id = r.id) as mt_item_id from public.repair_orders r where id = $1`, [id.ro]))
      .toEqual({ ok: true, us_component_id: id.comp, mt_item_id: mi })
    // 0099: Discount RO persen dari Sub Total, ikut menyesuaikan saat harga item dikoreksi; kembali ke nominal
    const rd = async () => t.one<{ p: string | null; a: string }>(u.purchasing, 'select disc_pct::text p, discount::text a from public.repair_orders where id = $1', [id.ro])
    await fails(t.rpc(u.purchasing, 'ro_set_disc_pct', [id.ro, 101, null]), /0–100/)
    await fails(t.rpc(u.store, 'ro_set_disc_pct', [id.ro, 10, null]), /Akses ditolak/)
    await t.rpc(u.purchasing, 'ro_set_disc_pct', [id.ro, 12.5, null])
    expect(Number((await rd()).a)).toBe(125)
    const roi = await t.one<{ id: string }>(u.purchasing, 'select id from public.ro_items where ro_id = $1', [id.ro])
    await t.rpc(u.purchasing, 'doc_correct', ['ro', id.ro, { items: [{ id: roi.id, unit_price: 2000 }] }, 'harga vendor'])
    expect(Number((await rd()).a)).toBe(250)
    // selama mode persen, nominal dihitung database: koreksi nominal tidak mengubah apa pun
    await fails(t.rpc(u.purchasing, 'doc_correct', ['ro', id.ro, { header: { discount: 7 } }, 'nominal diabaikan']), /Tidak ada perubahan/)
    expect(Number((await rd()).a)).toBe(250)
    await t.rpc(u.purchasing, 'ro_set_disc_pct', [id.ro, null, 0])
    expect(await rd()).toMatchObject({ p: null }); expect(Number((await rd()).a)).toBe(0)
    await t.rpc(u.purchasing, 'doc_correct', ['ro', id.ro, { items: [{ id: roi.id, unit_price: 1000 }] }, 'kembali'])
    expect(Number((await rd()).a)).toBe(0)
    // seluruh item MT RO sudah dibuatkan RO, tetapi barang belum kembali â†’ MT belum Closed (Pak Donny, item 7)
    const stage = async () => (await t.one<{ stage: string }>(u.purchasing, 'select m.stage::text from public.material_tickets m join public.mt_items i on i.mt_id = m.id where i.id = $1', [mi])).stage
    expect(await stage()).toBe('Approved')
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_name: 'X' }, [{ mt_item_id: mi, qty: 1 }]]), /melebihi sisa MT/)
    const mtId = (await t.one<{ mt_id: string }>(u.store, 'select mt_id from public.mt_items where id = $1', [mi])).mt_id
    await fails(t.rpc(u.store, 'mt_close', [mtId, 'tutup']), /belum kembali dari vendor/)
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_name: 'X', us_component_id: id.comp }, [{ mt_item_id: mi, qty: 1 }]]), /At Vendor/)
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_name: 'X' }, [{ part_number_id: id['2606672-4'], qty: 1 }]]), /Material Ticket jenis RO/)
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_name: 'X' }, [{ mt_item_id: id.mi1, qty: 1 }]]), /hanya dapat dibuat dari MT jenis RO/)
    const ri = await t.one<{ id: string }>(u.store, 'select id from public.ro_items where ro_id = $1', [id.ro])
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'RO', ro_id: id.ro }, [{ ro_item_id: ri.id, qty: 1 }]])
    const it = await t.one<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn])
    await t.rpc(u.store, 'rn_inspect', [it.id, 'Accepted', '', '', ''])
    expect((await t.one<{ status: string }>(u.store, 'select status from public.us_components where id = $1', [id.comp])).status).toBe('WIP')
    // komponen customer: tidak masuk stok; MT RO Closed setelah barang kembali
    expect((await t.sql(`select count(*)::int n from public.stock_lots where source_doc_no = (select no from public.receiving_notices where id = $1)`, [rn]))[0].n).toBe(0)
    expect(await stage()).toBe('Closed')
  })
  it('DO komponen menunggu SVC; release (8130-3/CRS) di luar lingkup sistem material', async () => {
    const doArgs = [{ kind: 'Material', deliver_to: 'NAM AIR', us_component_id: id.comp, docs_shipped: { 'FAA 8130-3': true } }, []]
    await fails(t.rpc(u.store, 'do_create', doArgs), /belum selesai proses/)
    expect(await t.as(u.store, 'select us_component_id from public.do_quotation_lines($1)', [id.rq])).toEqual([])
    await t.rpc(u.engineering, 'us_set_svc', [id.comp, 'SVC', '', null])
    // 0078: komponen dikirim lewat RQ-nya (JO → RQ); form DO memilih RQ lalu komponen siap kirim terisi
    expect(await t.as(u.store, 'select us_component_id, qty::text from public.do_quotation_lines($1)', [id.rq])).toEqual([{ us_component_id: id.comp, qty: '1' }])
    expect((await t.as<{ id: string }>(u.store, `select id from public.do_quotation_options('RQ', '')`)).map((r) => r.id)).toContain(id.rq)
    await fails(t.rpc(u.store, 'do_create', [{ ...doArgs[0] as object, docs_shipped: { Foo: true } }, []]), /tidak dikenal/)
    const d = await t.rpc<string>(u.store, 'do_create', doArgs)
    expect(await t.one(u.store, 'select d.quotation_id, i.us_component_id from public.delivery_orders d join public.do_items i on i.do_id = d.id where d.id = $1', [d])).toEqual({ quotation_id: id.rq, us_component_id: id.comp })
    // Note dan Shipped by dapat diisi manual; Shipped by kosong = tetap nama pembuat DO
    await t.rpc(u.store, 'do_set_print_fields', [d, { note: 'Handle with care', shipped_by_name: 'Budi Store' }])
    await t.rpc(u.store, 'do_set_print_fields', [d, { shipped_by_name: '' }])
    expect(await t.one(u.store, 'select note, shipped_by_name from public.delivery_orders where id = $1', [d])).toEqual({ note: 'Handle with care', shipped_by_name: 'Budi Store' })
    expect((await t.one<{ no: string }>(u.store, 'select no from public.delivery_orders where id = $1', [d])).no).toMatch(/^DO\.0001\/\d\d\/\d\d$/)
    expect((await t.one<{ status: string }>(u.store, 'select status from public.us_components where id = $1', [id.comp])).status).toBe('Delivered')
    await fails(t.rpc(u.store, 'do_create', doArgs), /sudah dikirim/)
  })
  it('U/S wajib catatan dan tidak dapat dikirim sebagai serviceable', async () => {
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.mil }, [{ part_number_id: id['2606672-4'], sn: 'S1', qty: 1 }]])
    await acceptRn(rn)
    const c = await t.one<{ id: string; civ_mil: string }>(u.store, 'select c.id, c.civ_mil from public.us_components c where rn_id = $1', [rn])
    expect(c.civ_mil).toBe('Military')
    await fails(t.rpc(u.engineering, 'us_set_svc', [c.id, 'SVC', '', null]), /belum memiliki Job Order/)
  })
})

describe('Data Exim per item (0105): diisi di Dashboard Exim, satu isian untuk item terpilih lintas PO/RO', () => {
  const items = async (doc: 'po' | 'ro', docId: string) =>
    (await t.as<{ id: string }>(u.purchasing, `select id from public.${doc}_items where ${doc}_id = $1 order by line_no`, [docId])).map((r) => ({ doc, id: r.id }))
  type Cost = { total_idr: number | null; import_tax: number; exp_freight: number; ph_storage: number; freight: number; currency: string }
  it('hanya Purchasing; satu item paling banyak satu Import dan satu Export; tercatat di audit setiap PO/RO; isian per dokumen ditolak', async () => {
    const po = await items('po', id.po), ro = await items('ro', id.ro)
    await fails(t.rpc(u.store, 'exim_shipment_save', [null, { direction: 'import', awb: 'X' }, po]), /Akses ditolak|tidak berwenang/)
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import' }, []]), /minimal satu item/)
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'lain' }, po]), /Export atau Import/)
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', bm: -1 }, po]), /tidak boleh negatif/)
    const imp = await t.rpc<string>(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', shipper: ' DHL ', awb: '2190978300', ship_date: '2026-01-28', note: 'PIB 0012', pib_no: 'PIB-123', pib_date: '2026-02-10' }, [...po, ro[0]]])
    expect(await t.one(u.purchasing, 'select shipper, awb, ship_date::text d, note, pib_no, pib_date::text pd from public.exim_shipments where id = $1', [imp]))
      .toEqual({ shipper: 'DHL', awb: '2190978300', d: '2026-01-28', note: 'PIB 0012', pib_no: 'PIB-123', pd: '2026-02-10' })
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', awb: 'LAIN' }, [po[0]]]), /sudah ada di data Import lain/)
    // Export untuk item yang sama boleh; isian khusus Import dikosongkan
    const exp = await t.rpc<string>(u.purchasing, 'exim_shipment_save', [null, { direction: 'export', shipper: 'FedEx', awb: 'EX-1', ship_date: '2026-02-01', freight_cost: 1000, bm: 99, pib_no: 'x' }, ro])
    expect(await t.one(u.purchasing, 'select bm::int bm, pib_no, freight_cost::int f from public.exim_shipments where id = $1', [exp])).toEqual({ bm: 0, pib_no: '', f: 1000 })
    for (const [doc, d] of [['po', id.po], ['ro', id.ro]])
      expect((await t.one<{ action: string }>(u.maintenance_manager, 'select action from public.audit_log where doc_type = $1 and doc_id = $2 order by id desc limit 1', [doc, d])).action).toBe('Update Exim')
    await fails(t.rpc(u.purchasing, 'exim_update', ['po', id.po, { imp_awb: 'X' }]), /Dashboard Exim/)
    await fails(t.rpc(u.purchasing, 'po_update', [id.po, { exim: { imp_awb: 'X' } }, null]), /Dashboard Exim/)
    id.eximImp = imp; id.eximExp = exp
  })
  it('rekap PO & RO dan Dashboard Exim membaca data Exim per item; tahap per item; daftar isian', async () => {
    const po = await t.as<{ imp_awb: string; exim_note: string; rn_no: string | null }>(u.purchasing, 'select imp_awb, exim_note, rn_no from public.v_rekap_po where po_id = $1', [id.po])
    expect(po.length).toBeGreaterThan(0); expect(po.every((r) => r.imp_awb === '2190978300' && r.exim_note === 'PIB 0012')).toBe(true); expect(po.some((r) => r.rn_no)).toBe(true)
    const ro = await t.as<{ exp_awb: string; imp_awb: string }>(u.purchasing, 'select exp_awb, imp_awb from public.v_rekap_ro where ro_id = $1 order by line_no', [id.ro])
    expect(ro[0]).toMatchObject({ exp_awb: 'EX-1', imp_awb: '2190978300' })
    const rows = await t.as<{ doc: string; qty: number; qty_received: number; stage: string; imp_awb: string; exp_awb: string; imp_shipment_id: string | null }>(u.purchasing,
      'select * from public.v_exim_items where doc_id in ($1, $2)', [id.po, id.ro])
    const n = await t.one<{ n: number }>(u.purchasing, 'select ((select count(*) from public.po_items where po_id = $1) + (select count(*) from public.ro_items where ro_id = $2))::int as n', [id.po, id.ro])
    expect(rows.length).toBe(n.n)
    expect(Object.keys(rows[0])).not.toContain('unit_price')
    for (const r of rows) {
      const q = Number(r.qty), got = Number(r.qty_received)
      const want = got >= q ? 'Diterima' : got > 0 ? 'Diterima sebagian' : r.imp_awb ? 'Dalam pengiriman' : r.exp_awb ? 'Dikirim ke vendor' : 'Belum ada data Exim'
      if (r.stage !== 'Dibatalkan') expect(r.stage).toBe(want)
    }
    expect(rows.filter((r) => r.doc === 'RO').every((r) => r.exp_awb === 'EX-1')).toBe(true)
    expect(rows.filter((r) => r.doc === 'PO').every((r) => r.imp_shipment_id === id.eximImp)).toBe(true)
    const sh = await t.one<{ direction: string; item_count: number; doc_nos: string }>(u.purchasing, 'select direction, item_count, doc_nos from public.v_exim_shipments where id = $1', [id.eximImp])
    const nos = await t.one<{ p: string; r: string }>(u.purchasing, 'select (select no from public.purchase_orders where id = $1) p, (select no from public.repair_orders where id = $2) r', [id.po, id.ro])
    expect(sh.direction).toBe('import'); expect(sh.item_count).toBe(rows.filter((r) => r.doc === 'PO').length + 1)
    expect(sh.doc_nos).toContain(nos.p); expect(sh.doc_nos).toContain(nos.r)
    // Store tidak melihat porsi biaya Exim item
    expect((await t.as<{ c: string | null }>(u.store, 'select exim_cost_idr c from public.v_exim_items where doc_id = $1 and imp_shipment_id is not null', [id.po])).every((r) => r.c === null)).toBe(true)
  })
  it('biaya satu isian dibagi ke item (tidak dobel) dan masuk Total biaya PO/RO; lepas item & hapus isian', async () => {
    for (const [doc, d] of [['po', id.po], ['ro', id.ro]])
      if ((await t.rpc<Cost>(u.purchasing, 'po_ro_cost', [doc, d])).currency !== 'IDR') await t.rpc(u.purchasing, 'po_ro_set_costs', [doc, d, { cost_fx_rate: 16000 }])
    const po = await items('po', id.po), ro = await items('ro', id.ro)
    const before = await t.rpc<Cost>(u.purchasing, 'po_ro_cost', ['po', id.po])
    const cost = { direction: 'import', awb: '2190978300', freight_cost: 1000, bm: 100, ppn: 200, pph: 300, duty_tax: 40, ph_storage_cost: 50, fob_pib: 5000000 }
    // hanya item PO: seluruh biaya masuk PO (Nilai FOB PIB tidak dijumlahkan)
    await t.rpc(u.purchasing, 'exim_shipment_save', [id.eximImp, cost, po])
    const a = await t.rpc<Cost>(u.purchasing, 'po_ro_cost', ['po', id.po])
    expect([Number(a.freight), Number(a.import_tax), Number(a.ph_storage)]).toEqual([1000, 600, 50])
    expect(before.total_idr).not.toBeNull()
    expect(Number(a.total_idr) - Number(before.total_idr)).toBeCloseTo(1000 + 600 + 40 + 50 - Number(before.freight) - Number(before.import_tax) - Number(before.ph_storage) - Number((before as unknown as { duty: number }).duty), 2)
    // ditambah item RO: biaya dibagi, jumlah PO + RO tetap sama dengan isian
    await t.rpc(u.purchasing, 'exim_shipment_save', [id.eximImp, cost, [...po, ro[0]]])
    const p2 = await t.rpc<Cost>(u.purchasing, 'po_ro_cost', ['po', id.po]), r2 = await t.rpc<Cost>(u.purchasing, 'po_ro_cost', ['ro', id.ro])
    expect(Number(p2.freight) + Number(r2.freight)).toBeCloseTo(1000, 1)
    expect(Number(p2.import_tax) + Number(r2.import_tax)).toBeCloseTo(600, 1)
    // porsi per item di Dashboard Exim: Import (1690) + Export RO (1000) = jumlah isian
    const dash = await t.as<{ c: string }>(u.purchasing, 'select exim_cost_idr::text c from public.v_exim_items where doc_id in ($1, $2)', [id.po, id.ro])
    expect(dash.reduce((x, r) => x + Number(r.c), 0)).toBeCloseTo(2690, 1)
    // hapus isian Export: RO kembali tanpa data Export, tercatat di audit
    await fails(t.rpc(u.store, 'exim_shipment_delete', [id.eximExp]), /Akses ditolak|tidak berwenang/)
    await t.rpc(u.purchasing, 'exim_shipment_delete', [id.eximExp])
    expect((await t.as<{ e: string }>(u.purchasing, 'select exp_awb e from public.v_exim_items where doc_id = $1', [id.ro])).every((r) => r.e === '')).toBe(true)
    expect(Number((await t.rpc<Cost>(u.purchasing, 'po_ro_cost', ['ro', id.ro])).exp_freight)).toBe(0)
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [id.eximExp, { awb: 'x' }, ro]), /tidak ditemukan/)
  })
})
describe('Progres produksi dari RQ/SQ dan JO', () => {
  type Block = { jo: { id: string; jo_no: string; quotation_no: string | null }; us: { status: string } | null; mts: { id: string; stage: string; qty_issued: number }[]
    pick_lists: { kind: string }[]; pos: Record<string, unknown>[]; ros: Record<string, unknown>[]; pdrs: unknown[]; dos: { no: string }[] }
  it('dari JO: US Component, MT, Pick List, PO, RO, DO tanpa harga', async () => {
    const r = await t.rpc<{ jobs: Block[] }>(u.production, 'production_progress', ['jo', id.jo])
    const b = r.jobs[0]
    expect(b.jo.id).toBe(id.jo); expect(b.us?.status).toBe('Delivered')
    expect(b.mts.map((m) => m.id)).toContain(id.mt)
    expect(b.pick_lists.some((p) => p.kind === 'ISSUE')).toBe(true)
    expect(b.pos.map((p) => p.id)).toContain(id.po); expect(b.ros.map((x) => x.id)).toContain(id.ro)
    expect(b.dos.length).toBe(1)
    expect(JSON.stringify(r)).not.toMatch(/unit_price|amount/)
  })
  it('dari RQ: Sales melihat JO dan progres produksinya walau tidak punya akses PO', async () => {
    await fails(t.as(u.sales, 'select 1 from public.purchase_orders').then((x) => { if (!x.length) throw new Error('hidden') }), /hidden/)
    const r = await t.rpc<{ jobs: Block[]; direct: { mts: unknown[] } }>(u.sales, 'production_progress', ['quotation', id.rq])
    expect(r.jobs.map((b) => b.jo.id)).toContain(id.jo)
    expect(r.jobs.find((b) => b.jo.id === id.jo)!.pos.map((p) => p.id)).toContain(id.po)
    await fails(t.rpc(u.sales, 'production_progress', ['jo', id.jo]), /Akses ditolak/)
  })
  it('Monitoring Produksi: satu baris per JO dengan ringkasan MT/PO/RO', async () => {
    const all = await t.as<{ id: string; jo_no: string; mt_total: number; mt_closed: number; delivered: boolean; quotation_no: string | null }>(u.ppic_workshop, 'select * from public.production_monitor(null)')
    const me = all.find((x) => x.id === id.jo)!
    expect(me.mt_total).toBeGreaterThanOrEqual(1); expect(me.mt_closed).toBeGreaterThanOrEqual(1); expect(me.delivered).toBe(true); expect(me.quotation_no).toBeTruthy()
    expect(all.some((x) => /^JO\.[MNI]?\d{4}\//.test(x.jo_no) && x.quotation_no === null)).toBe(true)
    const open = await t.as<{ status: string }>(u.ppic_workshop, `select status from public.production_monitor('Open')`)
    expect(open.every((x) => x.status === 'Open')).toBe(true)
    await fails(t.as(u.sales, 'select * from public.production_monitor(null)'), /Akses ditolak/)
  })
})

describe('Skenario demo Pak Donny', () => {
  it('Store menambah customer baru dari RN US; tersimpan di Master Customer dan dipakai komponen', async () => {
    const nc = await t.rpc<string>(u.store, 'customer_quick_create', [{ name: 'PT. Customer Dari Store', contact: 'Ibu Rina', country: 'Indonesia' }])
    expect(await t.rpc<string>(u.store, 'customer_quick_create', [{ name: ' pt. customer dari store ' }])).toBe(nc)   // nama sama â†’ data lama
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: nc }, [{ part_number_id: id['2606672-4'], sn: 'CUST-ST-1', qty: 1 }]])
    expect(await t.one(u.store, 'select customer_id from public.receiving_notices where id = $1', [rn])).toEqual({ customer_id: nc })
    expect(await t.one(u.ppic_workshop, 'select customer_name from public.us_components where rn_id = $1', [rn])).toEqual({ customer_name: 'PT. Customer Dari Store' })
    const a = await t.one<{ n: number }>(u.maintenance_manager, `select count(*)::int as n from public.audit_log where doc_type = 'customer' and doc_id = $1`, [nc])
    expect(a.n).toBeGreaterThan(0)
  })
  it('MT berisi PN baru diketik â†’ PENDING; stock check menunggu Engineering; setelah didaftarkan baris tersambung ke Master PN', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP', jo_id: id.jo },
      [{ part_number_id: id['M83248/1-012'], qty: 1 }, { new_pn: { pn: 'BDP-NEW-1', description: 'BLADE DAMPER PAD', uom: 'ea' }, qty: 2 }]])
    const it2 = await t.one<{ pn: string; pn_status: string; part_number_id: string | null; pn_request_id: string }>(u.production, 'select pn, pn_status, part_number_id, pn_request_id from public.mt_items where mt_id = $1 and line_no = 2', [mt])
    expect(it2).toMatchObject({ pn: 'BDP-NEW-1', pn_status: 'Pending', part_number_id: null })
    expect((await t.one<{ status: string; source: string }>(u.engineering, 'select status, source from public.pn_requests where id = $1', [it2.pn_request_id]))).toEqual({ status: 'Open', source: 'mt' })
    await fails(t.rpc(u.store, 'mt_stock_check', [mt, []]), /menunggu verifikasi Engineering/)
    const [pn] = await t.as<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, category, uom) values ('BDP-NEW-1', 'BLADE DAMPER PAD (REV)', 'CONSUMABLE', 'EA') returning id`)
    await t.rpc(u.engineering, 'pn_request_resolve', [it2.pn_request_id, 'register', pn.id, 'OK'])
    expect(await t.one(u.production, 'select pn_status, part_number_id, description from public.mt_items where mt_id = $1 and line_no = 2', [mt])).toEqual({ pn_status: 'OK', part_number_id: pn.id, description: 'BLADE DAMPER PAD (REV)' })
    await t.rpc(u.store, 'mt_stock_check', [mt, []])
    // PN baru yang diketik tetapi sudah ada di Master langsung tersambung
    const mt2 = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP' }, [{ new_pn: { pn: 'bdp-new-1', description: 'x' }, qty: 1 }]])
    expect((await t.one<{ pn_status: string }>(u.production, 'select pn_status from public.mt_items where mt_id = $1', [mt2])).pn_status).toBe('OK')
  })
  it('PN baru ditolak Engineering: MT tidak dapat diproses', async () => {
    const mt = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP' }, [{ new_pn: { pn: 'TYPO-123', description: 'SALAH KETIK' }, qty: 1 }]])
    const r = await t.one<{ id: string }>(u.production, 'select pn_request_id id from public.mt_items where mt_id = $1', [mt])
    await t.rpc(u.engineering, 'pn_request_resolve', [r.id, 'reject', null, 'PN salah'])
    await fails(t.rpc(u.store, 'mt_stock_check', [mt, []]), /ditolak Engineering/)
  })
  it('Store menerbitkan MT dari SQ yang disetujui (pengadaan customer)', async () => {
    const sq = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Pengadaan' }, [{ part_number_id: id['LPS 2'], qty: 1, unit_price: 1 }]])
    await fails(t.rpc(u.store, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: sq }, [{ part_number_id: id['LPS 2'], qty: 1 }]]), /belum disetujui/)
    await approvePn(sq); await t.rpc(u.sales, 'quotation_transition', [sq, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [sq, 'Approved', '', '2099-01-01', 'PO-CUST'])
    const mt = await t.rpc<string>(u.store, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: sq }, [{ part_number_id: id['LPS 2'], qty: 1 }]])
    expect((await t.one<{ source: string; quotation_id: string }>(u.store, 'select source, quotation_id from public.material_tickets where id = $1', [mt]))).toEqual({ source: 'SQ', quotation_id: sq })
    // 0097: WO MT bawaan dari No. WO customer SQ; dapat diubah lewat Edit MT
    expect((await t.one<{ header_wo: string }>(u.store, 'select header_wo from public.material_tickets where id = $1', [mt])).header_wo).toBe('PO-CUST')
    await t.rpc(u.maintenance_manager, 'mt_update', [mt, { header_wo: ' WO/BSAR/11/01/26 ' }, [{ id: (await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [mt])).id, qty: 1 }]])
    expect((await t.one<{ header_wo: string }>(u.store, 'select header_wo from public.material_tickets where id = $1', [mt])).header_wo).toBe('WO/BSAR/11/01/26')
    await fails(t.rpc(u.store, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Inspection', source: 'RQ', unit_code: 'STR', quotation_id: sq }, [{ part_number_id: id['LPS 2'], qty: 1 }]]), /wajib merujuk/)
  })
  it('RO mencatat No. EO; penerimaan RO memakai seri RN/RO; Exim mencatat Freight Cost & Duty Tax', async () => {
    const ven = await t.rpc<string>(u.purchasing, 'vendor_quick_create', [{ name: 'Plating Vendor', address: 'Bekasi', contact: 'Pak Ari' }])
    const ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_id: ven, vendor_name: 'Plating Vendor', eo_no: ' EO-045/11/26 ', scope: 'Plating Hub' }, [{ mt_item_id: await roMtItem('LPS 2'), qty: 1, unit_price: 10 }]])
    expect(await t.one(u.purchasing, 'select vendor_id from public.repair_orders where id = $1', [ro])).toEqual({ vendor_id: ven })   // tertaut ke Master Vendor
    await t.as(u.maintenance_manager, 'update public.vendors set active = false where id = $1', [ven])
    await fails(t.rpc(u.purchasing, 'ro_create', [{ vendor_id: ven, vendor_name: 'Plating Vendor' }, [{ part_number_id: id['LPS 2'], qty: 1 }]]), /Deactive/)
    await t.as(u.maintenance_manager, 'update public.vendors set active = true where id = $1', [ven])
    expect((await t.one<{ eo_no: string }>(u.purchasing, 'select eo_no from public.repair_orders where id = $1', [ro])).eo_no).toBe('EO-045/11/26')
    const ri = await t.one<{ id: string }>(u.store, 'select id from public.ro_items where ro_id = $1', [ro])
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'RO', ro_id: ro }, [{ ro_item_id: ri.id, qty: 1 }]])
    expect((await t.one<{ no: string }>(u.store, 'select no from public.receiving_notices where id = $1', [rn])).no).toMatch(/^RN\.\d{4}\/\d\d\/\d\d\/RO$/)
    await fails(t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', freight_cost: -1 }, [{ doc: 'ro', id: ri.id }]]), /tidak boleh negatif/)
    await t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', awb: 'AWB-9', freight_cost: '1250000', duty_tax: 350000.5 }, [{ doc: 'ro', id: ri.id }]])
    const v = await t.one<{ freight_cost: string; duty_tax: string; eo_no: string }>(u.purchasing, 'select freight_cost::text, duty_tax::text, eo_no from public.v_exim_items where doc_id = $1', [ro])
    expect(v).toEqual({ freight_cost: '1250000.00', duty_tax: '350000.50', eo_no: 'EO-045/11/26' })
    // DO ke vendor merujuk RO: tujuan, Our Ref, dan item diambil dari RO
    await fails(t.rpc(u.store, 'do_create', [{ kind: 'Material', ro_id: ro, us_component_id: id.comp, deliver_to: 'X' }, []]), /salah satu referensi/)
    const d = await t.rpc<string>(u.store, 'do_create', [{ kind: 'Material', ro_id: ro }, []])
    const dh = await t.one<{ deliver_to: string; our_ref: string; ro_id: string }>(u.store, 'select deliver_to, our_ref, ro_id from public.delivery_orders where id = $1', [d])
    expect(dh.deliver_to.split('\n')[0]).toBe('Plating Vendor'); expect(dh.ro_id).toBe(ro)
    expect(dh.our_ref).toBe((await t.one<{ no: string }>(u.purchasing, 'select no from public.repair_orders where id = $1', [ro])).no)
    expect(await t.as(u.store, 'select pn, qty::text from public.do_items where do_id = $1', [d])).toEqual([{ pn: 'LPS 2', qty: '1.000' }])
  })
  it('MM dapat melanjutkan nomor JO dan RN/RO', async () => {
    const y = new Date().getFullYear()
    await t.rpc(u.maintenance_manager, 'admin_set_counter', [`JOW-INT:${y}`, 40])
    await t.rpc(u.maintenance_manager, 'admin_set_counter', [`RN-RO:${y}`, 5])
    const jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'INT', rn_id: await freshRn('NUM-1'), main_work: 'Internal' }])
    expect((await t.one<{ jo_no: string }>(u.ppic_workshop, 'select jo_no from public.job_orders where id = $1', [jo])).jo_no).toMatch(/^JO\.I0041\/\d\d\/\d\d\/\d\d$/)
    // 0087: urutan per jenis JO Workshop — jenis lain tidak ikut naik
    const mc = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'MC', jo_date: `${y}-11-13`, rn_id: await freshRn('NUM-2'), main_work: 'Militer' }])
    expect((await t.one<{ jo_no: string }>(u.ppic_workshop, 'select jo_no from public.job_orders where id = $1', [mc])).jo_no).toBe(`JO.M0002/13/11/${String(y).slice(2)}`)   // JO Militer pertama dibuat di tes JO tanpa RQ
    const cn = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CN', jo_date: `${y}-12-14`, rn_id: await freshRn('NUM-3'), main_work: 'No Cap' }])
    expect((await t.one<{ jo_no: string }>(u.ppic_workshop, 'select jo_no from public.job_orders where id = $1', [cn])).jo_no).toBe(`JO.N0001/14/12/${String(y).slice(2)}`)
    await fails(t.rpc(u.maintenance_manager, 'admin_set_counter', [`JOW-XX:${y}`, 1]), /Kunci counter tidak valid/)
    // ECD opsional, dapat diubah langsung, dan diisi tanggal selesai aktual saat JO ditutup
    await t.rpc(u.ppic_workshop, 'jo_set_ecd', [jo, '2026-12-15'])
    await fails(t.rpc(u.production, 'jo_set_ecd', [jo, '2026-12-16']), /Akses ditolak|tidak berwenang/)
    await t.rpc(u.ppic_workshop, 'jo_close', [jo, 'Selesai', '2026-12-20'])
    expect(await t.one(u.ppic_workshop, 'select status, ecd::text from public.job_orders where id = $1', [jo])).toEqual({ status: 'Closed', ecd: '2026-12-20' })
  })
})

describe('Maintenance Manager berakses penuh (admin)', () => {
  it('MM dapat menambah Master PN, posting saldo awal stok, dan menerbitkan dokumen divisi lain', async () => {
    const pn = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('MM-ADMIN-1', 'PN oleh MM', 'EA', 'CONSUMABLE') returning id`)
    const so = await t.rpc<string>(u.maintenance_manager, 'stock_opening_create', [{ reference: 'SO MM' }, [{ part_number_id: pn.id, qty: 5, status: 'Available' }]])
    expect(so).toBeTruthy()
    expect(Number((await t.one<{ q: string }>(u.maintenance_manager, 'select coalesce(sum(qty), 0)::text q from public.stock_lots where part_number_id = $1', [pn.id])).q)).toBe(5)
    const mt = await t.rpc<string>(u.maintenance_manager, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Support', source: 'FLOATING', unit_code: 'STR' }, [{ part_number_id: pn.id, qty: 1 }]])
    await t.rpc(u.maintenance_manager, 'mt_stock_check', [mt, []])
    const rn = await t.rpc<string>(u.maintenance_manager, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ part_number_id: pn.id, sn: 'MM-1', qty: 1 }]])
    expect(rn).toBeTruthy()
    await fails(t.rpc(u.production, 'stock_opening_create', [{ reference: 'x' }, [{ part_number_id: pn.id, qty: 1 }]]), /tidak berwenang/)   // divisi lain tetap dibatasi
  })
})

describe('Isian tambahan (ADD. ISIAN FIELD, tidak dicetak)', () => {
  it('RN: Location, Rack, Condition, Expired Date, Project Name per item oleh Store', async () => {
    await fails(t.rpc(u.ppic_workshop, 'rn_items_set_extra', [id.rnUs, []]), /tidak berwenang/)
    await t.rpc(u.store, 'rn_items_set_extra', [id.rnUs, [{ line_no: 1, location: 'Gudang A', location_rack: 'R-03', condition: 'U/S', expiry_date: '2027-01-31', project_name: 'Prop Sinar' }]])
    expect(await t.one(u.store, 'select location, location_rack, condition, expiry_date::text, project_name from public.rn_items where rn_id = $1 and line_no = 1', [id.rnUs]))
      .toEqual({ location: 'Gudang A', location_rack: 'R-03', condition: 'U/S', expiry_date: '2027-01-31', project_name: 'Prop Sinar' })
  })
  it('JO: A/C Reg, MSN, A/C Hours, Caplist, Manual, Shop, Scope, Mhrs, Progress oleh PPIC', async () => {
    await fails(t.rpc(u.ppic_workshop, 'jo_set_extra', [id.jo, { capability: 'X' }]), /tidak valid/)
    await fails(t.rpc(u.ppic_workshop, 'jo_set_extra', [id.jo, { mh_plan: -1 }]), /negatif/)
    await t.as(u.engineering, `update public.part_numbers set cap_civil = true where pn = '2606672-4'`)
    expect(await t.one(u.ppic_workshop, `select cap_civil, cap_military from public.part_numbers where pn = '2606672-4'`)).toEqual({ cap_civil: true, cap_military: false })
    await t.rpc(u.ppic_workshop, 'jo_set_extra', [id.jo, { capability: 'Cap Civil' }])
    await t.rpc(u.ppic_workshop, 'jo_set_extra', [id.jo, { ac_reg: 'PK-ABC', msn: '1234', ac_hours: '1500 FH', capability: 'Caplist', manual_ref: 'CMM 32-40', shop_name: 'Brake', scope: 'Overhaul', mh_plan: '12.5', mh_actual: 4, progress: 'Stripping' }])
    expect(await t.one(u.ppic_workshop, 'select ac_reg, capability, mh_plan::text, progress from public.job_orders where id = $1', [id.jo])).toEqual({ ac_reg: 'PK-ABC', capability: 'Caplist', mh_plan: '12.50', progress: 'Stripping' })
  })
  it('MT: referensi SQ; PO: SQ No., project, PIB/CN, PH & Storage; RO: RQ No.', async () => {
    await t.rpc(u.production, 'mt_set_extra', [id.mt, { sq_id: id.sq }]).catch((e: Error) => { if (!/berstatus/.test(e.message)) throw e })
    await fails(t.rpc(u.purchasing, 'po_ro_set_extra', ['po', id.po, { sq_id: id.rq }]), /SQ yang dirujuk/)
    await fails(t.rpc(u.purchasing, 'po_ro_set_extra', ['po', id.po, { sq_id: id.sq }]), /berstatus Draft\. Hanya RQ\/SQ yang sudah disetujui/)
    await approvePn(id.sq); await t.rpc(u.sales, 'quotation_transition', [id.sq, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [id.sq, 'Approved', '', '2099-01-01', 'WO-SQ-1'])
    await t.rpc(u.purchasing, 'po_ro_set_extra', ['po', id.po, { sq_id: id.sq, project_name: 'Prop Sinar', project_code: 'PRJ-01', pib_cn: 'PIB-77', ph_storage_cost: '250000' }])
    expect(await t.one(u.purchasing, 'select sq_id, project_code, pib_cn, ph_storage_cost::text from public.purchase_orders where id = $1', [id.po])).toEqual({ sq_id: id.sq, project_code: 'PRJ-01', pib_cn: 'PIB-77', ph_storage_cost: '250000.00' })
    await t.rpc(u.purchasing, 'po_ro_set_extra', ['ro', id.ro, { rq_id: id.rq, pib_cn: 'CN-1' }])
    expect(await t.one(u.purchasing, 'select rq_id, pib_cn from public.repair_orders where id = $1', [id.ro])).toEqual({ rq_id: id.rq, pib_cn: 'CN-1' })
    await fails(t.rpc(u.store, 'po_ro_set_extra', ['ro', id.ro, {}]), /tidak berwenang/)
  })
})

describe('RQ.459: WORK PACKAGE, judul kelompok, Remarks, catatan panjang', () => {
  it('RQ menyimpan WORK PACKAGE (kunci dikenal saja), judul kelompok, Remarks, dan catatan tanpa batas baris', async () => {
    const notes = Array.from({ length: 40 }, (_, i) => `${i + 1}. Catatan nomor ${i + 1} yang cukup panjang untuk diuji penyimpanannya.`)
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust, subject: 'PI 4Y+1Y', shop: 'Hangar', conditions: ['NOTE :', ...notes],
      work_package: { description: ' PI 4Y+1Y ', aircraft_model: 'BO-105', registration: 'HE-4113', serial_number: 'N.120/S718', aircraft_owner: 'TNI AL', foo: 'x', empty: '' } },
      [{ section: 'Inspection & Maintenance PI 4Y+1Y', pn: 'LABOR', description: 'Labor Cost', qty: 1, uom: 'Package', unit_price: 2603578000, note: 'Estimasi' }]])
    const r = await t.one<{ work_package: Record<string, string>; n: number }>(u.sales, 'select work_package, cardinality(conditions) n from public.quotations where id = $1', [q])
    expect(r.work_package).toEqual({ description: 'PI 4Y+1Y', aircraft_model: 'BO-105', registration: 'HE-4113', serial_number: 'N.120/S718', aircraft_owner: 'TNI AL' })
    expect(r.n).toBe(41)
    expect(await t.one(u.sales, 'select section, note from public.quotation_items where quotation_id = $1', [q])).toEqual({ section: 'Inspection & Maintenance PI 4Y+1Y', note: 'Estimasi' })
  })
  it('SQ tidak menyimpan WORK PACKAGE', async () => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Garmin', work_package: { registration: 'PK-X' } }, [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 1 }]])
    expect((await t.one<{ w: object }>(u.sales, 'select work_package w from public.quotations where id = $1', [q])).w).toEqual({})
  })
})

describe('Mata uang cetak & kurs per dokumen', () => {
  it('RQ/SQ: Sales mengatur saat Draft; kurs wajib bila berbeda; terkunci setelah Draft', async () => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Kurs' }, [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 16250000 }]])
    await fails(t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD' }]), /Kurs/)
    await fails(t.rpc(u.purchasing, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', fx_rate: 16250 }]), /tidak berwenang|Akses ditolak/)
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', print_fx_rate: 16250 }])
    expect(await t.one(u.sales, 'select print_currency, fx_rate, print_fx_rate::text from public.quotations where id = $1', [q])).toEqual({ print_currency: 'USD', fx_rate: null, print_fx_rate: '16250.00' })
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', fx_rate: 16300 }])   // klien lama: kurs di fx_rate → print_fx_rate
    expect((await t.one<{ r: string }>(u.sales, 'select print_fx_rate::text r from public.quotations where id = $1', [q])).r).toBe('16300.00')
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'IDR' }])   // sama dengan mata uang harga = tanpa konversi
    expect((await t.one<{ p: string | null }>(u.sales, 'select print_currency p from public.quotations where id = $1', [q])).p).toBeNull()
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await fails(t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', fx_rate: 16000 }]), /hanya dapat diubah saat Draft/)
  })
  it('RQ/SQ dicetak dalam mata uang lain: mengganti mata uang harga saat Edit tidak ditolak constraint (0080)', async () => {
    const H = { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Ganti kurs' }
    const items = [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 100 }]
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, H, items])
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', print_fx_rate: 16250 }])   // harga IDR, cetak USD
    await t.rpc(u.sales, 'quotation_save', [q, { ...H, currency: 'EUR' }, items])   // sebelumnya: "Isian belum sesuai aturan" (quotations_print_rate_chk)
    expect(await t.one(u.sales, 'select currency, print_currency, fx_rate from public.quotations where id = $1', [q])).toEqual({ currency: 'EUR', print_currency: null, fx_rate: null })
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', fx_rate: 17600, print_fx_rate: 16250 }])   // form langsung menyimpan ulang cetak + kurs
    expect(await t.one(u.sales, 'select print_currency, fx_rate::text, print_fx_rate::text from public.quotations where id = $1', [q])).toEqual({ print_currency: 'USD', fx_rate: '17600.00', print_fx_rate: '16250.00' })
    // harga USD dicetak IDR → ganti ke GBP: sama
    await t.rpc(u.sales, 'quotation_save', [q, { ...H, currency: 'USD' }, items])
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'IDR', fx_rate: 16000 }])
    await t.rpc(u.sales, 'quotation_save', [q, { ...H, currency: 'GBP' }, items])
    expect(await t.one(u.sales, 'select currency, print_currency, fx_rate from public.quotations where id = $1', [q])).toEqual({ currency: 'GBP', print_currency: null, fx_rate: null })
  })
  it('PO/RO: Purchasing; mata uang harga RO terkunci setelah ada penerimaan; tercatat di audit', async () => {
    await t.rpc(u.purchasing, 'doc_set_currency', ['po', id.po, { print_currency: 'IDR', fx_rate: 16000 }])   // PO dalam USD dicetak IDR
    expect((await t.one<{ p: string }>(u.purchasing, 'select print_currency p from public.purchase_orders where id = $1', [id.po])).p).toBe('IDR')
    await fails(t.rpc(u.purchasing, 'doc_set_currency', ['po', id.po, { print_currency: 'EUR' }]), /Rp per 1 EUR/)   // USD → EUR: kurs Rp/EUR wajib
    await fails(t.rpc(u.purchasing, 'doc_set_currency', ['po', id.po, { print_currency: 'JPY', print_fx_rate: 100 }]), /Mata uang cetak harus/)
    await t.rpc(u.purchasing, 'doc_set_currency', ['po', id.po, { print_currency: 'EUR', print_fx_rate: 17600 }])   // kurs USD tetap dari isian sebelumnya
    expect(await t.one(u.purchasing, 'select print_currency, fx_rate::text, print_fx_rate::text from public.purchase_orders where id = $1', [id.po])).toEqual({ print_currency: 'EUR', fx_rate: '16000.00', print_fx_rate: '17600.00' })
    await t.rpc(u.purchasing, 'doc_set_currency', ['po', id.po, { print_currency: 'IDR', fx_rate: 16000 }])
    await fails(t.rpc(u.purchasing, 'doc_set_currency', ['ro', id.ro, { currency: 'USD' }]), /sudah ada penerimaan/)
    await t.rpc(u.purchasing, 'doc_set_currency', ['ro', id.ro, { print_currency: 'USD', print_fx_rate: 15800.5 }])
    const r = await t.one(u.purchasing, 'select currency, print_currency, print_fx_rate::text from public.repair_orders where id = $1', [id.ro])
    expect(r).toEqual({ currency: 'IDR', print_currency: 'USD', print_fx_rate: '15800.50' })
    const a = await t.one<{ action: string }>(u.maintenance_manager, `select action from public.audit_log where doc_type = 'ro' and doc_id = $1 order by id desc limit 1`, [id.ro])
    expect(a.action).toBe('Update Currency')
    await fails(t.rpc(u.store, 'doc_set_currency', ['ro', id.ro, { print_currency: 'IDR' }]), /tidak berwenang|Akses ditolak/)
  })
  it('Pilihan mata uang harga: USD, EUR, GBP, IDR, SGD, AUD (0075)', async () => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'GBP', currency: 'GBP' }, [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 10 }]])
    expect((await t.one<{ c: string }>(u.sales, 'select currency c from public.quotations where id = $1', [q])).c).toBe('GBP')
    await fails(t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', print_fx_rate: 16000 }]), /Rp per 1 GBP/)   // 0076: GBP → USD butuh kurs GBP & USD
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: 'USD', fx_rate: 20500, print_fx_rate: 16000 }])
    expect(await t.one(u.sales, 'select print_currency, fx_rate::text, print_fx_rate::text from public.quotations where id = $1', [q])).toEqual({ print_currency: 'USD', fx_rate: '20500.00', print_fx_rate: '16000.00' })
    await t.rpc(u.sales, 'doc_set_currency', ['quotation', q, { print_currency: null, fx_rate: 20600 }])   // tanpa konversi: kurs harga tetap disimpan (harga jual dari harga modal)
    expect(await t.one(u.sales, 'select print_currency, fx_rate::text, print_fx_rate from public.quotations where id = $1', [q])).toEqual({ print_currency: null, fx_rate: '20600.00', print_fx_rate: null })
    await fails(t.rpc(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'JPY', currency: 'JPY' }, [{ part_number_id: id['2606672-4'], qty: 1, unit_price: 10 }]]), /currency_list_chk|check/)
    const po = (await t.one<{ id: string }>(u.purchasing, `select o.id from public.purchase_orders o where o.status <> 'Cancelled'
      and not exists (select 1 from public.rn_items r join public.po_items i on i.id = r.po_item_id where i.po_id = o.id) order by o.no limit 1`)).id
    await t.rpc(u.purchasing, 'po_update', [po, { header: { currency: 'AUD' }, currency: { print_currency: 'SGD', fx_rate: 10500, print_fx_rate: 12000 } }, null])
    expect(await t.one(u.purchasing, 'select currency, print_currency, fx_rate::text from public.purchase_orders where id = $1', [po])).toEqual({ currency: 'AUD', print_currency: 'SGD', fx_rate: '10500.00' })
    expect((await t.sql<{ c: { rate: number; rate_source: string } }>(`select public._doc_cost('po', $1) c`, [po]))[0].c).toMatchObject({ rate: 10500, rate_source: 'print' })   // harga modal: kurs dokumen untuk semua mata uang
    await t.rpc(u.purchasing, 'po_update', [po, { header: { currency: 'GBP' } }, null])
    expect(await t.one(u.purchasing, 'select currency, print_currency, fx_rate from public.purchase_orders where id = $1', [po])).toEqual({ currency: 'GBP', print_currency: null, fx_rate: null })   // kurs AUD tidak terbawa ke GBP
    await fails(t.rpc(u.purchasing, 'po_update', [po, { header: { currency: 'JPY' } }, null]), /USD, EUR, GBP, IDR, SGD, atau AUD/)
    await fails(t.rpc(u.purchasing, 'doc_set_currency', ['ro', id.ro, { currency: 'JPY' }]), /USD, EUR, GBP, IDR, SGD, atau AUD/)
  })
})

describe('Lampiran & Storage', () => {
  it('unggah lampiran hanya oleh role yang berwenang dan path harus sesuai dokumen', async () => {
    const path = `rn/${id.rn1}/a-invoice.pdf`
    await fails(t.as(u.sales, `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ('rn', $1, $2, 'invoice.pdf', 10)`, [id.rn1, path]), /row-level security/)
    await t.as(u.store, `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ('rn', $1, $2, 'invoice.pdf', 10)`, [id.rn1, path])
    await fails(t.as(u.store, `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ('rn', $1, 'po/x/y.pdf', 'y.pdf', 10)`, [id.rn1]), /check constraint/)
    await fails(t.as(u.store, `insert into public.attachments (doc_type, doc_id, storage_path, file_name, size_bytes) values ('rn', $1, $2, 'big.pdf', 20000000)`, [id.rn1, `rn/${id.rn1}/big.pdf`]), /check constraint/)
    expect(await t.as(u.sales, 'select * from public.attachments')).toEqual([])
    expect((await t.as(u.purchasing, 'select * from public.attachments')).length).toBe(1)
  })
  it('policy storage.objects mengikuti matriks dokumen', async () => {
    await fails(t.as(u.sales, `insert into storage.objects (bucket_id, name) values ('documents', 'rn/x/file.pdf')`), /row-level security/)
    await t.as(u.store, `insert into storage.objects (bucket_id, name) values ('documents', 'rn/x/file.pdf')`)
    expect(await t.as(u.sales, `select name from storage.objects`)).toEqual([])
    expect((await t.as(u.purchasing, `select name from storage.objects`)).length).toBe(1)
  })
})

describe('Penomoran & audit', () => {
  it('Maintenance Manager dapat melanjutkan nomor dari sistem lama tetapi tidak mundur', async () => {
    const y = new Date().getFullYear()
    await t.rpc(u.maintenance_manager, 'admin_set_counter', [`RO:${y}`, 410])
    await fails(t.rpc(u.maintenance_manager, 'admin_set_counter', [`RO:${y}`, 5]), /mundur/)
    const p = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'V' }, [{ mt_item_id: await roMtItem('LPS 2'), qty: 1 }]])
    expect((await t.one<{ no: string }>(u.purchasing, 'select no from public.repair_orders where id = $1', [p])).no).toMatch(/^RO\.0411\//)
    await fails(t.rpc(u.purchasing, 'po_create', [{ vendor_name: 'V' }, [{ part_number_id: id['LPS 2'], qty: 1 }]]), /wajib berasal dari Material Ticket/)
  })
  it('setiap aksi transaksi tercatat dengan user dan role', async () => {
    const a = await t.as<{ user_role: string; action: string }>(u.maintenance_manager, `select user_role, action from public.audit_log where doc_type = 'mt' and doc_id = $1 order by id`, [id.mt])
    expect(a.map((x) => `${x.user_role}:${x.action}`)).toEqual(['production:Create', 'store:Stock Check', 'maintenance_manager:Approve', 'production:Auto Close'])   // ditutup otomatis oleh Pick List terakhir (diterbitkan Production)
  })
  it('kode PN yang sudah dipakai dokumen tidak dapat diganti; atribut lain boleh, dokumen tetap snapshot', async () => {
    await fails(t.as(u.engineering, `update public.part_numbers set pn = 'NEW' where id = $1`, [id['M83248/1-012']]), /sudah dipakai dokumen/)
    await t.as(u.engineering, `update public.part_numbers set description = 'O-RING (REV)' where id = $1`, [id['M83248/1-012']])
    const d = await t.one<{ description: string }>(u.store, 'select description from public.mt_items where id = $1', [id.mi1])
    expect(d.description).toBe('O-RING')
  })
})

describe('RQ/SQ: narasi, WO Customer, dan biaya per proyek (Finance)', () => {
  it('narasi tersimpan; WO Customer dapat dikoreksi Sales setelah Approved; PO dari MT SQ tertaut otomatis ke SQ', async () => {
    const sq = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Proyek X', intro: '\n  Dear Sir,\nWe are pleased to offer:  \n\n' },
      [{ part_number_id: id['LPS 2'], qty: 3, unit_price: 500 }]])
    expect((await t.one<{ intro: string }>(u.sales, 'select intro from public.quotations where id = $1', [sq])).intro).toBe('  Dear Sir,\nWe are pleased to offer:')
    await fails(t.rpc(u.sales, 'quotation_set_customer_wo', [sq, 'WO-1', '2099-01-01']), /sudah disetujui customer/)
    await approvePn(sq); await t.rpc(u.sales, 'quotation_transition', [sq, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [sq, 'Approved', '', '2099-01-01', ' WO-77 '])
    await fails(t.rpc(u.purchasing, 'quotation_set_customer_wo', [sq, 'WO-77A', '2099-02-01']), /tidak berwenang|Akses ditolak/)
    await fails(t.rpc(u.sales, 'quotation_set_customer_wo', [sq, '', '2099-02-01']), /wajib diisi/)
    await t.rpc(u.sales, 'quotation_set_customer_wo', [sq, 'WO-77A', '2099-02-01'])
    expect(await t.one(u.sales, 'select customer_approval_ref, customer_approval_date::text from public.quotations where id = $1', [sq])).toEqual({ customer_approval_ref: 'WO-77A', customer_approval_date: '2099-02-01' })
    // MT dari SQ â†’ PO: tertaut otomatis lewat MT
    const mt = await t.rpc<string>(u.store, 'mt_create', [{ requirement: 'Sales', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: sq }, [{ part_number_id: id['LPS 2'], qty: 3 }]])
    const mi = await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [mt])
    await t.rpc(u.store, 'mt_stock_check', [mt, [{ item_id: mi.id, qty_available: 0 }]])
    await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Vendor Proyek', currency: 'USD' }, [{ mt_item_id: mi.id, qty: 3, unit_price: 120.5 }]])
    const lines = await t.as<{ doc: string; doc_id: string; amount: string; via: string }>(u.maintenance_manager, 'select doc, doc_id, amount::text, via from public.project_cost_lines($1)', [sq])
    expect(lines).toEqual([{ doc: 'po', doc_id: po, amount: '361.50', via: expect.stringMatching(/^MT /) }])
    const rep = await t.one<{ wo_ref: string; sell_subtotal: string; po_count: number; cost: Record<string, number> }>(u.maintenance_manager, 'select wo_ref, sell_subtotal::text, po_count, cost from public.project_cost_report($1)', ['WO-77A'])
    expect(rep).toEqual({ wo_ref: 'WO-77A', sell_subtotal: '1500.00', po_count: 1, cost: { USD: 361.5 } })
    // RO yang diisi RQ No. ikut terhitung pada RQ tersebut
    expect((await t.as(u.maintenance_manager, `select 1 from public.project_cost_lines($1) where doc = 'ro'`, [id.rq])).length).toBeGreaterThan(0)
    // halaman bawaan hanya Maintenance Manager; dapat dibuka per divisi
    await fails(t.as(u.purchasing, 'select * from public.project_cost_report()'), /Akses ditolak/)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['purchasing', 'project_cost', true])
    expect((await t.as(u.purchasing, 'select * from public.project_cost_report($1)', ['WO-77A'])).length).toBe(1)
    await t.rpc(u.maintenance_manager, 'role_access_set', ['purchasing', 'project_cost', false])
    // SQ No. di header PO tidak menarik baris yang berasal dari MT proyek lain
    const sq2 = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Proyek Y' }, [{ part_number_id: id['LPS 2'], qty: 1, unit_price: 10 }]])
    await approvePn(sq2); await t.rpc(u.sales, 'quotation_transition', [sq2, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [sq2, 'Approved', '', '2099-01-01', 'WO-Y'])
    await t.rpc(u.purchasing, 'po_ro_set_extra', ['po', po, { sq_id: sq2 }])
    expect(await t.as(u.maintenance_manager, 'select doc_id from public.project_cost_lines($1)', [sq])).toEqual([{ doc_id: po }])
    expect(await t.as(u.maintenance_manager, 'select doc_id from public.project_cost_lines($1)', [sq2])).toEqual([])
    // dokumen lanjutan di detail quotation = tautan yang sama dengan laporan (PO lewat MT), MT referensi langsung tidak diulang
    expect(await t.as(u.sales, 'select doc, id from public.quotation_linked_docs($1)', [sq])).toEqual([{ doc: 'po', id: po }])
    // pemilih SQ hanya menampilkan yang Approved bila diminta
    const refs = await t.as<{ status: string }>(u.purchasing, `select status from public.quotation_refs('SQ', '', null, true)`)
    expect(refs.length).toBeGreaterThan(0)
    expect(refs.every((r) => r.status === 'Approved')).toBe(true)
  })
  it('nomor otomatis mengikuti Tanggal quotation dan melewati nomor yang sudah dipakai', async () => {
    const no = async (qid: string) => (await t.one<{ no: string }>(u.sales, 'select no from public.quotations where id = $1', [qid])).no
    const mk = (extra: Record<string, unknown>) => t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: id.cust, quote_date: '2025-03-10', ...extra }, [{ pn: 'X-1', description: 'Uji', qty: 1, unit_price: 1 }]])
    expect(await no(await mk({}))).toBe('RQ.0001/03/25')
    expect(await no(await mk({ no: 'RQ.0002/03/25' }))).toBe('RQ.0002/03/25')
    expect(await no(await mk({}))).toBe('RQ.0003/03/25')
  })
})

describe('Delivery Order mengurangi stok', () => {
  it('DO wajib merujuk RQ, SQ, atau Repair Order (0078): DO tanpa referensi ditolak dan stok tidak berubah', async () => {
    const pn = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('DO-STOCK-1', 'Barang kirim', 'EA', 'CONSUMABLE') returning id`)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO DO' }, [{ part_number_id: pn.id, qty: 3 }]])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X' }, [{ part_number_id: pn.id, qty: 1 }]]), /Pilih referensi DO: RQ, SQ, atau Repair Order/)
    expect(Number(await t.rpc(u.store, 'stock_available', [pn.id]))).toBe(3)
  })
  it('kondisi lot (New, OH, AR, U/S) hanya status barang: semua dihitung stok dan dapat dikeluarkan (Pak Donny, item 8)', async () => {
    const pn = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('US-LOT-1', 'Komponen', 'EA', 'CONSUMABLE') returning id`)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO US' }, [{ part_number_id: pn.id, qty: 2, condition: 'U/S' }, { part_number_id: pn.id, qty: 1, condition: 'as removed' }, { part_number_id: pn.id, qty: 1, condition: 'OH' }]])
    expect(Number(await t.rpc(u.store, 'stock_available', [pn.id]))).toBe(4)
    expect(await t.one(u.store, 'select qty_available::int a from public.v_stock_summary where part_number_id = $1', [pn.id])).toEqual({ a: 4 })
    const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: pn.id, qty: 2 }]])
    await t.rpc(u.store, 'mt_stock_check', [m, []])
    const mi = await t.one<{ id: string; qty_available: string }>(u.store, 'select id, qty_available from public.mt_items where mt_id = $1', [m])
    expect(Number(mi.qty_available)).toBe(2)   // lot U/S & AR ikut dihitung (dibatasi qty request)
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', 'OK'])
    await t.rpc(u.store, 'pl_issue', [m, { name: 'Budi' }, [{ mt_item_id: mi.id, qty: 2 }]])
    expect(Number(await t.rpc(u.store, 'stock_available', [pn.id]))).toBe(2)
  })
  it('barang AVTEK diservis ke vendor: Saldo Awal â†’ DO ke vendor (stok âˆ’) â†’ RN RO Accepted (stok +) â†’ MT RO Closed (Pak Donny, item 5 & 7)', async () => {
    const pn = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('TOOL-CAL-1', 'Torque wrench', 'EA', 'TOOLS') returning id`)
    id['TOOL-CAL-1'] = pn.id
    const avail = async () => Number(await t.rpc(u.store, 'stock_available', [pn.id]))
    const mi = await roMtItem('TOOL-CAL-1', 1)
    const mtId = (await t.one<{ mt_id: string }>(u.store, 'select mt_id from public.mt_items where id = $1', [mi])).mt_id
    const ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'Lab Kalibrasi' }, [{ mt_item_id: mi, sn: 'TW-7', qty: 1, unit_price: 500 }]])
    // barang belum tercatat di stok â†’ DO ke vendor ditolak, arahkan ke Saldo Awal
    await fails(t.rpc(u.store, 'do_create', [{ ro_id: ro }, []]), /Stok TOOL-CAL-1 \(Each\) tidak cukup untuk DO ke vendor.*Saldo Awal/)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'MT TOOL-CAL-1' }, [{ part_number_id: pn.id, qty: 1, sn: 'TW-7' }]])
    expect(await avail()).toBe(1)
    const d = await t.rpc<string>(u.store, 'do_create', [{ ro_id: ro }, []])
    expect(await avail()).toBe(0)
    expect(await t.one(u.store, `select movement::text, qty::int, note from public.stock_ledger where doc_type = 'do' and doc_id = $1`, [d])).toMatchObject({ movement: 'DELIVERY', qty: -1, note: expect.stringMatching(/Dikirim ke vendor/) })
    const stage = async () => (await t.one<{ stage: string }>(u.store, 'select stage::text from public.material_tickets where id = $1', [mtId])).stage
    expect(await stage()).toBe('Approved')
    // RN RO dengan hasil inspeksi langsung: kembali ke stok (kondisi dari RN), MT RO Closed
    const ri = await t.one<{ id: string }>(u.store, 'select id from public.ro_items where ro_id = $1', [ro])
    await fails(t.rpc(u.store, 'rn_create_inspected', [{ source: 'RO', ro_id: ro }, [{ ro_item_id: ri.id, qty: 1 }]]), /Baris 1: pilih hasil inspeksi/)
    const rn = await t.rpc<string>(u.store, 'rn_create_inspected', [{ source: 'RO', ro_id: ro }, [{ ro_item_id: ri.id, qty: 1, decision: 'Accepted', condition: 'oh', location: 'TOOL ROOM' }]])
    expect(await avail()).toBe(1)
    expect(await t.one(u.store, `select condition, sn, store_location from public.stock_lots where rn_item_id = (select id from public.rn_items where rn_id = $1)`, [rn])).toEqual({ condition: 'OH', sn: 'TW-7', store_location: 'TOOL ROOM' })
    expect(await stage()).toBe('Closed')
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
    // 0094: Pick List lanjutan RN RO — mengeluarkan lot dari RN itu sehingga stok sementara kembali 0
    const rnItem = (await t.one<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn])).id
    expect(await t.as(u.store, 'select rn_item_id, qty_in_stock::int q from public.rn_temp_stock($1)', [rn])).toEqual([{ rn_item_id: rnItem, q: 1 }])
    await fails(t.rpc(u.production, 'pl_issue_rn', [rn, { name: 'Budi' }, [{ rn_item_id: rnItem, qty: 1 }]]), /Akses ditolak|tidak berwenang/)
    await fails(t.rpc(u.store, 'pl_issue_rn', [rn, { name: '' }, [{ rn_item_id: rnItem, qty: 1 }]]), /NAME/)
    await fails(t.rpc(u.store, 'pl_issue_rn', [rn, { name: 'Budi' }, [{ rn_item_id: rnItem, qty: 2 }]]), /melebihi sisa stok/)
    const pl = await t.rpc<string>(u.store, 'pl_issue_rn', [rn, { name: 'Budi', categories: ['TOOLS'] }, [{ rn_item_id: rnItem, qty: 1 }]])
    expect(await avail()).toBe(0)
    expect(await t.one(u.store, 'select kind, rn_id, mt_id, status from public.pick_lists where id = $1', [pl])).toEqual({ kind: 'ISSUE', rn_id: rn, mt_id: null, status: 'Issued' })
    expect(await t.as(u.store, 'select * from public.rn_temp_stock($1)', [rn])).toEqual([])
    await fails(t.rpc(u.store, 'pl_issue_rn', [rn, { name: 'Budi' }, [{ rn_item_id: rnItem, qty: 1 }]]), /melebihi sisa stok/)
    const pli = (await t.one<{ id: string }>(u.store, 'select id from public.pick_list_items where pick_list_id = $1', [pl])).id
    await fails(t.rpc(u.production, 'pl_return_create', [pl, { name: 'Budi' }, [{ ref_item_id: pli, qty: 1 }]]), /tidak dapat dibuatkan Material Return/)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })
  it('RN dibuat sekaligus dengan hasil inspeksi Accept / Hold / Reject (Pak Donny, item 13)', async () => {
    const po = await t.one<{ id: string; po_id: string; qty: string }>(u.store, `select i.id, i.po_id, (i.qty - i.qty_received)::text qty from public.po_items i join public.purchase_orders o on o.id = i.po_id
      where o.status in ('Issued', 'Partially Received') and i.qty - i.qty_received >= 2 and not exists (select 1 from public.rn_items r where r.po_item_id = i.id and r.inspection_status in ('Pending', 'Hold'))
      order by o.no, i.line_no limit 1`)   // sisa ≥ 2: satu untuk RN Hold, satu untuk percobaan gagal (urutan pasti)
    expect(po).toBeTruthy()
    await fails(t.rpc(u.store, 'rn_create_inspected', [{ source: 'PO', po_id: po.po_id }, [{ po_item_id: po.id, qty: 1, decision: 'Hold' }]]), /Baris 1: catatan wajib untuk Hold/)
    await fails(t.rpc(u.production, 'rn_create_inspected', [{ source: 'PO', po_id: po.po_id }, [{ po_item_id: po.id, qty: 1, decision: 'Accepted' }]]), /tidak berwenang/)
    const rn = await t.rpc<string>(u.store, 'rn_create_inspected', [{ source: 'PO', po_id: po.po_id }, [{ po_item_id: po.id, qty: 1, decision: 'Hold', inspection_note: 'Tanpa 8130-3', location_rack: 'Q-1' }]])
    expect(await t.one(u.store, 'select status from public.receiving_notices where id = $1', [rn])).toEqual({ status: 'Hold' })
    expect(await t.one(u.store, `select l.status::text, l.rack from public.stock_lots l join public.rn_items i on i.id = l.rn_item_id where i.rn_id = $1`, [rn])).toEqual({ status: 'Hold', rack: 'Q-1' })
    // gagal di tengah (Accepted untuk barang kedaluwarsa) = RN tidak tersimpan sama sekali
    const before = (await t.one<{ n: number }>(u.store, 'select count(*)::int n from public.receiving_notices')).n
    await fails(t.rpc(u.store, 'rn_create_inspected', [{ source: 'PO', po_id: po.po_id }, [{ po_item_id: po.id, qty: 1, decision: 'Accepted', expiry_date: '2000-01-01' }]]), /kedaluwarsa/)
    expect((await t.one<{ n: number }>(u.store, 'select count(*)::int n from public.receiving_notices')).n).toBe(before)
  })
  it('komponen customer kembali dari vendor tetapi Rejected: kembali WIP; dikirim ulang dengan RO yang sama: At Vendor', async () => {
    const rnUs = await t.rpc<string>(u.store, 'rn_create', [{ source: 'US', customer_id: id.cust }, [{ part_number_id: id['2606672-4'], sn: 'REJ-1', qty: 1 }]])
    await acceptRn(rnUs)
    const comp = (await t.one<{ id: string }>(u.store, 'select id from public.us_components where rn_id = $1', [rnUs])).id
    const jo = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CS', ecd: '2026-12-31', us_component_id: comp, main_work: 'Repair' }])
    const mi = await roMtItem('2606672-4', 1, jo)
    const ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'Vendor Rej' }, [{ mt_item_id: mi, sn: 'REJ-1', qty: 1, unit_price: 1 }]])
    const status = async () => (await t.one<{ status: string; stage_note: string }>(u.store, 'select status, stage_note from public.us_components where id = $1', [comp]))
    expect((await status()).status).toBe('At Vendor')
    const ri = await t.one<{ id: string }>(u.store, 'select id from public.ro_items where ro_id = $1', [ro])
    const rn = await t.rpc<string>(u.store, 'rn_create', [{ source: 'RO', ro_id: ro }, [{ ro_item_id: ri.id, qty: 1 }]])
    const it = await t.one<{ id: string }>(u.store, 'select id from public.rn_items where rn_id = $1', [rn])
    await t.rpc(u.store, 'rn_inspect', [it.id, 'Rejected', 'Masih bocor', '', ''])
    expect(await status()).toMatchObject({ status: 'WIP', stage_note: expect.stringMatching(/Ditolak saat diterima kembali dari vendor .*Masih bocor/) })
    await t.rpc(u.store, 'do_create', [{ ro_id: ro }, []])
    expect((await status()).status).toBe('At Vendor')
  })
})

describe('Master Customer & Vendor: nama perusahaan tidak boleh dobel', () => {
  it('beda huruf besar/kecil, tanda baca, atau spasi dianggap sama; spasi ganda dirapikan', async () => {
    for (const tb of ['customers', 'vendors']) {
      const a = await t.one<{ id: string; name: string }>(u.maintenance_manager, `insert into public.${tb} (name) values ('PT.  DUP   TEST') returning id, name`)
      expect(a.name).toBe('PT. DUP TEST')
      await fails(t.as(u.maintenance_manager, `insert into public.${tb} (name) values ('pt dup test')`), /sudah terdaftar sebagai PT\. DUP TEST/)
      await fails(t.as(u.maintenance_manager, `insert into public.${tb} (name) values ('PT.DUP-TEST')`), /sudah terdaftar/)
      const b = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.${tb} (name) values ('PT. DUP TEST 2') returning id`)
      await fails(t.as(u.maintenance_manager, `update public.${tb} set name = 'PT DUP TEST' where id = $1`, [b.id]), /sudah terdaftar/)
      await t.as(u.maintenance_manager, `update public.${tb} set name = 'PT DUP TEST', address = 'Jl. X' where id = $1`, [a.id])   // nama sendiri boleh dirapikan
    }
  })
})

describe('Master Customer & Vendor: Kota dan Provinsi/State (template Excel master)', () => {
  it('kota & provinsi dirapikan, tersimpan di vendor, dan ikut snapshot customer RQ/SQ', async () => {
    const c = await t.one<{ id: string; city: string; province: string }>(u.maintenance_manager,
      `insert into public.customers (name, address, country, city, province) values ('PT. GUNUNG SELATAN', 'JL. R. E. Martadinata No. 216', 'INDONESIA', ' NABIRE ', ' PAPUA') returning id, city, province`)
    expect(c).toMatchObject({ city: 'NABIRE', province: 'PAPUA' })
    const v = await t.one(u.maintenance_manager, `insert into public.vendors (name, city, province) values ('AVIONIC INDUSTRIES INC', ' West Melbourne', 'Florida ') returning city, province`)
    expect(v).toEqual({ city: 'West Melbourne', province: 'Florida' })
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'RQ', customer_id: c.id }, [{ pn: 'A-1464', description: 'LINK PIN UNIT', qty: 1, unit_price: 1 }]])
    const snap = async () => (await t.one<{ s: { city: string; province: string; name: string } }>(u.sales, 'select customer_snapshot s from public.quotations where id = $1', [q])).s
    expect(await snap()).toMatchObject({ name: 'PT. GUNUNG SELATAN', city: 'NABIRE', province: 'PAPUA' })
    // perubahan master sesudahnya tidak mengubah snapshot sampai quotation disimpan ulang
    await t.as(u.maintenance_manager, `update public.customers set city = 'BIAK' where id = $1`, [c.id])
    expect((await snap()).city).toBe('NABIRE')
  })
})

describe('RQ/SQ: revisi R1/R2, narasi penutup, batal & selesai, DO ke RQ/SQ (Pak Donny, item 14, 15, 20)', () => {
  const mk = () => t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Revisi', closing: 'Terima kasih.\n\n' },
    [{ pn: 'REV-1', description: 'Item awal', qty: 1, unit_price: 100 }]])
  const get = async (q: string) => t.one<{ status: string; rev: number; closing: string; closed_note: string; closed_at: string | null }>(u.sales, 'select status::text, rev, closing, closed_note, closed_at from public.quotations where id = $1', [q])
  it('revisi memakai nomor yang sama dengan R1, R2; isi sebelum revisi tetap tersimpan', async () => {
    const q = await mk()
    expect(await get(q)).toMatchObject({ rev: 0, closing: 'Terima kasih.' })
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await fails(t.rpc(u.sales, 'quotation_transition', [q, 'Draft', '', null, '']), /wajib diisi/)
    await t.rpc(u.sales, 'quotation_transition', [q, 'Draft', 'Harga berubah', null, ''])
    expect(await get(q)).toMatchObject({ status: 'Draft', rev: 1 })
    const no = (await t.one<{ no: string }>(u.sales, 'select no from public.quotations where id = $1', [q])).no
    await t.rpc(u.sales, 'quotation_save', [q, { ...QH, customer_id: id.cust, subject: 'Revisi', no }, [{ pn: 'REV-1', description: 'Item awal', qty: 1, unit_price: 90 }]])
    // ditolak customer â†’ revisi lagi (R2)
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Rejected', 'Masih mahal', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Draft', 'Nego', null, ''])
    expect(await get(q)).toMatchObject({ status: 'Draft', rev: 2 })
    const revs = await t.as<{ rev: number; no: string; price: string; note: string }>(u.sales,
      `select rev, header ->> 'no' as no, items -> 0 ->> 'unit_price' as price, note from public.quotation_revisions where quotation_id = $1 order by rev`, [q])
    expect(revs).toEqual([{ rev: 0, no, price: '100.00', note: 'Harga berubah' }, { rev: 1, no, price: '90.00', note: 'Nego' }])
    expect((await t.one<{ action: string; related: string }>(u.sales, `select action, related from public.audit_log where doc_type = 'quotation' and doc_id = $1 order by id desc limit 1`, [q])).related).toBe(`${no} R2`)
    // arsip hanya dapat dibaca divisi yang punya akses quotation
    expect(await t.as(u.store, 'select * from public.quotation_revisions where quotation_id = $1', [q])).toEqual([])
  })
  it('Approved dapat dibatalkan (customer batal) atau ditandai Selesai; Selesai dapat dibuka lagi', async () => {
    const q = await mk()
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Approved', '', '2099-01-01', 'WO-SEL'])
    await fails(t.rpc(u.sales, 'quotation_close', [q, '']), /Catatan wajib/)
    await t.rpc(u.sales, 'quotation_close', [q, 'Jasa selesai'])
    expect(await get(q)).toMatchObject({ status: 'Approved', closed_note: 'Jasa selesai' })
    await fails(t.rpc(u.sales, 'quotation_transition', [q, 'Cancelled', 'batal', null, '']), /sudah Selesai/)
    await t.rpc(u.sales, 'quotation_reopen', [q, 'Ada tambahan'])
    expect((await get(q)).closed_at).toBeNull()
    await t.rpc(u.sales, 'quotation_transition', [q, 'Cancelled', 'Customer batal', null, ''])
    expect((await get(q)).status).toBe('Cancelled')
  })
  it('DO SQ hanya setelah Pick List, tidak memotong stok lagi, dibatasi sisa Pick List, dan menandai SQ Selesai (0078); SQ hanya untuk satu MT aktif', async () => {
    const pn = await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('DO-SQ-1', 'Barang proyek', 'EA', 'CONSUMABLE') returning id`)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO SQ' }, [{ part_number_id: pn.id, qty: 2 }]])
    const avail = async () => Number(await t.rpc(u.store, 'stock_available', [pn.id]))
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'DO SQ' }, [{ part_number_id: pn.id, qty: 2, unit_price: 1 }]])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, [{ part_number_id: pn.id, qty: 1 }]]), /berstatus Draft/)
    await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Approved', '', '2099-01-01', 'WO-DO'])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, [{ part_number_id: pn.id, qty: 1 }]]), /belum memiliki Pick List/)
    expect(await t.as(u.store, `select no from public.do_quotation_options('SQ', 'DO SQ')`)).toEqual([])
    // MT dari SQ → stock check → MM → Pick List (stok berkurang di sini)
    const mtArgs = [{ requirement: 'Sales', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: q }, [{ part_number_id: pn.id, qty: 2 }]]
    const m = await t.rpc<string>(u.store, 'mt_create', mtArgs)
    await fails(t.rpc(u.store, 'mt_create', mtArgs), /sudah dipakai di MT\..*Satu SQ hanya untuk satu MT aktif/)
    const other = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: pn.id, qty: 1 }]])
    await fails(t.rpc(u.production, 'mt_set_extra', [other, { sq_id: q }]), /sudah dipakai di MT\./)
    expect(await t.as(u.store, 'select quotation_id from public.mt_sq_used($1)', [[q]])).toEqual([{ quotation_id: q }])
    // 0082: SQ lain customer yang sama (nomor berbeda, Approved) tetap dapat ditarik; yang sama tidak muncul di pilihan
    const q2 = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'DO SQ kedua' }, [{ part_number_id: pn.id, qty: 1, unit_price: 1 }]])
    await t.rpc(u.sales, 'quotation_transition', [q2, 'Submitted', '', null, '']); await t.rpc(u.sales, 'quotation_transition', [q2, 'Approved', '', '2099-01-01', 'WO-DO2'])
    const cust = (await t.one<{ name: string }>(u.sales, `select customer_snapshot ->> 'name' as name from public.quotations where id = $1`, [q2])).name
    // 0083: Store (tanpa akses tabel quotation) tetap dapat memilih SQ/RQ dan menarik barisnya (tanpa harga) di Buat MT
    expect(await t.as(u.store, 'select id from public.quotations where id = $1', [q2])).toEqual([])
    const opts = (await t.as<{ id: string }>(u.store, `select id from public.mt_quote_options('SQ', $1)`, [cust])).map((x) => x.id)
    expect(opts).toContain(q2); expect(opts).not.toContain(q)
    expect(await t.as(u.store, `select id from public.mt_quote_options('SQ', '', $1)`, [q2])).toEqual([{ id: q2 }])
    expect(await t.as(u.store, 'select part_number_id, pn, qty::text, uom from public.mt_quote_lines($1)', [q2])).toEqual([{ part_number_id: pn.id, pn: 'DO-SQ-1', qty: '1.000', uom: 'Each' }])
    await t.as(u.store, `select * from public.mt_quote_options('RQ', '')`)
    await fails(t.as(u.engineering, `select * from public.mt_quote_options('SQ', '')`), /tidak dapat menerbitkan MT/)
    await fails(t.as(u.sales, 'select * from public.mt_quote_lines($1)', [q2]), /tidak dapat menerbitkan MT/)
    const m2 = await t.rpc<string>(u.store, 'mt_create', [{ ...mtArgs[0], quotation_id: q2 }, mtArgs[1]])
    expect((await t.as<{ id: string }>(u.store, `select id from public.mt_quote_options('SQ', 'DO SQ')`)).map((x) => x.id)).not.toContain(q2)
    await t.rpc(u.store, 'mt_cancel', [m2, 'uji'])
    const mi = await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [m])
    await t.rpc(u.store, 'mt_stock_check', [m, []]); await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    await t.rpc(u.store, 'pl_issue', [m, { name: 'Andi' }, [{ mt_item_id: mi.id, qty: 2 }]])
    expect(await avail()).toBe(0)
    expect(await t.as(u.store, `select no, ready::text from public.do_quotation_options('SQ', 'DO SQ')`)).toEqual([{ no: expect.stringMatching(/^SQ\./), ready: '2.000' }])
    expect(await t.as(u.store, `select no, customer_approval_ref, customer_snapshot ->> 'name' as c from public.do_quotation_head($1)`, [q])).toEqual([{ no: expect.stringMatching(/^SQ\./), customer_approval_ref: 'WO-DO', c: cust }])
    await fails(t.as(u.engineering, 'select * from public.do_quotation_head($1)', [q]), /Akses ditolak/)
    expect(await t.as(u.store, 'select part_number_id, us_component_id, qty::text, uom from public.do_quotation_lines($1)', [q])).toEqual([{ part_number_id: pn.id, us_component_id: null, qty: '2.000', uom: 'Each' }])
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, [{ part_number_id: pn.id, qty: 3 }]]), /melebihi sisa Pick List .* \(2\)/)
    const d = await t.rpc<string>(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, [{ part_number_id: pn.id, qty: 1 }]])
    expect(await t.as(u.store, `select 1 from public.stock_ledger where doc_type = 'do' and doc_id = $1`, [d])).toEqual([])   // tidak memotong stok lagi
    const no = (await t.one<{ no: string }>(u.store, 'select no from public.delivery_orders where id = $1', [d])).no
    expect(await get(q)).toMatchObject({ status: 'Approved', closed_note: `Terkirim dengan ${no}` })
    expect(await t.as(u.sales, `select doc, id from public.quotation_linked_docs($1) where doc = 'do'`, [q])).toEqual([{ doc: 'do', id: d }])
    // Koreksi DO (0079): seluruh isian AT-031 dalam satu koreksi; Shipped by kosong = tetap; dokumen (13) harus dari daftar
    await fails(t.rpc(u.store, 'doc_correct', ['do', d, { header: { docs_shipped: { Foo: true } } }, 'x']), /tidak dikenal/)
    await fails(t.rpc(u.store, 'doc_correct', ['do', d, { header: { deliver_to: ' ' } }, 'x']), /Address Destination wajib/)
    const shipped = (await t.one<{ shipped_by_name: string }>(u.store, 'select shipped_by_name from public.delivery_orders where id = $1', [d])).shipped_by_name
    await t.rpc(u.store, 'doc_correct', ['do', d, { header: { your_ref_date: '2026-12-01', our_ref_date: '2026-12-02', received_date: '2026-12-05', shipped_by_name: '', docs_shipped: { 'C of C': true } } }, 'Lengkapi DO'])
    expect(await t.one(u.store, 'select your_ref_date::text, our_ref_date::text, received_date::text, shipped_by_name, docs_shipped from public.delivery_orders where id = $1', [d]))
      .toEqual({ your_ref_date: '2026-12-01', our_ref_date: '2026-12-02', received_date: '2026-12-05', shipped_by_name: shipped, docs_shipped: { 'C of C': true } })
    // DO berikutnya ke quotation yang sama tetap boleh (pengiriman bertahap), sebatas sisa Pick List
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, [{ part_number_id: pn.id, qty: 2 }]]), /\(1\)/)
    await t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, []])   // tanpa item = sisa Pick List
    await fails(t.rpc(u.store, 'do_create', [{ deliver_to: 'PT. X', quotation_id: q }, []]), /sudah dikirim dengan DO/)
    expect(await avail()).toBe(0)
    await fails(t.rpc(u.store, 'do_create', [{ ro_id: id.ro, quotation_id: q }, []]), /tidak dikaitkan ke RQ\/SQ/)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })
})

describe('Pak Donny lanjutan: biaya IDR, harga modal, koreksi stok, cadangan project, koreksi dokumen (item 6, 9, 10, 16, 17)', () => {
  const sq = async (subject: string) => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject }, [{ pn: 'RES-1', description: 'Barang proyek', qty: 1, unit_price: 1 }]])
    await approvePn(q); await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Approved', '', '2099-01-01', `WO-${subject}`])
    return q
  }
  const mtFor = async (q: string, qty: number) => {
    const mt = await t.rpc<string>(u.store, 'mt_create', [{ requirement: 'Sales', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: q }, [{ part_number_id: id['RES-1'], qty }]])
    const mi = await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [mt])
    await t.rpc(u.store, 'mt_stock_check', [mt, [{ item_id: mi.id, qty_available: 0 }]])
    await t.rpc(u.maintenance_manager, 'mt_decide', [mt, 'Approved', ''])
    return { mt, mi: mi.id }
  }
  const receive = async (po: string) => {
    const pi = await t.one<{ id: string; qty: string }>(u.store, 'select id, qty::text from public.po_items where po_id = $1', [po])
    return t.rpc<string>(u.store, 'rn_create_inspected', [{ source: 'PO', po_id: po }, [{ po_item_id: pi.id, qty: Number(pi.qty), decision: 'Accepted', sn: '' }]])
  }
  const avail = async () => Number(await t.rpc(u.store, 'stock_available', [id['RES-1']]))
  const reserved = async (q: string) => Number((await t.as<{ qty: string }>(u.store, 'select qty::text from public.stock_reservations where part_number_id = $1 and quotation_id = $2', [id['RES-1'], q]))[0]?.qty ?? 0)

  it('PO USD: total biaya IDR = (barang Ã— kurs) + Freight + Duty + biaya lain; harga modal lot ikut porsi biaya (item 16 & 17)', async () => {
    id['RES-1'] = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('RES-1', 'Barang proyek', 'EA', 'CONSUMABLE') returning id`)).id
    id.qA = await sq('RES-A')
    const a = await mtFor(id.qA, 3); id.mtA = a.mt
    id.poA = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Vendor USD', currency: 'USD' }, [{ mt_item_id: a.mi, qty: 3, unit_price: 10 }]])
    expect((await t.rpc<{ total_idr: number | null }>(u.purchasing, 'po_ro_cost', ['po', id.poA])).total_idr).toBeNull()   // kurs belum diisi
    const poItem = await t.one<{ id: string }>(u.purchasing, 'select id from public.po_items where po_id = $1', [id.poA])
    await t.rpc(u.purchasing, 'exim_shipment_save', [null, { direction: 'import', freight_cost: 60000, duty_tax: 20000 }, [{ doc: 'po', id: poItem.id }]])
    await fails(t.rpc(u.purchasing, 'po_ro_set_costs', ['po', id.poA, { cost_fx_rate: 16000, other_costs: [{ label: '', amount: 5 }] }]), /Nama biaya/)
    await t.rpc(u.purchasing, 'po_ro_set_costs', ['po', id.poA, { cost_fx_rate: 16000, other_costs: [{ label: 'Handling', amount: 10000 }, { label: '', amount: 0 }] }])
    const c = await t.rpc<{ goods_idr: number; total_idr: number; factor: number; other_costs: unknown[] }>(u.purchasing, 'po_ro_cost', ['po', id.poA])
    expect(c).toMatchObject({ goods_idr: 480000, total_idr: 570000, factor: 19000 })
    expect(c.other_costs).toHaveLength(1)
    await fails(t.rpc(u.store, 'po_ro_cost', ['po', id.poA]), /Akses ditolak/)
    await receive(id.poA)
    const cost = await t.as<{ avg_cost: string; last_cost: string; qty_basis: string }>(u.sales, 'select avg_cost::text, last_cost::text, qty_basis::text from public.pn_costs($1)', [[id['RES-1']]])
    expect(cost).toEqual([{ avg_cost: '190000.00', last_cost: '190000.00', qty_basis: '3.000' }])
    await fails(t.as(u.store, 'select * from public.pn_costs($1)', [[id['RES-1']]]), /tidak berwenang/)
    // biaya per RQ/SQ dalam IDR (persiapan Finance)
    expect(await t.as(u.maintenance_manager, 'select doc_id, amount_idr::text from public.project_cost_idr($1)', [id.qA])).toEqual([{ doc_id: id.poA, amount_idr: '570000.00' }])
    // harga modal & markup tersimpan di item RQ/SQ (internal Sales)
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'Markup' }, [{ part_number_id: id['RES-1'], qty: 1, unit_price: 228000, cost_price: 190000, markup_pct: 20 }]])
    expect(await t.one(u.sales, 'select cost_price::text, markup_pct::text from public.quotation_items where quotation_id = $1', [q])).toEqual({ cost_price: '190000.00', markup_pct: '20.00' })
  })

  it('barang PO untuk RQ/SQ dicadangkan; project lain hanya meminjam dengan alasan; diganti saat pembeliannya datang (item 6)', async () => {
    expect(await avail()).toBe(3)
    expect(await reserved(id.qA)).toBe(3)
    const qB = await sq('RES-B')
    const b = await mtFor(qB, 4)
    // 0108: selama dikunci MT project A, tidak dapat dipinjam sama sekali; setelah MT A ditutup tinggal cadangan RQ/SQ yang boleh dipinjam dengan alasan
    await fails(t.rpc(u.store, 'pl_issue', [b.mt, { name: 'Bayu', borrow_reason: 'AOG' }, [{ mt_item_id: b.mi, qty: 2 }]]), /dikunci untuk MT lain \(MT\./)
    await t.rpc(u.maintenance_manager, 'mt_close', [id.mtA, 'dilepas untuk AOG'])
    expect(await reserved(id.qA)).toBe(3)
    await fails(t.rpc(u.store, 'pl_issue', [b.mt, { name: 'Bayu' }, [{ mt_item_id: b.mi, qty: 2 }]]), /dicadangkan untuk project lain.*Pinjam stok cadangan/)
    expect(await avail()).toBe(3)
    const pl = await t.rpc<string>(u.store, 'pl_issue', [b.mt, { name: 'Bayu', borrow_reason: 'AOG pesawat customer B' }, [{ mt_item_id: b.mi, qty: 2 }]])
    expect(await t.as(u.store, 'select qty::text, qty_open::text, reason from public.stock_borrows where doc_id = $1', [pl])).toEqual([{ qty: '2.000', qty_open: '2.000', reason: 'AOG pesawat customer B' }])
    expect(await reserved(id.qA)).toBe(3)   // klaim project A tetap
    // pembelian project B datang: pinjaman dilunasi dulu, sisanya cadangan B
    const poB = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'Vendor IDR' }, [{ mt_item_id: b.mi, qty: 4, unit_price: 150000 }]])
    await receive(poB)
    expect(await t.as(u.store, 'select qty_open::text from public.stock_borrows where doc_id = $1', [pl])).toEqual([{ qty_open: '0.000' }])
    expect(await reserved(qB)).toBe(2)
    expect(await avail()).toBe(5)
    await t.rpc(u.store, 'pl_issue', [b.mt, { name: 'Bayu' }, [{ mt_item_id: b.mi, qty: 2 }]])
    expect(await reserved(qB)).toBe(0)
    await t.rpc(u.store, 'stock_reserve_set', [id['RES-1'], id.qA, 0, 'MT ditutup'])
    expect(await reserved(id.qA)).toBe(0)
    // cadangan manual: Store/Purchasing, wajib keterangan
    await fails(t.rpc(u.store, 'stock_reserve_set', [id['RES-1'], qB, 1, '']), /Keterangan wajib/)
    await fails(t.rpc(u.production, 'stock_reserve_set', [id['RES-1'], qB, 1, 'x']), /tidak berwenang/)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })

  it('koreksi stok berkurang diajukan Store dan baru memotong stok setelah disetujui MM (item 10)', async () => {
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO ADJ' }, [{ part_number_id: id['RES-1'], qty: 2, sn: 'ADJ-1' }]])
    const lot = await t.one<{ id: string }>(u.store, `select id from public.stock_lots where part_number_id = $1 and sn = 'ADJ-1'`, [id['RES-1']])
    const before = await avail()
    await fails(t.rpc(u.store, 'stock_adjust_create', [{ reason: 'Rusak', note: '' }, [{ lot_id: lot.id, qty: 1 }]]), /Keterangan koreksi/)
    await fails(t.rpc(u.store, 'stock_adjust_create', [{ reason: 'Rusak', note: 'BA-1' }, [{ lot_id: lot.id, qty: 3 }]]), /melebihi qty lot/)
    const adj = await t.rpc<string>(u.store, 'stock_adjust_create', [{ reason: 'Rusak', note: 'BA-1 jatuh' }, [{ lot_id: lot.id, qty: 1 }]])
    await fails(t.rpc(u.store, 'stock_adjust_create', [{ reason: 'Hilang', note: 'BA-2' }, [{ lot_id: lot.id, qty: 2 }]]), /sudah diajukan 1/)
    expect(await avail()).toBe(before)   // belum disetujui = stok tetap
    await fails(t.rpc(u.store, 'stock_adjust_decide', [adj, true, '']), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'stock_adjust_decide', [adj, true, 'OK'])
    expect(await avail()).toBe(before - 1)
    expect(await t.as(u.store, `select movement::text, qty::text from public.stock_ledger where doc_type = 'adj' and doc_id = $1`, [adj])).toEqual([{ movement: 'ADJUST', qty: '-1.000' }])
    await fails(t.rpc(u.maintenance_manager, 'stock_adjust_decide', [adj, false, 'x']), /sudah diputuskan/)
    const adj2 = await t.rpc<string>(u.store, 'stock_adjust_create', [{ reason: 'Hilang', note: 'BA-3' }, [{ lot_id: lot.id, qty: 1 }]])
    await fails(t.rpc(u.maintenance_manager, 'stock_adjust_decide', [adj2, false, '']), /Alasan penolakan/)
    await t.rpc(u.maintenance_manager, 'stock_adjust_decide', [adj2, false, 'Ditemukan'])
    expect(await avail()).toBe(before - 1)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })

  it('koreksi dokumen oleh pembuatnya dengan alasan; identitas barang RN ikut dikoreksi pada lot (item 9)', async () => {
    const pl = await t.one<{ id: string }>(u.store, `select id from public.pick_lists where name = 'Andi' order by created_at desc limit 1`)
    await fails(t.rpc(u.store, 'doc_correct', ['pl', pl.id, { header: { name: 'Andi S.' } }, '']), /Alasan koreksi/)
    await fails(t.rpc(u.production, 'doc_correct', ['pl', pl.id, { header: { name: 'X' } }, 'typo']), /hanya dapat dilakukan oleh pembuat/)
    await fails(t.rpc(u.store, 'doc_correct', ['pl', pl.id, { header: { status: 'Verified' } }, 'typo']), /tidak dapat dikoreksi/)
    await fails(t.rpc(u.store, 'doc_correct', ['pl', pl.id, { header: { name: 'Andi' } }, 'typo']), /Tidak ada perubahan/)
    await t.rpc(u.store, 'doc_correct', ['pl', pl.id, { header: { name: 'Andi Saputra', wo: 'WO-9' } }, 'Salah ketik nama'])
    expect(await t.one(u.store, 'select name, wo from public.pick_lists where id = $1', [pl.id])).toEqual({ name: 'Andi Saputra', wo: 'WO-9' })
    const a = await t.one<{ related: string; details: { changes: unknown[] } }>(u.store, `select related, details from public.audit_log where doc_type = 'pl' and doc_id = $1 and action = 'Koreksi'`, [pl.id])
    expect(a.related).toBe('Salah ketik nama'); expect(a.details.changes).toHaveLength(2)
    const it = await t.one<{ id: string; rn_id: string }>(u.store, `select i.id, i.rn_id from public.rn_items i join public.po_items p on p.id = i.po_item_id where p.po_id = $1`, [id.poA])
    await fails(t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { items: [{ id: it.id, qty: 9 }] }, 'qty']), /tidak dapat dikoreksi/)
    await t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { header: { your_ref: 'INV-77' }, items: [{ id: it.id, sn: 'SN-FIX', expiry_date: '2099-12-31' }] }, 'Sesuai invoice'])
    expect(await t.one(u.store, 'select sn, expiry_date::text from public.stock_lots where rn_item_id = $1', [it.id])).toEqual({ sn: 'SN-FIX', expiry_date: '2099-12-31' })
    // 0086: Koreksi RN satu dialog — Missing Item (PN Master), Document Received, Conform, Location/Rack; corrected_at = tanggal revisi cetak
    const ipn = (await t.one<{ pn: string }>(u.store, 'select pn from public.rn_items where id = $1', [it.id])).pn
    await fails(t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { header: { missing_items: [{ pn: 'TIDAK-ADA-XX', qty: '1' }] } }, 'x']), /isi Description untuk mengajukannya/)
    await fails(t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { header: { docs_received: { foo: true } } }, 'x']), /Document Received tidak dikenal/)
    await fails(t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { header: { supplier: ' ' } }, 'x']), /Supplier wajib/)
    await t.rpc(u.store, 'doc_correct', ['rn', it.rn_id, { header: { missing_items: [{ pn: ipn.toLowerCase(), qty: '2' }], docs_received: { dn: true } },
      items: [{ id: it.id, conform: false, location: 'Gudang B', location_rack: 'R-9' }] }, 'Lengkapi RN'])
    const rn2 = await t.one<{ missing_items: { pn: string; qty: string; part_number_id: string }[]; docs_received: unknown; c: boolean }>(u.store,
      'select missing_items, docs_received, corrected_at is not null as c from public.receiving_notices where id = $1', [it.rn_id])
    expect(rn2.missing_items).toMatchObject([{ pn: ipn, qty: '2' }]); expect(rn2.missing_items[0].part_number_id).toBeTruthy()
    expect(rn2.docs_received).toEqual({ po: false, dn: true, tag: false, other: false }); expect(rn2.c).toBe(true)
    expect(await t.one(u.store, 'select conform, location, location_rack from public.rn_items where id = $1', [it.id])).toEqual({ conform: false, location: 'Gudang B', location_rack: 'R-9' })
    // 0091: koreksi RN US ikut memperbarui US Component (sumber autofill form JO); WO customer hanya bila belum diubah PPIC
    const cu = await t.one<{ rn_item_id: string; customer_wo: string }>(u.store, 'select rn_item_id, customer_wo from public.us_components where id = $1', [id.comp])
    const oldRef = (await t.one<{ your_ref: string }>(u.store, 'select your_ref from public.receiving_notices where id = $1', [id.rnUs])).your_ref
    await t.rpc(u.store, 'doc_correct', ['rn', id.rnUs, { header: { your_ref: 'WO/IN513-R' }, items: [{ id: cu.rn_item_id, sn: 'SN-US-FIX', description: 'BRAKE ASSY (KOREKSI)', location_rack: 'R-US' }] }, 'Salah SN'])
    expect(await t.one(u.store, 'select sn, description, location_rack, customer_wo from public.us_components where id = $1', [id.comp]))
      .toEqual({ sn: 'SN-US-FIX', description: 'BRAKE ASSY (KOREKSI)', location_rack: 'R-US', customer_wo: cu.customer_wo === oldRef ? 'WO/IN513-R' : cu.customer_wo })
    // Customer RO/WO (form JO) mengikuti Your Ref hasil koreksi; WO yang diubah PPIC tidak ditimpa
    const wo = async () => (await t.one<{ customer_wo: string }>(u.store, 'select customer_wo from public.us_components where id = $1', [id.comp])).customer_wo
    await t.sql(`update public.us_components set customer_wo = (select your_ref from public.receiving_notices where id = $1) where id = $2`, [id.rnUs, id.comp])
    await t.rpc(u.store, 'doc_correct', ['rn', id.rnUs, { header: { your_ref: 'WO-A' } }, 'Ref customer'])
    expect(await wo()).toBe('WO-A')
    await t.rpc(u.store, 'doc_correct', ['rn', id.rnUs, { header: { your_ref: 'WO-B' } }, 'Ref customer'])
    expect(await wo()).toBe('WO-B')
    // 0096: data RN terbaru selalu menang — WO yang diubah PPIC pun ditimpa; JO yang sudah terbit ikut (Customer RO/WO, S/N, Description)
    await t.sql(`update public.us_components set customer_wo = 'WO-PPIC' where id = $1`, [id.comp])
    await t.rpc(u.store, 'doc_correct', ['rn', id.rnUs, { header: { your_ref: 'WO-C' } }, 'Ref customer'])
    expect(await wo()).toBe('WO-C')
    expect(await t.one(u.store, 'select cust_ro, sn, part_description from public.job_orders where id = $1', [id.jo])).toEqual({ cust_ro: 'WO-C', sn: 'SN-US-FIX', part_description: 'BRAKE ASSY (KOREKSI)' })
    const ja = await t.as<{ related: string }>(u.maintenance_manager, `select related from public.audit_log where doc_type = 'jo' and doc_id = $1 and action = 'Koreksi'`, [id.jo])
    expect(ja.length).toBeGreaterThanOrEqual(3); expect(ja[0].related).toMatch(/^Mengikuti RN\./)
    await t.sql(`update public.us_components set customer_wo = 'WO-PPIC' where id = $1`, [id.comp])
    // 0092: WO basi (salah satu Your Ref lama di riwayat koreksi) disinkronkan sekali ke Your Ref terbaru; WO PPIC tetap
    const resync = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations/20260101009200_us_customer_wo_resync.sql'), 'utf8')
    await t.sql(resync); expect(await wo()).toBe('WO-PPIC')
    await t.sql(`update public.us_components set customer_wo = 'WO-A' where id = $1`, [id.comp])
    await t.sql(resync); expect(await wo()).toBe('WO-C')
    // array (RO comments) dan angka (RO harga) ikut tervalidasi tipe kolom
    const ro = await t.one<{ id: string; created_by: string }>(u.purchasing, 'select id, created_by from public.repair_orders where id = $1', [id.ro])
    expect(ro.created_by).toBe(u.purchasing)
    await t.rpc(u.purchasing, 'doc_correct', ['ro', id.ro, { header: { comments: ['Line 1', 'Line 2'], buyer: 'Budi' } }, 'Lengkapi'])
    expect(await t.one(u.purchasing, 'select comments, buyer from public.repair_orders where id = $1', [id.ro])).toEqual({ comments: ['Line 1', 'Line 2'], buyer: 'Budi' })
  })
})

describe('Stok minimum & indikator warna (Pak Donny: kuning = minimum, merah = habis)', () => {
  it('Engineering / MM mengisi min_stock di Master PN; v_stock_summary memberi stock_level OK / LOW / OUT', async () => {
    const pn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category, min_stock) values ('MIN-STK-1', 'Seal', 'EA', 'CONSUMABLE', 3) returning id`)
    const lvl = async () => (await t.one<{ stock_level: string }>(u.store, 'select stock_level from public.v_stock_summary where part_number_id = $1', [pn.id])).stock_level
    expect(await lvl()).toBe('OUT')   // minimum diisi, stok belum ada = habis
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO MIN' }, [{ part_number_id: pn.id, qty: 3 }]])
    expect(await lvl()).toBe('LOW')   // tersedia 3 = minimum 3
    await t.as(u.maintenance_manager, 'update public.part_numbers set min_stock = 2 where id = $1', [pn.id])
    expect(await lvl()).toBe('OK')
    await fails(t.as(u.engineering, 'update public.part_numbers set min_stock = -1 where id = $1', [pn.id]), /check constraint|violates/)
    const free = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('MIN-STK-2', 'Tanpa minimum', 'EA', 'CONSUMABLE') returning id`)
    expect(await t.one(u.store, 'select stock_level from public.v_stock_summary where part_number_id = $1', [free.id])).toEqual({ stock_level: 'OK' })   // belum pernah stok & tanpa minimum: tidak merah
  })
})

describe('Import stok awal, Type EXP, OEM + Alternate satu baris (Pak Donny)', () => {
  it('kategori EXPENDABLE bertipe EXP; qty PN alternate tampil pada baris PN OEM', async () => {
    const oem = await t.one<{ id: string; type_code: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category, alt_pn) values ('OEM-1', 'Packing', 'EA', 'EXPENDABLE', 'ALT-1' || chr(10) || 'ALT-2') returning id, type_code`)
    expect(oem.type_code).toBe('EXP')
    expect(await t.one(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('TL-1', 'Torque wrench', 'EA', 'TOOLS') returning type_code`)).toEqual({ type_code: 'TOOLS' })
    const a1 = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category, alt_pn) values ('ALT-1', 'Packing', 'EA', 'EXPENDABLE', 'OEM-1') returning id`)
    const a2 = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('alt-2', 'Packing', 'EA', 'EXPENDABLE') returning id`)
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'REKAP STORE' }, [{ part_number_id: oem.id, qty: 5, condition: 'NEW' }, { part_number_id: a1.id, qty: 2 }, { part_number_id: a2.id, qty: 3, expiry_date: '2020-01-01' }]])
    const row = (pid: string) => t.one(u.store, 'select qty_available::int av, qty_alt_available::int alt from public.v_stock_summary where part_number_id = $1', [pid])
    expect(await row(oem.id)).toEqual({ av: 5, alt: 2 })   // ALT-2 expired tidak dihitung tersedia
    expect(await row(a1.id)).toEqual({ av: 2, alt: 5 })
    expect(await t.one(u.store, 'select count(*)::int n from public.v_stock_summary where alt_pn ilike $1', ['%alt-1%'])).toEqual({ n: 1 })
  })
})

describe('Register pekerjaan lama & progress produksi (INCOMING US)', () => {
  it('import PPIC: kunci RN|PN|SN; import ulang memperbarui rekap tanpa menimpa progress; SVC/C/O/U/S keluar dari progres berjalan', async () => {
    const rows = [
      { rn_no: '147/02/26/RN/US', customer: 'AIRFAST', description: 'MAIN WHEEL ASSY', pn: 'C20626200', sn: 'M372', job_no: '1052-10B26', shop: 'Wheel', status: 'wip', date_input: '2026-02-10', mh_plan: '15' },
      { rn_no: '002/02/26/RN/US', customer: 'IAT', description: 'BLADE', pn: 'R815505', sn: 'FR2006', status: 'SVC' },
    ]
    await fails(t.rpc(u.sales, 'us_legacy_import', [rows]), /tidak berwenang/)
    await fails(t.rpc(u.store, 'us_legacy_import', [rows]), /tidak berwenang/)
    await fails(t.rpc(u.ppic_workshop, 'us_legacy_import', [[{ rn_no: 'x' }]]), /Part Number atau Description wajib/)
    expect(await t.rpc(u.ppic_workshop, 'us_legacy_import', [rows])).toEqual({ inserted: 2, updated: 0 })
    const w = await t.one<{ id: string; status: string; active: boolean }>(u.ppic_workshop, `select id, status, active from public.us_legacy where pn = 'C20626200'`)
    expect(w).toMatchObject({ status: 'WIP', active: true })
    await fails(t.rpc(u.store, 'us_legacy_progress', [w.id, 'WIP', {}, '']), /tidak berwenang/)
    await fails(t.rpc(u.ppic_workshop, 'us_legacy_progress', [w.id, 'WIP', { Preliminary: { pct: 10 } }, '']), /tidak dikenal/)
    await fails(t.rpc(u.ppic_workshop, 'us_legacy_progress', [w.id, 'WIP', { 'Fault Isolation': { pct: 10 } }, '']), /tidak dikenal/)   // tahap lama dihapus (0089)
    await t.rpc(u.ppic_workshop, 'us_legacy_progress', [w.id, 'WIP', { 'Preliminary Inspection': { pct: 100 }, Disassembly: { pct: 100 }, Repair: { pct: 70 } }, 'Tunggu bearing'])
    expect(await t.rpc(u.ppic_workshop, 'us_legacy_import', [[{ ...rows[0], status: 'A/S', remarks: '- Awaiting Stage' }]])).toEqual({ inserted: 0, updated: 1 })
    expect(await t.one(u.ppic_workshop, `select l.status, l.remarks, l.stage_note, v.pct::text from public.us_legacy l join public.v_production_progress v on v.id = l.id where l.id = $1`, [w.id]))
      .toEqual({ status: 'A/S', remarks: '- Awaiting Stage', stage_note: 'Tunggu bearing', pct: '30.0' })   // (100 + 100 + 70) / 9
    expect(await t.as(u.ppic_workshop, `select pn from public.v_production_progress where kind = 'legacy' order by pn`)).toEqual([{ pn: 'C20626200' }])   // SVC tidak dihitung
    // 0090: bobot per jenis komponen — Brake: 100×5% + 100×10% + 70×15% = 25.5
    const brake = (await t.one<{ id: string }>(u.ppic_workshop, `select id from public.progress_categories where name = 'Brake'`)).id
    await fails(t.rpc(u.store, 'progress_set_category', ['legacy', w.id, brake]), /tidak berwenang/)
    await t.rpc(u.ppic_workshop, 'progress_set_category', ['legacy', w.id, brake])
    const pctOf = async () => (await t.one<{ pct: string; category_name: string | null }>(u.ppic_workshop, `select pct::text, category_name from public.v_production_progress where id = $1`, [w.id]))
    expect(await pctOf()).toEqual({ pct: '25.5', category_name: 'Brake' })
    // MM mengubah bobot: total wajib 100; perubahan langsung berlaku
    const W = { 'Preliminary Inspection': 10, Disassembly: 10, Cleaning: 10, Inspection: 10, 'NDT Inspection': 10, Repair: 10, Painting: 10, Assembly: 10, Testing: 10 }
    await fails(t.rpc(u.maintenance_manager, 'progress_category_save', [brake, 'Brake', W, true, null]), /Total bobot harus 100%/)
    await fails(t.rpc(u.ppic_workshop, 'progress_category_save', [brake, 'Brake', { ...W, Testing: 20 }, true, null]), /tidak berwenang/)
    await fails(t.rpc(u.maintenance_manager, 'progress_category_save', [brake, 'Brake', { ...W, Fault: 10 }, true, null]), /tidak dikenal/)
    await fails(t.rpc(u.maintenance_manager, 'progress_category_save', [null, 'wheel', { ...W, Testing: 20 }, true, null]), /sudah ada/)
    await t.rpc(u.maintenance_manager, 'progress_category_save', [brake, 'Brake', { ...W, Testing: 20 }, true, null])
    expect(await pctOf()).toEqual({ pct: '27.0', category_name: 'Brake' })   // (100 + 100 + 70) × 10%
    await t.rpc(u.maintenance_manager, 'progress_category_save', [brake, 'Brake', { ...W, Testing: 20 }, false, null])
    await fails(t.rpc(u.ppic_workshop, 'progress_set_category', ['legacy', w.id, null]).then(() => t.rpc(u.ppic_workshop, 'progress_set_category', ['legacy', w.id, brake])), /dinonaktifkan/)
    expect(await pctOf()).toEqual({ pct: '30.0', category_name: null })   // tanpa jenis = rata-rata 9 tahap
    await fails(t.rpc(u.ppic_workshop, 'us_legacy_delete', [w.id]), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'us_legacy_delete', [w.id])
    expect(await t.one(u.maintenance_manager, 'select count(*)::int n from public.us_legacy')).toEqual({ n: 1 })
  })
})

describe('Komitmen stok SQ & stok bebas: beberapa SQ / MT memperebutkan stok yang sama (0073)', () => {
  const PN = 'SQC-1'
  const mkSq = async (subject: string, qty: number) => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject }, [{ part_number_id: id[PN], qty, unit_price: 1 }]])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    return q
  }
  const approve = (q: string) => t.rpc(u.sales, 'quotation_transition', [q, 'Approved', '', '2099-01-01', 'WO-' + q.slice(0, 4)])
  const qs = async (q: string) => (await t.as<Record<string, string>>(u.sales, 'select available::text, free::text, reserved::text, shortage::text from public.quotation_stock($1)', [q]))[0]
  const reserved = async (q: string) => Number((await t.as<{ qty: string }>(u.store, 'select qty::text from public.stock_reservations where part_number_id = $1 and quotation_id = $2', [id[PN], q]))[0]?.qty ?? 0)
  const mt = async (q?: string, qty = 1) => {
    const m = await t.rpc<string>(q ? u.store : u.production, 'mt_create', [q ? { requirement: 'Sales', mt_kind: 'Sales', source: 'SQ', unit_code: 'STR', quotation_id: q } : { requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id[PN], qty }]])
    return { m, mi: (await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [m])).id }
  }
  const free = async (m: string) => Number((await t.as<{ free: string }>(u.store, 'select free::text from public.mt_stock_free($1)', [m]))[0].free)

  it('SQ Approved mencadangkan stok bebas; SQ berikutnya dicadangkan sebagian dan kekurangannya ditandai', async () => {
    id[PN] = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Barang SQ', 'EA', 'CONSUMABLE') returning id`, [PN])).id
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO SQC' }, [{ part_number_id: id[PN], qty: 5 }]])
    id.sqA = await mkSq('SQC-A', 4); id.sqB = await mkSq('SQC-B', 3)
    // Kirim ke customer tidak mengikat stok; panel menampilkan stok bebas
    expect(await qs(id.sqB)).toEqual({ available: '5.000', free: '5.000', reserved: '0', shortage: '0' })
    await approve(id.sqA)
    expect(await reserved(id.sqA)).toBe(4)
    expect(await qs(id.sqB)).toMatchObject({ free: '1.000', shortage: '2.000' })   // peringatan sebelum approval
    await approve(id.sqB)
    expect(await reserved(id.sqB)).toBe(1)
    expect(await qs(id.sqB)).toMatchObject({ reserved: '1.000', shortage: '2.000' })   // kekurangan 2 â†’ perlu PO
    expect(await t.as(u.sales, `select related from public.audit_log where doc_id = $1 and action = 'Cadangan Stok'`, [id.sqB])).toEqual([{ related: 'SQC-1 kurang 2.000 Each' }])
  })

  it('stock check MT memakai stok bebas: MT lain tidak bisa mengklaim stok yang sudah dicadangkan / dijanjikan', async () => {
    const g = await mt(undefined, 2)
    expect(await free(g.m)).toBe(0)
    await fails(t.rpc(u.store, 'mt_stock_check', [g.m, [{ item_id: g.mi, qty_available: 1 }]]), /stok bebas sistem/)
    // MT project SQ-A memakai cadangannya sendiri
    const a1 = await mt(id.sqA, 4)
    expect(await free(a1.m)).toBe(4)
    await t.rpc(u.store, 'mt_stock_check', [a1.m, [{ item_id: a1.mi, qty_available: 4 }]])
    // MT kedua dengan SQ yang sama ditolak: satu SQ hanya untuk satu MT aktif (0078)
    await fails(mt(id.sqA, 1), /sudah dipakai di MT/)
    // SQ-B dibatalkan â†’ cadangannya lepas
    await t.rpc(u.sales, 'quotation_transition', [id.sqB, 'Cancelled', 'customer batal', null, ''])
    expect(await free(g.m)).toBe(1)
  })

  it('cadangan RQ/SQ yang belum Approved tidak berlaku setelah Valid Until lewat; pengeluaran memakai cadangan sendiri', async () => {
    const qC = await mkSq('SQC-C', 1)
    await t.rpc(u.store, 'stock_reserve_set', [id[PN], qC, 1, 'tahan untuk penawaran'])
    const g = await mt(undefined, 1)
    expect(await free(g.m)).toBe(0)
    await t.sql(`update public.quotations set valid_until = '2000-01-01' where id = $1`, [qC])
    expect(await free(g.m)).toBe(1)
    const a = await t.one<{ m: string; mi: string }>(u.store, `select m.id m, i.id mi from public.material_tickets m join public.mt_items i on i.mt_id = m.id where m.quotation_id = $1 and m.stage = 'Pending Approval'`, [id.sqA])
    await t.rpc(u.maintenance_manager, 'mt_decide', [a.m, 'Approved', ''])
    await t.rpc(u.store, 'pl_issue', [a.m, { name: 'Andi' }, [{ mt_item_id: a.mi, qty: 4 }]])   // milik sendiri: tanpa alasan pinjam
    expect(await reserved(id.sqA)).toBe(0)
    expect(await free(g.m)).toBe(1)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })
})

describe('Master UOM & stok per PN + UOM (0074)', () => {
  const PN = 'UOM-1'
  const av = async (uom: string | null) => Number(await t.rpc(u.store, 'stock_available', [id[PN], uom]))

  it('daftar UOM baku; Master PN wajib dari daftar (singkatan lama dinormalkan); MM dapat menambah UOM', async () => {
    expect((await t.as<{ name: string }>(u.sales, 'select name from public.uoms order by sort')).map((r) => r.name)).toEqual(
      ['Each', 'Kit', 'Tube', 'Set', 'Can', 'Liter', 'Pail', 'Galon', 'QT', 'Meter', 'Feet', 'Rol', 'Gram', 'Kg', 'Lb', 'Sheet', 'OZ', 'Assy', 'Unit'])
    id[PN] = (await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ($1, 'Sealant', 'ea', 'CONSUMABLE') returning id`, [PN])).id
    expect(await t.one(u.engineering, 'select uom from public.part_numbers where id = $1', [id[PN]])).toEqual({ uom: 'Each' })
    await fails(t.as(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('UOM-X', 'X', 'BOX', 'CONSUMABLE')`), /UOM "BOX" tidak ada di daftar/)
    await fails(t.rpc(u.engineering, 'uom_save', ['Box', true, null]), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'uom_save', ['Box', true, null])
    await t.as(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('UOM-X', 'X', 'box', 'CONSUMABLE')`)
    await t.rpc(u.maintenance_manager, 'uom_save', ['BOX', false, null])   // nonaktif: tidak dapat dipilih lagi untuk PN baru
    await fails(t.as(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('UOM-Y', 'Y', 'Box', 'CONSUMABLE')`), /tidak ada di daftar/)
  })

  it('stok terpisah per UOM tanpa konversi: saldo awal, ringkasan, stock check MT, Pick List, dan DO', async () => {
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO UOM' }, [{ part_number_id: id[PN], qty: 5 }, { part_number_id: id[PN], qty: 2, uom: 'gal' }]])
    expect([await av('Each'), await av('Galon'), await av(null)]).toEqual([5, 2, 7])
    expect(await t.as(u.store, 'select uom, qty_available::text, is_default_uom from public.v_stock_summary where part_number_id = $1 order by uom', [id[PN]]))
      .toEqual([{ uom: 'Each', qty_available: '5.000', is_default_uom: true }, { uom: 'Galon', qty_available: '2.000', is_default_uom: false }])
    // MT: UOM terisi dari Master, dapat diketik lain (Galon) dan stok dihitung pada UOM itu
    const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id[PN], qty: 3, uom: 'Galon' }, { part_number_id: id[PN], qty: 1 }]])
    const its = await t.as<{ id: string; uom: string }>(u.store, 'select id, uom from public.mt_items where mt_id = $1 order by line_no', [m])
    expect(its.map((i) => i.uom)).toEqual(['Galon', 'Each'])
    expect(await t.as(u.store, 'select uom, available::text, free::text from public.mt_stock_free($1) order by uom', [m]))
      .toEqual([{ uom: 'Each', available: '5.000', free: '5.000' }, { uom: 'Galon', available: '2.000', free: '2.000' }])
    await fails(t.rpc(u.store, 'mt_stock_check', [m, [{ item_id: its[0].id, qty_available: 3 }]]), /UOM-1 \(Galon\).*melebihi stok bebas sistem \(2\)/)
    await t.rpc(u.store, 'mt_stock_check', [m, [{ item_id: its[0].id, qty_available: 2 }, { item_id: its[1].id, qty_available: 1 }]])
    // cetak MT (0077): Qty Issued = qty tersedia stock check, Qty Balance = stok saat stock check; stok fisik belum bergerak
    expect(await t.as(u.store, 'select qty_request::text, qty_available::text, qty_stock::text from public.mt_items where mt_id = $1 order by line_no', [m]))
      .toEqual([{ qty_request: '3.000', qty_available: '2.000', qty_stock: '2.000' }, { qty_request: '1.000', qty_available: '1.000', qty_stock: '5.000' }])
    expect([await av('Each'), await av('Galon')]).toEqual([5, 2])
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    await t.rpc(u.store, 'pl_issue', [m, { name: 'Andi' }, [{ mt_item_id: its[0].id, qty: 2 }]])
    expect([await av('Each'), await av('Galon')]).toEqual([5, 0])
    await fails(t.rpc(u.store, 'pl_issue', [m, { name: 'Andi' }, [{ mt_item_id: its[0].id, qty: 1 }]]), /UOM-1 \(Galon\).*tersedia 0/)
    // baris Each memakai stok Each (DO barang stok tanpa referensi tidak ada lagi sejak 0078)
    await t.rpc(u.store, 'pl_issue', [m, { name: 'Andi' }, [{ mt_item_id: its[1].id, qty: 1 }]])
    expect(await av('Each')).toBe(4)
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })

  it('UOM dokumen dapat diketik manual (Master PN tidak berubah); cadangan SQ per UOM', async () => {
    const q = await t.rpc<string>(u.sales, 'quotation_save', [null, { ...QH, type: 'SQ', customer_id: id.cust, subject: 'UOM' }, [{ part_number_id: id[PN], qty: 1, uom: 'liter', unit_price: 1 }, { part_number_id: id[PN], qty: 2, unit_price: 1 }]])
    expect((await t.as<{ uom: string }>(u.sales, 'select uom from public.quotation_items where quotation_id = $1 order by line_no', [q])).map((r) => r.uom)).toEqual(['Liter', 'Each'])
    expect(await t.one(u.sales, 'select uom from public.part_numbers where id = $1', [id[PN]])).toEqual({ uom: 'Each' })
    await t.rpc(u.sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await t.rpc(u.sales, 'quotation_transition', [q, 'Approved', '', '2099-01-01', 'WO-UOM'])
    expect(await t.as(u.sales, 'select uom, reserved::text, shortage::text from public.quotation_stock($1) order by uom', [q]))
      .toEqual([{ uom: 'Each', reserved: '2.000', shortage: '0' }, { uom: 'Liter', reserved: '0', shortage: '1.000' }])
    expect(await t.as(u.store, 'select uom, qty::text from public.stock_reservation_list($1) where quotation_id = $2', [id[PN], q])).toEqual([{ uom: 'Each', qty: '2.000' }])
  })
})

describe('RN ↔ JO (0096): PN baru dari RN, Our Ref = nomor JO, RN Closed otomatis', () => {
  it('PN baru di RN US & Missing Item diajukan ke Engineering lalu tertaut; JO terbit → Our Ref & Closed', async () => {
    const rn = await t.rpc<string>(u.store, 'rn_create_inspected', [{ source: 'US', customer_id: id.cust, your_ref: 'WO-NEW-1', missing_items: [{ pn: 'miss-new-1', desc: 'Washer', qty: '2' }] }, [
      { pn: 'rn-new-pn-1', description: 'Starter Generator', uom: 'Each', sn: 'SG-1', qty: 1, decision: 'Accepted' },
      { part_number_id: id['2606672-4'], sn: 'SG-2', qty: 1, decision: 'Accepted' },
      { part_number_id: id['2606672-4'], sn: 'SG-3', qty: 1, decision: 'Rejected', inspection_note: 'Bukan milik customer' }]])
    const items = await t.as<{ id: string; pn: string; part_number_id: string | null; pn_status: string; pn_request_id: string | null }>(u.store,
      'select id, pn, part_number_id, pn_status, pn_request_id from public.rn_items where rn_id = $1 order by line_no', [rn])
    expect(items[0]).toMatchObject({ pn: 'RN-NEW-PN-1', part_number_id: null, pn_status: 'Pending' }); expect(items[1].pn_status).toBe('OK')
    const req = await t.one<{ id: string; source: string; rn_id: string; status: string }>(u.engineering, 'select id, source, rn_id, status from public.pn_requests where id = $1', [items[0].pn_request_id])
    expect(req).toMatchObject({ source: 'rn', rn_id: rn, status: 'Open' })
    const head = async () => t.one<{ status: string; our_ref: string; missing_items: { pn: string; part_number_id?: string; pn_request_id?: string }[] }>(u.store, 'select status, our_ref, missing_items from public.receiving_notices where id = $1', [rn])
    const h0 = await head(); expect(h0.status).toBe('Completed'); expect(h0.missing_items[0]).toMatchObject({ pn: 'MISS-NEW-1' }); expect(h0.missing_items[0].pn_request_id).toBeTruthy()
    // JO komponen 1 → Our Ref = nomor JO, RN masih Completed (komponen 2 belum ber-JO; item Rejected tidak dihitung)
    const comps = await t.as<{ id: string; rn_item_id: string }>(u.ppic_workshop, 'select c.id, c.rn_item_id from public.us_components c join public.rn_items i on i.id = c.rn_item_id where c.rn_id = $1 order by i.line_no', [rn])
    const j1 = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CN', us_component_id: comps[0].id, main_work: 'Overhaul' }])
    const n1 = (await t.one<{ jo_no: string; pn: string }>(u.store, 'select jo_no, pn from public.job_orders where id = $1', [j1]))
    expect(n1.pn).toBe('RN-NEW-PN-1')
    expect(await head()).toMatchObject({ status: 'Completed', our_ref: n1.jo_no })
    const j2 = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'CN', us_component_id: comps[1].id, main_work: 'Repair' }])
    const n2 = (await t.one<{ jo_no: string }>(u.store, 'select jo_no from public.job_orders where id = $1', [j2])).jo_no
    expect(await head()).toMatchObject({ status: 'Closed', our_ref: `${n1.jo_no}, ${n2}` })
    // Engineering mendaftarkan PN → item RN, komponen, JO, dan Missing Item tertaut ke Master
    const pn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('RN-NEW-PN-1', 'STARTER GENERATOR', 'Each', 'ROTABLE') returning id`)
    await t.rpc(u.engineering, 'pn_request_resolve', [req.id, 'register', pn.id, 'OK'])
    expect(await t.one(u.store, 'select part_number_id, description, pn_status from public.rn_items where id = $1', [items[0].id])).toEqual({ part_number_id: pn.id, description: 'STARTER GENERATOR', pn_status: 'OK' })
    expect(await t.one(u.store, 'select part_description from public.job_orders where id = $1', [j1])).toEqual({ part_description: 'STARTER GENERATOR' })
    expect(await t.one(u.ppic_workshop, 'select description from public.us_components where id = $1', [comps[0].id])).toEqual({ description: 'STARTER GENERATOR' })
    const mreq = (await head()).missing_items[0].pn_request_id!
    const mpn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('MISS-NEW-1', 'WASHER', 'Each', 'CONSUMABLE') returning id`)
    await t.rpc(u.engineering, 'pn_request_resolve', [mreq, 'register', mpn.id, 'OK'])
    expect((await head()).missing_items).toEqual([{ part_number_id: mpn.id, pn: 'MISS-NEW-1', desc: 'WASHER', qty: '2' }])
    // 0106: RN yang semua komponennya sudah ber-JO tidak dapat di-issue JO lagi (komponen maupun JO langsung ke RN), dan tidak muncul di pilihan RN
    await fails(t.rpc(u.ppic_workshop, 'jo_create', [{ jo_type: 'CN', us_component_id: comps[0].id, main_work: 'Lagi' }]), /sudah memiliki JO/)
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'CGK', ac_reg: 'PK-XYZ', rn_id: rn, main_work: 'Inspection' }]), /sudah diterbitkan JO/)
    expect(await t.one(u.ppic_workshop, 'select jo_full from public.v_rn_us_jo where id = $1', [rn])).toEqual({ jo_full: true })
    // RN dengan JO langsung (tanpa komponen) juga penuh
    const rnD = await freshRn('DIR-1')
    expect(await t.one(u.ppic_hangar, 'select jo_full from public.v_rn_us_jo where id = $1', [rnD])).toEqual({ jo_full: false })
    await t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'CGK', ac_reg: 'PK-XYZ', rn_id: rnD, main_work: 'Inspection' }])
    await fails(t.rpc(u.ppic_hangar, 'jo_create', [{ jo_type: 'HS', location_code: 'CGK', ac_reg: 'PK-XYZ', rn_id: rnD, main_work: 'Lagi' }]), /sudah diterbitkan JO/)
    expect(await t.one(u.ppic_hangar, 'select jo_full from public.v_rn_us_jo where id = $1', [rnD])).toEqual({ jo_full: true })
    // Our Ref yang diketik manual tetap
    await t.rpc(u.store, 'doc_correct', ['rn', rn, { header: { our_ref: 'MANUAL-REF' } }, 'Ref internal'])
    expect((await head()).our_ref).toBe('MANUAL-REF')
  })
})

describe('MT: WO customer (0097)', () => {
  it('MT dari JO → WO terisi dari Customer RO/WO JO; isian WO di form MT tetap diutamakan', async () => {
    const ji = await t.rpc<string>(u.ppic_workshop, 'jo_create', [{ jo_type: 'INT', ecd: '2026-12-31', customer_id: id.cust, main_work: 'WO test', part_description: 'Tool', pn: 'T-9' }])
    await t.sql(`update public.job_orders set cust_ro = 'WO-JO-77' where id = $1`, [ji])
    const mtJo = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP', jo_id: ji }, [{ part_number_id: id['2606672-4'], qty: 1 }]])
    const mtWo = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'PRP', jo_id: ji, header_wo: 'WO-MANUAL' }, [{ part_number_id: id['2606672-4'], qty: 1 }]])
    expect((await t.sql<{ header_wo: string }>('select header_wo from public.material_tickets where id = any($1) order by header_wo', [[mtJo, mtWo]])).map((r) => r.header_wo)).toEqual(['WO-JO-77', 'WO-MANUAL'])
  })
})

describe('RO: harga paket (0100)', () => {
  const arr = (xs: string[]) => `{${xs.join(',')}}`   // literal uuid[] (harness mengirim array sebagai JSON)
  it('rincian paket berharga 0, item pertama bukan rincian, tercatat di audit', async () => {
    const a = await roMtItem('2606672-4', 1), b = await roMtItem('2606672-4', 1), c = await roMtItem('2606672-4', 1)
    const ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'PT. SIDIK' }, [{ mt_item_id: a, qty: 1, unit_price: 14600000 }, { mt_item_id: b, qty: 1, unit_price: 5 }, { mt_item_id: c, qty: 1, unit_price: 0 }]])
    const its = await t.as<{ id: string }>(u.purchasing, 'select id from public.ro_items where ro_id = $1 order by line_no', [ro])
    await fails(t.rpc(u.purchasing, 'ro_set_package', [ro, arr([its[0].id])]), /Item pertama/)
    await fails(t.rpc(u.store, 'ro_set_package', [ro, arr([its[1].id])]), /Akses ditolak/)
    await t.rpc(u.purchasing, 'ro_set_package', [ro, arr([its[1].id, its[2].id])])
    expect((await t.as<{ d: boolean; p: string }>(u.purchasing, 'select package_detail d, unit_price::text p from public.ro_items where ro_id = $1 order by line_no', [ro])).map((r) => [r.d, Number(r.p)]))
      .toEqual([[false, 14600000], [true, 0], [true, 0]])
    // harga rincian tetap 0 walau dikoreksi
    await fails(t.rpc(u.purchasing, 'doc_correct', ['ro', ro, { items: [{ id: its[1].id, unit_price: 99 }] }, 'harga']), /Tidak ada perubahan/)
    await t.rpc(u.purchasing, 'ro_set_package', [ro, arr([its[2].id])])
    expect((await t.one<{ n: number }>(u.purchasing, 'select count(*)::int n from public.ro_items where ro_id = $1 and package_detail', [ro])).n).toBe(1)
    expect((await t.one<{ n: number }>(u.purchasing, `select count(*)::int n from public.audit_log where doc_id = $1 and to_status like 'Rincian paket%'`, [ro])).n).toBe(2)
    // 0101/0103: Notes item (daftar; RPC lama ro_set_item_note = satu notes), dirapikan, tercatat di audit, tidak untuk Store
    await fails(t.rpc(u.store, 'ro_set_item_note', [ro, 'x']), /Akses ditolak/)
    await t.rpc(u.purchasing, 'ro_set_item_note', [ro, '  Harga paket termasuk ongkir  '])
    await t.rpc(u.purchasing, 'ro_set_item_note', [ro, 'Harga paket termasuk ongkir'])
    const notes = async () => (await t.one<{ item_notes: string[] }>(u.purchasing, 'select item_notes from public.repair_orders where id = $1', [ro])).item_notes
    expect(await notes()).toEqual(['Harga paket termasuk ongkir'])
    await t.rpc(u.purchasing, 'ro_set_item_notes', [ro, ['Harga paket termasuk ongkir', '  ', ' Notes kedua ']])
    expect(await notes()).toEqual(['Harga paket termasuk ongkir', 'Notes kedua'])
    await fails(t.rpc(u.purchasing, 'ro_set_item_notes', [ro, Array.from({ length: 21 }, (_, i) => 'N' + i)]), /maksimal 20/)
    expect((await t.one<{ n: number }>(u.purchasing, `select count(*)::int n from public.audit_log where doc_id = $1 and details ->> 'field' = 'item_notes'`, [ro])).n).toBe(2)
  })
})

describe('RO: Edit RO lengkap (0102)', () => {
  it('header, item (qty ↔ sisa MT, hapus, tambah, rincian paket), discount %, notes; terkunci setelah RN', async () => {
    const a = await roMtItem('2606672-4', 3), b = await roMtItem('2606672-4', 2), c = await roMtItem('2606672-4', 1)
    const ro = await t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'Vendor Lama' }, [{ mt_item_id: a, qty: 1, unit_price: 100 }, { mt_item_id: b, qty: 2, unit_price: 50 }]])
    const its = await t.as<{ id: string }>(u.purchasing, 'select id from public.ro_items where ro_id = $1 order by line_no', [ro])
    const ord = async (mi: string) => Number((await t.one<{ q: string }>(u.purchasing, 'select qty_ordered::text q from public.mt_items where id = $1', [mi])).q)
    await fails(t.rpc(u.store, 'ro_update', [ro, { header: { buyer: 'X' } }, null]), /Akses ditolak/)
    await fails(t.rpc(u.purchasing, 'ro_update', [ro, {}, [{ id: its[0].id, qty: 4, unit_price: 100 }]]), /melebihi sisa MT/)
    await fails(t.rpc(u.purchasing, 'ro_update', [ro, {}, [{ id: its[0].id, qty: 1, unit_price: 100, package_detail: true }, { id: its[1].id, qty: 2, unit_price: 50 }]]), /Item pertama/)
    // qty item 1 → 3, item 2 dihapus (qty kembali ke MT), item baru dari MT c sebagai rincian paket
    await t.rpc(u.purchasing, 'ro_update', [ro, { header: { vendor_name: 'Vendor Baru', buyer: 'SGT', comments: ['A', ' ', 'B'], item_notes: [' Paket ', '', 'Kedua'], vat_rate: 11 }, disc: { pct: 10 } },
      [{ id: its[0].id, qty: 3, unit_price: 1000, sn: ' SN-1 ', remarks: 'PLATING' }, { mt_item_id: c, qty: 1, unit_price: 77, package_detail: true, description: 'BLADE CLAMP' }]])
    expect(await ord(a)).toBe(3); expect(await ord(b)).toBe(0); expect(await ord(c)).toBe(1)
    expect(await t.one(u.purchasing, 'select vendor_name, buyer, comments, item_notes, vat_rate::text v, disc_pct::text p, discount::text d from public.repair_orders where id = $1', [ro]))
      .toEqual({ vendor_name: 'Vendor Baru', buyer: 'SGT', comments: ['A', 'B'], item_notes: ['Paket', 'Kedua'], v: '11.00', p: '10.0000', d: '300.00' })
    expect((await t.as<{ line_no: number; sn: string; p: string; d: boolean; description: string }>(u.purchasing, 'select line_no, sn, unit_price::text p, package_detail d, description from public.ro_items where ro_id = $1 order by line_no', [ro]))
      .map((r) => [r.line_no, r.sn, Number(r.p), r.d])).toEqual([[1, 'SN-1', 1000, false], [2, '', 0, true]])
    expect((await t.one<{ n: number }>(u.purchasing, `select count(*)::int n from public.audit_log where doc_id = $1 and action = 'Edit'`, [ro])).n).toBe(1)
    // setelah RN: qty / tambah / hapus / vendor terkunci; harga & isian lain tetap dapat diubah
    const ri = await t.as<{ id: string }>(u.store, 'select id from public.ro_items where ro_id = $1 order by line_no', [ro])
    await t.rpc(u.store, 'rn_create', [{ source: 'RO', ro_id: ro }, [{ ro_item_id: ri[0].id, qty: 1 }]])
    await fails(t.rpc(u.purchasing, 'ro_update', [ro, {}, [{ id: ri[0].id, qty: 2, unit_price: 1000 }, { id: ri[1].id, qty: 1, unit_price: 0, package_detail: true }]]), /penerimaan barang/)
    await fails(t.rpc(u.purchasing, 'ro_update', [ro, {}, [{ id: ri[0].id, qty: 3, unit_price: 1000 }]]), /tidak dapat dihapus/)
    await fails(t.rpc(u.purchasing, 'ro_update', [ro, { header: { vendor_name: 'Lain' } }, null]), /vendor tidak dapat diganti/)
    await t.rpc(u.purchasing, 'ro_update', [ro, { header: { terms: '30 DAYS' } }, [{ id: ri[0].id, qty: 3, unit_price: 1200 }, { id: ri[1].id, qty: 1, unit_price: 0, package_detail: true }]])
    expect(await t.one(u.purchasing, 'select terms, discount::text d from public.repair_orders where id = $1', [ro])).toEqual({ terms: '30 DAYS', d: '360.00' })
  })
})

describe('Laporan US Component (0107)', () => {
  it('us_component_report: dokumen terkait + riwayat progress; terbaca pembaca US Component saja', async () => {
    type Rep = { links: { id: string; rn_no: string; jo_no: string | null; mt_total: number; ros: unknown[]; dos: { no: string; date: string }[]; pdr_open: number }[]; history: { id: string; by: string; progress: number | null; note: string }[] }
    for (const r of ['ppic_workshop', 'ppic_hangar', 'maintenance_manager'] as const) {
      const d = await t.rpc<Rep>(u[r], 'us_component_report', [])
      expect(d.links.length).toBe((await t.sql<{ n: number }>('select count(*)::int n from public.us_components'))[0].n)
      const k = d.links.find((x) => x.id === id.comp)!
      const db = (await t.sql<{ jo: string; rn: string; dono: string; mt: number }>(`select j.jo_no jo, n.no rn, (select o.no from public.delivery_orders o where o.us_component_id = c.id) dono,
        (select count(*)::int from public.material_tickets m where m.jo_id = c.jo_id) mt from public.us_components c join public.job_orders j on j.id = c.jo_id join public.receiving_notices n on n.id = c.rn_id where c.id = $1`, [id.comp]))[0]
      expect(k).toMatchObject({ jo_no: db.jo, rn_no: db.rn, mt_total: db.mt }); expect(k.dos.map((x) => x.no)).toEqual([db.dono])
      expect(d.history.some((h) => h.id === id.comp && h.note === 'Tunggu O-ring' && Number(h.progress) > 0)).toBe(true)
    }
    await fails(t.rpc(u.sales, 'us_component_report', []), /Akses ditolak/)
  })
})

describe('Kunci stok MT sejak stock check (0108)', () => {
  let pn = ''; const S = 'S-LOCK'
  const mk = async (qty: number, by: string = u.production) => {
    const mt = await t.rpc<string>(by, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: by === u.store ? 'FLOATING' : 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: pn, qty }]])
    const i = await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [mt])
    const no = (await t.one<{ no: string }>(u.store, 'select no from public.material_tickets where id = $1', [mt])).no
    return { mt, i: i.id, no }
  }
  const check = (x: { mt: string; i: string }, qty: number) => t.rpc(u.store, 'mt_stock_check', [x.mt, [{ item_id: x.i, qty_available: qty }]])
  const ok = (x: { mt: string }) => t.rpc(u.maintenance_manager, 'mt_decide', [x.mt, 'Approved', ''])
  const issue = (x: { mt: string; i: string }, qty: number) => t.rpc<string>(u.store, 'pl_issue', [x.mt, { name: 'Andi' }, [{ mt_item_id: x.i, qty }]])
  const row = () => t.one(u.store, 'select qty_available::int av, qty_onhand::int phy, qty_locked_mt::int mt, qty_reserved::int res from public.v_stock_summary where part_number_id = $1', [pn])
  const limit = async (x: { mt: string }) => Number((await t.one<{ m: string }>(u.store, 'select max_issue::text m from public.mt_stock_issue($1)', [x.mt])).m)
  let a: Awaited<ReturnType<typeof mk>>; let b: typeof a

  it('Available turun saat stock check, stok fisik tetap; MT lain tidak dapat menjanjikan atau mengeluarkan stok terkunci', async () => {
    pn = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('${S}', 'Lock', 'EA', 'CONSUMABLE') returning id`)).id
    // dua lot: pengeluaran satu baris dapat terpecah ke beberapa lot
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO LOCK' }, [{ part_number_id: pn, qty: 2, sn: '' }, { part_number_id: pn, qty: 3, sn: '' }]])
    expect(await row()).toEqual({ av: 5, phy: 5, mt: 0, res: 0 })
    a = await mk(3); b = await mk(4)
    await check(a, 3)
    expect(await row()).toEqual({ av: 2, phy: 5, mt: 3, res: 0 })
    expect(await t.as(u.store, 'select mt_no, qty::int from public.stock_mt_locks($1)', [pn])).toEqual([{ mt_no: a.no, qty: 3 }])
    expect(Number(await t.rpc(u.production, 'stock_free', [pn, 'EA', null]))).toBe(2)
    await fails(check(b, 4), /melebihi|bebas/)
    await check(b, 2)
    expect(await row()).toEqual({ av: 0, phy: 5, mt: 5, res: 0 })
    await ok(a); await ok(b)
    expect(await limit(b)).toBe(2)
    // dokumen tanpa MT (DO ke vendor, Pick List RN RO) juga ditolak; koreksi stok tidak dibatasi
    const lot = (await t.one<{ id: string }>(u.store, 'select id from public.stock_lots where part_number_id = $1 order by qty limit 1', [pn])).id
    for (const mv of ['DELIVERY', 'ISSUE']) await fails(t.sql(`select public._lot_move($1, '${mv}', -1, 'Available', 'do', gen_random_uuid(), 'DO-X')`, [lot]), /sudah dikunci untuk MT lain/)
    await fails(issue(b, 4), new RegExp(`sebanyak 2 sudah dikunci untuk MT lain \\(${a.no}\\)`))
    expect(await row()).toEqual({ av: 0, phy: 5, mt: 5, res: 0 })   // ditolak = tidak ada yang terpotong
  })

  it('MT mengeluarkan qty kuncinya sendiri; Available tidak terpotong dua kali', async () => {
    await issue(b, 2)
    expect(await row()).toEqual({ av: 0, phy: 3, mt: 3, res: 0 })
    await fails(issue(b, 1), /sudah dikunci untuk MT lain/)
    await fails(t.rpc(u.maintenance_manager, 'mt_cancel', [b.mt, 'x']), /sudah dikeluarkan lewat Pick List/)
  })

  it('MT Approved dibatalkan pemohon / MM: qty kembali ke Available dan dapat dipakai MT lain', async () => {
    await fails(t.rpc(u.engineering, 'mt_cancel', [a.mt, 'x']), /Hanya pemohon atau Maintenance Manager/)
    await fails(t.rpc(u.maintenance_manager, 'mt_cancel', [a.mt, ' ']), /Alasan pembatalan wajib/)
    await t.rpc(u.maintenance_manager, 'mt_cancel', [a.mt, 'prioritas lain'])
    expect(await row()).toEqual({ av: 3, phy: 3, mt: 0, res: 0 })
    await fails(t.rpc(u.production, 'mt_cancel', [a.mt, 'x']), /berstatus Cancelled tidak dapat dibatalkan/)
    await issue(b, 2)   // kekurangan MT B kini boleh diambil dari stok bebas
    expect(await row()).toEqual({ av: 1, phy: 1, mt: 0, res: 0 })
  })

  it('MT dengan PO aktif tidak dapat dibatalkan; setelah PO dibatalkan boleh', async () => {
    const c = await mk(3); await check(c, 1); await ok(c)
    expect(await row()).toEqual({ av: 0, phy: 1, mt: 1, res: 0 })
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'V' }, [{ mt_item_id: c.i, qty: 2, unit_price: 1 }]])
    await fails(t.rpc(u.production, 'mt_cancel', [c.mt, 'x']), /sudah dibuatkan PO/)
    await t.sql(`update public.purchase_orders set status = 'Cancelled' where id = $1`, [po])
    await t.rpc(u.production, 'mt_cancel', [c.mt, 'batal'])
    expect(await row()).toEqual({ av: 1, phy: 1, mt: 0, res: 0 })
    expect(await t.as(u.store, 'select * from public.v_stock_reconciliation where not balanced')).toEqual([])
  })

  it('MT ditolak / ditutup melepas kunci; UOM item diganti sesudah check tidak membawa kunci lama', async () => {
    const d = await mk(1); await check(d, 1)
    await t.rpc(u.maintenance_manager, 'mt_decide', [d.mt, 'Rejected', 'tidak perlu'])
    expect(await row()).toEqual({ av: 1, phy: 1, mt: 0, res: 0 })
    const e = await mk(1); await check(e, 1); await ok(e)
    await t.rpc(u.maintenance_manager, 'mt_close', [e.mt, 'selesai'])
    expect(await row()).toEqual({ av: 1, phy: 1, mt: 0, res: 0 })
    const f = await mk(1); await check(f, 1)
    await t.sql(`update public.mt_items set uom = 'Box' where id = $1`, [f.i])
    expect(await t.one(u.store, 'select qty_available::int a, qty_stock s from public.mt_items where id = $1', [f.i])).toEqual({ a: 0, s: null })
    await t.rpc(u.production, 'mt_cancel', [f.mt, 'uji'])
  })
})

describe('Batal approval MT & approval MT RO (0109)', () => {
  const st = (m: string) => t.one(u.store, 'select stage::text s, approved_by a, approval_note n from public.material_tickets where id = $1', [m])
  const itemOf = async (m: string) => (await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [m])).id
  it('MT RO tidak dapat ditarik ke RO sebelum MM approve; PN baru: setelah didaftarkan menunggu MM, bukan otomatis Approved', async () => {
    const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'RO', mt_kind: 'RO', source: 'PRODUCTION', unit_code: 'RO' }, [{ part_number_id: id['LPS 2'], qty: 1 }]])
    const i = await itemOf(m); const ro = () => t.rpc<string>(u.purchasing, 'ro_create', [{ vendor_name: 'V' }, [{ mt_item_id: i, qty: 1 }]])
    await fails(ro(), /disetujui Maintenance Manager .*Pending Approval/)
    await fails(t.rpc(u.production, 'mt_decide', [m, 'Approved', '']), /tidak berwenang/)
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    // unapprove MT RO: kembali terkunci dari RO, dan tidak ter-approve lagi secara otomatis saat item berubah
    await t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'cek ulang'])
    await t.rpc(u.maintenance_manager, 'mt_update', [m, {}, [{ id: i, qty: 2 }]])
    expect(await st(m)).toEqual({ s: 'Pending Approval', a: null, n: 'cek ulang' })
    await fails(ro(), /Pending Approval/)
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    await ro()
    await fails(t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'x']), /sudah dibuatkan RO/)

    const n = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'RO', mt_kind: 'RO', source: 'PRODUCTION', unit_code: 'RO' }, [{ new_pn: { pn: 'RO-NEW-109', description: 'Baru', uom: 'Each', category: null }, qty: 1 }]])
    expect(await st(n)).toMatchObject({ s: 'Submitted' })
    const rq = await t.one<{ id: string }>(u.engineering, "select id from public.pn_requests where pn = 'RO-NEW-109'")
    const pn = await t.one<{ id: string }>(u.engineering, `insert into public.part_numbers (pn, description, uom, category) values ('RO-NEW-109', 'Baru', 'Each', 'CONSUMABLE') returning id`)
    await t.rpc(u.engineering, 'pn_request_resolve', [rq.id, 'register', pn.id, ''])
    expect(await st(n)).toMatchObject({ s: 'Pending Approval', a: null })
  })
  it('unapprove MT biasa: hanya MM, wajib alasan, kunci stok tetap; ditolak bila sudah ada Pick List / PO aktif', async () => {
    const pn = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('UNAPP-1', 'Unapp', 'EA', 'CONSUMABLE') returning id`)).id
    await t.rpc(u.store, 'stock_opening_create', [{ reference: 'SO UN' }, [{ part_number_id: pn, qty: 2, sn: '' }]])
    const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: pn, qty: 3 }]])
    const i = await itemOf(m); await t.rpc(u.store, 'mt_stock_check', [m, [{ item_id: i, qty_available: 2 }]])
    await fails(t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'x']), /Hanya MT Approved/)
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    await fails(t.rpc(u.production, 'mt_unapprove', [m, 'x']), /tidak berwenang/)
    await fails(t.rpc(u.maintenance_manager, 'mt_unapprove', [m, ' ']), /Alasan pembatalan approval wajib/)
    await t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'salah qty'])
    expect(await st(m)).toEqual({ s: 'Pending Approval', a: null, n: 'salah qty' })
    expect(await t.one(u.store, 'select qty_locked_mt::int k from public.v_stock_summary where part_number_id = $1', [pn])).toEqual({ k: 2 })
    await fails(t.rpc(u.store, 'pl_issue', [m, { name: 'A' }, [{ mt_item_id: i, qty: 1 }]]), /Approved|disetujui|Pending Approval/)
    await t.rpc(u.maintenance_manager, 'mt_decide', [m, 'Approved', ''])
    const po = await t.rpc<string>(u.purchasing, 'po_create', [{ vendor_name: 'V' }, [{ mt_item_id: i, qty: 1, unit_price: 1 }]])
    await fails(t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'x']), /sudah dibuatkan PO/)
    await t.sql(`update public.purchase_orders set status = 'Cancelled' where id = $1`, [po])
    await t.rpc(u.store, 'pl_issue', [m, { name: 'A' }, [{ mt_item_id: i, qty: 1 }]])
    await fails(t.rpc(u.maintenance_manager, 'mt_unapprove', [m, 'x']), /Pick List/)
  })
})

describe('MT Production jenis Inspection (0111)', () => {
  it('seri otomatis HGR', async () => {
    // 0111: Production boleh Inspection; seri selalu HGR walau kode unit lain dikirim. Store tetap tidak.
    const ins = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Inspection', mt_kind: 'Inspection', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: id['M83248/1-012'], qty: 1 }]])
    expect(await t.one(u.production, "select mt_kind, unit_code, split_part(no, '/', 4) s from public.material_tickets where id = $1", [ins])).toEqual({ mt_kind: 'Inspection', unit_code: 'HGR', s: 'HGR' })
    await t.rpc(u.production, 'mt_cancel', [ins, 'uji'])
  })
})

describe('Keterangan interchange item MT (0110)', () => {
  it('mengikuti perubahan PN terakhir dan hilang saat kembali ke PN awal', async () => {
    const pn = {} as Record<string, string>
    for (const k of ['A', 'B', 'C']) pn[k] = (await t.one<{ id: string }>(u.maintenance_manager, `insert into public.part_numbers (pn, description, uom, category) values ('ICH-${k}', 'Interchange', 'EA', 'CONSUMABLE') returning id`)).id
    const m = await t.rpc<string>(u.production, 'mt_create', [{ requirement: 'Repair', mt_kind: 'Repair', source: 'PRODUCTION', unit_code: 'BRK' }, [{ part_number_id: pn.A, qty: 1 }]])
    const i = (await t.one<{ id: string }>(u.store, 'select id from public.mt_items where mt_id = $1', [m])).id
    const edit = async (k: string, qty = 1) => {
      await t.rpc(u.maintenance_manager, 'mt_update', [m, {}, [{ id: i, part_number_id: pn[k], qty }]])
      return t.one(u.store, 'select pn, previous_pn prev, original_pn first from public.mt_items where id = $1', [i])
    }
    expect(await edit('B')).toEqual({ pn: 'ICH-B', prev: 'ICH-A', first: 'ICH-A' })
    expect(await edit('B', 2)).toEqual({ pn: 'ICH-B', prev: 'ICH-A', first: 'ICH-A' })   // hanya qty berubah: tetap
    expect(await edit('A')).toEqual({ pn: 'ICH-A', prev: '', first: '' })
    await edit('B')
    expect(await edit('C')).toEqual({ pn: 'ICH-C', prev: 'ICH-B', first: 'ICH-A' })
    expect(await edit('A')).toEqual({ pn: 'ICH-A', prev: '', first: '' })
  })
})

describe('Exim per item (0105): data Exim lama per PO/RO dipindahkan ke semua itemnya', () => {
  it('Export & Import per dokumen menjadi dua isian yang mencakup seluruh item; catatan ikut; dokumen tanpa data tidak dibuat', async () => {
    const mig = readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations/20260101010500_exim_per_item.sql'), 'utf8')
    const block = mig.slice(mig.indexOf('do $$', mig.indexOf('pindahkan data lama')), mig.indexOf('end $$;', mig.indexOf('pindahkan data lama')) + 'end $$;'.length)
    await t.sql('delete from public.exim_shipments')
    await t.sql(`update public.purchase_orders set exp_awb = '', exp_shipper = '', exp_ship_date = null, exp_freight_cost = 0, imp_awb = '', imp_shipper = '', imp_ship_date = null, imp_pib_no = '',
      imp_pib_date = null, pib_cn = '', freight_cost = 0, imp_fob_pib = 0, imp_bm = 0, imp_ppn = 0, imp_pph = 0, duty_tax = 0, ph_storage_cost = 0, exim_note = ''`)
    await t.sql(`update public.repair_orders set exp_awb = '', exp_shipper = '', exp_ship_date = null, exp_freight_cost = 0, imp_awb = '', imp_shipper = '', imp_ship_date = null, imp_pib_no = '',
      imp_pib_date = null, pib_cn = '', freight_cost = 0, imp_fob_pib = 0, imp_bm = 0, imp_ppn = 0, imp_pph = 0, duty_tax = 0, ph_storage_cost = 0, exim_note = ''`)
    await t.sql(`update public.purchase_orders set imp_awb = 'OLD-IMP', imp_bm = 70, duty_tax = 5, exim_note = 'lama' where id = $1`, [id.po])
    await t.sql(`update public.repair_orders set exp_awb = 'OLD-EXP', exp_freight_cost = 10, imp_shipper = 'DHL', exim_note = 'ro' where id = $1`, [id.ro])
    await t.sql(block)
    const sh = await t.sql<{ direction: string; awb: string; shipper: string; bm: string; note: string; n: number; docs: string }>(`
      select s.direction, s.awb, s.shipper, s.bm::text bm, s.note, count(x.*)::int n, string_agg(distinct coalesce(pi.po_id, ri.ro_id)::text, ',') docs
      from public.exim_shipments s join public.exim_shipment_items x on x.shipment_id = s.id
      left join public.po_items pi on pi.id = x.po_item_id left join public.ro_items ri on ri.id = x.ro_item_id
      group by s.id order by s.awb`)
    const n = await t.sql<{ p: number; r: number }>('select (select count(*) from public.po_items where po_id = $1)::int p, (select count(*) from public.ro_items where ro_id = $2)::int r', [id.po, id.ro])
    expect(sh).toEqual([
      { direction: 'import', awb: '', shipper: 'DHL', bm: '0.00', note: 'ro', n: n[0].r, docs: id.ro },
      { direction: 'export', awb: 'OLD-EXP', shipper: '', bm: '0.00', note: '', n: n[0].r, docs: id.ro },
      { direction: 'import', awb: 'OLD-IMP', shipper: '', bm: '70.00', note: 'lama', n: n[0].p, docs: id.po },
    ])
  })
})
