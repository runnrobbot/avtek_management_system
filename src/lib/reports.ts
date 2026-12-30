/**
 * Pusat Laporan (Maintenance Manager): definisi rekap tiap halaman dan pembuat file Excel / CSV.
 * Satu laporan = satu tabel database + tabel terkait (join), sehingga angkanya sama dengan halaman aslinya.
 * Kolom ditulis sebagai alamat: 'no' = kolom tabel utama, 'h.no' = kolom tabel join bernama h.
 */
import { getLang } from '@/i18n/lang'
import { tr } from '@/i18n/translate'
import { excelCsvBytes, toTsv } from '@/lib/csv'
import { fmtDate } from '@/lib/format'
import { READ, ROLE_LABEL } from '@/lib/roles'
import { usStatusLabel, svcLabel, type UsStatus } from '@/lib/types'
import { zip } from '@/lib/xlsx'
import { PALETTE, ReportSheet, writeReport, xlDate, xlDateTime, type CellStyle } from '@/lib/xlsxReport'
import { stageLabel, PROD_STAGES, stagePct } from '@/components/ProgressChart'
import { QS_REGISTERS } from '@/pages/quality/registers'

export type Row = Record<string, unknown>
type ColType = 'text' | 'date' | 'ts' | 'num' | 'money' | 'pct' | 'bool'
export interface RCol { h: string; k: string; t: ColType; w: number; /** nilai terhitung (k tetap dipakai sebagai kunci pilihan kolom) */ f?: (r: Row) => unknown; /** dokumen yang dituju sel ini: [kunci laporan, id] */ l?: (r: Row) => [string, unknown] }
/** by: kolom tabel join yang dicocokkan (bawaan id); nilai yang dimiliki lebih dari satu baris tidak dipakai. */
interface Join { as: string; table: string; on: string; by?: string }
export type Division = 'Sales' | 'Purchasing' | 'Store' | 'PPIC' | 'Production' | 'Engineering' | 'Quality' | 'Master Data' | 'Administrasi'
export interface Report {
  key: string; div: Division; title: string; /** nama sheet Excel, maks. 31 huruf */ sheet: string; table: string; joins?: Join[]; eq?: Record<string, string>; order?: string
  /** Kolom yang disaring periode; tanpa ini laporan selalu berisi posisi saat ini. */ date?: { k: string; ts?: boolean }
  status?: string; sort: string[]; cols: RCol[]
  /** Alamat id dokumen pada baris; menjadi tujuan link antar sheet. */ id?: string
}
export const DIVISIONS: Division[] = ['Sales', 'Purchasing', 'Store', 'PPIC', 'Production', 'Engineering', 'Quality', 'Master Data', 'Administrasi']

/** Nilai pada alamat 'a.b.c'. */
export const at = (r: Row, k: string): unknown => k.split('.').reduce<unknown>((o, x) => (o && typeof o === 'object' ? (o as Row)[x] : undefined), r)
const n = (v: unknown) => Number(v ?? 0) || 0
const W: Record<ColType, number> = { text: 18, date: 13, ts: 18, num: 11, money: 16, pct: 11, bool: 10 }
const c = (h: string, k: string, t: ColType = 'text', w = W[t], f?: RCol['f']): RCol => ({ h, k, t, w, f })
const j = (as: string, table: string, on: string, by?: string): Join => ({ as, table, on, by })
/** Nilai terisi pertama dari beberapa alamat. */
const first = (r: Row, ...ks: string[]) => ks.map((k) => at(r, k)).find((v) => v != null && String(v).trim() !== '')
/** Kolom yang menautkan ke dokumen: laporan tujuan dan alamat id-nya. */
const to = (col: RCol, key: string, ...ids: string[]): RCol => ({ ...col, l: (r) => [key, first(r, ...ids)] })
/** Nomor JO dan WO customer, seragam di semua laporan siklus pekerjaan. WO mengikuti Customer RO/WO pada JO; `wo` dipakai bila JO belum ada. */
const REF = (jo: string[], wo: string[] = [], joText: string[] = []): RCol[] => [
  to(c('JO No.', 'ref_jo', 'text', 22, (r) => first(r, ...jo.map((a) => a + '.jo_no'), ...joText)), 'jo', ...jo.map((a) => a + '.id')),
  c('Customer WO (RQ / SQ / WO)', 'ref_wo', 'text', 24, (r) => first(r, ...jo.flatMap((a) => [a + '.cust_ro', a + '.wo']), ...wo)),
]
/** No. RQ yang dicatat Store pada RN US Component (0142); alamat = join receiving_notices. */
const rqNo = (rn: string) => c('No. RQ', 'ref_rq', 'text', 20, (r) => at(r, rn + '.quote_ref'))
const amount = (h = 'Total Price') => c(h, 'amount', 'money', 18, (r) => Math.round(n(r.qty) * n(r.unit_price) * 100) / 100)
const yes = (v: unknown) => (v ? L('Ya') : L('Tidak'))
const L = (s: string) => (getLang() === 'en' ? tr(s) : s)
const PN = [c('Part Number', 'pn', 'text', 22), c('Description', 'description', 'text', 32)]
const QTY = [c('Qty', 'qty', 'num'), c('UOM', 'uom', 'text', 9)]
const person = (as: string) => (r: Row) => at(r, as + '.full_name')

const quotation = (type: 'RQ' | 'SQ', name: string): Report => ({
  key: type.toLowerCase(), div: 'Sales', title: name, sheet: type, table: 'quotation_items', joins: [j('h', 'quotations', 'quotation_id')], eq: { 'h.type': type }, date: { k: 'h.quote_date' }, status: 'h.status', sort: ['h.quote_date', 'h.no', 'line_no'], id: 'h.id',
  cols: [to(c('Quote No.', 'h.no', 'text', 24), type.toLowerCase(), 'h.id'), c('Rev.', 'h.rev', 'num', 7), c('Tanggal', 'h.quote_date', 'date'), c('Customer', 'h.customer_snapshot.name', 'text', 28), c('Subject', 'h.subject', 'text', 28), c('Status', 'h.status', 'text', 13), c('Berlaku sampai', 'h.valid_until', 'date'),
    c('Line', 'line_no', 'num', 7), ...PN, ...QTY, c('Kondisi', 'cond', 'text', 11), c('TAT', 'tat', 'text', 13), c('Currency', 'h.currency', 'text', 10), c('Unit Price', 'unit_price', 'money'), amount(), c('PPN %', 'h.tax_rate', 'num', 8), c('Tanggal approval', 'h.customer_approval_date', 'date'), c('Ref. approval', 'h.customer_approval_ref')],
})

/** Kolom JO pada PDR dari RN berisi nomor RN (isian form); di laporan hanya nomor JO yang ditampilkan. */
const PDR_REF = REF(['o', 'uo', 'mo', 'ro'], ['wo_no', 'u.customer_wo', 'm.header_wo'])
PDR_REF[0] = { ...PDR_REF[0], f: (r) => first(r, 'o.jo_no', 'uo.jo_no', 'mo.jo_no', 'ro.jo_no') ?? (/^RN/i.test(String(r.jo_no ?? '')) ? '' : r.jo_no) }

