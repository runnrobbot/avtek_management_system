import type { Issuer, Quotation, QuoteNote } from './types'
/** Nomor quotation beserta akhiran revisi (RQ.0001/12/26 R1). */
export const quoteNo = (q: Pick<Quotation, 'no'> & { rev?: number | null }) => (q.rev ? `${q.no} R${q.rev}` : q.no)
/** Nilai awal blok PT pada form RQ/SQ (dari sampel RQ.431 & SQ.151); dapat diubah per quotation. */
export const DEFAULT_ISSUER: Issuer = { name: 'PT. Avtek Transutama', address: 'Jl. Kemukus No. 32 Blok A-18 Jakarta 11110', phone: '+6221 6930088; 6900088', email: 'sales@avtektransutama.com' }
/** Template Standard Conditions dari sampel form resmi. Sales boleh memakai, mengubah, atau menulis kondisi sendiri. */
export const CONDITION_TEMPLATES: Record<'RQ' | 'SQ', { name: string; lines: string[] }[]> = {
  SQ: [{ name: 'Standar SQ (pengadaan)', lines: ['Leadtimes set by OEM/Distributor for backordered spares', 'AOG service available upon request - add’l fees will apply', 'All parts quoted are subject to prior sales', 'Franco : Jakarta'] }],
  RQ: [{ name: 'Inspeksi & perawatan pesawat (contoh RQ.459)', lines: [
    'NOTE :',
    '• Estimate Turn Around Time (TAT) is 15 Week working days subject to no defect found during inspection and parts availability.',
    '• Any defects found or any additional job requested by customer beyond the work package, will be charged as an Over and Above.',
    'TERM OF PAYMENT :',
    'Term of payment as follows:',
    '• An advance payment of 60% of the total payment must be made after the quotation approved.',
    '• The remaining payment 40% of the total stated in the total invoice (including late fees) must be paid before the aircraft is released or returned to service (RTS).',
    'TERM AND CONDITION:',
    '• The quotation is valid for 30 (thirty) days from the date of issued.',
    '• The quoted price does not include Pilot services for post maintenance trials, test flights, or ferry flights, as required.',
    '• Price quoted does not include compliance of any Airworthiness Directives, Alert Service Bulletins, Technical Bulletins that warrants airworthiness.',
    '• Any discrepancies found during the inspection, additional findings or additional work requested outside the scope of work must be agreed by both parties a maximum of 3 (three) days before starting the work.',
    '• Price quoted exclude fuel (will be charge actual used).',
    '• Weight and Balance and Main Rotor/Tail Rotor Dynamic Balance exclude parts required such as balance weight etc will be charged as additional.',
    '• This is budgetary quotation. Any extra finding/work will be submitted afterwards.',
    '• In the event customer will not collect the aircraft after the payment made, PT. Avtek Transutama will have the right to charge the hangar space fee and storage fee for the space taken by the aircraft and any component or parts related to the aircraft.',
    'Detail hangar / storage fee are as follows :',
    '• Aircraft hangar space fees Rp. 1,500,000.00 (One Million Five Hundred Thousand) Rupiah per day, calculated from 6 (six) calendar days after the work is completed or if work is stopped due to the customer request.',
    '• Component storage costs will be charged at Rp. 200,000.00 (Two Hundred Thousand) Rupiah per day, calculated from 6 (six) calendar days after the work completed or work stops due to the customer request.',
    '• Any preservation required by customer or preservation stated in the manufacture manual we will be applied as an additional cost.',
    "• This work will be carried out at AVTEK's Rumpin Hangar, Bogor.",
    '• WARRANTY',
    '• Warranty period starts from the date of certification (RTS):',
    '• Warranty period will be cover up to: 500 operating hours or 6 calendar months (which ever come first).',
    '• Warranty will be covered for any fault caused by Avtek Transutama work man ship only.',
  ] }, { name: 'Standar RQ (repair)', lines: ['This Quotation is subject to Basic Repair Cost (Labour) and Replacement Parts.', 'Warranty claim 3 month or 100 Hours, whichever comes first.', 'This Quotation exclude wooden packaging, shipment, and insurance.', 'Certification: DGCA certificate.', 'Inspection charge/ RAI cost Rp. 3.500.000'] }],
}

/** Template RQ dulu bernomor (1. / a)); sekarang bulat (Firman 31 Des). Baris Draft lama yang sama persis dengan template ikut diganti
    supaya centangnya tetap cocok; baris yang ditulis sendiri tidak diubah. */
const bare = (s: string) => s.trim().replace(/^(?:\d+\.|[a-z]\)|•)\s+/, '')
const RQ_LINES = new Map(CONDITION_TEMPLATES.RQ.flatMap((t) => t.lines).filter((l) => l.startsWith('• ')).map((l) => [bare(l), l]))
export const rqBullets = (lines: string[]) => lines.map((l) => RQ_LINES.get(bare(l)) ?? l)

export const blankNote = (): QuoteNote => ({ text: '', qty: 0, uom: '', unit_price: 0 })
/** Notes item sebuah quotation; quotation / arsip sebelum 0149 hanya menyimpan teks. */
export const quoteNotes = (q: { item_note_rows?: QuoteNote[]; item_notes?: string[] }): QuoteNote[] =>
  q.item_note_rows?.length ? q.item_note_rows.map((n) => ({ ...n, qty: Number(n.qty), unit_price: Number(n.unit_price) })) : (q.item_notes ?? []).map((text) => ({ ...blankNote(), text }))
