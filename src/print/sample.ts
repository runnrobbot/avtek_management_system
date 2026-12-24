import { bindDO, bindJO, bindRN, bindRO, bindRQ, bindSQ, PO_DEFAULTS, type DOPrint, type JOPrint, type MTPrint, type PLPrint, type POPrint, type RNPrint, type ROPrint, type RQPrint, type SQPrint } from '@/forms/dto'
import type { Bound } from '@/forms/GridForm'
import { DEFAULT_ISSUER } from '@/lib/quotation'
import type { Pdr } from '@/lib/types'
import type { DocBuild, DocPage } from './Docs'
import { PAGES, printCode, type DocKind } from './pages'

/* Preview Form (Administrasi): setiap form cetak dengan isian contoh atau kosong. Semua nama, nomor, dan harga di sini karangan;
   tidak ada data yang dibaca dari atau ditulis ke database. Tampilannya dari PAGES, sama dengan dokumen sebenarnya. */
export type FormKey = DocKind | 'ret'
export type FormFill = 'contoh' | 'kosong'

const NO = '0000/12/26', DATE = '2026-12-01', LATER = '2026-12-31'
const VENDOR = ['CONTOH AEROSPACE PTE LTD', '10 Sample Avenue #01-01', 'Singapore 000000', 'Phone : +65 0000 0000', 'Attn : Mr. Contoh']
const CUSTOMER = ['PT CONTOH AVIASI', 'Jl. Contoh No. 1', 'Tangerang, Banten', 'Indonesia']
const BRAKE = { desc: 'MAIN WHEEL BRAKE ASSY', pn: 'SMP-1000-1', sn: 'SN-0001' }
const SEAL = { desc: 'PACKING, PREFORMED', pn: 'SMP-2000-12' }
const DISC = { desc: 'BRAKE DISC', pn: 'SMP-3000-3' }

/* ---------- isian contoh ---------- */
const RN: RNPrint = { no: `RN.${NO}/SS`, supplier: VENDOR[0], yourRef: 'INV-0000', yourRefDate: DATE, ourRef: `PO.${NO}`, date: '2026-12-05',
  items: [{ ...SEAL, sn: '', qty: 10, uom: 'EA', conform: true }, { ...DISC, sn: 'SN-0101', qty: 1, uom: 'EA', conform: true }, { ...DISC, sn: 'SN-0102', qty: 1, uom: 'EA', conform: false }],
  missing: [{ desc: 'BOLT', pn: 'SMP-4000-5', qty: '2 EA' }], docs: { po: true, dn: true, tag: true, other: true }, otherNote: 'Packing List', nonconf: 'S/N SN-0102: damaged packaging', suggestion: 'Return to supplier', receivedBy: 'Nama Store' }
const DO: DOPrint = { no: `DO.${NO}`, toLines: CUSTOMER, yourRef: 'WO-0000', yourRefDate: DATE, ourRef: `JO.${NO}`, ourRefDate: DATE, date: LATER, shippedBy: 'Nama Store', receivedBy: 'Nama Penerima', receivedDate: LATER, note: 'Contoh catatan pengiriman',
  items: [{ ...BRAKE, qty: 1, uom: 'EA', remarks: 'Overhauled' }, { ...DISC, sn: 'SN-0101', qty: 1, uom: 'EA', remarks: 'Repaired' }], docs: { 'Certificate of Maintenance': true, 'DGCA FORM 21-18': true, 'Tear Down Report': true } }