/** RN komponen customer: Your Ref dipakai bila komponennya belum terbentuk (PN masih ditahan). Your Ref RN PO / RO adalah nomor surat jalan vendor, bukan WO. */
const RN_REF = REF(['uo', 'po', 'ro', 'rj'], ['u.customer_wo', 'pm.header_wo', 'rm.header_wo'])
const rnWo = RN_REF[1].f!
RN_REF[1] = { ...RN_REF[1], f: (r) => rnWo(r) ?? (at(r, 'h.source') === 'US' ? at(r, 'h.your_ref') : undefined) }

export const REPORTS: Report[] = [
  quotation('RQ', 'Repair Quotation (RQ)'), quotation('SQ', 'Sales Quotation (SQ)'),

  { key: 'po', div: 'Purchasing', title: 'Purchase Order (AT-069)', sheet: 'Purchase Order', table: 'po_items', joins: [j('h', 'purchase_orders', 'po_id'), j('m', 'material_tickets', 'mt_id'), j('o', 'job_orders', 'm.jo_id')], date: { k: 'h.po_date' }, status: 'h.status', sort: ['h.po_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('PO No.', 'h.no', 'text', 22), 'po', 'h.id'), c('Tanggal', 'h.po_date', 'date'), ...REF(['o'], ['m.header_wo']), c('Vendor', 'h.vendor_name', 'text', 28), c('Status', 'h.status', 'text', 18), c('Line', 'line_no', 'num', 7), ...PN, ...QTY, c('Qty diterima', 'qty_received', 'num'), c('Kondisi', 'condition', 'text', 11), c('Lead time', 'lead_time', 'text', 14),
      c('Currency', 'h.currency', 'text', 10), c('Unit Price', 'unit_price', 'money'), amount(), to(c('MT No.', 'm.no', 'text', 24), 'mt', 'm.id'), c('Reference', 'h.reference'), c('Internal REF', 'h.internal_ref'), c('Buyer', 'h.buyer'), c('Remarks', 'remarks', 'text', 24)] },
  { key: 'ro', div: 'Purchasing', title: 'Repair Order (AT-107)', sheet: 'Repair Order', table: 'ro_items', joins: [j('h', 'repair_orders', 'ro_id'), j('u', 'us_components', 'h.us_component_id'), j('m', 'material_tickets', 'mt_id'), j('o', 'job_orders', 'h.jo_id'), j('q', 'job_orders', 'm.jo_id')], date: { k: 'h.ro_date' }, status: 'h.status', sort: ['h.ro_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('RO No.', 'h.no', 'text', 22), 'ro', 'h.id'), c('Tanggal', 'h.ro_date', 'date'), ...REF(['o', 'q'], ['u.customer_wo', 'm.header_wo']), c('Vendor', 'h.vendor_name', 'text', 28), c('Status', 'h.status', 'text', 18), c('Line', 'line_no', 'num', 7), ...PN, c('S/N', 'sn'), ...QTY, c('Qty diterima', 'qty_received', 'num'),
      c('Currency', 'h.currency', 'text', 10), c('Unit Price', 'unit_price', 'money'), amount(), c('Discount', 'h.discount', 'money'), c('PPN %', 'h.vat_rate', 'num', 8), to(c('MT No.', 'm.no', 'text', 24), 'mt', 'm.id'), c('Reference', 'h.reference'), c('Remarks', 'remarks', 'text', 24)] },
  { key: 'exim', div: 'Purchasing', title: 'Biaya pengiriman Exim', sheet: 'Exim', table: 'v_exim_shipments', date: { k: 'ship_date' }, status: 'direction', sort: ['ship_date', 'awb'],
    cols: [c('Jenis', 'direction', 'text', 10, (r) => (r.direction === 'export' ? 'Export' : 'Import')), c('Ship date', 'ship_date', 'date'), c('AWB', 'awb', 'text', 20), c('Shipper', 'shipper', 'text', 22), c('PO / RO', 'doc_nos', 'text', 32), c('Jumlah item', 'item_count', 'num'), c('No. PIB', 'pib_no'), c('Tgl PIB', 'pib_date', 'date'), c('PIB / CN', 'pib_cn', 'text', 12),
      c('Nilai FOB PIB (IDR)', 'fob_pib', 'money'), c('Freight Cost (IDR)', 'freight_cost', 'money'), c('BM + PPN + PPH (IDR)', 'import_tax', 'money', 18), c('Duty Tax (IDR)', 'duty_tax', 'money'), c('PH & Storage (IDR)', 'ph_storage_cost', 'money'), c('Total biaya (IDR)', 'total_cost', 'money', 18), c('Catatan', 'note', 'text', 26)] },
  { key: 'exim_item', div: 'Purchasing', title: 'Exim per item PO / RO', sheet: 'Exim per item', table: 'v_exim_items', date: { k: 'doc_date' }, status: 'stage', sort: ['doc_date', 'doc_no', 'line_no'],
    cols: [c('PO / RO', 'doc_no', 'text', 22), c('Tanggal', 'doc_date', 'date'), c('Vendor', 'vendor_name', 'text', 28), c('Tahap', 'stage', 'text', 20), c('Line', 'line_no', 'num', 7), ...PN, c('S/N', 'sn'), ...QTY, c('Qty diterima', 'qty_received', 'num'), c('Qty export', 'exp_qty', 'num'), c('Qty import', 'imp_qty', 'num'),
      c('AWB export', 'exp_awb'), c('Tgl export', 'exp_ship_date', 'date'), c('AWB import', 'imp_awb'), c('Tgl import', 'imp_ship_date', 'date'), c('Biaya Exim (IDR)', 'exim_cost_idr', 'money'), c('RN terakhir', 'last_rn_no', 'text', 22), c('Tgl RN', 'last_rn_date', 'date')] },
  { key: 'stock_price', div: 'Purchasing', title: 'Harga Stok', sheet: 'Harga Stok', table: 'rpc:stock_price_list', status: 'status', sort: ['pn'],
    cols: [...PN, ...QTY, c('S/N', 'sn'), c('Batch / Lot', 'batch_lot'), c('Kondisi', 'condition', 'text', 11), c('Status', 'status', 'text', 12), c('Sumber', 'source_doc_no', 'text', 22), c('Harga dasar (IDR)', 'base_cost', 'money'), c('Asal harga dasar', 'base_source', 'text', 22),
      c('Nilai harga dasar (IDR)', 'base_total', 'money', 20, (r) => (r.base_cost == null ? null : Math.round(n(r.qty) * n(r.base_cost) * 100) / 100)), c('Currency', 'currency', 'text', 10, (r) => (r.unit_price == null ? null : r.currency)), c('Unit Price', 'unit_price', 'money'), c('Diperbarui oleh', 'updated_by_name'), c('Diperbarui', 'updated_at', 'ts')] },

  { key: 'rn', div: 'Store', title: 'Receiving Notice (AT-008-R2)', sheet: 'Receiving Notice', table: 'rn_items', joins: [j('h', 'receiving_notices', 'rn_id'), j('p', 'purchase_orders', 'h.po_id'), j('r', 'repair_orders', 'h.ro_id'),
      // JO: komponen customer → JO; barang PO → item PO → MT → JO; barang RO → RO → JO atau item RO → MT → JO
      j('u', 'us_components', 'id', 'rn_item_id'), j('uo', 'job_orders', 'u.jo_id'), j('pi', 'po_items', 'po_item_id'), j('pm', 'material_tickets', 'pi.mt_id'), j('po', 'job_orders', 'pm.jo_id'),
      j('ro', 'job_orders', 'r.jo_id'), j('ri', 'ro_items', 'ro_item_id'), j('rm', 'material_tickets', 'ri.mt_id'), j('rj', 'job_orders', 'rm.jo_id')],
    date: { k: 'h.rn_date' }, status: 'inspection_status', sort: ['h.rn_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('RN No.', 'h.no', 'text', 24), 'rn', 'h.id'), c('Line', 'line_no', 'num', 7), c('Tanggal', 'h.rn_date', 'date'), ...RN_REF, c('No. RQ', 'ref_rq', 'text', 20, (r) => (at(r, 'h.source') === 'US' ? at(r, 'h.quote_ref') : '')), c('No. SQ', 'ref_sq', 'text', 20, (r) => (at(r, 'h.source') === 'PO' ? at(r, 'h.quote_ref') : '')), c('Sumber', 'h.source', 'text', 9), c('Jalur', 'h.shop_line', 'text', 20, (r) => (at(r, 'h.shop_line') === 'Workshop' ? L('Produksi (Workshop)') : at(r, 'h.shop_line') ?? '')),
      { ...c('PO / RO', 'doc', 'text', 22, (r) => at(r, 'p.no') ?? at(r, 'r.no')), l: (r) => (at(r, 'p.id') ? ['po', at(r, 'p.id')] : ['ro', at(r, 'r.id')]) }, c('Supplier / Customer', 'h.supplier', 'text', 28), c('Status', 'h.status', 'text', 18), ...PN, c('S/N', 'sn'), ...QTY,
      c('Kondisi', 'condition', 'text', 11), c('Batch / Lot', 'batch_lot'), c('Expiry', 'expiry_date', 'date'), c('Inspeksi', 'inspection_status', 'text', 12), c('Catatan inspeksi', 'inspection_note', 'text', 26), c('Lokasi', 'location', 'text', 14), c('Rak', 'location_rack', 'text', 12), c('Your ref', 'h.your_ref'), c('Diterima oleh', 'h.received_by_name')] },
  { key: 'pdr', div: 'Store', title: 'Product Discrepancy Report (AT-059R1)', sheet: 'PDR', table: 'pdrs', joins: [j('r', 'receiving_notices', 'rn_id'), j('o', 'job_orders', 'jo_id'), j('u', 'us_components', 'us_component_id'), j('uo', 'job_orders', 'u.jo_id'), j('i', 'rn_items', 'rn_item_id'), j('pi', 'po_items', 'i.po_item_id'), j('m', 'material_tickets', 'pi.mt_id'), j('mo', 'job_orders', 'm.jo_id'),
      j('ri', 'ro_items', 'i.ro_item_id'), j('rh', 'repair_orders', 'ri.ro_id'), j('ro', 'job_orders', 'rh.jo_id')], date: { k: 'pdr_date' }, status: 'status', sort: ['pdr_date', 'no'], id: 'id',
    cols: [to(c('No. PDR', 'no', 'text', 20), 'pdr', 'id'), c('Tanggal', 'pdr_date', 'date'), ...PDR_REF, c('Status', 'status', 'text', 11), to(c('RN No.', 'r.no', 'text', 24), 'rn', 'r.id'), c('Part name', 'part_name', 'text', 28), c('Part Number', 'pn', 'text', 22), c('S/N', 'sn'), c('Supplier', 'supplier', 'text', 24), c('PO No.', 'po_no', 'text', 20),
      c('Total diterima', 'total_received', 'num'), c('Total ditolak', 'total_rejected', 'num'), c('Area', 'area'), c('Uraian', 'description', 'text', 40), c('Disposition', 'disposition', 'text', 28), c('Corrective action', 'corrective_action', 'text', 28), c('Alasan batal', 'cancel_reason', 'text', 24)] },
  { key: 'pl', div: 'Store', title: 'Pick List & Return (AT-074)', sheet: 'Pick List & Return', table: 'pick_list_items', joins: [j('h', 'pick_lists', 'pick_list_id'), j('m', 'material_tickets', 'h.mt_id'), j('o', 'job_orders', 'h.jo_id'), j('q', 'job_orders', 'm.jo_id')], date: { k: 'h.pl_date' }, status: 'h.status', sort: ['h.pl_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('PL No.', 'h.no', 'text', 22), 'pl', 'h.id'), c('Tanggal', 'h.pl_date', 'date'), ...REF(['o', 'q'], ['h.wo', 'm.header_wo']), c('Jenis', 'h.kind', 'text', 10), c('Status', 'h.status', 'text', 18), to(c('MT No.', 'm.no', 'text', 24), 'mt', 'm.id'), c('Nama', 'h.name', 'text', 22), c('Line', 'line_no', 'num', 7), ...PN, ...QTY, c('Diterima oleh', 'h.received_by_name'), c('On duty', 'h.on_duty_name'), c('Remarks', 'remarks', 'text', 24)] },
  { key: 'do', div: 'Store', title: 'Delivery Order (AT-031)', sheet: 'Delivery Order', table: 'do_items', joins: [j('h', 'delivery_orders', 'do_id'), j('r', 'repair_orders', 'h.ro_id'), j('u', 'us_components', 'us_component_id'), j('hu', 'us_components', 'h.us_component_id'), j('uo', 'job_orders', 'u.jo_id'), j('ho', 'job_orders', 'hu.jo_id'), j('ro', 'job_orders', 'r.jo_id'),
      j('m', 'material_tickets', 'r.mt_id'), j('mo', 'job_orders', 'm.jo_id')], date: { k: 'h.do_date' }, status: 'h.status', sort: ['h.do_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('DO No.', 'h.no', 'text', 22), 'do', 'h.id'), c('Tanggal', 'h.do_date', 'date'), ...REF(['uo', 'ho', 'ro', 'mo'], ['u.customer_wo', 'hu.customer_wo', 'm.header_wo']), c('Jenis', 'h.kind', 'text', 15), c('Status', 'h.status', 'text', 12), c('Deliver to', 'h.deliver_to', 'text', 32), c('Your ref', 'h.your_ref'), c('Our ref', 'h.our_ref'), to(c('RO No.', 'r.no', 'text', 22), 'ro', 'r.id'), c('Line', 'line_no', 'num', 7), ...PN, c('S/N', 'sn'), ...QTY, c('Remarks', 'remarks', 'text', 24), c('Dikirim oleh', 'h.shipped_by_name'), c('Diterima customer', 'h.received_date', 'date')] },
  { key: 'stock', div: 'Store', title: 'Inventory Stock', sheet: 'Inventory Stock', table: 'v_stock_summary', order: 'row_key', status: 'stock_level', sort: ['pn', 'uom'],
    cols: [...PN, c('Alt PN', 'alt_pn', 'text', 22), c('Kategori', 'category', 'text', 15), c('Type', 'type_code', 'text', 10), c('UOM', 'uom', 'text', 9), c('Available', 'qty_available', 'num'), c('Dikunci MT', 'qty_locked_mt', 'num'), c('Stok fisik', 'qty_onhand', 'num'), c('Hold', 'qty_hold', 'num'), c('Expired', 'qty_expired', 'num'), c('Qty Alt PN', 'qty_alt_available', 'num'), c('Stok minimum', 'min_stock', 'num'), c('Level stok', 'stock_level', 'text', 11)] },
  { key: 'lot', div: 'Store', title: 'Lot stok', sheet: 'Lot stok', table: 'stock_lots', joins: [j('p', 'part_numbers', 'part_number_id')], status: 'status', sort: ['p.pn', 'created_at'],
    cols: [c('Part Number', 'p.pn', 'text', 22), c('Description', 'p.description', 'text', 32), ...QTY, c('Status', 'status', 'text', 12), c('S/N', 'sn'), c('Batch / Lot', 'batch_lot'), c('Kondisi', 'condition', 'text', 11), c('Expiry', 'expiry_date', 'date'), c('Lokasi', 'store_location', 'text', 14), c('Rak', 'rack', 'text', 12), c('Owner', 'owner'), c('Sumber', 'source_doc_no', 'text', 22), c('Tanggal masuk', 'created_at', 'ts')] },
  { key: 'ledger', div: 'Store', title: 'Stock Ledger', sheet: 'Stock Ledger', table: 'stock_ledger', joins: [j('p', 'part_numbers', 'part_number_id'), j('l', 'stock_lots', 'lot_id')], date: { k: 'at', ts: true }, status: 'movement', sort: ['id'],
    cols: [c('Waktu', 'at', 'ts'), c('Pergerakan', 'movement', 'text', 18), c('Part Number', 'part', 'text', 22, (r) => at(r, 'p.pn') ?? r.pn), c('Description', 'p.description', 'text', 32), c('Qty', 'qty', 'num'), c('UOM', 'unit', 'text', 9, (r) => at(r, 'l.uom') ?? r.uom), c('Saldo lot', 'lot_qty_after', 'num'), c('Status lot', 'lot_status_after', 'text', 12), c('Dokumen', 'doc_no', 'text', 24), c('Catatan', 'note', 'text', 32)] },
  { key: 'so', div: 'Store', title: 'Saldo Awal / Stock Opname', sheet: 'Saldo Awal', table: 'stock_openings', joins: [j('u', 'profiles', 'created_by')], date: { k: 'so_date' }, sort: ['so_date', 'no'],
    cols: [c('No', 'no', 'text', 22), c('Tanggal', 'so_date', 'date'), c('Referensi', 'reference', 'text', 34), c('Catatan', 'note', 'text', 34), c('Dibuat oleh', 'by', 'text', 20, person('u')), c('Diposting', 'created_at', 'ts')] },
  { key: 'adj', div: 'Store', title: 'Koreksi Stok', sheet: 'Koreksi Stok', table: 'stock_adjustment_items', joins: [j('h', 'stock_adjustments', 'adjustment_id')], date: { k: 'h.adj_date' }, status: 'h.status', sort: ['h.adj_date', 'h.no', 'line_no'],
    cols: [c('No', 'h.no', 'text', 22), c('Tanggal', 'h.adj_date', 'date'), c('Status', 'h.status', 'text', 12), c('Alasan', 'h.reason', 'text', 22), c('Line', 'line_no', 'num', 7), ...PN, c('Lot', 'lot_label', 'text', 28), c('Qty', 'qty', 'num'), c('Qty lot sebelum', 'qty_lot_before', 'num'), c('Catatan', 'h.note', 'text', 30), c('Diajukan oleh', 'h.created_by_name'), c('Diputuskan oleh', 'h.decided_by_name'), c('Catatan keputusan', 'h.decision_note', 'text', 26)] },

  { key: 'mt', div: 'PPIC', title: 'Material Ticket (AT-011R2)', sheet: 'Material Ticket', table: 'mt_items', joins: [j('h', 'material_tickets', 'mt_id'), j('o', 'job_orders', 'h.jo_id')], date: { k: 'h.mt_date' }, status: 'h.stage', sort: ['h.mt_date', 'h.no', 'line_no'], id: 'h.id',
    cols: [to(c('MT No.', 'h.no', 'text', 24), 'mt', 'h.id'), c('Tanggal', 'h.mt_date', 'date'), ...REF(['o'], ['h.header_wo']), c('Jenis MT', 'h.mt_kind', 'text', 11), c('Status', 'h.stage', 'text', 17), c('Customer', 'h.header_customer', 'text', 26), c('Prioritas', 'h.priority', 'text', 12), c('ECD', 'h.ecd', 'date'), c('Line', 'line_no', 'num', 7), ...PN, c('Alt PN', 'alt_pn', 'text', 20), c('UOM', 'uom', 'text', 9),
      c('Qty diminta', 'qty_request', 'num'), c('Qty tersedia', 'qty_available', 'num'), c('Qty dikeluarkan', 'qty_issued', 'num'), c('Qty dikembalikan', 'qty_returned', 'num', 13), c('Qty dipesan', 'qty_ordered', 'num'), c('Qty diterima', 'qty_received', 'num'), c('Pemohon', 'h.requested_by_name'), c('Disetujui oleh', 'h.approved_by_name'), c('Remarks', 'remarks', 'text', 24)] },
  { key: 'jo', div: 'PPIC', title: 'Job Order (AT-009)', sheet: 'Job Order', table: 'job_orders', joins: [j('r', 'receiving_notices', 'rn_id')], date: { k: 'jo_date' }, status: 'status', sort: ['jo_date', 'jo_no'], id: 'id',
    cols: [to(c('JO No.', 'jo_no', 'text', 22), 'jo', 'id'), c('Tanggal', 'jo_date', 'date'), { ...REF([])[1], f: (r) => first(r, 'cust_ro', 'wo') }, rqNo('r'), c('ECD', 'ecd', 'date'), c('Status', 'status', 'text', 10), c('Customer', 'customer_name', 'text', 28), to(c('RN No.', 'r.no', 'text', 24), 'rn', 'r.id'), c('Description', 'part_description', 'text', 30), c('Part Number', 'pn', 'text', 22), c('S/N', 'sn'), c('Qty', 'qty_text', 'text', 9), c('Main work', 'main_work', 'text', 26), c('Additional work', 'additional_work', 'text', 26),
      c('Civil / Military', 'civ_mil', 'text', 11), c('Shop', 'shop', 'text', 12), c('A/C Reg', 'ac_reg', 'text', 12), c('MSN', 'msn', 'text', 12), c('Capability', 'capability', 'text', 14), c('Manual', 'manual_ref', 'text', 24), c('Mhrs plan', 'mh_plan', 'num'), c('Mhrs actual', 'mh_actual', 'num')] },
  { key: 'us', div: 'PPIC', title: 'US Component Monitoring', sheet: 'US Component', table: 'us_components', joins: [j('r', 'receiving_notices', 'rn_id'), j('o', 'job_orders', 'jo_id'), j('g', 'progress_categories', 'progress_category_id')], date: { k: 'received_date' }, status: 'status', sort: ['received_date', 'pn'], id: 'id',
    cols: [to(c('RN No.', 'r.no', 'text', 24), 'rn', 'r.id'), c('Tanggal masuk', 'received_date', 'date'), ...REF(['o'], ['customer_wo']), rqNo('r'), c('Customer', 'customer_name', 'text', 28), to(PN[0], 'us', 'id'), PN[1], c('S/N', 'sn'), c('Manufacturer', 'manufacturer'), c('Shop', 'shop', 'text', 13), c('Capability', 'capability', 'text', 12), c('Status', 'status', 'text', 26, (r) => usStatusLabel(r.status as UsStatus)),
      c('Progress', 'progress', 'pct', 11, (r) => stagePct(r.production_stages as never, at(r, 'g.weights') as never) / 100), c('Jenis komponen', 'g.name', 'text', 16), ...PROD_STAGES.map((s) => c(`${stageLabel(s)} %`, 'stage_' + s, 'pct', 13, (r) => n((r.production_stages as Record<string, { pct?: number }> | null)?.[s]?.pct) / 100)),
      c('Mhrs plan', 'mh_plan', 'num'), c('Mhrs actual', 'mh_actual', 'num'), c('Target SVC', 'target_svc', 'date'), c('SVC', 'svc', 'text', 12, (r) => svcLabel(String(r.svc))), c('Tgl SVC', 'svc_date', 'date'), c('Catatan SVC', 'svc_note', 'text', 24), c('Remarks PPIC', 'stage_note', 'text', 34)] },

  { key: 'production', div: 'Production', title: 'Monitoring Produksi', sheet: 'Monitoring Produksi', table: 'v_production_progress', joins: [j('u', 'us_components', 'id'), j('o', 'job_orders', 'u.jo_id'), j('r', 'receiving_notices', 'u.rn_id')], status: 'status', sort: ['target_svc', 'job_no'],
    cols: [...REF(['o'], ['u.customer_wo'], ['job_no']), rqNo('r'), c('Customer', 'customer', 'text', 28), to(PN[0], 'us', 'u.id'), PN[1], c('S/N', 'sn'), c('Shop', 'shop', 'text', 13), c('Status', 'status', 'text', 16), c('Jenis komponen', 'category_name', 'text', 16), c('Progress', 'pct', 'pct', 11, (r) => n(r.pct) / 100), c('Target SVC', 'target_svc', 'date'), c('Remarks PPIC', 'stage_note', 'text', 34), c('Diperbarui', 'updated_at', 'ts')] },

  { key: 'pn_request', div: 'Engineering', title: 'Pengajuan PN Baru', sheet: 'Pengajuan PN', table: 'pn_requests', date: { k: 'requested_at', ts: true }, status: 'status', sort: ['requested_at'],
    cols: [c('Diajukan', 'requested_at', 'ts'), c('Diajukan oleh', 'requested_by_name'), c('Sumber', 'source', 'text', 11), ...PN, c('UOM', 'uom', 'text', 9), c('Kategori', 'category', 'text', 15), c('Manufacturer', 'manufacturer'), c('Status', 'status', 'text', 12), c('Catatan', 'request_note', 'text', 28), c('Tanggapan', 'response_note', 'text', 28), c('Diputuskan', 'resolved_at', 'ts')] },
  { key: 'mt_change', div: 'Engineering', title: 'Perubahan item MT', sheet: 'Perubahan item MT', table: 'mt_item_changes', joins: [j('m', 'material_tickets', 'mt_id')], date: { k: 'created_at', ts: true }, status: 'status', sort: ['created_at'],
    cols: [c('Diajukan', 'created_at', 'ts'), to(c('MT No.', 'm.no', 'text', 24), 'mt', 'm.id'), c('Line', 'line_no', 'num', 7), c('Part Number', 'pn', 'text', 22), c('PN pengganti', 'new_pn', 'text', 22), c('Qty PO', 'po_qty', 'num'), c('Qty kebutuhan', 'need_qty', 'num'), c('Alasan', 'reason', 'text', 30), c('Status', 'status', 'text', 12), c('Diajukan oleh', 'requested_by_name'), c('Engineering', 'eng_by_name'), c('Maintenance Manager', 'mm_by_name', 'text', 20), c('Diputuskan', 'decided_at', 'ts'), c('Catatan keputusan', 'decision_note', 'text', 26)] },

  ...QS_REGISTERS.map((q): Report => ({ key: `qs_${q.slug}`, div: 'Quality', title: q.nav, sheet: q.slug === 'vendor' ? 'AVL - ASL' : q.nav.replace(/\s*\(.*\)/, ''), table: q.table, status: q.fields.some((f) => f.key === 'status') ? 'status' : undefined, sort: [q.sortCol],
    date: q.slug === 'audit' ? { k: 'audit_date' } : q.slug === 'experience' ? { k: 'work_date' } : undefined,
    cols: q.fields.map((f) => c(f.label, f.key, f.type === 'date' ? 'date' : f.type === 'number' ? 'num' : 'text', f.type === 'date' ? 14 : f.type === 'number' ? 11 : f.wide || f.type === 'textarea' ? 34 : 22)) })),

  { key: 'part', div: 'Master Data', title: 'Master Part Number', sheet: 'Master Part Number', table: 'part_numbers', status: 'category', sort: ['pn'],
    cols: [...PN, c('Alt PN', 'alt_pn', 'text', 22), c('Manufacturer', 'manufacturer', 'text', 22), c('UOM', 'uom', 'text', 9), c('Kategori', 'category', 'text', 15), c('Type', 'type_code', 'text', 10), c('Effectivity', 'effectivity', 'text', 20), c('Cap Civil', 'cap_civil', 'bool'), c('Cap Military', 'cap_military', 'bool', 12), c('Stok minimum', 'min_stock', 'num'), c('Specification', 'specification', 'text', 26), c('Remarks', 'remarks', 'text', 26), c('Aktif', 'active', 'bool')] },
  { key: 'customer', div: 'Master Data', title: 'Master Customer', sheet: 'Master Customer', table: 'customers', status: 'category', sort: ['name'],
    cols: [c('Kode', 'code', 'text', 12), c('Nama', 'name', 'text', 32), c('Civil / Military', 'category', 'text', 11), c('Alamat', 'address', 'text', 40), c('Kota', 'city'), c('Provinsi', 'province'), c('Negara', 'country'), c('Kontak', 'contact'), c('Telepon', 'phone'), c('Email', 'email', 'text', 26), c('Aktif', 'active', 'bool')] },
  { key: 'vendor', div: 'Master Data', title: 'Master Vendor/Supplier', sheet: 'Master Vendor', table: 'vendors', sort: ['name'],
    cols: [c('Kode', 'code', 'text', 12), c('Nama', 'name', 'text', 32), c('Alamat', 'address', 'text', 40), c('Kota', 'city'), c('Provinsi', 'province'), c('Negara', 'country'), c('Kontak', 'contact'), c('Telepon', 'phone'), c('Email', 'email', 'text', 26), c('Aktif', 'active', 'bool')] },

  { key: 'users', div: 'Administrasi', title: 'Pengguna & Role', sheet: 'Pengguna & Role', table: 'profiles', sort: ['full_name'],
    cols: [c('Nama', 'full_name', 'text', 28), c('Email', 'email', 'text', 30), c('Jabatan', 'title', 'text', 24), c('Role', 'role', 'text', 26, (r) => ROLE_LABEL[r.role as keyof typeof ROLE_LABEL] ?? '-'), c('Aktif', 'active', 'bool'), c('Terdaftar', 'created_at', 'ts')] },
  { key: 'audit', div: 'Administrasi', title: 'Audit Trail', sheet: 'Audit Trail', table: 'audit_log', date: { k: 'at', ts: true }, sort: ['id'],
    cols: [c('Waktu', 'at', 'ts'), c('User', 'user_name', 'text', 24), c('Role', 'user_role', 'text', 24, (r) => ROLE_LABEL[r.user_role as keyof typeof ROLE_LABEL] ?? '-'), c('Tindakan', 'action', 'text', 24), c('Jenis dokumen', 'doc_type', 'text', 15), c('No. dokumen', 'doc_no', 'text', 26), c('Status awal', 'from_status', 'text', 18), c('Status akhir', 'to_status', 'text', 18), c('Referensi', 'related', 'text', 26), c('Detail', 'details', 'text', 50, (r) => JSON.stringify(r.details ?? {}).slice(0, 500))] },
]

/** Laporan satu siklus pekerjaan, urut dari JO; sheet-nya selalu paling depan. */
export const CYCLE = ['jo', 'us', 'production', 'rn', 'mt', 'pl', 'po', 'ro', 'do', 'pdr']
const rank = (r: Report) => { const i = CYCLE.indexOf(r.key); return i < 0 ? CYCLE.length + REPORTS.indexOf(r) : i }
export const inOrder = (list: ReportResult[]) => [...list].sort((a, b) => rank(a.report) - rank(b.report))

/** Halaman asal laporan; dasar pilihan laporan per role (mengikuti akses halaman di Pengguna & Role). */
const PAGE: Record<string, keyof typeof READ> = { rq: 'quotation', sq: 'quotation', po: 'po', ro: 'ro', exim: 'po', exim_item: 'po', stock_price: 'stock_price', rn: 'rn', pdr: 'pdr', pl: 'pl', do: 'do', stock: 'stock', lot: 'stock', ledger: 'ledger', so: 'so', adj: 'so',
  mt: 'mt', jo: 'jo', us: 'us', production: 'jo', pn_request: 'part_number', mt_change: 'mt', part: 'part_number', customer: 'customer', vendor: 'vendor', users: 'admin', audit: 'admin' }
export const reportPage = (r: Report): keyof typeof READ => (r.div === 'Quality' ? 'qs' : PAGE[r.key] ?? 'admin')

const ROUTE: Record<string, string> = { rq: '/sales/q/', sq: '/sales/q/', po: '/purchasing/po/', ro: '/purchasing/ro/', rn: '/receiving/', mt: '/mt/', pl: '/picklists/', do: '/delivery/', pdr: '/pdr/', jo: '/jo/', us: '/us/' }

// ---------------------------------------------------------------- cari satu pekerjaan
const isQuote = (r: Report) => r.key === 'rq' || r.key === 'sq'
/** Laporan yang dapat dicari dengan nomor RQ, SQ, WO customer, atau JO. */
export const hasRef = (r: Report) => isQuote(r) || r.cols.some((x) => x.k === 'ref_wo')
const low = (v: unknown) => String(v ?? '').trim().toLowerCase()
/**
 * Penyaring baris menurut nomor RQ / SQ / WO customer / JO (sebagian nomor boleh).
 * RQ dan SQ tidak tertaut ke dokumen lain; nomor RQ / SQ dicari pada teks referensi, ditambah No. WO customer yang dicatat Sales pada RQ / SQ tersebut,
 * serta No. RQ / No. SQ yang dicatat Store pada RN: RQ → JO dari RN itu beserta dokumennya, SQ → PO dari RN itu.
 */
export function refFilter(query: string, quotations: Row[], rns: Row[] = [], jos: Row[] = []): (rep: Report, r: Row) => boolean {
  const q = low(query); const wos = new Set(quotations.filter((x) => low(x.no).includes(q)).map((x) => low(x.customer_approval_ref)).filter(Boolean))
  const hit = rns.filter((x) => low(x.quote_ref).includes(q)); const ids = new Set(hit.map((x) => x.id)); const pos = new Set(hit.map((x) => x.po_id).filter(Boolean))
  const own = new Set(jos.filter((x) => x.rn_id && ids.has(x.rn_id)).map((x) => low(x.jo_no)))
  return (rep, r) => {
    if (isQuote(rep)) return [at(r, 'h.no'), at(r, 'h.customer_approval_ref')].some((v) => low(v).includes(q))
    const [jo, wo, rq, sq] = ['ref_jo', 'ref_wo', 'ref_rq', 'ref_sq'].map((k) => low(rep.cols.find((x) => x.k === k)?.f?.(r)))
    return jo.includes(q) || (rep.key === 'jo' && low(r.jo_no).includes(q)) || wo.includes(q) || wos.has(wo) || rq.includes(q) || sq.includes(q) || own.has(jo) || (rep.key === 'po' && pos.has(at(r, 'h.id')))
  }
}

// ---------------------------------------------------------------- ambil data
export interface Period { from: string; to: string }
/** Mengambil seluruh baris sebuah tabel; from / to menyaring kolom tanggal milik tabel itu sendiri. */
export type FetchTable = (table: string, order: string, range?: { col: string; from?: string; to?: string }) => Promise<Row[]>

/** Timestamp ISO batas hari lokal. */
const edge = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString() : undefined)
const cmp = (a: unknown, b: unknown) => (a === b ? 0 : a == null ? 1 : b == null ? -1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true }))

export async function loadReport(r: Report, period: Period, fetchTable: FetchTable): Promise<Row[]> {
  const own = r.date && !r.date.k.includes('.') && (period.from || period.to)
    ? { col: r.date.k, from: r.date.ts ? edge(period.from, false) : period.from || undefined, to: r.date.ts ? edge(period.to, true) : period.to || undefined } : undefined
  const [main, ...linked] = await Promise.all([fetchTable(r.table, r.order ?? 'id', own), ...(r.joins ?? []).map((x) => fetchTable(x.table, 'id'))])
  const maps = linked.map((l, i) => {
    const by = r.joins?.[i].by; const m = new Map<unknown, Row | null>()
    for (const x of l) { const k = at(x, by ?? 'id'); m.set(k, by && m.has(k) ? null : x) }
    return m
  })
  const rows = main.map((m) => { const o: Row = { ...m }; (r.joins ?? []).forEach((x, i) => { o[x.as] = maps[i].get(at(o, x.on)) ?? null }); return o })
    .filter((o) => Object.entries(r.eq ?? {}).every(([k, v]) => at(o, k) === v))
    .filter((o) => { if (own || !r.date || (!period.from && !period.to)) return true; const d = String(at(o, r.date.k) ?? ''); return !!d && (!period.from || d >= period.from) && (!period.to || d <= period.to) })
  return rows.sort((a, b) => { for (const k of r.sort) { const v = cmp(at(a, k), at(b, k)); if (v) return v } return 0 })
}

// ---------------------------------------------------------------- isi sel
const raw = (r: Row, col: RCol) => (col.f ? col.f(r) : at(r, col.k))
const text = (v: unknown): string => (v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v))
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
/** Nilai sel Excel: tanggal dan angka tetap bertipe tanggal / angka supaya dapat disaring dan dijumlah. */
export function cellValue(r: Row, col: RCol): string | number | null {
  const v = raw(r, col)
  if (col.t === 'date') return xlDate(v as string)
  if (col.t === 'ts') return xlDateTime(v as string)
  if (col.t === 'bool') return yes(v)
  return col.t === 'text' ? text(v) : num(v)
}
function csvValue(r: Row, col: RCol): string | number | null {
  const v = raw(r, col)
  if (col.t === 'ts') { const x = v ? new Date(String(v)) : null; return x ? `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}` : '' }
  if (col.t === 'pct') return num(v) === null ? null : Math.round(num(v)! * 1000) / 10
  return col.t === 'bool' ? yes(v) : col.t === 'date' || col.t === 'text' ? text(v) : num(v)
}

