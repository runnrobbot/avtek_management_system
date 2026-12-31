/* Tipe baris database (cermin dari supabase/migrations). Kuantitas & harga numeric dikirim PostgREST sebagai number. */
import type { WorkPackage } from '@/forms/dto'
export type Role = 'sales' | 'store' | 'ppic_workshop' | 'ppic_hangar' | 'engineering' | 'production' | 'purchasing' | 'maintenance_manager' | 'quality'
export type CivMil = 'Civil' | 'Military'
export type ShopLine = 'Workshop' | 'Hangar'
/** Jalur pada RN (0144): Workshop = Produksi. */
export const shopLineLabel = (v: ShopLine | null | undefined) => (v === 'Workshop' ? 'Produksi (Workshop)' : v ?? 'Belum ditentukan')
export type MatCategory = 'ROTABLE' | 'CONSUMABLE' | 'EXPENDABLE' | 'RAW MATERIAL' | 'CHEMICAL' | 'TOOLS'
/** Urutan pilihan Material Category (form, filter, import Master PN). */
export const MAT_CATEGORIES: MatCategory[] = ['ROTABLE', 'CONSUMABLE', 'EXPENDABLE', 'RAW MATERIAL', 'CHEMICAL', 'TOOLS']
/** Type otomatis per kategori; cermin trigger _pn_type_code (0137). */
export const MAT_TYPE: Record<MatCategory, string> = { ROTABLE: 'ROT', CONSUMABLE: 'CON', EXPENDABLE: 'EXP', 'RAW MATERIAL': 'RAW', CHEMICAL: 'CHEM', TOOLS: 'TOOLS' }
export type DocType = 'part_number' | 'pn_request' | 'customer' | 'vendor' | 'quotation' | 'mt' | 'po' | 'ro' | 'rn' | 'pl' | 'do' | 'jo' | 'us' | 'so' | 'pdr'

export interface Profile { id: string; email: string; full_name: string; title: string; role: Role | null; active: boolean; created_at: string; signature?: string | null }

export interface PartNumber {
  id: string; pn: string; description: string; alt_pn: string; manufacturer: string; uom: string; category: MatCategory; type_code: string | null
  effectivity: string; specification: string; remarks: string; active: boolean; created_at: string; updated_at: string
  /** Capability list: komponen dapat dikerjakan untuk customer sipil / militer. */ cap_civil: boolean; cap_military: boolean
  /** Stok minimum (Engineering / MM): indikator kuning di Inventory Stock. */ min_stock: number
  /** Foto PN di bucket documents (0137); kosong = belum ada. */ photo_path?: string
}
export interface Customer { id: string; code: string; name: string; category: CivMil | null; address: string; contact: string; country: string; city: string; province: string; phone: string; email: string; active: boolean; created_at: string }

