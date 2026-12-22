import type { DocType, MtKind, MtSource, Role } from './types'

export const ROLES: Role[] = ['sales', 'store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'purchasing', 'quality', 'maintenance_manager']
export const ROLE_LABEL: Record<Role, string> = {
  sales: 'Sales', store: 'Store / Material Inspector', ppic_workshop: 'PPIC Workshop', ppic_hangar: 'PPIC Hangar', engineering: 'Engineering',
  production: 'Production', purchasing: 'Purchasing', quality: 'Quality', maintenance_manager: 'Maintenance Manager',
}

/* Cermin matriks kewenangan di database (can_read_doc + _require pada RPC).
   READ = akses halaman BAWAAN; akses efektif per divisi dapat diubah Maintenance Manager (saklar on/off) dan
   dibaca dari server lewat my_access(). Keamanan sebenarnya tetap ditegakkan RLS & RPC. */
const ALL = ROLES
export const READ: Record<DocType | 'ledger' | 'admin' | 'stock' | 'qs' | 'project_cost' | 'qnum' | 'any', Role[]> = {
  // Sesuai pembagian tugas dari Maintenance Manager: Sales RQ/SQ · Store RN, PDR, MT, PL, DO (tanpa harga Sales/Purchasing) ·
  // PPIC Bizhub JO + rekap US · PPIC Hangar MT & JO · Engineering Master PN & review PN baru · Production MT & PL · Purchasing PO, RO + rekap stok.
  part_number: ALL, customer: ALL, vendor: ALL,
  quotation: ['sales', 'maintenance_manager'],
  mt: ['store', 'ppic_workshop', 'ppic_hangar', 'engineering', 'production', 'maintenance_manager'],
  jo: ['ppic_workshop', 'ppic_hangar', 'maintenance_manager'],
  us: ['ppic_workshop', 'ppic_hangar', 'maintenance_manager'],
  stock: ['store', 'purchasing', 'maintenance_manager'],
  po: ['purchasing', 'maintenance_manager'],
  ro: ['purchasing', 'maintenance_manager'],
  rn: ['store', 'quality', 'maintenance_manager'],
  pdr: ['store', 'quality', 'maintenance_manager'],
  pl: ['store', 'production', 'maintenance_manager'],
  do: ['store', 'maintenance_manager'],
  ledger: ['store', 'purchasing', 'maintenance_manager'],
  so: ['store', 'maintenance_manager'],
  admin: ['maintenance_manager'],
  qs: ['quality', 'maintenance_manager'],
  project_cost: ['maintenance_manager'],      // laporan Finance: bawaan MM, dapat dibuka per divisi
  qnum: ['maintenance_manager'],              // Register Nomor SQ/RQ (0098): bawaan MM, divisi lain dibuka MM
  any: ALL,                                   // Dashboard, Audit Trail, Profil
}

export const ACT = {
  'pn.manage': ['engineering'], 'pn.request.resolve': ['engineering'], 'customer.manage': ['maintenance_manager'], 'vendor.manage': ['maintenance_manager'],
  'quotation.manage': ['sales'], 'jo.create': ['ppic_workshop', 'ppic_hangar'],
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
  { key: 'us', label: 'US Component Monitoring' },
  { key: 'jo', label: 'Job Order (AT-009)' },
  { key: 'qs', label: 'Quality System (6 register)' },
  { key: 'pdr', label: 'Product Discrepancy Report (AT-059R1)' },
  { key: 'project_cost', label: 'Laporan Biaya per Proyek (RQ/SQ)', note: 'Menampilkan nilai jual RQ/SQ dan harga PO/RO.' },
  { key: 'qnum', label: 'Register Nomor SQ / RQ', note: 'Input dan impor nomor SQ/RQ beserta detail penggunaannya.' },
]
export type PageAccess = Partial<Record<string, boolean>> | null

/* Saklar sementara "Modul Sales" (RQ/SQ) oleh Maintenance Manager (0085). Dibaca dari my_access() kunci 'sales_module'
   dan disimpan di sini agar canRead/canDo di seluruh aplikasi ikut menyembunyikan alur Sales saat OFF. */
let salesModule = true
export const setSalesModule = (on: boolean) => { salesModule = on }
/** Modul Sales (RQ/SQ) aktif? Saat OFF: halaman RQ/SQ & Laporan Biaya Proyek tersembunyi, MT tanpa sumber SQ/RQ, DO komponen merujuk US Component. */
export const salesOn = () => salesModule
const SALES_PAGES = new Set<string>(['quotation', 'project_cost'])
const SALES_ACTIONS = new Set<string>(['quotation.manage'])

/** Akses halaman efektif: peta dari server (my_access) bila tersedia, selain itu matriks bawaan. */
export const canRead = (role: Role | null | undefined, d: keyof typeof READ, pages?: PageAccess) => {
  if (!role) return false
  if (!salesModule && (role === 'sales' || SALES_PAGES.has(d))) return d === 'any'
  if (d === 'any') return true
  if (d === 'admin') return role === 'maintenance_manager'
  const v = pages?.[d]
  return typeof v === 'boolean' ? v : READ[d].includes(role)
}
/** Maintenance Manager berakses penuh (admin): semua aksi diizinkan, sama dengan _require() di database. */
export const canDo = (role: Role | null | undefined, a: Action) => !!role && (salesModule || (role !== 'sales' && !SALES_ACTIONS.has(a)))
  && (role === 'maintenance_manager' || (ACT[a] as Role[]).includes(role))
/** Role yang dapat dipilih (role Sales disembunyikan saat Modul Sales OFF). */
export const activeRoles = () => (salesModule ? ROLES : ROLES.filter((r) => r !== 'sales'))

/** Pembuat MT: divisi yang halaman MT-nya aktif di User & Roles (MM selalu), kecuali Engineering — sama dengan mt_create. */
export const canCreateMt = (role: Role | null | undefined, pages?: PageAccess) =>
  !!role && (role === 'maintenance_manager' || (role !== 'engineering' && canRead(role, 'mt', pages)))
/** Sumber permintaan MT (PPIC Hangar / PPIC Workshop tidak dipakai lagi); semua pembuat MT dapat memilih semuanya. */
export const MT_SOURCES: MtSource[] = ['PRODUCTION', 'FLOATING', 'SQ', 'RQ']
/** Sumber MT yang tersedia (SQ/RQ disembunyikan saat Modul Sales OFF). */
export const mtSources = (): MtSource[] => (salesModule ? MT_SOURCES : MT_SOURCES.filter((s) => s !== 'SQ' && s !== 'RQ'))
/** Jenis MT per sumber: Production → Repair/Support/RO · Store → Support · Project SQ → Sales · Project RQ → Inspection. */
export const MT_KINDS_BY_SOURCE: Record<MtSource, MtKind[]> = {
  PRODUCTION: ['Repair', 'Support', 'RO'], FLOATING: ['Support'], SQ: ['Sales'], RQ: ['Inspection'], PPIC_HANGAR: [], PPIC_WORKSHOP: [],
}