// ---------------------------------------------------------------- file
export interface ReportResult { report: Report; cols: RCol[]; rows: Row[] }
export interface ReportContext { period: Period; now: string; by: string; logo: Uint8Array; /** alamat aplikasi untuk link dokumen */ origin?: string; /** nomor RQ / SQ / WO / JO yang dicari */ ref?: string; /** judul file; bawaan Rekap Laporan AVIMS */ title?: string }
export const periodLabel = (p: Period) => (!p.from && !p.to ? L('Semua tanggal') : `${p.from ? fmtDate(p.from) : L('Awal')} - ${p.to ? fmtDate(p.to) : L('Sekarang')}`)
const refText = (ctx: ReportContext) => (ctx.ref ? `${L('Referensi')}: ${ctx.ref}   |   ` : '')
const scope = (r: Report, p: Period) => (r.date ? periodLabel(p) : L('Posisi saat ini'))

const { INK, BAND, BRAND, MUTED, WHITE } = PALETTE
const HEAD_S: CellStyle = { bold: true, color: WHITE, fill: INK, border: 'all', wrap: true, h: 'center' }
const STYLE: Record<ColType, CellStyle> = { text: { h: 'left', wrap: true }, date: { fmt: 'date', h: 'center' }, ts: { fmt: 'datetime', h: 'center' }, num: { h: 'right' }, money: { fmt: 'money', h: 'right' }, pct: { fmt: 'pct', h: 'right' }, bool: { h: 'center' } }

