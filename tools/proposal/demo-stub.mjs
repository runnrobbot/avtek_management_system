// Server stub KHUSUS untuk mengambil screenshot proposal. Data di sini adalah ILUSTRASI tampilan,
// bukan data operasional, dan tidak dipakai aplikasi. Jalankan: node tools/proposal/demo-stub.mjs [role]
import http from 'node:http'
const role = process.argv[2] || 'maintenance_manager'
const now = Date.now(), day = 864e5
const d = (n) => new Date(now - n * day).toISOString().slice(0, 10)
const ts = (n, h = 9) => new Date(now - n * day + h * 36e5).toISOString()
const uid = (p, i) => `${p.padEnd(8, '0')}-0000-0000-0000-${String(i).padStart(12, '0')}`
const profile = { id: '00000000-0000-0000-0000-000000000001', email: 'manager@avtektransutama.com', full_name: 'Maintenance Manager', title: 'Maintenance Manager', role, active: true, created_at: ts(200) }

const customers = [
  ['AFI', 'PT. AIRFAST INDONESIA', 'Civil', 'Jl. Marsekal Suryadarma No. 8\nTangerang 15129 - Indonesia'],
  ['NAM', 'PT. NAM AIR', 'Civil', 'Gedung Sriwijaya Air, Jl. Marsekal Suryadarma\nTangerang'],
  ['PEL', 'PT. PELITA AIR SERVICE', 'Civil', 'Jl. Abdul Muis No. 52-56A\nJakarta Pusat'],
  ['TNI', 'SKADRON UDARA 31', 'Military', 'Lanud Halim Perdanakusuma\nJakarta Timur'],
  ['SJY', 'PT. SRIWIJAYA AIR', 'Civil', 'Jl. Marsekal Suryadarma No. 1\nTangerang'],
].map(([code, name, category, address], i) => ({ id: uid('c', i + 1), code, name, category, address, contact: 'Procurement', phone: '(021) 520-0696', email: 'procurement@example.co.id', active: true, created_at: ts(300) }))

const pnDefs = [
  ['2606672-4', 'BRAKE ASSY', 'ROTABLE', 'EA', 'BENDIX'], ['010-01518-02', 'GARMIN AERA 660', 'ROTABLE', 'UNIT', 'GARMIN'],
  ['M83248/1-012', 'O-RING', 'CONSUMABLE', 'EA', 'PARKER'], ['MOBIL JET OIL II', 'SYNTHETIC TURBINE OIL', 'CHEMICAL', 'CAN', 'EXXONMOBIL'],
  ['MS21042L3', 'NUT, SELF LOCKING', 'CONSUMABLE', 'EA', 'SPS'], ['3214552-1', 'STARTER GENERATOR', 'ROTABLE', 'EA', 'SAFRAN'],
  ['AN960C10L', 'WASHER, FLAT', 'CONSUMABLE', 'EA', 'GENERIC'], ['5052-H32 SHEET', 'ALUMINIUM SHEET 0.040"', 'RAW MATERIAL', 'SHT', 'ALCOA'],
  ['PR-1440B2', 'SEALANT, FUEL TANK', 'CHEMICAL', 'KIT', 'PPG'], ['066-01031-0101', 'TRANSPONDER KT 76C', 'ROTABLE', 'EA', 'BENDIX/KING'],
  ['TQ-250', 'TORQUE WRENCH 25-250 IN-LB', 'TOOLS', 'EA', 'CDI'], ['C-6550-1', 'BATTERY ELT', 'ROTABLE', 'EA', 'ARTEX'],
]
const part_numbers = pnDefs.map(([pn, description, category, uom, manufacturer], i) => ({ id: uid('a', i + 1), pn, description, alt_pn: '', manufacturer, uom, category, type_code: category === 'ROTABLE' ? 'ROT' : category === 'CONSUMABLE' ? 'CON' : null, effectivity: 'ATR 72 / C-212', specification: '', remarks: '', active: true, created_at: ts(250), updated_at: ts(20) }))
const v_stock_summary = part_numbers.map((p, i) => ({ part_number_id: p.id, pn: p.pn, description: p.description, alt_pn: '', uom: p.uom, category: p.category, type_code: p.type_code, qty_available: [2, 1, 240, 36, 500, 0, 800, 12, 6, 1, 3, 4][i], qty_expired: i === 8 ? 2 : 0, qty_hold: i === 5 ? 1 : i === 2 ? 20 : 0, lot_count: [2, 1, 4, 3, 2, 1, 2, 1, 2, 1, 3, 2][i] }))