export type QuotationStatus = 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Cancelled'
/** Master Vendor / Supplier (field sama dengan Master Customer). */
export interface Vendor { id: string; code: string; name: string; address: string; contact: string; country: string; city: string; province: string; phone: string; email: string; active: boolean; created_at: string }
export interface CustomerSnapshot { name: string; code: string; category: CivMil | null; address: string; country?: string; city?: string; province?: string; contact: string; phone: string; email: string }
/** Notes item RQ/SQ; qty / uom / harga 0 atau kosong = tidak diisi. */
export interface QuoteNote { text: string; qty: number; uom: string; unit_price: number }
export interface Quotation {
  id: string; no: string; type: 'RQ' | 'SQ'; quote_date: string; customer_id: string; customer_snapshot: CustomerSnapshot; civ_mil: CivMil | null; subject: string
  shop: ShopLine | null; reference: string; valid_until: string | null; attention: string; payment_terms: string; prepared_by_name: string; conditions: string[]
  /** Subject / narasi bebas di atas tabel item. */ intro: string
  tax_rate: number; currency: string; print_currency: string | null; fx_rate: number | null; print_fx_rate?: number | null; work_package: WorkPackage | null; status: QuotationStatus; customer_approval_date: string | null; customer_approval_ref: string; status_note: string
  created_by: string; created_at: string; updated_at: string
  issuer: Issuer; prepared_by_title: string; prepared_signature: string | null; customer_signer_name: string; customer_signature: string | null
  /** Nomor revisi (0 = asli); tercetak sebagai akhiran " R1", " R2", ... pada Quote #. */ rev: number
  /** Narasi penutup di bawah Standard Conditions. */ closing: string
  /** Notes item (0114), teks saja; pakai quoteNotes() dari lib/quotation. */ item_notes?: string[]; /** Notes item dengan UOM, Qty, Unit Price (0149) */ item_note_rows?: QuoteNote[]
  /** Selesai (tidak di-follow up lagi): diisi manual oleh Sales atau otomatis saat DO pertama terbit. Status tetap Approved. */
  closed_at: string | null; closed_note: string; closed_by_name: string
}
/** Arsip isi quotation sebelum direvisi. */
export interface QuotationRevision { id: string; quotation_id: string; rev: number; header: Quotation; items: QuotationItem[]; note: string; created_by_name: string; created_at: string }
/** Perusahaan penerbit quotation (blok PT di kiri atas form RQ/SQ). */
export interface Issuer { name: string; address: string; phone: string; email: string }
export interface QuotationItem { id: string; quotation_id: string; line_no: number; part_number_id: string | null; pn: string; description: string; qty: number; uom: string; unit_price: number; tat: string; cond: string; note: string; section: string; /** rincian paket (0147): harga ikut item utama di atasnya */ package_detail?: boolean; /** baris pertama sebuah header (0154) */ header_start?: boolean
  /** Harga modal (IDR/unit) & markup % — internal Sales, tidak dicetak. */ cost_price?: number | null; markup_pct?: number | null
  /** PN baru diajukan ke Engineering saat disimpan: Pending sampai didaftarkan, Rejected bila ditolak. */ pn_request_id?: string | null; pn_status?: 'OK' | 'Pending' | 'Rejected' }
export interface PnRequest {
  id: string; quotation_id: string | null; quotation_item_id: string | null; pn: string; description: string; uom: string; status: 'Open' | 'Registered' | 'Rejected'
  part_number_id: string | null; request_note: string; response_note: string; requested_at: string; resolved_at: string | null
  source: 'quotation' | 'mt' | 'rn'; category: MatCategory | null; manufacturer: string; requested_by_name: string
}