/** Kop: logo di kiri (kolom sebelum `col`), lalu perusahaan, judul, dan keterangan. */
function letterhead(s: ReportSheet, title: string, sub: string, ctx: ReportContext, col: number, last: number) {
  s.logo = { height: 66 }; Object.assign(s.heights, { 0: 15, 1: 21, 2: 15, 3: 15, 4: 6 })
  s.set(0, col, 'PT AVTEK TRANSUTAMA', { bold: true, color: MUTED }); s.set(1, col, title, { bold: true, size: 16, color: INK })
  s.set(2, col, sub, { color: MUTED, size: 9 }); s.set(3, col, `${L('Data per')}: ${ctx.now}   |   ${L('Dibuat oleh')}: ${ctx.by}`, { color: MUTED, size: 9 })
  for (let i = 0; i <= last; i++) s.set(4, i, null, { border: 'bottom' })
  return HEAD_ROW
}
/** Kolom pertama yang bebas dari logo (lebar logo sekitar 22 karakter). */
const afterLogo = (widths: number[]) => { let w = 0; for (let i = 0; i < widths.length; i++) { w += widths[i]; if (w >= 24) return i + 1 } return widths.length }
const lines = (v: string | number | null, w: number) => (typeof v === 'string' ? v.split('\n').reduce((a, x) => a + Math.max(1, Math.ceil(x.length / Math.max(4, w - 3))), 0) : 1)

