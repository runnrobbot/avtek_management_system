import type { MtItem, PoItem, RnItem } from './types'

/* Aturan murni (tanpa I/O) yang dipakai UI untuk pratinjau sebelum RPC. Sumber kebenaran tetap fungsi database. */

/** Kebutuhan pembelian yang belum dipesan: request − tersedia saat stock check − sudah dipesan. */
export const purchaseNeed = (i: Pick<MtItem, 'qty_request' | 'qty_available' | 'qty_ordered'>) => Math.max(0, i.qty_request - (i.qty_available ?? 0) - i.qty_ordered)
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
/** Baris alamat vendor untuk cetak PO/RO: nama, alamat (per baris), negara, Attn PIC. Maks. 5 baris. */
export function vendorLines(v: { name: string; address: string; country: string; contact: string }): string[] {
  const addr = v.address.split('\n').map((x) => x.trim()).filter(Boolean)
  return [v.name, ...addr, v.country && !addr.some((a) => a.toLowerCase().includes(v.country.toLowerCase())) ? v.country : '', v.contact ? `Attn : ${v.contact}` : ''].filter(Boolean).slice(0, 5)
}
export function mtItemState(i: MtItem): MtItemState {
  if (i.qty_issued >= i.qty_request) return 'Terpenuhi'
  if (i.qty_available === null) return 'Menunggu Stock Check'
  if (i.qty_issued > 0) return 'Terpenuhi Sebagian'
  const need = i.qty_request - i.qty_available
  if (need <= 0) return 'Tersedia'
  if (i.qty_received > 0) return 'Diterima Sebagian'
  if (i.qty_ordered >= need) return 'Dipesan'
  return i.qty_available > 0 ? 'Sebagian Tersedia' : 'Perlu Pembelian'
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
/* Rumus total mengikuti sel workbook sampel (bukan ketentuan resmi; lihat Pending Confirmation):
   AT-069: Total = Sub Total + Vat; "Other" ditampilkan tetapi tidak masuk Total.
   AT-069: Total = (Sub Total − Other) + Vat. AT-107: Grand Total = (Sub Total − Discount) + PPN. Other/Discount = potongan (dikonfirmasi MM).
   RQ: Grand Total = Sub Total + Vat. */
export const poTotals = (items: { qty: number; unit_price: number }[], vatRate: number, other: number) => {
  const sub = round2(items.reduce((n, i) => n + i.qty * i.unit_price, 0)); const net = round2(sub - (other || 0)); const vat = round2((net * vatRate) / 100)
  return { sub, other: round2(other), vat, total: round2(net + vat) }
}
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