export type UsStatus = 'At Store' | 'WIP' | 'WAP' | 'WPT' | 'WSP' | 'At Vendor' | 'Completed' | 'Delivered'
/** Status yang dapat dipilih di Update progress (0126, 0127) sebelum dan sesudah SVC; cocok dengan us_update_progress. */
export const US_PROGRESS_STATUSES: UsStatus[] = ['WIP', 'WAP', 'WPT', 'WSP']
export const US_DONE_STATUSES: UsStatus[] = ['Completed', 'WPT', 'WSP']
/** Selesai diproses, belum dikirim: Completed, atau WPT / WSP yang sudah ada hasil SVC (cermin _us_done di database). */
export const usDone = (c: { status: string; svc: string }) => c.status === 'Completed' || (['WPT', 'WSP'].includes(c.status) && c.svc !== 'Not Assessed')
const US_STATUS_NAME: Partial<Record<UsStatus, string>> = { WIP: 'Work in Progress', WAP: 'Waiting Approval', WPT: 'Waiting Payment', WSP: 'Waiting Shipment' }
/** Singkatan status beserta kepanjangannya, mis. "WAP = Waiting Approval". */
export const usStatusLabel = (s: UsStatus) => (US_STATUS_NAME[s] ? `${s} = ${US_STATUS_NAME[s]}` : s)
export type SvcResult = 'Not Assessed' | 'SVC' | 'U/S' | 'RAI'
/** Teks SVC di layar dan laporan; nilai database 'Not Assessed' (belum ada hasil) ditampilkan sebagai "Belum SVC" (istilah assessment tidak dipakai, Firman 27 Des). */
export const svcLabel = (v: string) => (v === 'Not Assessed' ? 'Belum SVC' : v)
/** Product Discrepancy Report · AT-059R1. Nomor blok form pada komentar. */
export interface Pdr {
  id: string; no: string; pdr_date: string; status: 'Open' | 'Closed' | 'Cancelled'
  rn_id: string | null; rn_item_id: string | null; po_id: string | null; jo_id: string | null; us_component_id: string | null; part_number_id: string | null
  jo_no: string; wo_no: string; part_name: string; pn: string; sn: string                                   // (1)–(5)
  part_req_no: string; supplier: string; buyer_code: string; po_no: string; total_received: number | null; total_rejected: number | null  // (6)–(11)
  inspection_stamp: string; area: string; description: string                                               // (12)–(14)
  rec_retest: boolean; rec_rts: boolean; rec_scrap: boolean; rec_cust_disp: boolean; rec_completed: boolean; routing_to: string   // (17)–(22)
  test_result: string; disposition: string; corrective_action: string                                       // (21)–(23)
  qs_name: string; qs_signature: string | null; qs_at: string | null                                          // (15)
  logistic_name: string; logistic_signature: string | null; logistic_at: string | null                        // (16)
  qa_name: string; qa_signature: string | null; qa_date: string | null                                        // (24)–(25)
  add_name: string; add_signature: string | null; add_date: string | null                                     // (26)–(27)
  cancel_reason: string; created_at: string; updated_at: string
  /** Isian tambahan (tidak dicetak). */ pick_list_no: string
}
export interface JobOrder {
  id: string; jo_no: string; jo_date: string; ecd: string | null; location_code: string; us_component_id: string | null; customer_id: string | null
  customer_name: string; cust_ro: string; amendment: string; part_description: string; pn: string; sn: string; qty_text: string; main_work: string; additional_work: string
  civ_mil: CivMil | null; shop: ShopLine; wo: string; status: 'Open' | 'Closed'; created_by: string; created_at: string
  jo_type: JoType | null; rn_id: string | null
  /** Isian form & tambahan. */ ac_reg: string; msn: string; ac_hours: string; capability: string; manual_ref: string; shop_name: string; scope: string; mh_plan: number | null; mh_actual: number | null; progress: string; pic_sales: string; pic_shop: string
}
/** Jenis JO (dikonfirmasi): CS Civil Caplist · MC Militer Caplist/No Cap · CN Civil No Cap · INT Internal. */
export type JoType = 'CS' | 'MC' | 'CN' | 'INT' | 'HS' | 'HM' | 'HH'
export const JO_TYPES: { value: JoType; label: string }[] = [
  { value: 'CS', label: 'JO.Civil Caplist' }, { value: 'MC', label: 'JO.Militer Caplist/No Cap' }, { value: 'CN', label: 'JO.Civil No Cap' }, { value: 'INT', label: 'JO.Int (Internal)' },
  { value: 'HH', label: 'JO.Civil Caplist Hide' },   // JO.H, jalur Workshop (0153)
  { value: 'HS', label: 'JO Hangar Cap Civil' }, { value: 'HM', label: 'JO Hangar Cap Military' },
]
export const JO_HANGAR_TYPES: JoType[] = ['HS', 'HM']
/** Per tahap produksi: man-hours plan/actual dan progress 0–100%. */
export interface StageMh { plan?: number; actual?: number; pct?: number }
/** Jenis komponen untuk progress berbobot (0090): bobot % per tahap, total 100; diatur Maintenance Manager. */
export interface ProgressCategory { id: string; name: string; weights: Record<string, number>; sort_no: number; active: boolean; updated_at: string }
export interface UsComponent {
  id: string; received_date: string; rn_id: string; rn_item_id: string; customer_id: string | null; customer_name: string; civ_mil: CivMil | null; description: string; pn: string; sn: string
  manufacturer: string; reason: string; docs_attached: string[]; manual_ref: string; capability: 'Review' | 'Capable' | 'No Cap'; shop: string; shop_line: ShopLine; scope: string
  status: UsStatus; svc: SvcResult; svc_date: string | null; svc_note: string; release_docs_by: string | null; release_docs_at: string | null; release_auth_by: string | null
  release_auth_at: string | null; mh_plan: number; mh_actual: number; production_stages: Record<string, StageMh>; target_svc: string | null; project_code: string
  customer_wo: string; jo_id: string | null; stage_note: string; created_at: string; updated_at: string
  /** Jenis komponen untuk bobot progress (kosong = rata-rata 9 tahap). */ progress_category_id: string | null
}

