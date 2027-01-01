import type { MaterialTicket, MtItem, PoItem, RnItem } from './types'

/* Aturan murni (tanpa I/O) yang dipakai UI untuk pratinjau sebelum RPC. Sumber kebenaran tetap fungsi database. */

/** Kebutuhan pembelian yang belum dipesan: request − tersedia saat stock check − sudah dipesan. */
export const purchaseNeed = (i: Pick<MtItem, 'qty_request' | 'qty_available' | 'qty_ordered'>) => Math.max(0, i.qty_request - (i.qty_available ?? 0) - i.qty_ordered)
/** MT Store (floating stock) jenis Support: selesai di PO, tanpa Pick List (0118). */
export const mtEndsAtPo = (m: Pick<MaterialTicket, 'source' | 'mt_kind'>) => m.source === 'FLOATING' && m.mt_kind === 'Support'
/** Saldo MT (Qty Bal. pada AT-011). */
export const mtBalance = (i: Pick<MtItem, 'qty_request' | 'qty_issued'>) => Math.max(0, i.qty_request - i.qty_issued)
/** Outstanding PO: qty − penerimaan yang tidak Rejected (Pending/Hold/Accepted). */
export function poOutstanding(item: Pick<PoItem, 'id' | 'qty'>, rnItems: Pick<RnItem, 'po_item_id' | 'qty' | 'inspection_status'>[]) {
  const used = rnItems.filter((r) => r.po_item_id === item.id && r.inspection_status !== 'Rejected').reduce((n, r) => n + r.qty, 0)
  return Math.max(0, item.qty - used)
}
/** Sisa yang dapat dikembalikan dari satu baris issue. */
export const returnable = (issued: number, returnedBefore: number) => Math.max(0, issued - returnedBefore)