const snap = (c) => ({ name: c.name, code: c.code, category: c.category, address: c.address, contact: c.contact, phone: c.phone, email: c.email })
const qDefs = [
  ['SQ', 'SQ.012/2026', 0, 'Pengadaan Garmin AERA 660', 'Approved', 2], ['SQ', 'SQ.011/2026', 3, 'Pengadaan O-Ring & Seal Kit', 'Submitted', 5],
  ['SQ', 'SQ.010/2026', 4, 'Battery ELT C-6550-1', 'Draft', 1], ['RQ', 'RQ.441/2026', 1, 'Overhaul Brake Assy ATR 72', 'Approved', 7],
  ['RQ', 'RQ.440/2026', 2, 'Repair Starter Generator', 'Submitted', 9], ['RQ', 'RQ.439/2026', 3, 'Inspection Transponder KT 76C', 'Approved', 12],
  ['SQ', 'SQ.009/2026', 1, 'Fuel Tank Sealant PR-1440', 'Rejected', 15],
]
const quotations = qDefs.map(([type, no, ci, subject, status, ago], i) => ({ id: uid('b', i + 1), no, type, quote_date: d(ago), customer_id: customers[ci].id, customer_snapshot: snap(customers[ci]), civ_mil: customers[ci].category, subject, shop: type === 'RQ' ? 'Workshop' : null, reference: 'by Email', valid_until: d(ago - 30), attention: 'Bapak Donny Vebry Armansyah', payment_terms: 'Cash In Advance', prepared_by_name: 'Doti', conditions: ['Leadtimes set by OEM/Distributor for backordered spares', 'AOG service available upon request - add’l fees will apply', 'All parts quoted are subject to prior sales', 'Franco : Jakarta'], tax_rate: 11, currency: 'IDR', status, customer_approval_date: status === 'Approved' ? d(ago - 1) : null, customer_approval_ref: status === 'Approved' ? 'PO Customer via email' : '', status_note: '', created_by: profile.id, created_at: ts(ago), updated_at: ts(ago) }))
const quotation_items = [
  { quotation_id: quotations[0].id, pn: '010-01518-02', description: 'Garmin AERA 660', qty: 1, uom: 'Unit', unit_price: 26182500, tat: '7 Days', cond: 'NE', p: 1 },
  { quotation_id: quotations[0].id, pn: 'C-6550-1', description: 'Battery ELT', qty: 2, uom: 'EA', unit_price: 4850000, tat: '14 Days', cond: 'NE', p: 11 },
  { quotation_id: quotations[3].id, pn: '2606672-4', description: 'BRAKE ASSY - Overhaul', qty: 1, uom: 'EA', unit_price: 38500000, tat: '21 Days', cond: '', p: 0 },
].map((x, i) => ({ id: uid('e', i + 1), line_no: i + 1, part_number_id: part_numbers[x.p].id, note: '', ...x, p: undefined }))

const material_tickets = [
  ['0012/', 'BRK', 'Pending Approval', 'Urgent', 'RQ', 0], ['0011/', 'SLS', 'Submitted', 'Normal', 'SQ', 1], ['0010/', 'HGR', 'Approved', 'AOG', 'PPIC_HANGAR', 2],
  ['0009/', 'PRD', 'Approved', 'Normal', 'PRODUCTION', 3], ['0008/', 'STR', 'Closed', 'Normal', 'FLOATING', 6], ['0007/', 'BRK', 'Closed', 'Normal', 'RQ', 9],
].map(([n, unit, stage, priority, source, ago], i) => ({ id: uid('f', i + 1), no: `${n}${d(ago).slice(5, 7)}/26/MT/${unit}`, mt_date: d(ago), source, unit_code: unit, quotation_id: null, jo_id: null, priority, ecd: d(ago - 10), header_pn: '2606672-4', header_sn: 'BC1047', note: '', stage, requested_by: profile.id, requested_by_name: ['PPIC Workshop', 'Sales', 'PPIC Hangar', 'Production', 'Store', 'PPIC Workshop'][i], checked_at: ts(ago), approved_by_name: ['Approved', 'Closed'].includes(stage) ? 'Maintenance Manager' : null, approved_at: null, approval_note: '', created_at: ts(ago) }))
const mt_items = [
  { mt_id: material_tickets[0].id, p: 2, qty_request: 12, qty_available: 240, supplier: '' }, { mt_id: material_tickets[0].id, p: 4, qty_request: 24, qty_available: 500, supplier: '' },
  { mt_id: material_tickets[0].id, p: 5, qty_request: 1, qty_available: 0, supplier: 'Order ke vendor' },
].map((x, i) => ({ id: uid('g', i + 1), line_no: i + 1, part_number_id: part_numbers[x.p].id, pn: part_numbers[x.p].pn, description: part_numbers[x.p].description, alt_pn: '', sn: '', uom: part_numbers[x.p].uom, qty_issued: 0, qty_returned: 0, qty_ordered: 0, qty_received: 0, remarks: '', ...x, p: undefined }))

