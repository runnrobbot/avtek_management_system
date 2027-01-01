import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { MotionConfig } from 'motion/react'
import { configProblem } from '@/lib/supabase'
import { AuthProvider, useAuth } from '@/auth/AuthProvider'
import { ToastProvider } from '@/components/ui/overlay'
import { Spinner } from '@/components/ui/primitives'
import { StatusPage } from '@/components/ui/StatusPage'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AppShell, PageBody } from '@/components/layout/AppShell'
import { canCreateMt, canDo, canRead, ROLE_LABEL, type READ } from '@/lib/roles'
import { AppLoader, ConfigMissing, LoginScreen, PendingActivation } from '@/pages/auth/AuthScreens'

const Dashboard = lazy(() => import('@/pages/Dashboard'))
const PartNumbers = lazy(() => import('@/pages/master/PartNumbers'))
const Customers = lazy(() => import('@/pages/master/Customers'))
const Vendors = lazy(() => import('@/pages/master/Vendors'))
const Quotations = lazy(() => import('@/pages/sales/Quotations'))
const QuotationForm = lazy(() => import('@/pages/sales/QuotationForm'))
const QuotationDetail = lazy(() => import('@/pages/sales/QuotationDetail'))
const PnRequests = lazy(() => import('@/pages/sales/PnRequests'))
const MtList = lazy(() => import('@/pages/inventory/MtList'))
const MtForm = lazy(() => import('@/pages/inventory/MtForm'))
const MtDetail = lazy(() => import('@/pages/inventory/MtDetail'))
const PoList = lazy(() => import('@/pages/inventory/PoList'))
const PoForm = lazy(() => import('@/pages/inventory/PoForm'))
const PoDetail = lazy(() => import('@/pages/inventory/PoDetail'))
const PoEdit = lazy(() => import('@/pages/inventory/PoEdit'))
const RoPages = lazy(() => import('@/pages/inventory/RepairOrders'))
const EximDashboard = lazy(() => import('@/pages/inventory/EximDashboard'))
const EximPreview = lazy(() => import('@/pages/inventory/EximPreview'))
const EximForm = lazy(() => import('@/pages/inventory/EximForm'))
const RnList = lazy(() => import('@/pages/inventory/RnList'))
const RnForm = lazy(() => import('@/pages/inventory/RnForm'))
const RnDetail = lazy(() => import('@/pages/inventory/RnDetail'))
const PickLists = lazy(() => import('@/pages/inventory/PickLists'))
const Delivery = lazy(() => import('@/pages/inventory/Delivery'))
const Stock = lazy(() => import('@/pages/inventory/Stock'))
const Ledger = lazy(() => import('@/pages/inventory/Ledger'))
const StockPrices = lazy(() => import('@/pages/inventory/StockPrices'))
const StockOpening = lazy(() => import('@/pages/inventory/StockOpening'))
const StockAdjustments = lazy(() => import('@/pages/inventory/StockAdjustments'))
const UsComponents = lazy(() => import('@/pages/us/UsComponents'))
const JobOrders = lazy(() => import('@/pages/us/JobOrders'))
const ProductionMonitor = lazy(() => import('@/pages/us/ProductionMonitor'))
const Audit = lazy(() => import('@/pages/admin/Audit'))
const Users = lazy(() => import('@/pages/admin/Users'))
const Reports = lazy(() => import('@/pages/admin/Reports'))
const Numbering = lazy(() => import('@/pages/admin/Numbering'))
const Company = lazy(() => import('@/pages/admin/Company'))
const ProgressWeights = lazy(() => import('@/pages/admin/ProgressWeights'))
const FormPreview = lazy(() => import('@/pages/admin/FormPreview'))
const Profile = lazy(() => import('@/pages/admin/Profile'))
const QualityRegister = lazy(() => import('@/pages/quality/QualityRegister'))
const PdrPages = lazy(() => import('@/pages/quality/Pdr'))

/** Penjaga rute: tampilan saja. Data tetap dilindungi RLS bila rute dibuka langsung. */
function Guard({ read, orRead, allow = true, children }: { read: keyof typeof READ; orRead?: keyof typeof READ; allow?: boolean; children: ReactNode }) {
  const { role, pages } = useAuth()
  if (allow && (canRead(role, read, pages) || (orRead && canRead(role, orRead, pages)))) return <>{children}</>
  return <PageBody><StatusPage code={403}>{`Role ${role ? ROLE_LABEL[role] : '-'} tidak memiliki akses ke halaman ini, atau halamannya dinonaktifkan Maintenance Manager. Hubungi Maintenance Manager bila Anda memerlukan akses.`}</StatusPage></PageBody>
}