/** Baris judul tabel pada setiap sheet laporan (di bawah kop). */
const HEAD_ROW = 6
const LINK: CellStyle = { color: PALETTE.BLUE, underline: true }
/** Batas link per sheet Excel adalah 65.530. */
const MAX_LINKS = 60000

function dataSheet(x: ReportResult, ctx: ReportContext): ReportSheet {
  const s = new ReportSheet(L(x.report.sheet)); const { cols, rows } = x; s.widths = [6, ...cols.map((k) => k.w)]
  const r0 = letterhead(s, L(x.report.title), `${L(x.report.div)}   |   ${L('Periode')}: ${scope(x.report, ctx.period)}   |   ${refText(ctx)}${rows.length} ${L('baris')}`, ctx, afterLogo(s.widths), cols.length)
  s.set(r0, 0, 'No.', HEAD_S); cols.forEach((k, i) => s.set(r0, i + 1, L(k.h), HEAD_S)); s.heights[r0] = 32
  rows.forEach((r, ri) => {
    const y = r0 + 1 + ri; let high = 1; s.set(y, 0, ri + 1, { border: 'all', h: 'center' })
    cols.forEach((k, i) => { const v = cellValue(r, k); high = Math.max(high, lines(v, k.w)); s.set(y, i + 1, v, { border: 'all', ...STYLE[k.t] }) })
    s.heights[y] = Math.min(400, high * 13 + 5)
  })
  if (!rows.length) s.set(r0 + 1, 0, L('Tidak ada data pada periode ini.'), { italic: true, color: MUTED })
  s.filter = { r1: r0, c1: 0, r2: Math.max(r0, r0 + rows.length), c2: cols.length }; s.titleRows = [r0, r0]; s.landscape = true
  s.freeze = { row: r0 + 1, col: 2 }; s.pagesWide = Math.max(1, Math.ceil(s.widths.reduce((a, b) => a + b, 0) / 260))
  return s
}