const purchase_orders = [['PO.015', 'Textron Aviation', 'Issued', 'USD', 1], ['PO.014', 'Aviall Services', 'Partially Received', 'USD', 4], ['PO.013', 'PT. Dirgantara Supplies', 'Received', 'IDR', 8], ['PO.012', 'Satair Pte Ltd', 'Received', 'USD', 13]]
  .map(([n, v, status, currency, ago], i) => ({ id: uid('h', i + 1), no: `${n}.${d(ago).slice(5, 7)}.2026`, po_date: d(ago), reference: '', vendor_name: v, vendor_lines: [v], buyer: 'Purchasing', ship_via: 'DHL', method: 'Air', terms: 'NET 30', fob: 'Origin', currency, comments: '', internal_ref: material_tickets[0].no, other_amount: 0, vat_rate: 11, internal_note: '', status, cancel_reason: '', created_at: ts(ago), ship_attn: 'Logistic Bizhub', signer_name: 'Harjady Halim', signer_title: 'Director', imp_shipper: i === 0 ? 'DHL Express' : '', imp_awb: i === 0 ? '2190978300' : '', imp_ship_date: i === 0 ? d(0) : null, exim_note: i === 0 ? 'PIB 000123 · clearance Soekarno-Hatta' : '' }))
const repair_orders = [['RO.006', 'Precision Rewind', 'Issued', 2], ['RO.005', 'Safran Electrical & Power', 'Partially Received', 10], ['RO.004', 'Honeywell Singapore', 'Received', 25]]
  .map(([n, v, status, ago], i) => ({ id: uid('i', i + 1), no: `${n}.${d(ago).slice(5, 7)}.2026`, ro_date: d(ago), reference: '', vendor_name: v, vendor_lines: [v], bill_lines: [], ship_lines: [], buyer: 'Purchasing', ship_via: 'DHL', method: 'Air', terms: 'NET 30', fob: '', scope: 'Overhaul', comments: [], discount: 0, vat_rate: 11, us_component_id: null, jo_id: null, status, created_at: ts(ago) }))
const receiving_notices = [['001', 'PO', 'Textron Aviation', 'Pending Inspection', 0], ['002', 'US', 'PT. NAM AIR', 'Recorded', 1], ['003', 'RO', 'Safran Electrical & Power', 'Hold', 3], ['004', 'PO', 'Aviall Services', 'Completed', 5]]
  .map(([n, source, supplier, status, ago], i) => ({ id: uid('j', i + 1), no: `${n}/${d(ago).slice(5, 7)}/26/RN/${source === 'US' ? 'US' : 'SS'}`, rn_date: d(ago), source, po_id: null, ro_id: null, customer_id: null, supplier, your_ref: 'INV-2026-0' + (88 + i), your_ref_date: d(ago), our_ref: purchase_orders[i % 4].no, our_ref_date: d(ago + 3), missing_items: [], docs_received: { po: true, dn: true, tag: true, other: false }, nonconformity: '', suggestion: '', status, received_by_name: 'Store', created_at: ts(ago) }))