const JO: JOPrint = { no: 'JO.0000/01/12/26', issuedBy: 'Nama PPIC', ecd: LATER, customer: CUSTOMER[0], custRo: 'WO-0000', amend: '-', part: BRAKE.desc, pn: BRAKE.pn, sn: BRAKE.sn, qty: '1 EA', acReg: 'PK-XXX', msn: '00000', acHours: '12,345', main: 'Overhaul main wheel brake assy in accordance with CMM.', add: 'Replace all packing.', date: DATE }
const PO: POPrint = { no: `PO.${NO}`, date: DATE, ref: 'QUOTE-0000', vendorLines: VENDOR, billLines: PO_DEFAULTS.bill_lines, shipLines: PO_DEFAULTS.ship_lines, attn: 'Nama Store', buyer: 'NP', shipVia: 'Air Freight', method: 'Express', terms: 'Net 30 Days', fob: 'Origin', cur: 'USD',
  items: [{ ...SEAL, qty: 10, uom: 'EA', cond: 'NE', lead: '1 week', price: 4.5 }, { ...DISC, remarks: 'With FAA Form 8130-3', qty: 2, uom: 'EA', cond: 'OH', lead: 'Stock', price: 1250 }], itemNotes: ['Contoh notes item'],
  internalRef: `MT.${NO}/BRK`, commentLines: ['Contoh instruksi khusus untuk vendor'], externalRef: PO_DEFAULTS.external_ref, disc: 127.25, discPct: 5, vatRate: 0, shipping: 85, bank: 25, misc: 0, docs: PO_DEFAULTS.delivery_docs, signerName: 'Nama Penanda Tangan', signerTitle: 'Director' }
const RO: ROPrint = { no: `RO.${NO}`, date: DATE, ref: 'QUOTE-0000', vendorLines: VENDOR, billLines: PO_DEFAULTS.bill_lines, shipLines: PO_DEFAULTS.ship_lines, buyer: 'NP', shipVia: 'Courier', method: 'Regular', terms: 'Net 30 Days', fob: 'Origin', cur: 'IDR',
  items: [{ desc: 'CADMIUM PLATING', pn: '', sn: '', qty: 1, uom: 'LOT', remarks: 'Paket', price: 5000000 }, { ...BRAKE, qty: 1, uom: 'EA', remarks: '', price: 0, detail: true }, { ...DISC, sn: 'SN-0101', qty: 1, uom: 'EA', remarks: 'Repair', price: 2500000 }],
  commentLines: ['Contoh instruksi khusus untuk vendor'], discount: 375000, discPct: 5, vatRate: 11, itemNotes: ['Contoh notes item'], signerName: 'Nama Penanda Tangan', signerTitle: 'Director' }
const quote = { date: DATE, issuer: DEFAULT_ISSUER, customerLines: CUSTOMER, attention: 'Nama Customer', reference: 'RFQ-0000', validUntil: LATER, paymentTerms: '30 Days', preparedBy: 'Nama Sales', preparedTitle: 'Sales', customerName: 'Nama Customer', cur: 'IDR', taxRate: 11, itemNotes: ['Contoh notes item'] }
const RQ: RQPrint = { ...quote, no: `RQ.${NO}`, workPackage: { description: 'Brake Overhaul', aircraft_model: 'Sample Model', registration: 'PK-XXX', serial_number: '00000', aircraft_owner: CUSTOMER[0] },
  items: [{ ...BRAKE, qty: 1, uom: 'EA', unitPrice: 15000000, tat: '14 days' }, { ...SEAL, qty: 10, uom: 'EA', unitPrice: 75000, tat: '14 days' }], conditions: ['Franco : Jakarta', 'Warranty : 3 months'] }
const SQ: SQPrint = { ...quote, no: `SQ.${NO}`, items: [{ ...DISC, qty: 2, uom: 'EA', cond: 'NE', unitPrice: 20000000, lead: '2 weeks' }, { ...SEAL, qty: 10, uom: 'EA', cond: 'NE', unitPrice: 75000, lead: 'Stock', note: 'Ready' }], conditions: ['Franco : Jakarta', 'Price subject to change'] }
const MT: MTPrint = { date: DATE, no: `MT.${NO}/BRK`, requirement: 'Repair', jo: 'JO.0000/01/12/26', wo: 'WO-0000', customer: CUSTOMER[0], description: BRAKE.desc, pn: BRAKE.pn, sn: BRAKE.sn, ecd: LATER, requestedBy: 'Nama Pemohon', storeKeeper: 'Nama Store', approvedBy: 'Nama Maintenance Manager',
  items: [{ ...SEAL, alt: 'SMP-2000-12A', sn: '', qty: 4, issued: 4, bal: 6, remarks: '' }, { ...DISC, alt: '', sn: 'SN-0101', qty: 2, issued: 1, bal: 0, remarks: 'Contoh keterangan' }] }