/** Jumlah baris per status, terbanyak lebih dulu: "Issued 3 · Received 5". */
export function statusText({ report, rows }: ReportResult): string {
  if (!report.status) return ''
  const m = new Map<string, number>(); for (const r of rows) { const k = text(at(r, report.status)) || '-'; m.set(k, (m.get(k) ?? 0) + 1) }
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, v]) => `${k} ${v}`).join(' · ')
}
/** Jumlah dokumen berbeda (laporan per item) memakai nomor pada tabel induk. */
const docCount = ({ report, rows }: ReportResult) => (report.joins?.some((x) => x.as === 'h') ? new Set(rows.map((r) => at(r, 'h.id'))).size : null)

/** Nomor dokumen dapat diklik: ke baris dokumen itu pada sheet lain di file yang sama, atau ke halamannya di AVIMS. */
function addLinks(list: ReportResult[], sheets: ReportSheet[], origin?: string) {
  const rowOf = new Map<string, Map<unknown, number>>()
  for (const { report, rows } of list) if (report.id) { const m = new Map<unknown, number>(); rows.forEach((r, i) => { const id = at(r, report.id!); if (!m.has(id)) m.set(id, HEAD_ROW + 1 + i) }); rowOf.set(report.key, m) }
  const byKey = new Map(list.map((x, i) => [x.report.key, sheets[i]]))
  list.forEach(({ report, cols, rows }, si) => {
    const s = sheets[si]
    cols.forEach((col, ci) => { if (col.l) rows.forEach((r, ri) => {
      const [key, id] = col.l!(r); const cell = s.cells[HEAD_ROW + 1 + ri][ci + 1]
      if (!id || cell.v == null || cell.v === '' || s.links.length >= MAX_LINKS) return
      const y = key === report.key ? undefined : rowOf.get(key)?.get(id); const at0 = { r: HEAD_ROW + 1 + ri, c: ci + 1 }
      if (y !== undefined) s.links.push({ ...at0, to: { sheet: byKey.get(key)!, r: y, c: 1 } })
      else if (origin) s.links.push({ ...at0, url: origin + ROUTE[key] + String(id) })
      else return
      cell.s = { ...cell.s, ...LINK }
    }) })
  })
}