const usDefs = [['BRAKE ASSY', '2606672-4', 'BC1047', 1, 'WIP', 'SVC'], ['STARTER GENERATOR', '3214552-1', 'SG2231', 2, 'At Vendor', 'Not Assessed'], ['TRANSPONDER KT 76C', '066-01031-0101', 'KT88213', 0, 'Awaiting Parts', 'Not Assessed'], ['BATTERY ELT', 'C-6550-1', 'ELT0912', 4, 'Completed', 'SVC'], ['FUEL CONTROL UNIT', '3244786-3', 'FCU1180', 3, 'At Workshop', 'Not Assessed'], ['WHEEL ASSY MLG', 'C20407000', 'W5521', 1, 'Delivered', 'SVC']]
const us_components = usDefs.map(([description, pn, sn, ci, status, svc], i) => ({ id: uid('k', i + 1), received_date: d(5 + i * 3), rn_id: receiving_notices[1].id, rn_item_id: uid('k9', i), customer_id: customers[ci].id, customer_name: customers[ci].name, civ_mil: customers[ci].category, description, pn, sn, manufacturer: 'OEM', reason: 'U/S - removed for overhaul', docs_attached: ['Unserviceable Tag'], manual_ref: 'CMM 32-42-01', capability: 'Capable', shop: 'Wheel & Brake', shop_line: 'Workshop', scope: 'Overhaul', status, svc, svc_date: svc === 'SVC' ? d(1) : null, svc_note: '', release_docs_by: null, release_docs_at: null, release_auth_by: null, release_auth_at: null, mh_plan: 24, mh_actual: [18, 0, 6, 22, 2, 23][i], production_stages: {}, target_svc: d(-10 + i), project_code: '', customer_wo: 'WO/IN51' + i, quotation_id: null, jo_id: null, stage_note: '', created_at: ts(5 + i * 3), updated_at: ts(i) }))
const job_orders = us_components.slice(0, 4).map((u, i) => ({ id: uid('l', i + 1), jo_no: `JO.${120 + i}/WS/2026`, jo_date: d(4 + i * 3), ecd: d(-14 + i), quotation_id: quotations[3].id, forward_id: null, us_component_id: u.id, customer_id: u.customer_id, customer_name: u.customer_name, cust_ro: u.customer_wo, amendment: 'NIL', part_description: u.description, pn: u.pn, sn: u.sn, qty_text: '1 EA', main_work: 'Overhaul per CMM', additional_work: '', civ_mil: u.civ_mil, shop: 'Workshop', wo: '', status: i === 3 ? 'Closed' : 'Open', created_at: ts(4 + i * 3) }))
const pick_lists = [['PL-0021', 'ISSUE', 'Issued', 0], ['PL-0020-R', 'RETURN', 'Pending Verification', 1], ['PL-0019', 'ISSUE', 'Issued', 3]].map(([n, kind, status, ago], i) => ({ id: uid('m', i + 1), no: `${n}/${d(ago).slice(5, 7)}/26`, kind, pl_date: d(ago), mt_id: material_tickets[2].id, jo_id: null, ref_issue_id: null, name: 'Teknisi Workshop', wo: '', take_at: 'Store', return_at: 'Store', categories: ['CONSUMABLE'], received_by_name: 'Production', on_duty_name: 'Store', status, verified_condition: null, note: '', created_at: ts(ago), verified_at: null }))
const delivery_orders = [['001', 'US Component', 'PT. SRIWIJAYA AIR', 2], ['002', 'Material', 'PT. AIRFAST INDONESIA', 6]].map(([n, kind, to, ago], i) => ({ id: uid('n', i + 1), no: `${n}/${d(ago).slice(5, 7)}/26/DO`, do_date: d(ago), kind, deliver_to: to, your_ref: 'WO/IN515', our_ref: '', docs_shipped: { 'FAA 8130-3': true }, comment: '', received_by_name: '', shipped_by_name: 'Store', us_component_id: null, created_at: ts(ago) }))
const mv = [['RECEIPT', 24, 'rn', 0], ['ISSUE', -12, 'pl', 0], ['RECEIPT', 120, 'rn', 2], ['ISSUE', -36, 'pl', 3], ['RECEIPT_HOLD', 20, 'rn', 3], ['RETURN', 4, 'pl', 5], ['ISSUE', -48, 'pl', 8], ['OPENING', 300, 'so', 20], ['REJECT', -2, 'rn', 6]]
const stock_ledger = mv.map(([movement, qty, doc_type, ago], i) => ({ id: 900 - i, at: ts(ago, 10), part_number_id: part_numbers[i % 5].id, lot_id: uid('o', i), movement, qty, lot_status_after: movement.includes('HOLD') ? 'Hold' : 'Available', lot_qty_after: 100, doc_type, doc_id: uid('o', i), doc_no: doc_type === 'rn' ? receiving_notices[i % 4].no : doc_type === 'pl' ? pick_lists[i % 3].no : 'SO-001/01/26', jo_id: null, mt_id: null, note: '', created_by: profile.id }))
const audit_log = [
  ['Approve', 'mt', material_tickets[2].no, 'Pending Approval', 'Approved', 'Maintenance Manager', 'maintenance_manager', 0],
  ['Stock Check', 'mt', material_tickets[0].no, 'Submitted', 'Pending Approval', 'Store', 'store', 0],
  ['Create', 'po', purchase_orders[0].no, null, 'Issued', 'Purchasing', 'purchasing', 1],
  ['Inspect', 'rn', receiving_notices[3].no, 'Pending Inspection', 'Completed', 'Store', 'store', 1],
  ['Customer Approval', 'quotation', quotations[0].no, 'Submitted', 'Approved', 'Sales', 'sales', 1],
  ['Create', 'jo', job_orders[0].jo_no, null, 'Open', 'PPIC Workshop', 'ppic_workshop', 2],
  ['Update Progress', 'us', 'BC1047', 'At Workshop', 'WIP', 'Production', 'production', 2],
  ['Create', 'ro', repair_orders[0].no, null, 'Issued', 'Purchasing', 'purchasing', 2],
  ['Issue', 'pl', pick_lists[0].no, null, 'Issued', 'Store', 'store', 3],
  ['Create', 'do', delivery_orders[0].no, null, 'Shipped', 'Store', 'store', 3],
].map(([action, doc_type, doc_no, from_status, to_status, user_name, user_role, ago], i) => ({ id: 500 - i, at: ts(ago, 14 - i), user_id: profile.id, user_name, user_role, action, doc_type, doc_id: null, doc_no, from_status, to_status, related: null, details: {} }))