export type MtSource = 'SQ' | 'RQ' | 'PPIC_HANGAR' | 'PPIC_WORKSHOP' | 'PRODUCTION' | 'FLOATING'
export type MtStage = 'Submitted' | 'Pending Approval' | 'Approved' | 'Rejected' | 'Closed' | 'Cancelled'
export type MtKind = 'Repair' | 'Support' | 'Inspection' | 'Sales' | 'RO'
/** Jenis MT. lock = seri nomor dikunci (Inspection hangar → HGR, Sales → SQ, RO → RO); Support bernomor MT.SUP.… */
export const MT_KINDS: { value: MtKind; lock?: string }[] = [{ value: 'Repair' }, { value: 'Support' }, { value: 'RO', lock: 'RO' }, { value: 'Inspection', lock: 'HGR' }, { value: 'Sales', lock: 'SQ' }]
/** Requirement = pilihan Jenis MT + Others (Others diketik manual). Procure hanya untuk data lama. */
export const MT_REQUIREMENTS = ['Repair', 'Support', 'RO', 'Inspection', 'Sales', 'Others'] as const
export type MtRequirement = (typeof MT_REQUIREMENTS)[number] | 'Procure'
export interface MaterialTicket {
  id: string; no: string; mt_date: string; source: MtSource; unit_code: string; jo_id: string | null; /** isian bebas, mis. AOG / STOK / TOOLS */ priority: string
  ecd: string | null; header_pn: string; header_sn: string; /** WO customer (0097), tercetak di samping JO (4. JO / WO). */ header_wo?: string; note: string; stage: MtStage; requested_by: string; requested_by_name: string; checked_by: string | null; checked_at: string | null
  approved_by?: string | null; approved_by_name: string | null; approved_at: string | null; approval_note: string; created_at: string
  /** Jenis MT (lihat MT_KINDS). */ mt_kind: MtKind
  /** AT-011R2: (3) Requirement, (5) Customer, (6) Description. */ requirement: MtRequirement | null; header_customer: string; header_description: string
  /** Keterangan bila Requirement = Others (diketik manual). */ requirement_other?: string
  /** Edit interchange PN: dibuka MM (MT kembali Pending Approval), ditutup saat MM approve lagi. */
  edit_open?: boolean; edit_note?: string; edit_requested_at?: string | null; edit_requested_by_name?: string; edit_for?: string | null
}
/** Teks Requirement MT untuk tampilan & cetak (kolom 3. Requirement): Others → teks yang diketik manual. */
export const mtRequirementText = (m: Pick<MaterialTicket, 'requirement' | 'requirement_other'>) =>
  m.requirement === 'Others' && m.requirement_other ? m.requirement_other : m.requirement ?? ''
export interface MtItem {
  id: string; mt_id: string; line_no: number; part_number_id: string | null; pn: string; description: string; alt_pn: string; sn: string; uom: string; qty_request: number
  qty_available: number | null; qty_stock?: number | null; qty_issued: number; qty_returned: number; qty_ordered: number; qty_received: number; supplier: string; remarks: string
  /** PN baru yang diketik pemohon: Pending sampai Engineering mendaftarkannya (part_number_id masih kosong). */
  pn_status: 'OK' | 'Pending' | 'Rejected'; pn_request_id: string | null
  /** PN awal sebelum interchange (kosong bila tidak pernah diganti / sudah kembali ke PN awal). */ original_pn?: string
  /** PN sebelum perubahan terakhir, tampil sebagai "Interchange dari …" (0110). */ previous_pn?: string
  /** Kelebihan qty PO di atas kebutuhan MT (MOQ) yang sudah disetujui MM dan belum dipakai. */ moq_extra?: number
  /** Qty request awal bila sudah diubah lewat Edit MT (0138). */ qty_original?: number | null
}

