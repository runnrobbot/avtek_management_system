import { useState } from 'react'
import { Link } from 'react-router'
import { motion } from 'motion/react'
import { ArrowDownLeft, ArrowUpRight, Activity, type LucideIcon, Boxes, ClipboardCheck, PackageCheck, Plane, ShoppingCart, Wrench, Undo2, FileText, Truck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { count, must } from '@/services/db'
import { canRead, ROLE_LABEL, type PageAccess } from '@/lib/roles'
import { cx, fmtDateTime, fmtQty } from '@/lib/format'
import type { AuditRow, LedgerRow } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Card, EmptyState, ErrorState, Skeleton, Tabs } from '@/components/ui/primitives'
import { AnimatedNumber } from '@/components/ui/anime'

interface Kpi { label: string; value: number; to: string; tone?: 'brand' | 'amber' | 'red' | 'green' }
interface Group { title: string; icon: LucideIcon; items: Kpi[] }

async function loadGroups(role: Parameters<typeof canRead>[0], pages: PageAccess): Promise<Group[]> {
  const g: Group[] = []
  const add = async (title: string, icon: LucideIcon, defs: [string, () => Promise<number>, string, Kpi['tone']?][]) => {
    g.push({ title, icon, items: await Promise.all(defs.map(async ([label, f, to, tone]) => ({ label, value: await f(), to, tone }))) })
  }
  const jobs: Promise<void>[] = []
  if (canRead(role, 'stock', pages)) jobs.push(add('Inventory Stock', Boxes, [
    ['PN dengan stok fisik', () => countView('qty_onhand'), '/stock'],
    ['PN dengan stok Hold', () => countView('qty_hold'), '/stock?f=hold', 'amber'],
    ['PN dengan lot kedaluwarsa', () => countView('qty_expired'), '/stock?f=expired', 'red'],
  ]))
  if (canRead(role, 'mt', pages)) jobs.push(add('Material Ticket (AT-011R2)', ClipboardCheck, [
    ['Menunggu stock check', () => count('material_tickets', { stage: 'Submitted' }), '/mt?stage=Submitted', 'amber'],
    ['Menunggu approval MM', () => count('material_tickets', { stage: 'Pending Approval' }), '/mt?stage=Pending Approval', 'amber'],
    ['Approved (berjalan)', () => count('material_tickets', { stage: 'Approved' }), '/mt?stage=Approved', 'brand'],
  ]))
  if (canRead(role, 'rn', pages)) jobs.push(add('Receiving Notice (AT-008-R2)', PackageCheck, [
    ['Menunggu inspeksi', () => count('receiving_notices', { status: 'Pending Inspection' }), '/receiving?status=Pending Inspection', 'amber'],
    ['Hold', () => count('receiving_notices', { status: 'Hold' }), '/receiving?status=Hold', 'red'],
  ]))
  if (canRead(role, 'po', pages)) jobs.push(add('Purchase Order (AT-069)', ShoppingCart, [
    ['PO outstanding', () => count('purchase_orders', { status: ['Issued', 'Partially Received'] }), '/purchasing/po?status=open', 'brand'],
  ]))
  if (canRead(role, 'ro', pages)) jobs.push(add('Repair Order (AT-107)', Wrench, [
    ['RO di vendor / belum kembali', () => count('repair_orders', { status: ['Issued', 'Partially Received'] }), '/purchasing/ro', 'brand'],
  ]))
  if (canRead(role, 'pl', pages)) jobs.push(add('Pick List & Return (AT-074)', Undo2, [
    ['Return menunggu verifikasi', () => count('pick_lists', { kind: 'RETURN', status: 'Pending Verification' }), '/picklists?kind=RETURN', 'amber'],
  ]))
  if (canRead(role, 'do', pages)) jobs.push(add('Delivery Order (AT-031)', Truck, [
    ['Menunggu approval MM', () => count('delivery_orders', { status: 'Pending Approval' }), '/delivery?status=Pending Approval', 'amber'],
  ]))
  if (canRead(role, 'us', pages)) jobs.push(add('US Component Monitoring', Plane, [
    ['Komponen aktif', () => countUsActive(), '/us', 'brand'],
    ['Waiting Approval', () => count('us_components', { status: 'WAP' }), '/us?status=WAP', 'amber'],
    ['Waiting Payment', () => count('us_components', { status: 'WPT' }), '/us?status=WPT', 'amber'],
    ['Waiting Shipment', () => count('us_components', { status: 'WSP' }), '/us?status=WSP', 'amber'],
    ['Selesai, menunggu release/DO', () => count('us_components', { status: 'Completed' }), '/us?status=Completed', 'green'],
  ]))
  if (canRead(role, 'quotation', pages)) jobs.push(add('Repair Quotation (RQ)', FileText, [
    ['Menunggu approval customer', () => count('quotations', { status: 'Submitted', type: 'RQ' }), '/sales/rq?status=Submitted', 'amber'],
    ['Approved', () => count('quotations', { status: 'Approved', type: 'RQ' }), '/sales/rq?status=Approved', 'green'],
  ]))
  await Promise.all(jobs)
  // judul grup = nama menu di sidebar agar seragam
  const order = ['Inventory Stock', 'Material Ticket (AT-011R2)', 'Receiving Notice (AT-008-R2)', 'Purchase Order (AT-069)', 'Repair Order (AT-107)', 'Pick List & Return (AT-074)', 'Delivery Order (AT-031)', 'US Component Monitoring', 'Repair Quotation (RQ)']
  return g.sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title))
}
async function countView(col: 'qty_onhand' | 'qty_hold' | 'qty_expired') {
  const { count: n, error } = await sb().from('v_stock_summary').select('part_number_id', { count: 'exact', head: true }).gt(col, 0)
  if (error) throw new Error(error.message)
  return n ?? 0
}
async function countUsActive() {
  const { count: n, error } = await sb().from('us_components').select('id', { count: 'exact', head: true }).neq('status', 'Delivered')
  if (error) throw new Error(error.message)
  return n ?? 0
}

