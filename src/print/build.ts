import { createElement } from 'react'
import { sb } from '@/lib/supabase'
import { mayRead, must } from '@/services/db'
import { bindDO, bindJO, bindRN, bindRO, bindRQ, bindSQ, DO_DOCS, DO_SPEC, JO_SPEC, RN_SPEC, RO_SPEC, RQ_SPEC, SQ_SPEC, type MTPrint, type PLPrint, type POPrint, type RQPrint } from '@/forms/dto'
import { convert, printCurrency, rateLine } from '@/lib/currency'
import { mtRequirementText } from '@/lib/types'
import { customerLines, poChargesOf } from '@/lib/rules'
import { quoteNo } from '@/lib/quotation'
import type { Pdr, DeliveryOrder, DoItem, JobOrder, MaterialTicket, MtItem, PickList, PickListItem, PoItem, PurchaseOrder, Quotation, QuotationItem, QuotationRevision, ReceivingNotice, RepairOrder, RnItem, RoItem } from '@/lib/types'
import { gridPages, MT_ROWS, MTDoc, PL_ROWS, PLDoc, plainPage, type DocBuild, type DocPage } from './Docs'
import { PDRDoc } from './PdrDoc'
import { PODoc, poNotesUnits, poPageItems } from './PoDoc'

/* Semua dokumen cetak dibangun dari transaksi database yang sebenarnya (bukan contoh). */
export type DocKind = 'rn' | 'do' | 'jo' | 'po' | 'ro' | 'rq' | 'sq' | 'mt' | 'pl' | 'pdr'
export const FORM_CODE: Record<DocKind, string> = { mt: 'AT-011R2', pl: 'AT-074', rn: 'AT-008-R2', jo: 'AT-009', do: 'AT-031', po: 'AT-069', ro: 'AT-107', rq: 'RQ', sq: 'SQ', pdr: 'AT-059R1' }
/** Tanggal revisi template RN, dicetak permanen di samping kode form (persis seperti template). */
export const RN_REV = '(Dec 16,2026)'
/** Tanggal revisi template MT, dicetak permanen di samping kode form. */
export const MT_REV = '(04 Dec 2026)'
/** Revisi template JO, PDR, dan Pick List; dicetak permanen di samping kode form (Firman 21 Des). */
export const JO_REV = 'R1 (23 Oct 2026)'
export const PDR_REV = '(05 Jun 2024)'
export const PL_REV = 'R1 (04 Dec 2026)'
/** Bingkai luar form + kode form di pojok kiri bawah garis bingkai (RO, Pak Donny 22 Des). */
const framed = (ps: DocPage[]): DocPage[] => ps.map((p) => ({ ...p, codeAtBox: true, node: createElement('div', { style: { border: '1px solid #000', padding: '6px 8px' } }, p.node) }))
const file = (code: string, no: string) => `${code}_${no}`.replace(/[^\w.-]+/g, '_')
const lines = (s: string) => s.split('\n').map((x) => x.trimEnd()).filter((x, i, a) => x || i < a.length - 1)
const NO_JO = 'Nomor JO tidak ikut tercetak karena divisi Anda tidak memiliki akses ke Job Order.'
const one = async <T,>(table: string, id: string, select = '*') => must<T>(sb().from(table).select(select).eq('id', id).single())
const many = async <T,>(table: string, col: string, id: string) => must<T[]>(sb().from(table).select('*').eq(col, id).order('line_no'))

/** Tanda tangan digital pemegang akun (diatur di halaman Profil). */
async function personSig(id: string | null | undefined): Promise<string | null> {
  if (!id) return null
  const { data } = await sb().from('profiles').select('signature').eq('id', id).maybeSingle()
  return (data as { signature: string | null } | null)?.signature ?? null
}
/** Nama lengkap pengguna (penanda tangan) dari profil; kosong bila tidak ada / tidak terbaca. */
async function personName(id: string | null | undefined): Promise<string> {
  if (!id) return ''
  const { data } = await sb().from('profiles').select('full_name, email').eq('id', id).maybeSingle()
  const p = data as { full_name: string; email: string } | null
  return p ? p.full_name || p.email : ''
}