/** Pengajuan perubahan item MT oleh Purchasing: ganti PN (Engineering + MM) dan/atau qty pembelian > kebutuhan (MM). */
export interface MtItemChange {
  id: string; mt_id: string; mt_item_id: string; line_no: number; pn: string; new_part_number_id: string | null; new_pn: string; po_qty: number | null; need_qty: number | null
  reason: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'; requested_by: string; requested_by_name: string; created_at: string
  eng_by_name: string; eng_at: string | null; mm_by_name: string; mm_at: string | null; decided_at: string | null; decision_note: string
}

/** Pekerjaan lama dari rekap INCOMING US (monitoring saja; RN/MT/Job hanya nomor teks). */
export interface UsLegacy {
  id: string; date_input: string | null; estimate_svc: string | null; rn_no: string; customer: string; description: string; pn: string; sn: string; manufacturer: string
  reason: string; docs_attached: string; mt_no: string; manual_ref: string; capability: string; job_no: string; shop: string; scope: string; status: string
  mh_plan: number | null; mh_actual: number | null; svc_date: string | null; remarks: string; customer_wo: string; production_stages: Record<string, StageMh>; stage_note: string
  active: boolean; created_at: string; updated_at: string; updated_by_name: string; progress_category_id: string | null
}
/** Baris v_production_progress: komponen yang masih dikerjakan (US Component + pekerjaan lama). */
export interface ProductionProgress {
  kind: 'us' | 'legacy'; id: string; customer: string; description: string; pn: string; sn: string; job_no: string; shop: string; status: string
  production_stages: Record<string, StageMh>; stage_note: string; pct: number; target_svc: string | null; updated_at: string
  progress_category_id: string | null; category_name: string | null; pic_sales: string; pic_shop: string
}