function Gate() {
  const { ready, session, role, pages } = useAuth(); const { pathname } = useLocation()
  if (!ready) return <AppLoader label="Checking session…" />
  if (!session) return <LoginScreen />
  if (!role) return <PendingActivation />
  const g = (read: keyof typeof READ, el: ReactNode, allow = true) => <Guard read={read} allow={allow}>{el}</Guard>
  return (
    <AppShell>
      {/* error tak terduga di satu halaman → 500 di area konten; menu tetap bisa dipakai, pindah halaman me-reset */}
      <ErrorBoundary key={pathname}>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/master/part-numbers" element={g('part_number', <PartNumbers />)} />
          <Route path="/master/customers" element={g('customer', <Customers />)} />
          <Route path="/master/vendors" element={g('vendor', <Vendors />)} />
          <Route path="/sales/:type" element={g('quotation', <Quotations />)} />
          <Route path="/sales/:type/new" element={g('quotation', <QuotationForm />)} />
          <Route path="/sales/q/:id" element={g('quotation', <QuotationDetail />)} />
          <Route path="/sales/q/:id/edit" element={g('quotation', <QuotationForm />)} />
          <Route path="/sales/pn-requests" element={g('part_number', <PnRequests />)} />
          <Route path="/mt" element={g('mt', <MtList />)} />
          <Route path="/mt/new" element={g('mt', <MtForm />, canCreateMt(role, pages))} />
          <Route path="/mt/:id" element={g('mt', <MtDetail />)} />
          <Route path="/purchasing/po" element={g('po', <PoList />)} />
          <Route path="/purchasing/po/new" element={g('po', <PoForm />, canDo(role, 'po.create'))} />
          <Route path="/purchasing/po/:id" element={g('po', <PoDetail />)} />
          <Route path="/purchasing/po/:id/edit" element={g('po', <PoEdit />, canDo(role, 'po.create'))} />
          <Route path="/purchasing/ro/*" element={g('ro', <RoPages />)} />
          <Route path="/purchasing/exim" element={g('exim', <EximDashboard />)} />
          <Route path="/purchasing/exim/new" element={g('exim', <EximForm />)} />
          <Route path="/purchasing/exim/:id" element={g('exim', <EximPreview />)} />
          <Route path="/purchasing/exim/:id/edit" element={g('exim', <EximForm key="edit" />)} />
          <Route path="/purchasing/stock-prices" element={g('stock_price', <StockPrices />)} />
          <Route path="/receiving" element={g('rn', <RnList />)} />
          <Route path="/receiving/new" element={g('rn', <RnForm />, canDo(role, 'rn.create'))} />
          <Route path="/receiving/:id" element={g('rn', <RnDetail />)} />
          <Route path="/picklists/*" element={g('pl', <PickLists />)} />
          <Route path="/delivery/*" element={g('do', <Delivery />)} />
          <Route path="/stock" element={g('stock', <Stock />)} />
          <Route path="/stock/opening" element={g('so', <StockOpening />)} />
          <Route path="/stock/adjustments" element={g('so', <StockAdjustments />)} />
          <Route path="/stock/:pnId" element={g('stock', <Stock />)} />
          <Route path="/ledger" element={g('ledger', <Ledger />)} />
          <Route path="/us" element={<Guard read="us" orRead="jo"><ProductionMonitor /></Guard>} />
          <Route path="/us/*" element={g('us', <UsComponents />)} />
          <Route path="/jo/*" element={g('jo', <JobOrders />)} />
          <Route path="/production" element={<Navigate to="/us?tab=jo" replace />} />
          <Route path="/pdr/*" element={g('pdr', <PdrPages />)} />
          <Route path="/quality/:reg" element={g('qs', <QualityRegister />)} />
          <Route path="/reports" element={g('admin', <Reports />)} />
          <Route path="/audit" element={<Audit />} />
          <Route path="/admin/users" element={g('admin', <Users />)} />
          <Route path="/admin/numbering" element={g('admin', <Numbering />)} />
          <Route path="/admin/company" element={g('admin', <Company />)} />
          <Route path="/admin/progress-weights" element={g('admin', <ProgressWeights />)} />
          <Route path="/admin/forms" element={g('admin', <FormPreview />)} />
          <Route path="/profile" element={<Profile />} />
          <Route path="*" element={<PageBody><StatusPage code={404} /></PageBody>} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </AppShell>
  )
}

export default function App() {
  if (configProblem) return <ConfigMissing problem={configProblem} />
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ErrorBoundary full>
          <AuthProvider>
            <ToastProvider><Gate /></ToastProvider>
          </AuthProvider>
        </ErrorBoundary>
      </BrowserRouter>
    </MotionConfig>
  )
}