const PERIODS = [{ value: '7', label: '7 hari' }, { value: '30', label: '30 hari' }, { value: '90', label: '90 hari' }] as const
type Period = (typeof PERIODS)[number]['value']
const IN: LedgerRow['movement'][] = ['OPENING', 'RECEIPT', 'RECEIPT_HOLD', 'RETURN', 'RETURN_HOLD']
const OUT: LedgerRow['movement'][] = ['ISSUE', 'DELIVERY']

function Movement({ days }: { days: Period }) {
  const since = new Date(Date.now() - Number(days) * 864e5).toISOString()
  const { data, error, loading, reload } = useAsync(() => must<Pick<LedgerRow, 'movement' | 'qty' | 'doc_type'>[]>(sb().from('stock_ledger').select('movement, qty, doc_type').gte('at', since).limit(5000)), [days])
  if (error) return <ErrorState error={error} retry={reload} />
  if (loading && !data) return <Skeleton rows={2} />
  const rows = (data ?? []).filter((r) => r.movement !== 'TEMPORARY STOCK')   // barang RO: catatan, bukan pergerakan stok
  const inQ = rows.filter((r) => IN.includes(r.movement)).reduce((n, r) => n + r.qty, 0)
  const outQ = rows.filter((r) => OUT.includes(r.movement)).reduce((n, r) => n + -r.qty, 0)
  const rej = rows.filter((r) => r.movement === 'REJECT').reduce((n, r) => n + -r.qty, 0)
  const tx = (m: LedgerRow['movement'][]) => rows.filter((r) => m.includes(r.movement)).length
  const max = Math.max(1, inQ, outQ)
  return (
    <div className="space-y-4">
      {[{ k: 'Material masuk', v: inQ, n: tx(IN), icon: ArrowDownLeft, c: 'bg-emerald-500' }, { k: 'Material keluar (Pick List & DO)', v: outQ, n: tx(OUT), icon: ArrowUpRight, c: 'bg-brand-500' }].map((x) => (
        <div key={x.k}>
          <div className="mb-1 flex items-center justify-between text-[13px]"><span className="flex items-center gap-2 font-medium"><x.icon size={15} />{x.k}</span><span className="tabular text-ink-600">{fmtQty(x.v)} qty · {x.n} transaksi</span></div>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink-100"><motion.div className={cx('h-full rounded-full', x.c)} initial={{ width: 0 }} animate={{ width: `${(x.v / max) * 100}%` }} transition={{ duration: 0.8, ease: [0.2, 0.8, 0.2, 1] }} /></div>
        </div>
      ))}
      {rej > 0 && <p className="text-xs text-signal-700">Rejected dari Hold: {fmtQty(rej)} qty</p>}
      {rows.length === 0 && <p className="text-[13px] text-ink-500">Belum ada pergerakan stok pada periode ini.</p>}
      {rows.length === 5000 && <p className="text-xs text-amber-700">Ditampilkan 5.000 pergerakan pertama pada periode ini.</p>}
    </div>
  )
}