// ---- Quality System, PDR, dan akses per divisi (ilustrasi) ----
const qs_authorizations = [
  ['AVT-021', 'Andi Saputra', 'Inspector', 'Certifying Staff & Inspector', 'AMEL-1234', 'B1', -20, 'AVT/CS/021', 400, 'Wheel & Brake, Electrical'],
  ['AVT-034', 'Budi Hartono', 'Certifying Staff', 'Certifying Staff', 'AMEL-5678', 'A1', 12, 'AVT/CS/034', 300, 'Starter Generator'],
  ['AVT-040', 'Citra Lestari', 'Inspector', 'Inspector', '', '', null, 'AVT/IN/040', 700, 'Receiving Inspection'],
  ['AVT-052', 'Dedi Kurnia', 'Inspector', 'Inspector', '', '', null, 'AVT/IN/052', -25, 'Avionics'],
].map(([emp_no, name, position, auth_type, license_no, license_category, lic, auth_no, au, auth_scope], i) => {
  const license_expiry = lic === null ? null : d(-lic); const auth_expiry = d(-au)
  const next_due = [license_expiry, auth_expiry].filter(Boolean).sort()[0]
  return { id: uid('q', i + 1), emp_no, name, position, auth_type, license_no, license_category, license_expiry, auth_no, auth_scope, auth_issued: d(300), auth_expiry, roster: 'Shift pagi · Workshop', status: 'Active', remarks: '', next_due, updated_at: ts(i) }
})
const pdrs = [{ id: uid('r', 1), no: `001/${d(0).slice(5, 7)}/26/PDR`, pdr_date: d(0), status: 'Open', rn_id: receiving_notices[0].id, rn_item_id: uid('r9', 1), po_id: purchase_orders[0].id, jo_id: job_orders[0].id, us_component_id: us_components[0].id, part_number_id: part_numbers[0].id,
  jo_no: job_orders[0].jo_no, wo_no: 'WO/IN510', part_name: 'BRAKE ASSY', pn: '2606672-4', sn: 'BC1047', part_req_no: material_tickets[0].no, supplier: 'PT. NAM AIR', buyer_code: 'FRM', po_no: '', total_received: 1, total_rejected: 1, inspection_stamp: 'INS-07', area: 'Wheel & Brake',
  description: 'Wear pin out of limit, heat stack shows cracking on rotor disc.', rec_retest: false, rec_rts: false, rec_scrap: false, rec_cust_disp: true, rec_completed: false, routing_to: 'Engineering',
  test_result: 'Wear pin 0.12 in (limit 0.25 in). Crack 18 mm on rotor #3.', disposition: 'Customer disposition: replace heat stack.', corrective_action: 'Quotation tambahan untuk heat stack dikirim ke customer.',
  qs_name: 'Andi Saputra', qs_signature: null, qs_at: ts(0, 10), logistic_name: 'Idris', logistic_signature: null, logistic_at: ts(0, 11), qa_name: '', qa_signature: null, qa_date: null, add_name: '', add_signature: null, add_date: null, cancel_reason: '', created_at: ts(0), updated_at: ts(0) }]