export interface PurchaseOrder {
  /** Notes item (0104), satu baris cetak per notes */ item_notes?: string[]
  id: string; no: string; po_date: string; reference: string; vendor_name: string; vendor_lines: string[]; buyer: string; ship_via: string; method: string; terms: string; fob: string
  currency: string; print_currency: string | null; fx_rate: number | null; print_fx_rate?: number | null; comments: string; internal_ref: string; other_amount: number; disc_pct?: number | null; vat_rate: number; internal_note: string; status: 'Issued' | 'Partially Received' | 'Received' | 'Cancelled'
  cancel_reason: string; created_at: string; vendor_id: string | null
  freight_cost: number; duty_tax: number; exim_currency: string
  /** Data Exim (diisi Purchasing, tidak dicetak). */
  imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  /** Exim 0095: Export PO + isian Import baru (IDR). */ exp_shipper?: string; exp_awb?: string; exp_ship_date?: string | null; exp_freight_cost?: number
  imp_pib_no?: string; imp_pib_date?: string | null; imp_fob_pib?: number; imp_bm?: number; imp_ppn?: number; imp_pph?: number
  ship_attn: string; signer_name: string; signer_title: string
  /** AT-069: biaya tambahan (masuk Grand Total), Bill To / Ship To, External Ref, tick box dokumen yang wajib disertakan vendor. */
  shipping_cost: number; bank_fee: number; misc_charges: number; bill_lines: string[]; ship_lines: string[]; external_ref: string; delivery_docs: string[]
  /** Isian tambahan (tidak dicetak). */ project_name: string; project_code: string; pib_cn: string; ph_storage_cost: number
  /** Biaya total IDR: kurs biaya (Rp per 1 mata uang PO) & biaya lain-lain (IDR). */ cost_fx_rate: number | null; other_costs: OtherCost[]; created_by?: string
}
export interface OtherCost { label: string; amount: number }
/** Rincian biaya PO/RO dalam IDR (po_ro_cost). */
export interface DocCost {
  currency: string; sub: number; less: number; vat: number; /** PO: Shipping Cost + Bank fee + Misc/Hazmat. */ charges?: number; total: number; rate: number | null; rate_source: 'IDR' | 'cost' | 'print' | null; goods_idr: number | null
  freight: number; duty: number; exp_freight: number; ph_storage: number; /** BM + PPN + PPH (0095) */ import_tax?: number; other_costs: OtherCost[]; other: number; total_idr: number | null; factor: number | null
}
export interface PoItem {
  id: string; po_id: string; line_no: number; part_number_id: string; pn: string; description: string; qty: number; uom: string; condition: string; lead_time: string
  unit_price: number; qty_received: number; mt_id: string | null; mt_item_id: string | null
  /** Keterangan item, dicetak di bawah Full Description. */ remarks?: string
  vendor_id: string | null; vendor_name: string
  /** MOQ: bagian qty yang menutup kebutuhan MT (sisanya kelebihan MOQ) dan alasannya. */ mt_qty?: number | null; moq_note?: string
}
export interface RepairOrder {
  id: string; no: string; ro_date: string; reference: string; vendor_name: string; vendor_lines: string[]; bill_lines: string[]; ship_lines: string[]; buyer: string; ship_via: string
  method: string; terms: string; fob: string; scope: string; comments: string[]; discount: number; disc_pct?: number | null; /** Notes item (0101, lama) */ item_note?: string; /** Notes item (0103), satu baris cetak per notes */ item_notes?: string[]; vat_rate: number; us_component_id: string | null; jo_id: string | null
  vendor_id: string | null; currency: string; print_currency: string | null; fx_rate: number | null; print_fx_rate?: number | null; eo_no: string; freight_cost: number; duty_tax: number; exim_currency: string
  /** Freight Cost Ekspor (IDR); freight_cost = Freight Cost Impor. */ exp_freight_cost?: number
  /** MT jenis RO sumber item (MT pertama). */ mt_id?: string | null
  status: 'Issued' | 'Partially Received' | 'Received' | 'Cancelled'; created_at: string
  /** Data Exim (diisi Purchasing, tidak dicetak). exp_* = kirim ke vendor, imp_* = kembali dari vendor. */
  exp_shipper: string; exp_awb: string; exp_ship_date: string | null; imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  /** Exim 0095 (IDR). */ imp_pib_no?: string; imp_pib_date?: string | null; imp_fob_pib?: number; imp_bm?: number; imp_ppn?: number; imp_pph?: number
  signer_name: string; signer_title: string
  /** Isian tambahan (tidak dicetak). */ pib_cn: string; ph_storage_cost: number
  cost_fx_rate: number | null; other_costs: OtherCost[]; created_by?: string
}
export interface RoItem { id: string; ro_id: string; line_no: number; part_number_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string; unit_price: number; qty_received: number; mt_id?: string | null; mt_item_id?: string | null; /** rincian paket: harga ikut item utama di atasnya (0100) */ package_detail?: boolean }