const PL: PLPrint = { no: `PL.${NO}`, name: 'Nama Mekanik', jo: 'JO.0000/01/12/26', date: DATE, wo: 'WO-0000', takeAt: '08.00', returnAt: '16.00', cats: ['COMPONENT', 'SPARE PART'], items: [{ ...SEAL, qty: 4, remarks: '' }, { ...DISC, qty: 1, remarks: 'Contoh keterangan' }], receivedBy: 'Nama Mekanik', onDuty: 'Nama Store' }
const NO_PDR: Pdr = { id: '', no: '', pdr_date: '', status: 'Open', rn_id: null, rn_item_id: null, po_id: null, jo_id: null, us_component_id: null, part_number_id: null, jo_no: '', wo_no: '', part_name: '', pn: '', sn: '', part_req_no: '', supplier: '', buyer_code: '', po_no: '', total_received: null, total_rejected: null,
  inspection_stamp: '', area: '', description: '', rec_retest: false, rec_rts: false, rec_scrap: false, rec_cust_disp: false, rec_completed: false, routing_to: '', test_result: '', disposition: '', corrective_action: '', qs_name: '', qs_signature: null, qs_at: null, logistic_name: '', logistic_signature: null, logistic_at: null,
  qa_name: '', qa_signature: null, qa_date: null, add_name: '', add_signature: null, add_date: null, cancel_reason: '', created_at: '', updated_at: '', pick_list_no: '' }
const PDR: Pdr = { ...NO_PDR, no: `PDR.${NO}`, jo_no: 'JO.0000/01/12/26', wo_no: 'WO-0000', part_name: DISC.desc, pn: DISC.pn, sn: 'SN-0102', part_req_no: `MT.${NO}/BRK`, supplier: VENDOR[0], buyer_code: 'NP', po_no: `PO.${NO}`, total_received: 2, total_rejected: 1, inspection_stamp: 'QA-00', area: 'STORE',
  description: 'Damaged packaging, scratch found on disc surface.', rec_rts: true, routing_to: 'STORE', test_result: 'Visual inspection: scratch beyond limit.', disposition: 'Return to supplier.', corrective_action: 'Supplier to send replacement.', qs_name: 'Nama Quality', logistic_name: 'Nama Store', qa_name: 'Nama Quality', qa_date: '2026-12-06', add_name: 'Nama Maintenance Manager', add_date: '2026-12-06' }

/* ---------- form kosong ---------- */
/** Kosongkan sel yang oleh form selalu diisi (nol, centang bawaan, NIL) supaya bisa ditulis tangan. */
const wipe = (b: { bound: Bound; pages: number }, cells: Record<string, string>) => ({ ...b, bound: { ...b.bound, cells: { ...b.bound.cells, ...cells } } })
const none = (...a: string[]) => Object.fromEntries(a.map((k) => [k, '']))
const order = { no: '', date: '', ref: '', vendorLines: [], billLines: [], shipLines: [], buyer: '', shipVia: '', method: '', terms: '', fob: '', cur: '', items: [], commentLines: [], vatRate: 0, signerName: '', signerTitle: '' }
const quoteEmpty = { ...quote, no: '', date: '', customerLines: [], attention: '', reference: '', validUntil: '', paymentTerms: '', preparedBy: '', preparedTitle: '', customerName: undefined, cur: '', taxRate: 0, itemNotes: [], items: [], conditions: [] }
const plEmpty = (ret: boolean): PLPrint => ({ no: '', name: '', jo: '', date: '', wo: '', takeAt: '', returnAt: '', cats: [], items: [], receivedBy: '', onDuty: '', ret })
const TICK = '☐ Yes      ☐ No'