export async function buildDoc(kind: DocKind, id: string): Promise<DocBuild> {
  switch (kind) {
    case 'rn': {
      const r = await one<ReceivingNotice>('receiving_notices', id); const it = await many<RnItem>('rn_items', 'rn_id', id)
      const { bound, pages } = bindRN({ no: r.no, supplier: r.supplier, yourRef: r.your_ref, yourRefDate: r.your_ref_date ?? '', ourRef: r.our_ref, date: r.rn_date,
        items: it.map((i) => ({ desc: i.description, pn: i.pn, sn: i.sn, qty: i.qty, uom: i.uom, conform: i.conform })), missing: r.missing_items, docs: r.docs_received, otherNote: r.others_note ?? '', nonconf: r.nonconformity, suggestion: r.suggestion, receivedBy: r.received_by_name, receivedSig: r.received_by_signature })
      // Kode form tetap sesuai template (Firman 18 Des): "Form AT-008-R2 (Dec 16,2026)" — bukan tanggal koreksi
      return { title: `Receiving Notice ${r.no}`, code: `${FORM_CODE.rn} ${RN_REV}`, fileName: file(FORM_CODE.rn, r.no), pages: gridPages(RN_SPEC, bound, pages), note: 'Data internal (shelf life, expiry, kondisi, status inspeksi) tidak dicetak karena tidak ada pada form AT-008-R2.' }
    }
    case 'do': {
      const d = await one<DeliveryOrder>('delivery_orders', id); const it = await many<DoItem>('do_items', 'do_id', id)
      const { bound, pages } = bindDO({ no: d.no, toLines: d.deliver_to.split(/\n/).filter(Boolean).slice(0, 4), yourRef: d.your_ref, yourRefDate: d.your_ref_date ?? '', ourRef: d.our_ref, ourRefDate: d.our_ref_date ?? '', date: d.do_date, shippedBy: d.shipped_by_name, note: d.note ?? '', receivedBy: d.received_by_name, receivedDate: d.received_date ?? '',
        items: it.map((i) => ({ desc: i.description, pn: i.pn, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks })), docs: Object.fromEntries(DO_DOCS.map((k) => [k, !!d.docs_shipped[k]])) })
      return { title: `Delivery Order ${d.no}`, code: FORM_CODE.do, fileName: file('AT-031', d.no), draft: d.status !== 'Approved', pages: gridPages(DO_SPEC, bound, pages),
        note: d.status === 'Pending Approval' ? 'DO belum disetujui Maintenance Manager.' : d.status === 'Rejected' ? 'DO ditolak Maintenance Manager.' : undefined }
    }
    case 'jo': {
      const j = await one<JobOrder>('job_orders', id)
      const issuedBy = await personName(j.created_by)
      const { bound, pages } = bindJO({ issuedBy, issuedSig: await personSig(j.created_by), no: j.jo_no, ecd: j.ecd ?? '', customer: j.customer_name, custRo: j.cust_ro, amend: j.amendment, part: j.part_description, pn: j.pn, sn: j.sn, qty: j.qty_text, acReg: j.ac_reg, msn: j.msn, acHours: j.ac_hours, main: j.main_work, add: j.additional_work, date: j.jo_date })
      return { title: `Job Order ${j.jo_no}`, code: `${FORM_CODE.jo} ${JO_REV}`, fileName: file('AT-009', j.jo_no), pages: gridPages(JO_SPEC, bound, pages).map((p) => ({ ...p, codeAtBox: true })) }
    }
    case 'po': {
      const o = await one<PurchaseOrder>('purchase_orders', id); const it = await many<PoItem>('po_items', 'po_id', id)
      const pc = printCurrency(o.currency, o.print_currency, o.fx_rate, o.print_fx_rate)
      // harga satuan dikonversi tanpa pembulatan 2 desimal (harga PO sampai 4 desimal)
      const unit = (n: number) => (pc.converted ? Math.round(n * pc.factor * 10000) / 10000 : n)
      const d: POPrint = { no: o.no, date: o.po_date, ref: o.reference, vendorLines: o.vendor_lines.length ? o.vendor_lines : [o.vendor_name], billLines: o.bill_lines ?? [], shipLines: o.ship_lines ?? [], attn: o.ship_attn ?? '',
        buyer: o.buyer, shipVia: o.ship_via, method: o.method, terms: o.terms, fob: o.fob, cur: pc.cur,
        items: it.map((i) => ({ desc: i.vendor_name && i.vendor_name !== o.vendor_name ? `${i.description} — Vendor: ${i.vendor_name}` : i.description, remarks: i.remarks ?? '', pn: i.pn, qty: i.qty, uom: i.uom, cond: i.condition, lead: i.lead_time, price: unit(i.unit_price) })),
        internalRef: o.internal_ref, commentLines: [...lines(o.comments), ...(pc.converted ? [rateLine(pc)] : [])], externalRef: o.external_ref ?? '',
        disc: convert(o.other_amount, pc), discPct: poChargesOf(o).discPct, vatRate: o.vat_rate, shipping: convert(o.shipping_cost ?? 0, pc), bank: convert(o.bank_fee ?? 0, pc), misc: convert(o.misc_charges ?? 0, pc),
        docs: o.delivery_docs ?? [], signerName: o.signer_name || 'Harjady Halim', signerTitle: o.signer_title || 'Director', itemNotes: o.item_notes ?? [] }
      const parts = poPageItems(d.items, poNotesUnits(d.itemNotes))
      return { title: `Purchase Order ${o.no}`, code: FORM_CODE.po, fileName: file('AT-069', o.no), draft: o.status === 'Cancelled',
        pages: parts.map((items, k) => plainPage('PO', createElement(PODoc, { d, items, page: k, pages: parts.length }))),
        note: `Grand Total = (Sub Total − Disc) + ${o.vat_rate > 0 ? 'Vat + ' : ''}Shipping Cost + Bank fee + Misc Charge.${pc.converted ? ` Harga dikonversi ke ${pc.cur} dengan kurs dokumen.` : ''}` }
    }
    case 'ro': {
      const r = await one<RepairOrder>('repair_orders', id); const it = await many<RoItem>('ro_items', 'ro_id', id)
      const pc = printCurrency(r.currency || 'IDR', r.print_currency, r.fx_rate, r.print_fx_rate)
      const { bound, pages } = bindRO({ signerName: r.signer_name || 'Harjady Halim', signerTitle: r.signer_title || 'Director', no: r.no, date: r.ro_date, ref: r.reference, vendorLines: r.vendor_lines.length ? r.vendor_lines : [r.vendor_name], billLines: r.bill_lines, shipLines: r.ship_lines, buyer: r.buyer, shipVia: r.ship_via, method: r.method, terms: r.terms, fob: r.fob, cur: pc.cur,
        items: it.map((i) => ({ desc: i.description, pn: i.pn, sn: i.sn, qty: i.qty, uom: i.uom, remarks: i.remarks, price: convert(i.unit_price, pc), detail: !!i.package_detail })), commentLines: [...r.comments.filter(Boolean), ...(pc.converted ? [rateLine(pc)] : [])], discount: convert(r.discount, pc), discPct: r.disc_pct ?? null, vatRate: r.vat_rate, itemNotes: Array.isArray(r.item_notes) ? r.item_notes : r.item_note ? [r.item_note] : [] })
      return { title: `Repair Order ${r.no}`, code: FORM_CODE.ro, fileName: file('AT-107', r.no), pages: framed(gridPages(RO_SPEC, bound, pages)), note: pc.converted ? `Discount mengurangi total sebelum PPN. Harga dikonversi ke ${pc.cur} dengan kurs dokumen.` : 'Discount mengurangi total sebelum PPN.' }
    }
    case 'rq': case 'sq': {
      // "<id>@<rev>" = arsip isi sebelum revisi (quotation_revisions); tanpa "@" = isi terkini
      const [qid, revArg] = id.split('@')
      const arch = revArg !== undefined ? await must<QuotationRevision>(sb().from('quotation_revisions').select('*').eq('quotation_id', qid).eq('rev', Number(revArg)).single()) : null
      const q = arch ? { ...arch.header, rev: arch.rev } : await one<Quotation>('quotations', qid)
      const it = arch ? [...arch.items].sort((a, b) => a.line_no - b.line_no) : await many<QuotationItem>('quotation_items', 'quotation_id', qid)
      const pc = printCurrency(q.currency, q.print_currency, q.fx_rate, q.print_fx_rate)
      const no = quoteNo(q)
      const p: RQPrint = { no, date: q.quote_date, issuer: q.issuer ?? { name: '', address: '', phone: '', email: '' }, preparedTitle: q.prepared_by_title ?? '', preparedSig: q.prepared_signature, customerName: q.customer_signer_name || undefined, customerSig: q.customer_signature, customerLines: customerLines(q.customer_snapshot), attention: q.attention, reference: q.reference, validUntil: q.valid_until ?? '',
        paymentTerms: q.payment_terms, preparedBy: q.prepared_by_name, cur: pc.cur, items: it.map((i) => ({ desc: i.description, pn: i.pn, qty: i.qty, uom: i.uom, unitPrice: convert(i.unit_price, pc), tat: i.tat, note: i.note, section: i.section })), conditions: [...q.conditions, ...(pc.converted ? [rateLine(pc)] : [])], taxRate: q.tax_rate, workPackage: q.type === 'RQ' ? q.work_package ?? undefined : undefined,
        intro: q.intro ?? '', closing: q.closing ?? '', itemNotes: q.item_notes ?? [], ...(q.status === 'Approved' ? { customerWo: q.customer_approval_ref, customerWoDate: q.customer_approval_date ?? '' } : {}) }
      const draft = q.status === 'Draft' || q.status === 'Cancelled'
      const note = [arch ? `Arsip isi sebelum revisi ${quoteNo({ no: q.no, rev: arch.rev + 1 })} (bukan versi terbaru).` : '', draft ? 'Quotation masih Draft/Batal — cetakan diberi tanda DRAFT.' : '', pc.converted ? `Harga dikonversi ke ${pc.cur} dengan kurs dokumen.` : ''].filter(Boolean).join(' ') || undefined
      if (q.type === 'SQ') {
        const s = bindSQ({ ...p, items: it.map((i) => ({ desc: i.description, pn: i.pn, qty: i.qty, uom: i.uom, cond: i.cond ?? '', unitPrice: convert(i.unit_price, pc), lead: i.tat, note: i.note, section: i.section })) })
        return { title: `Sales Quotation ${no}`, code: FORM_CODE.sq, fileName: file('SQ', no), draft, pages: gridPages(SQ_SPEC, s.bound, s.pages), note }
      }
      const { bound, pages } = bindRQ(p)
      return { title: `Repair Quotation ${no}`, code: FORM_CODE.rq, fileName: file('RQ', no), draft, pages: gridPages(RQ_SPEC, bound, pages), note }
    }
    case 'mt': {
      const m = await one<MaterialTicket>('material_tickets', id); const it = await many<MtItem>('mt_items', 'mt_id', id)
      const jo = await mayRead<JobOrder>('job_orders', m.jo_id)
      const d: MTPrint = { date: m.mt_date, no: m.no, requirement: mtRequirementText(m), jo: jo?.jo_no ?? '', wo: m.header_wo ?? '', customer: m.header_customer, description: m.header_description, pn: m.header_pn, sn: m.header_sn, ecd: m.ecd ?? '', requestedBy: m.requested_by_name, storeKeeper: await personName(m.checked_by), approvedBy: m.stage !== 'Rejected' ? m.approved_by_name ?? undefined : undefined,
        requestedSig: await personSig(m.requested_by), storeSig: await personSig(m.checked_by), approvedSig: m.stage !== 'Rejected' && m.approved_at ? await personSig(m.approved_by) : null,
        items: it.map((i) => ({ desc: i.description, pn: i.pn, alt: i.alt_pn, sn: i.sn, qty: i.qty_request, issued: i.qty_available ?? null, bal: i.qty_stock == null || i.qty_available == null ? null : Math.max(0, i.qty_stock - i.qty_available), remarks: i.remarks })) }
      const n = Math.max(1, Math.ceil(it.length / MT_ROWS))
      // Kode form tetap "Form AT-011R2 (04 Dec 2026)", mulai dari pojok garis kotak form (Firman 21 Des; R2 sejak 22 Des)
      return { title: `Material Ticket ${m.no}`, code: `${FORM_CODE.mt} ${MT_REV}`, fileName: file(FORM_CODE.mt, m.no), note: m.jo_id && !jo ? NO_JO : undefined, draft: m.stage === 'Cancelled' || m.stage === 'Rejected',
        pages: Array.from({ length: n }, (_, k) => ({ ...plainPage('MT', createElement(MTDoc, { d, page: k, pages: n })), codeAtBox: true })), }
    }
    case 'pl': {
      const p = await one<PickList>('pick_lists', id); const it = await many<PickListItem>('pick_list_items', 'pick_list_id', id)
      const jo = await mayRead<JobOrder>('job_orders', p.jo_id)
      const d: PLPrint = { no: p.no, name: p.name, jo: jo?.jo_no ?? '', date: p.pl_date, wo: p.wo, takeAt: p.take_at, returnAt: p.return_at, cats: p.categories, receivedBy: p.received_by_name, onDuty: p.on_duty_name, ret: p.kind !== 'ISSUE',
        items: it.map((i) => ({ desc: i.description, pn: i.pn, qty: i.qty, remarks: i.remarks })) }
      const n = Math.max(1, Math.ceil(it.length / PL_ROWS))
      return { title: `${p.kind === 'ISSUE' ? 'Pick List' : 'Material Return'} ${p.no}`, code: `${FORM_CODE.pl} ${PL_REV}`, fileName: file('AT-074', p.no), note: p.jo_id && !jo ? NO_JO : undefined,
        pages: Array.from({ length: n }, (_, k) => ({ ...plainPage('PL', createElement(PLDoc, { d, page: k, pages: n })), codeAtBox: true })) }
    }
    case 'pdr': {
      const d = await one<Pdr>('pdrs', id)
      return { title: `Product Discrepancy Report ${d.no}`, code: `${FORM_CODE.pdr} ${PDR_REV}`, fileName: file('AT-059R1', d.no), draft: d.status === 'Cancelled',
        pages: [{ ...plainPage('PDR', createElement(PDRDoc, { d })), codeAtBox: true }] }
    }
  }
}