export type InspectionStatus = 'Pending' | 'Hold' | 'Accepted' | 'Rejected' | 'N/A'
export interface MissingItem { desc: string; pn: string; qty: string; part_number_id?: string | null; /** PN baru yang menunggu Engineering (0096) */ pn_request_id?: string | null }
export interface DocsReceived { po: boolean; dn: boolean; tag: boolean; other: boolean }
export interface ReceivingNotice {
  id: string; no: string; rn_date: string; source: 'PO' | 'RO' | 'US'; po_id: string | null; ro_id: string | null; customer_id: string | null; supplier: string
  your_ref: string; your_ref_date: string | null; our_ref: string; our_ref_date: string | null; missing_items: MissingItem[]; docs_received: DocsReceived; nonconformity: string
  suggestion: string; status: 'Pending Inspection' | 'Hold' | 'Completed' | 'Recorded' | 'Closed'; received_by_name: string; created_at: string
  received_by_signature?: string | null; others_note?: string; /** RN US = No. RQ (wajib), RN PO = No. SQ (tidak wajib); tidak dicetak (0137, 0142, 0144). */ quote_ref?: string; /** Jalur Produksi / Hangar; RN RO dan RN lama yang tidak diketahui = null (0144). */ shop_line?: ShopLine | null; received_by?: string
  /** Waktu Koreksi terakhir (0086); hanya informasi, tidak dicetak (kode form RN tetap "AT-008-R2 (Dec 16,2026)"). */ corrected_at?: string | null
}
/** Pengajuan revisi RN (0137): berlaku setelah disetujui Maintenance Manager. */
export interface RnRevision {
  id: string; rn_id: string; changes: { field: string; from: unknown; to: unknown; item?: string }[]; reason: string; status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'
  requested_by: string; requested_by_name: string; requested_at: string; decided_by_name: string; decided_at: string | null; decision_note: string
}
export interface RnItem {
  id: string; rn_id: string; line_no: number; part_number_id: string | null; pn: string; description: string; sn: string; qty: number; uom: string; conform: boolean
  po_item_id: string | null; ro_item_id: string | null; batch_lot: string; condition: string; shelf_life: string; expiry_date: string | null
  inspection_status: InspectionStatus; inspection_note: string; inspected_at: string | null
  /** PN baru dari RN US yang diajukan ke Engineering (0096) */ pn_request_id?: string | null; pn_status?: 'OK' | 'Pending' | 'Rejected'
  /** Isian tambahan (tidak dicetak). */ location: string; location_rack: string; project_name: string
}

export type LotStatus = 'Available' | 'Hold' | 'Rejected'
export type Movement = 'OPENING' | 'RECEIPT' | 'RECEIPT_HOLD' | 'HOLD_RELEASE' | 'REJECT' | 'ISSUE' | 'DELIVERY' | 'RETURN' | 'RETURN_HOLD' | 'ADJUST' | 'TEMPORARY STOCK'
export interface StockLot {
  id: string; part_number_id: string; sn: string; batch_lot: string; condition: string; expiry_date: string | null; owner: string; store_location: string; rack: string
  status: LotStatus; qty: number; source_doc_type: string; source_doc_no: string; created_at: string
  /** UOM lot: stok dihitung per PN + UOM tanpa konversi. */ uom: string
}
/** Harga satu lot (0131): hanya Purchasing dan Maintenance Manager, lewat stock_price_list. */
export interface StockPrice {
  id: string; part_number_id: string; pn: string; description: string; uom: string; qty: number; sn: string; batch_lot: string; condition: string; status: LotStatus; expiry_date: string | null
  store_location: string; rack: string; source_doc_no: string; /** harga dasar IDR / unit */ base_cost: number | null; /** diisi manual (bukan dari PO) */ base_manual: boolean; base_source: string | null
  /** harga jual / unit */ unit_price: number | null; currency: string; updated_by_name: string | null; updated_at: string | null
}
export interface StockSummary {
  /** Satu baris per PN + UOM. */ row_key: string; is_default_uom: boolean
  part_number_id: string; pn: string; description: string; alt_pn: string; uom: string; category: MatCategory; type_code: string | null
  qty_available: number; qty_expired: number; qty_hold: number; lot_count: number
  /** OUT = habis (merah), LOW = ≤ stok minimum (kuning). */ min_stock: number; stock_level: 'OK' | 'LOW' | 'OUT'
  /** Jumlah stok tersedia seluruh PN alternate (Alt. PN) yang terdaftar di Master. */ qty_alt_available: number
  /** Stok fisik eligible; qty_available = qty_onhand − qty_locked_mt (0112). */ qty_onhand: number; qty_locked_mt: number
  /** 0145: effectivity Master PN; lokasi / rak lot berisi (satu per baris); qty Available yang kedaluwarsa dalam satu bulan; tanggal kedaluwarsa terdekat. */ effectivity: string; locations: string; qty_expiring: number; next_expiry: string | null
}
/** MT yang mengunci stok suatu PN sejak stock check (0108). */
export interface StockMtLock { mt_id: string; mt_no: string; stage: string; uom: string; qty: number; requested_by_name: string; checked_at: string | null; jo_no: string | null }
export interface LedgerRow {
  id: number; at: string; part_number_id: string | null; lot_id: string | null; movement: Movement; qty: number; lot_status_after: LotStatus | null; lot_qty_after: number | null
  /** Hanya untuk TEMPORARY STOCK (barang RO, 0120): catatan tanpa lot, tidak mengubah stok. */ pn?: string | null; uom?: string | null
  doc_type: string; doc_id: string; doc_no: string; doc_line_id: string | null; jo_id: string | null; mt_id: string | null; note: string; created_by: string
}
export interface StockOpening { id: string; no: string; so_date: string; reference: string; note: string; created_at: string }
export const ADJ_REASONS = ['Selisih stock opname', 'Rusak', 'Hilang', 'Kedaluwarsa', 'Lainnya'] as const
export interface StockAdjustment {
  id: string; no: string; adj_date: string; reason: (typeof ADJ_REASONS)[number]; note: string; status: 'Pending' | 'Approved' | 'Rejected'
  created_by: string; created_by_name: string; created_at: string; decided_by_name: string; decided_at: string | null; decision_note: string
}
export interface StockAdjustmentItem { id: string; adjustment_id: string; line_no: number; lot_id: string; part_number_id: string; pn: string; description: string; lot_label: string; qty: number; qty_lot_before: number }

