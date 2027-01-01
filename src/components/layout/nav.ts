import {
  LayoutDashboard, Layers, Users, FileText, ClipboardCheck, ShoppingCart, Wrench, PackageCheck, ClipboardList, Truck, Boxes, ScrollText,
  Plane, Ship, Hammer, Briefcase, History, ShieldCheck, Hash, FilePlus2, Warehouse, Archive, MinusCircle, BadgeCheck, HardHat, GraduationCap, NotebookPen, SearchCheck, Building2, FileWarning, Gauge, Files, FileDown, Tags, MapPin, type LucideIcon,
} from 'lucide-react'
import type { READ } from '@/lib/roles'
import type { Role } from '@/lib/types'

export interface NavItem { to: string; label: string; icon: LucideIcon; read: keyof typeof READ; /** Menu juga tampil bila akses ini aktif. */ orRead?: keyof typeof READ; short?: string }
/** roleTitle: judul kategori mengikuti role yang aktif (mis. Production, Store, Purchasing). */
export interface NavSection { title: string; items: NavItem[]; /** Tertutup saat pertama dibuka (menu yang jarang dipakai). */ closed?: boolean; roleTitle?: Partial<Record<Role, string>> }

export const NAV: NavSection[] = [
  { title: 'Ringkasan', items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, read: 'any', short: 'Home' }] },
  { title: 'Master Data', items: [
    { to: '/master/part-numbers', label: 'Master Part Number', icon: Layers, read: 'part_number' },
    { to: '/master/customers', label: 'Master Customer', icon: Users, read: 'customer' },
    { to: '/master/vendors', label: 'Master Vendor/Supplier', icon: Warehouse, read: 'vendor' },
    { to: '/sales/pn-requests', label: 'Pengajuan PN Baru', icon: FilePlus2, read: 'part_number' },
  ] },
  { title: 'Sales', items: [
    { to: '/sales/rq', label: 'Repair Quotation (RQ)', icon: FileText, read: 'quotation' },
    { to: '/sales/sq', label: 'Sales Quotation (SQ)', icon: Briefcase, read: 'quotation' },
  ] },
  { title: 'Inventory & Material', roleTitle: { production: 'Production', store: 'Store', purchasing: 'Purchasing', ppic_workshop: 'PPIC Workshop', ppic_hangar: 'PPIC Hangar' }, items: [
    { to: '/mt', label: 'Material Ticket (AT-011R2)', icon: ClipboardCheck, read: 'mt', short: 'MT' },
    { to: '/purchasing/po', label: 'Purchase Order (AT-069)', icon: ShoppingCart, read: 'po' },
    { to: '/purchasing/ro', label: 'Repair Order (AT-107)', icon: Wrench, read: 'ro' },
    { to: '/purchasing/exim', label: 'Dashboard Exim', icon: Plane, read: 'exim' },
    { to: '/purchasing/stock-prices', label: 'Harga Stok', icon: Tags, read: 'stock_price' },
    { to: '/receiving', label: 'Receiving Notice (AT-008-R2)', icon: PackageCheck, read: 'rn' },
    { to: '/pdr', label: 'PDR (AT-059R1)', icon: FileWarning, read: 'pdr' },
    { to: '/picklists', label: 'Pick List & Return (AT-074)', icon: ClipboardList, read: 'pl' },
    { to: '/delivery', label: 'Delivery Order (AT-031)', icon: Truck, read: 'do' },
    { to: '/stock', label: 'Inventory Stock', icon: Boxes, read: 'stock', short: 'Stok' },
    { to: '/ledger', label: 'Stock Ledger', icon: ScrollText, read: 'ledger' },
    { to: '/stock/opening', label: 'Saldo Awal / Stock Opname', icon: Archive, read: 'so' },
    { to: '/stock/adjustments', label: 'Koreksi Stok', icon: MinusCircle, read: 'so' },
  ] },
  { title: 'US Component', items: [
    { to: '/us', label: 'US Component & Production Monitoring', icon: Plane, read: 'us', orRead: 'jo', short: 'US' },
    { to: '/jo', label: 'Job Order (AT-009)', icon: Wrench, read: 'jo' },
  ] },
  { title: 'Quality System', items: [
    { to: '/quality/authorization', label: 'Authorized Personnel (CS & Insp)', icon: BadgeCheck, read: 'qs' },
    { to: '/quality/mechanic', label: 'Mechanic Qualification', icon: HardHat, read: 'qs' },
    { to: '/quality/training', label: 'Training Record', icon: GraduationCap, read: 'qs' },
    { to: '/quality/experience', label: 'Experience Record', icon: NotebookPen, read: 'qs' },
    { to: '/quality/audit', label: 'Internal & External Audit', icon: SearchCheck, read: 'qs' },
    { to: '/quality/vendor', label: 'Maintenance Function / AVL / ASL', icon: Building2, read: 'qs' },
  ] },
  { title: 'Laporan', items: [
    { to: '/reports', label: 'Pusat Laporan', icon: FileDown, read: 'admin' },
  ] },
  { title: 'Administrasi', items: [
    { to: '/audit', label: 'Audit Trail', icon: History, read: 'any' },
    { to: '/admin/users', label: 'Pengguna & Role', icon: ShieldCheck, read: 'admin' },
    { to: '/admin/numbering', label: 'Penomoran Dokumen', icon: Hash, read: 'admin' },
    { to: '/admin/company', label: 'Company Address', icon: MapPin, read: 'admin' },
    { to: '/admin/progress-weights', label: 'Bobot Progress Produksi', icon: Gauge, read: 'admin' },
    { to: '/admin/forms', label: 'Preview Form', icon: Files, read: 'admin' },
  ] },
]

/* Maintenance Manager membuka semua halaman, jadi menunya dikelompokkan per alur kerja dan tiap kelompok dapat dibuka/tutup
   (Firman, 23 Des). Isi & hak akses tetap dari NAV; divisi lain memakai NAV seperti biasa. */
const item = (to: string, icon?: LucideIcon): NavItem => {
  const i = NAV.flatMap((s) => s.items).find((x) => x.to === to)
  if (!i) throw new Error(`Menu ${to} tidak ada di NAV`)
  return icon ? { ...i, icon } : i
}
const section = (title: string) => NAV.find((s) => s.title === title)!.items
export const NAV_MM: NavSection[] = [
  { title: 'Ringkasan', items: [...section('Ringkasan'), ...section('Laporan')] },
  { title: 'Material & Stok', items: [item('/mt'), item('/picklists'), item('/stock'), item('/ledger'), item('/stock/opening'), item('/stock/adjustments')] },
  { title: 'Penerimaan & Pengiriman', items: [item('/receiving'), item('/pdr'), item('/delivery')] },
  { title: 'Purchasing', items: [item('/purchasing/po'), item('/purchasing/ro'), item('/purchasing/exim', Ship), item('/purchasing/stock-prices')] },
  { title: 'Produksi', items: [item('/jo', Hammer), item('/us')] },
  { title: 'Sales', items: section('Sales') },
  { title: 'Quality System', items: section('Quality System'), closed: true },
  { title: 'Master Data', items: section('Master Data'), closed: true },
  { title: 'Administrasi', items: section('Administrasi'), closed: true },
]
