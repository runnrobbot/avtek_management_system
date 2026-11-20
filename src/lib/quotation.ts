import type { Issuer } from './types'
/** Nilai awal blok PT pada form RQ/SQ (dari sampel RQ.431 & SQ.151); dapat diubah per quotation. */
export const DEFAULT_ISSUER: Issuer = { name: 'PT. Avtek Transutama', address: 'Jl. Kemukus No. 32 Blok A-18 Jakarta 11110', phone: '+6221 6930088; 6900088', email: 'sales@avtektransutama.com' }
/** Template Standard Conditions dari sampel form resmi. Sales boleh memakai, mengubah, atau menulis kondisi sendiri. */
export const CONDITION_TEMPLATES: Record<'RQ' | 'SQ', { name: string; lines: string[] }[]> = {
  SQ: [{ name: 'Standar SQ (pengadaan)', lines: ['Leadtimes set by OEM/Distributor for backordered spares', 'AOG service available upon request - add’l fees will apply', 'All parts quoted are subject to prior sales', 'Franco : Jakarta'] }],
  RQ: [{ name: 'Standar RQ (repair)', lines: ['This Quotation is subject to Basic Repair Cost (Labour) and Replacement Parts.', 'Warranty claim 3 month or 100 Hours, whichever comes first.', 'This Quotation exclude wooden packaging, shipment, and insurance.', 'Certification: DGCA certificate.', 'Inspection charge/ RAI cost Rp. 3.500.000'] }],
}