export interface PickList {
  id: string; no: string; kind: 'ISSUE' | 'RETURN'; pl_date: string; mt_id: string | null; rn_id?: string | null; /** material hangar tanpa stok (0146) */ hangar?: boolean; jo_id: string | null; ref_issue_id: string | null; name: string; wo: string; take_at: string
  return_at: string; categories: string[]; received_by_name: string; on_duty_name: string; status: 'Issued' | 'Pending Verification' | 'Verified'
  verified_condition: 'Available' | 'Hold' | null; note: string; created_at: string; verified_at: string | null; created_by?: string
}
export interface PickListItem { id: string; pick_list_id: string; line_no: number; mt_item_id: string | null; rn_item_id?: string | null; ref_item_id: string | null; part_number_id: string; pn: string; description: string; qty: number; uom: string; remarks: string }

/** Approval MM untuk DO dihapus (0129): Approved = terbit; Rejected hanya DO lama yang pernah ditolak. */
export type DoStatus = 'Approved' | 'Rejected'
export interface DeliveryOrder {
  id: string; no: string; do_date: string; kind: 'Material' | 'US Component'; deliver_to: string; your_ref: string; our_ref: string; docs_shipped: Record<string, boolean>
  comment: string; received_by_name: string; shipped_by_name: string; shipped_by?: string; us_component_id: string | null; created_at: string
  your_ref_date: string | null; our_ref_date: string | null; note?: string
  /** Tanggal barang diterima customer ("Date :" di atas Received by). */ received_date?: string | null
  status: DoStatus; approval_note: string
  /** DO ke vendor untuk RO (jenis Material). */
  ro_id: string | null
}
export interface DoItem { id: string; do_id: string; line_no: number; part_number_id: string | null; us_component_id?: string | null; pn: string; description: string; sn: string; qty: number; uom: string; remarks: string }

export interface Attachment { id: string; doc_type: DocType; doc_id: string; storage_path: string; file_name: string; mime_type: string; size_bytes: number; uploaded_by: string; uploaded_at: string }
export interface AuditRow {
  id: number; at: string; user_id: string | null; user_name: string; user_role: Role | null; action: string; doc_type: string; doc_id: string | null; doc_no: string | null
  from_status: string | null; to_status: string | null; related: string | null; details: Record<string, unknown>
}