function summarySheet(list: ReportResult[], ctx: ReportContext, sheets: ReportSheet[]): ReportSheet {
  const s = new ReportSheet(L('Ringkasan')); s.widths = [26, 40, 26, 12, 10, 60]
  let r = letterhead(s, L(ctx.title ?? 'Rekap Laporan AVIMS'), `${L('Periode')}: ${periodLabel(ctx.period)}   |   ${refText(ctx)}${list.length} ${L('laporan')}`, ctx, 1, 5)
  const head = [L('Divisi'), L('Laporan'), L('Cakupan'), L('Dokumen'), L('Baris'), L('Rincian status')]
  head.forEach((h, i) => s.set(r, i, h, HEAD_S)); s.heights[r] = 26; s.titleRows = [r, r]; s.freeze = { row: r + 1, col: 0 }; r++
  // urutan sama dengan urutan sheet: siklus pekerjaan lebih dulu, lalu per divisi
  const cycle = (x: ReportResult) => CYCLE.includes(x.report.key)
  for (const [d, g] of [['Siklus pekerjaan', list.filter(cycle)], ...DIVISIONS.map((v) => [v, list.filter((x) => !cycle(x) && x.report.div === v)])] as [string, ReportResult[]][]) {
    if (!g.length) continue
    const a = r
    for (const x of g) {
      const st = statusText(x); const B: CellStyle = { border: 'all', h: 'left', wrap: true }
      ;[L(x.report.title), scope(x.report, ctx.period), docCount(x), x.rows.length, st].forEach((v, i) => s.set(r, i + 1, v, { ...B, ...(i === 0 ? LINK : i === 2 || i === 3 ? { h: 'center', fmt: 'int' } : {}) }))
      s.links.push({ r, c: 1, to: { sheet: sheets[list.indexOf(x)], r: 0, c: 0 } })
      s.heights[r] = Math.max(18, lines(st, 60) * 13 + 5); r++
    }
    s.merge(a, 0, r - 1, 0, L(d), { bold: true, fill: BAND, color: BRAND, border: 'all', h: 'left' })
  }
  s.landscape = true
  return s
}