const PAGES = ['part_number', 'customer', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'stock', 'ledger', 'so', 'us', 'jo', 'qs', 'pdr']
const DIVS = ['sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality']
const prodOn = new Set(['mt', 'pl', 'us', 'jo', 'part_number', 'customer', 'stock'])
const role_access_matrix = DIVS.flatMap((r) => PAGES.map((pg) => ({ role: r, page: pg, enabled: r === 'production' ? prodOn.has(pg) : true, is_default: true })))
const T = { qs_authorizations, pdrs, profiles: [profile], customers, part_numbers, v_stock_summary, quotations, quotation_items, material_tickets, mt_items, purchase_orders, repair_orders, receiving_notices, us_components, job_orders, pick_lists, delivery_orders, stock_ledger, audit_log }
const strip = (v) => decodeURIComponent(v).replace(/^"|"$/g, '')
function filter(rows, params) {
  for (const [k, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'or', 'and'].includes(k)) continue
    const m = /^(not\.)?(eq|neq|gt|gte|lt|lte|in|is|ilike|like)\.(.*)$/.exec(raw); if (!m) continue
    const [, neg, op, v0] = m; const v = strip(v0)
    const test = (x) => {
      const a = x?.[k]
      switch (op) {
        case 'eq': return String(a) === v; case 'neq': return String(a) !== v
        case 'gt': return a > (isNaN(+v) ? v : +v); case 'gte': return a >= (isNaN(+v) ? v : +v); case 'lt': return a < (isNaN(+v) ? v : +v); case 'lte': return a <= (isNaN(+v) ? v : +v)
        case 'in': return v.replace(/^\(|\)$/g, '').split(',').map(strip).includes(String(a))
        case 'is': return v === 'null' ? a == null : String(a) === v
        default: return true
      }
    }
    rows = rows.filter((x) => (neg ? !test(x) : test(x)))
  }
  return rows
}
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,HEAD,OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range' }
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const send = (code, body, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...cors, ...extra }); res.end(body === undefined ? '' : JSON.stringify(body)) }
  if (url.pathname.startsWith('/auth/v1/user')) return send(200, { id: profile.id, email: profile.email, aud: 'authenticated', role: 'authenticated' })
  if (url.pathname.startsWith('/auth/v1')) return send(200, {})
  if (url.pathname === '/rest/v1/rpc/role_access_matrix') return send(200, role_access_matrix)
  if (url.pathname.startsWith('/rest/v1/rpc/')) return send(200, url.pathname.endsWith('stock_available') ? 0 : null)
  if (url.pathname.startsWith('/rest/v1/')) {
    const t = url.pathname.slice(9); const single = (req.headers.accept || '').includes('vnd.pgrst.object')
    let rows = filter(T[t] ?? [], [...url.searchParams.entries()])
    const sel = url.searchParams.get('select') || ''
    if (sel.includes('part_numbers(')) rows = rows.map((r) => ({ ...r, part_numbers: part_numbers.find((p) => p.id === r.part_number_id) ?? null }))
    if (sel.includes('purchase_orders(')) rows = rows.map((r) => ({ ...r, purchase_orders: purchase_orders[0] }))
    if (sel.includes('material_tickets(')) rows = rows.map((r) => ({ ...r, material_tickets: material_tickets[0] }))
    if (sel.includes('quotations(')) rows = rows.map((r) => ({ ...r, quotations: quotations.find((q) => q.id === r.quotation_id) ?? null }))
    const o = url.searchParams.get('order'); if (o) { const [col, dir] = o.split(',')[0].split('.'); rows = [...rows].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (dir === 'desc' ? -1 : 1)) }
    if (single) return rows[0] ? send(200, rows[0]) : send(406, { code: 'PGRST116', message: 'Data tidak ditemukan (stub)' })
    const n = rows.length
    return send(200, req.method === 'HEAD' ? undefined : rows, { 'Content-Range': n ? `0-${n - 1}/${n}` : '*/0' })
  }
  send(404, { message: 'stub' })
}).listen(54321, () => console.log(`demo stub :54321 role=${role}`))