export type MtItemState = 'Menunggu Stock Check' | 'Tersedia' | 'Sebagian Tersedia' | 'Perlu Pembelian' | 'Dipesan' | 'Diterima Sebagian' | 'Terpenuhi Sebagian' | 'Terpenuhi'
/** Baris "Kota, Provinsi, Negara" di bawah alamat cetak; bagian yang sudah tertulis di alamat tidak diulang. */
export function placeLine(p: { city?: string; province?: string; country?: string }, addr: string[]): string {
  const text = addr.join(' ').toLowerCase()
  return [p.city, p.province, p.country].map((x) => (x ?? '').trim()).filter((x) => x && !text.includes(x.toLowerCase())).join(', ')
}
/** Blok customer pada cetak RQ/SQ: nama, alamat (per baris), kota/provinsi/negara. */
export function customerLines(c: { name: string; address: string; country?: string; city?: string; province?: string }): string[] {
  const addr = c.address.split('\n').map((x) => x.trim()).filter(Boolean)
  return [c.name, ...addr, placeLine(c, addr)].filter(Boolean)
}
/** Baris alamat vendor untuk cetak PO/RO: nama, alamat (per baris), kota/provinsi/negara, Attn PIC. Maks. 5 baris. */
export function vendorLines(v: { name: string; address: string; country: string; city?: string; province?: string; contact: string }): string[] {
  const addr = v.address.split('\n').map((x) => x.trim()).filter(Boolean)
  return [v.name, ...addr, placeLine(v, addr), v.contact ? `Attn : ${v.contact}` : ''].filter(Boolean).slice(0, 5)
}
export function mtItemState(i: MtItem, endsAtPo = false): MtItemState {
  if (i.qty_issued >= i.qty_request) return 'Terpenuhi'
  if (i.qty_available === null) return 'Menunggu Stock Check'
  if (i.qty_issued > 0) return 'Terpenuhi Sebagian'
  const need = i.qty_request - i.qty_available
  if (need <= 0) return 'Tersedia'
  if (endsAtPo && i.qty_received >= need) return 'Terpenuhi'
  if (i.qty_received > 0) return 'Diterima Sebagian'
  if (i.qty_ordered >= need) return 'Dipesan'
  return i.qty_available > 0 ? 'Sebagian Tersedia' : 'Perlu Pembelian'
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/* Rumus total (dipakai layar dan cetakan):
   AT-069: Total = (Sub Total − Other) + Vat. AT-107: Grand Total = (Sub Total − Discount) + PPN. Other/Discount = potongan (dikonfirmasi MM).
   RQ: Grand Total = Sub Total + Vat. */
/** Total PO (AT-069): Grand Total = (Sub Total − Disc) + Vat + Shipping Cost + Bank fee + Misc Charges/Hazmat Fee. Disc = kolom other_amount.
    Disc dua cara (Firman 18 Des): nominal, atau persen (discPct terisi → Disc = Sub Total × discPct / 100, sama dengan hitungan database 0093). */
export interface PoCharges { shipping?: number; bank?: number; misc?: number; discPct?: number | null }
export const poDiscOf = (sub: number, nominal: number, pct?: number | null) => (pct === null || pct === undefined ? round2(nominal || 0) : round2((sub * pct) / 100))
export const poTotals = (items: { qty: number; unit_price: number }[], vatRate: number, other: number, ch: PoCharges = {}) => {
  const sub = round2(items.reduce((n, i) => n + i.qty * i.unit_price, 0)); const disc = poDiscOf(sub, other, ch.discPct)
  const net = round2(sub - disc); const vat = round2((net * vatRate) / 100)
  const shipping = round2(ch.shipping || 0), bank = round2(ch.bank || 0), misc = round2(ch.misc || 0)
  return { sub, other: disc, vat, shipping, bank, misc, total: round2(net + vat + shipping + bank + misc) }
}
export const poChargesOf = (o: { shipping_cost?: number | null; bank_fee?: number | null; misc_charges?: number | null; disc_pct?: number | null }): PoCharges =>
  ({ shipping: Number(o.shipping_cost ?? 0), bank: Number(o.bank_fee ?? 0), misc: Number(o.misc_charges ?? 0), discPct: o.disc_pct === null || o.disc_pct === undefined ? null : Number(o.disc_pct) })
/** Baris ringkasan total PO, urut sesuai rumus (Firman 18 Des): Sub Total → Disc → Vat → Shipping Cost → Bank fee → Misc Charge → (Grand Total). */
/** Kolom PO/RO tanpa harga, total, kurs, dan biaya: yang diambil untuk divisi tanpa hak melihat harga (Store, 0155). */
export const NO_PRICE_COLS = {
  po: 'id,no,po_date,reference,vendor_name,vendor_lines,vendor_id,buyer,ship_via,method,terms,fob,comments,internal_ref,vat_rate,internal_note,status,cancel_reason,created_at,imp_awb,bill_lines,ship_lines,ship_attn,external_ref,delivery_docs,signer_name,signer_title,item_notes',
  po_items: 'id,po_id,line_no,part_number_id,pn,description,qty,uom,condition,lead_time,qty_received,mt_id,mt_item_id,remarks,vendor_id,vendor_name',
  ro: 'id,no,ro_date,reference,vendor_name,vendor_lines,vendor_id,bill_lines,ship_lines,buyer,ship_via,method,terms,fob,scope,eo_no,comments,vat_rate,us_component_id,jo_id,mt_id,status,created_at,exp_awb,imp_awb,signer_name,signer_title,item_note,item_notes',
  ro_items: 'id,ro_id,line_no,part_number_id,pn,description,sn,qty,uom,remarks,qty_received,mt_id,mt_item_id,package_detail',
} as const
export const poTotalRows = (t: ReturnType<typeof poTotals>, vatRate: number, discPct?: number | null, opt: { vatAlways?: boolean; misc?: string } = {}): [string, number][] => [
  ['Sub Total', t.sub], [discPct === null || discPct === undefined ? 'Disc' : `Disc (${Number(discPct)}%)`, t.other],
  ...(opt.vatAlways || vatRate > 0 ? [[`Vat (${Number(vatRate)}%)`, t.vat] as [string, number]] : []),
  ['Shipping Cost', t.shipping], ['Bank fee', t.bank], [opt.misc ?? 'Misc Charges / Hazmat Fee', t.misc]]
export const roTotals = (items: { qty: number; unit_price: number }[], vatRate: number, discount: number) => {
  const sub = round2(items.reduce((n, i) => n + i.qty * i.unit_price, 0)); const net = round2(sub - (discount || 0)); const ppn = round2((net * vatRate) / 100)
  return { sub, discount: round2(discount), ppn, grand: round2(net + ppn) }
}
export const quoteTotals = (items: { qty: number; unit_price: number }[], taxRate: number) => {
  const sub = round2(items.reduce((n, i) => n + i.qty * i.unit_price, 0)); const tax = round2((sub * taxRate) / 100)
  return { sub, tax, grand: round2(sub + tax) }
}

/** Parser CSV sederhana (koma atau titik koma, tanda kutip ganda). Dipakai import Master PN & saldo awal. */
export function parseCsv(text: string): string[][] {
  const first = text.split('\n')[0]; const n = (re: RegExp) => first.match(re)?.length ?? 0
  // pemisah: koma, titik koma (Excel lokal Indonesia), atau tab (file ekspor rekap)
  const delim = n(/\t/g) > Math.max(n(/;/g), n(/,/g)) ? '\t' : n(/;/g) > n(/,/g) ? ';' : ','
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') q = false; else cell += ch
    } else if (ch === '"') q = true
    else if (ch === delim) { row.push(cell.trim()); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); if (row.some((c) => c !== '')) rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  row.push(cell.trim()); if (row.some((c) => c !== '')) rows.push(row)
  return rows
}
/** Sanitasi kata kunci untuk filter PostgREST `or=(...)`: buang karakter sintaks. */
export const searchTerm = (s: string) => s.replace(/[,()*%\\:"']/g, ' ').trim()
