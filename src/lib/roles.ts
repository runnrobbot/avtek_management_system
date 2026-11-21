import type { DocType, Role } from './types'

export const ROLES: Role[] = ['sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'maintenance_manager']
export const ROLE_LABEL: Record<Role, string> = {
  sales: 'Sales', store: 'Store / Material Inspector', ppic_workshop: 'PPIC Workshop', ppic_hangar: 'PPIC Hangar', engineering: 'Engineering',
  production: 'Production', purchasing: 'Purchasing', maintenance_manager: 'Maintenance Manager',
}

/* Cermin matriks kewenangan di database (can_read_doc + _require pada RPC).
   Dipakai UI untuk menampilkan menu/tombol; keamanan sebenarnya tetap ditegakkan RLS & RPC. */
const ALL = ROLES
export const READ: Record<DocType | 'ledger' | 'admin' | 'stock' | 'qs', Role[]> = {
  part_number: ALL, customer: ALL, mt: ALL, jo: ALL, us: ALL, stock: ALL,
  quotation: ['sales', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'store', 'engineering'],
  po: ['purchasing', 'store', 'maintenance_manager'],
  ro: ['purchasing', 'store', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering'],
  rn: ['store', 'purchasing', 'maintenance_manager', 'ppic_workshop', 'ppic_hangar', 'engineering'],
  pl: ['store', 'production', 'maintenance_manager'],   // Pick Slip AT-074: Store (distribusi) & Production (pengambilan); MM melihat
  do: ['store', 'ppic_hangar', 'ppic_workshop', 'sales', 'maintenance_manager'],
  ledger: ['store', 'purchasing', 'maintenance_manager', 'engineering'],
  so: ['store', 'maintenance_manager'],
  admin: ['maintenance_manager'],
  qs: ['maintenance_manager'],   // Quality System (sementara MM; pending confirmation role Quality)
}

export const ACT = {
  'pn.manage': ['engineering'], 'pn.request.resolve': ['engineering'], 'customer.manage': ['maintenance_manager'],
  'quotation.manage': ['sales'], 'jo.create': ['ppic_workshop', 'ppic_hangar'],
  'mt.create': ['sales', 'ppic_hangar', 'production', 'store'], 'mt.check': ['store'], 'mt.approve': ['maintenance_manager'], 'mt.close': ['store', 'maintenance_manager'],
  'po.create': ['purchasing'], 'ro.create': ['purchasing'], 'rn.create': ['store'], 'rn.inspect': ['store'], 'so.create': ['store'],
  'pl.issue': ['store', 'production'], 'pl.return': ['production', 'store'], 'pl.verify': ['store'], 'do.create': ['store'],
  'us.review': ['engineering', 'ppic_workshop', 'ppic_hangar'], 'us.progress': ['ppic_workshop', 'ppic_hangar', 'production'],
  'us.svc': ['engineering', 'ppic_workshop', 'ppic_hangar', 'production'], 'us.release.docs': ['engineering'], 'us.release.auth': ['maintenance_manager'],
  'admin.users': ['maintenance_manager'], 'qs.manage': ['maintenance_manager'],
} satisfies Record<string, Role[]>
export type Action = keyof typeof ACT

export const canRead = (role: Role | null | undefined, d: keyof typeof READ) => !!role && READ[d].includes(role)
export const canDo = (role: Role | null | undefined, a: Action) => !!role && (ACT[a] as Role[]).includes(role)

// Sumber MT yang boleh diterbitkan per role (sama dengan validasi mt_create).
export const MT_SOURCE_BY_ROLE: Partial<Record<Role, ('SQ' | 'RQ' | 'PPIC_HANGAR' | 'PRODUCTION' | 'FLOATING')[]>> = {
  sales: ['SQ', 'RQ'], ppic_hangar: ['PPIC_HANGAR'], production: ['PRODUCTION'], store: ['FLOATING'],
}