export default function Dashboard() {
  const { role, profile, pages } = useAuth()
  const [period, setPeriod] = useState<Period>('30')
  const groups = useAsync(() => loadGroups(role, pages), [role, pages])
  const recent = useAsync(() => must<AuditRow[]>(sb().from('audit_log').select('*').order('id', { ascending: false }).limit(12)), [])
  return (
    <>
      <PageHeader title={`Selamat datang, ${profile?.full_name || profile?.email}`} subtitle={<>Ringkasan sesuai akses <b>{role ? ROLE_LABEL[role] : ''}</b>. Angka diperbarui setiap halaman dibuka.</>} />
      <PageBody>
        {groups.error ? <Card><ErrorState error={groups.error} retry={groups.reload} /></Card> : !groups.data ? <Card><Skeleton rows={3} /></Card> : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {groups.data.map((g, gi) => (
              <motion.section key={g.title} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: gi * 0.05 }}
                className="relative overflow-hidden rounded-xl border border-ink-200/80 bg-white p-4">
                <div className="pointer-events-none absolute -right-6 -top-6 size-20 rotate-12 opacity-10 diag-stripes" />
                <p className="mb-3 flex items-center gap-2 font-display text-[12px] font-bold uppercase tracking-wider text-ink-500"><g.icon size={15} className="text-brand-500" />{g.title}</p>
                <div className="space-y-2">
                  {g.items.map((k) => (
                    <Link key={k.label} to={k.to} className="group flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-ink-50">
                      <span className="text-[13px] text-ink-600 group-hover:text-ink-900">{k.label}</span>
                      <span className={cx('font-display text-xl font-bold', k.value === 0 ? 'text-ink-300' : k.tone === 'amber' ? 'text-amber-600' : k.tone === 'red' ? 'text-signal-500' : k.tone === 'green' ? 'text-emerald-600' : 'text-ink-900')}><AnimatedNumber value={k.value} /></span>
                    </Link>
                  ))}
                </div>
              </motion.section>
            ))}
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-5">
          {canRead(role, 'ledger', pages) && (
            <Card className="lg:col-span-2" title="Material masuk & keluar" actions={<Tabs value={period} onChange={setPeriod} tabs={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />}>
              <Movement days={period} />
            </Card>
          )}
          <Card className={canRead(role, 'ledger', pages) ? 'lg:col-span-3' : 'lg:col-span-5'} title={<span className="inline-flex items-center gap-2"><Activity size={15} />Aktivitas terbaru</span>} pad={false}>
            {recent.error ? <ErrorState error={recent.error} retry={recent.reload} /> : !recent.data ? <Skeleton rows={4} /> : !recent.data.length ? <EmptyState title="Belum ada aktivitas">Aktivitas muncul setelah transaksi pertama dibuat.</EmptyState> : (
              <ul className="divide-y divide-ink-100">
                {recent.data.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px]"><b>{a.action}</b> · <span className="font-mono text-[12px]">{a.doc_no ?? a.doc_type}</span>{a.to_status && <span className="text-ink-500"> → {a.to_status}</span>}</p>
                      <p className="text-[11.5px] text-ink-500">{fmtDateTime(a.at)} · {a.user_name}{a.user_role && ` (${ROLE_LABEL[a.user_role]})`}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </PageBody>
    </>
  )
}