const FORMS: Record<FormKey, { title: string; contoh: () => DocPage[]; kosong: () => DocPage[] }> = {
  mt: { title: 'Material Ticket', contoh: () => PAGES.mt(MT), kosong: () => PAGES.mt({ date: '', no: '', requirement: '', jo: '', wo: '', customer: '', description: '', pn: '', sn: '', ecd: '', items: [], requestedBy: '' }) },
  po: { title: 'Purchase Order', contoh: () => PAGES.po(PO), kosong: () => PAGES.po({ ...order, attn: '', internalRef: '', externalRef: '', disc: 0, shipping: 0, bank: 0, misc: 0, docs: [] }) },
  ro: { title: 'Repair Order', contoh: () => PAGES.ro(bindRO(RO)), kosong: () => PAGES.ro(wipe(bindRO({ ...order, discount: 0 }), { ...none('I37', 'I38', 'I39', 'I40', 'I41'), E40: 'Tax PPn' })) },
  rn: { title: 'Receiving Notice', contoh: () => PAGES.rn(bindRN(RN)), kosong: () => PAGES.rn(wipe(bindRN({ no: '', supplier: '', yourRef: '', yourRefDate: '', ourRef: '', date: '', items: [], missing: [], docs: { po: false, dn: false, tag: false, other: false }, nonconf: '', suggestion: '', receivedBy: '' }),
    none('E29', 'F29', 'E30', 'F30', 'O29', 'P29', 'O30', 'P30', 'B23', 'J23'))) },
  pdr: { title: 'Product Discrepancy Report', contoh: () => PAGES.pdr(PDR), kosong: () => PAGES.pdr(NO_PDR) },
  pl: { title: 'Pick List', contoh: () => PAGES.pl(PL), kosong: () => PAGES.pl(plEmpty(false)) },
  ret: { title: 'Material Return', contoh: () => PAGES.pl({ ...PL, no: `PL.R.${NO}`, ret: true }), kosong: () => PAGES.pl(plEmpty(true)) },
  do: { title: 'Delivery Order', contoh: () => PAGES.do(bindDO(DO)), kosong: () => PAGES.do(wipe(bindDO({ no: '', toLines: [], yourRef: '', yourRefDate: '', ourRef: '', ourRefDate: '', date: '', shippedBy: '', receivedBy: '', items: [], docs: {} }),
    { F7: ':', F8: ':', F9: ':', F10: ':', ...Object.fromEntries(['D31', 'D32', 'D33', 'D34', 'G31', 'G32', 'G33'].map((k) => [k, TICK])) })) },
  jo: { title: 'Job Order', contoh: () => PAGES.jo(bindJO(JO)), kosong: () => PAGES.jo(bindJO({ no: '', issuedBy: '', ecd: '', customer: '', custRo: '', amend: '', part: '', pn: '', sn: '', qty: '', acReg: '', msn: '', acHours: '', main: '', add: '', date: '' })) },
  rq: { title: 'Repair Quotation', contoh: () => PAGES.rq(bindRQ(RQ)), kosong: () => PAGES.rq(wipe(bindRQ(quoteEmpty), { ...none('I55', 'I56', 'I57'), H56: 'Vat' })) },
  sq: { title: 'Sales Quotation', contoh: () => PAGES.sq(bindSQ(SQ)), kosong: () => PAGES.sq(wipe(bindSQ(quoteEmpty), { ...none('I28', 'I29', 'I30'), H29: 'VAT' })) },
}
export const FORM_LIST = (Object.keys(FORMS) as FormKey[]).map((key) => ({ key, title: FORMS[key].title, code: printCode(key === 'ret' ? 'pl' : key) }))

/** Contoh diberi tanda air CONTOH supaya cetakannya tidak dikira dokumen resmi; form kosong bersih. */
export function sampleDoc(key: FormKey, fill: FormFill): DocBuild {
  const f = FORMS[key]; const code = printCode(key === 'ret' ? 'pl' : key)
  return { title: f.title, code, fileName: `${code.split(' ')[0]}_${f.title}_${fill}`.replace(/[^\w.-]+/g, '_'), pages: f[fill](), mark: fill === 'contoh' ? 'CONTOH' : undefined }
}