export function reportXlsx(results: ReportResult[], ctx: ReportContext): Uint8Array {
  const list = inOrder(results); const sheets = list.map((x) => dataSheet(x, ctx)); addLinks(list, sheets, ctx.origin)
  return writeReport([summarySheet(list, ctx, sheets), ...sheets], { title: L(ctx.title ?? 'Rekap Laporan AVIMS'), author: ctx.by, footer: 'PT Avtek Transutama - ' + L(ctx.title ?? 'Rekap Laporan AVIMS'), logo: ctx.logo })
}
export const reportCsv = (x: ReportResult): Uint8Array => excelCsvBytes(toTsv(x.rows, x.cols.map((k) => ({ header: L(k.h) + (k.t === 'pct' && !k.h.includes('%') ? ' %' : ''), value: (r: Row) => csvValue(r, k) }))))

export type ReportFormat = 'xlsx' | 'xlsx_div' | 'csv'
const safe = (v: string) => v.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim()
/** File unduhan sesuai format; lebih dari satu file dibungkus ZIP. */
export function reportFile(list: ReportResult[], format: ReportFormat, ctx: ReportContext, date: string): { name: string; data: Uint8Array; type: string } {
  const base = `${L('Rekap Laporan AVIMS')} ${date}`; const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (format === 'xlsx') return { name: base + '.xlsx', data: reportXlsx(list, ctx), type: XLSX }
  const divs = DIVISIONS.map((d) => ({ d, g: list.filter((x) => x.report.div === d) })).filter((x) => x.g.length)
  const files = format === 'csv' ? list.map((x) => ({ name: safe(L(x.report.div)) + '/' + safe(L(x.report.sheet)) + '.csv', data: reportCsv(x) })) : divs.map(({ d, g }) => ({ name: safe(L(d)) + '.xlsx', data: reportXlsx(g, ctx) }))
  if (files.length === 1) return { name: `${base} - ${files[0].name.split('/').pop()}`, data: files[0].data, type: format === 'csv' ? 'text/csv;charset=utf-16le' : XLSX }
  return { name: base + '.zip', data: zip(files), type: 'application/zip' }
}
