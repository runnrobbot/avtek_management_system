import type { AuditRow, DocType, MtKind, MtSource, Role } from './types'

export const ROLES: Role[] = ['sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality', 'maintenance_manager']
export const ROLE_LABEL: Record<Role, string> = {
  sales: 'Sales', store: 'Store / Material Inspector', ppic_workshop: 'PPIC Workshop', ppic_hangar: 'PPIC Hangar', engineering: 'Engineering',
  production: 'Production', purchasing: 'Purchasing', quality: 'Quality', maintenance_manager: 'Maintenance Manager',
}

/* Cermin matriks kewenangan di database (can_read_doc + _require pada RPC).
   READ = akses halaman BAWAAN; akses efektif per divisi dapat diubah Maintenance Manager (saklar on/off) dan
   dibaca dari server lewat my_access(). Keamanan sebenarnya tetap ditegakkan RLS & RPC. */
const ALL = ROLES
export const READ: Record<DocType | 'ledger' | 'admin' | 'stock' | 'stock_price' | 'exim' | 'qs' | 'any', Role[]> = {
  // Sesuai pembagian tugas dari Maintenance Manager: Sales RQ/SQ · Store RN, PDR, MT, PL, DO (tanpa harga Sales/Purchasing) ·
  // PPIC Bizhub JO + rekap US · PPIC Hangar MT & JO · Engineering Master PN & review PN baru · Production MT & PL · Purchasing PO, RO + rekap stok.
  part_number: ALL, pn_request: ALL, customer: ALL, vendor: ALL,
  quotation: ['sales', 'maintenance_manager'],
  mt: ['store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'maintenance_manager'],
  jo: ['ppic_workshop', 'ppic_hangar', 'maintenance_manager'],
  us: ['ppic_workshop', 'ppic_hangar', 'maintenance_manager'],
  stock: ['store', 'purchasing', 'maintenance_manager'],
  stock_price: ['purchasing', 'maintenance_manager'],   // tetap, tidak dapat diubah lewat saklar akses halaman (0131)
  po: ['purchasing', 'store', 'maintenance_manager'],   // Store: lihat saja, harga digelapkan (0155)
  ro: ['purchasing', 'store', 'maintenance_manager'],
  exim: ['purchasing', 'maintenance_manager'],          // mengikuti saklar PO, kecuali Store (berisi biaya)
  rn: ['store', 'ppic_workshop', 'quality', 'maintenance_manager'],   // PPIC Workshop: lihat saja (0136)
  pdr: ['store', 'quality', 'maintenance_manager'],
  pl: ['store', 'production', 'maintenance_manager'],
  do: ['store', 'maintenance_manager'],
  ledger: ['store', 'purchasing', 'maintenance_manager'],
  so: ['store', 'maintenance_manager'],
  admin: ['maintenance_manager'],
  qs: ['quality', 'maintenance_manager'],
  any: ALL,                                   // Dashboard, Audit Trail, Profil
}

export const ACT = {
  'pn.manage': ['engineering'], 'pn.request.resolve': ['engineering'], 'customer.manage': ['maintenance_manager'], 'vendor.manage': ['maintenance_manager'],
  'quotation.manage': ['sales'], 'jo.create': ['ppic_workshop', 'ppic_hangar'], 'jo.options': ['ppic_workshop'], 'hangar.material': ['ppic_hangar'],
  'pn.request.create': ['ppic_workshop', 'ppic_hangar', 'production', 'store'], 'mt.check': ['store'], 'mt.approve': ['maintenance_manager'], 'mt.close': ['store', 'maintenance_manager'],
  'po.create': ['purchasing'], 'ro.create': ['purchasing'], 'rn.create': ['store'], 'rn.inspect': ['store'], 'so.create': ['store'],
  'pl.issue': ['store', 'production'], 'pl.rn': ['store'], 'pl.return': ['production', 'store'], 'pl.verify': ['store'], 'do.create': ['store'],
  'us.review': ['engineering', 'ppic_workshop', 'ppic_hangar'], 'us.progress': ['ppic_workshop', 'ppic_hangar', 'production'],
  'us.svc': ['engineering', 'ppic_workshop', 'ppic_hangar', 'production'],
  'admin.users': ['maintenance_manager'], 'qs.manage': ['quality', 'maintenance_manager'],
  'pdr.manage': ['store'], 'pdr.sign.logistic': ['store'], 'pdr.sign.qa': ['store'], 'pdr.cancel': ['store', 'maintenance_manager'],
} satisfies Record<string, Role[]>
export type Action = keyof typeof ACT

/** Halaman yang dapat diatur on/off per divisi (sama dengan _access_pages() di database). */
export const ACCESS_PAGES: { key: keyof typeof READ; label: string; note?: string }[] = [
  { key: 'part_number', label: 'Master Part Number & Pengajuan PN', note: 'Menu saja — data PN tetap dapat dipilih di form lain.' },
  { key: 'customer', label: 'Master Customer', note: 'Menu saja — data customer tetap dapat dipilih di form lain.' },
  { key: 'vendor', label: 'Master Vendor/Supplier', note: 'Menu saja — data vendor tetap dapat dipilih di form lain.' },
  { key: 'quotation', label: 'Repair & Sales Quotation (RQ/SQ)' },
  { key: 'mt', label: 'Material Ticket (AT-011R2)' },
  { key: 'po', label: 'Purchase Order (AT-069)' },
  { key: 'ro', label: 'Repair Order (AT-107)' },
  { key: 'rn', label: 'Receiving Notice (AT-008-R2)' },
  { key: 'pl', label: 'Pick List & Return (AT-074)' },
  { key: 'do', label: 'Delivery Order (AT-031)' },
  { key: 'stock', label: 'Inventory Stock' },
  { key: 'ledger', label: 'Stock Ledger' },
  { key: 'so', label: 'Saldo Awal / Stock Opname' },
  { key: 'us', label: 'US Component Monitoring', note: 'Tab US Component di halaman US Component & Production Monitoring.' },
  { key: 'jo', label: 'Job Order (AT-009)', note: 'Termasuk tab Job Order, Progress komponen, dan Pekerjaan lama di US Component & Production Monitoring.' },
  { key: 'qs', label: 'Quality System (6 register)' },
  { key: 'pdr', label: 'Product Discrepancy Report (AT-059R1)' },
]
export type PageAccess = Partial<Record<string, boolean>> | null

/** Store melihat PO & RO tanpa harga: nominal digelapkan di halaman detail dan cetakan (0155). */
export const hidePrice = (role: Role | null | undefined) => role === 'store'
/** Riwayat PO/RO untuk divisi tanpa hak melihat harga: discount dan rincian nominal tidak ikut tampil. */
export const auditFor = (role: Role | null | undefined, a: AuditRow): AuditRow =>
  hidePrice(role) && (a.doc_type === 'po' || a.doc_type === 'ro')
    ? { ...a, details: {}, ...('disc_pct' in (a.details ?? {}) ? { from_status: null, to_status: null } : {}) } : a

/** Akses halaman efektif: peta dari server (my_access) bila tersedia, selain itu matriks bawaan. */
export const canRead = (role: Role | null | undefined, d: keyof typeof READ, pages?: PageAccess): boolean => {
  if (!role) return false
  if (d === 'any') return true
  if (d === 'admin') return role === 'maintenance_manager'
  if (d === 'exim') return !hidePrice(role) && canRead(role, 'po', pages)
  const v = pages?.[d]
  return typeof v === 'boolean' ? v : READ[d].includes(role)
}
/** Maintenance Manager berakses penuh (admin): semua aksi diizinkan, sama dengan _require() di database. */
export const canDo = (role: Role | null | undefined, a: Action) => !!role && (role === 'maintenance_manager' || (ACT[a] as Role[]).includes(role))

/** PPIC Workshop hanya melihat MT, termasuk MT yang dulu diterbitkannya (0136). */
export const mtViewOnly = (role: Role | null | undefined) => role === 'ppic_workshop'
/** Pembuat MT: divisi yang halaman MT-nya aktif di User & Roles (MM selalu), kecuali Engineering dan PPIC Workshop — sama dengan database. */
export const canCreateMt = (role: Role | null | undefined, pages?: PageAccess) =>
  !!role && (role === 'maintenance_manager' || (role !== 'engineering' && !mtViewOnly(role) && canRead(role, 'mt', pages)))
/** Sumber permintaan MT (PPIC Hangar / PPIC Workshop tidak dipakai lagi); semua pembuat MT dapat memilih semuanya. */
export const MT_SOURCES: MtSource[] = ['PRODUCTION', 'FLOATING', 'SQ', 'RQ']
/** Jenis MT per sumber: Production → Repair/Support/RO · Store → Support · Project SQ → Sales · Project RQ → Inspection. */
export const MT_KINDS_BY_SOURCE: Record<MtSource, MtKind[]> = {
  PRODUCTION: ['Repair', 'Support', 'RO'], FLOATING: ['Support'], SQ: ['Sales'], RQ: ['Inspection'], PPIC_HANGAR: [], PPIC_WORKSHOP: [],
}
