import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Download, Plus, ShoppingCart } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { canDo, hidePrice } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import { NO_PRICE_COLS } from '@/lib/rules'
import { useAction } from '@/hooks/useAsync'
import { listAll } from '@/services/db'
import { downloadExcelCsv, toTsv, type CsvColumn } from '@/lib/csv'
import { useToast } from '@/components/ui/overlay'
import type { PurchaseOrder } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { DocNo } from '@/components/shared'
import { PO_OPEN, PoOpenBadge } from '@/components/PoOpenBadge'

interface RekapPo {
  po_id: string; po_date: string; po_no: string; vendor_name: string; line_no: number; description: string; pn: string; qty: number; uom: string; condition: string
  internal_ref: string; reference: string; currency: string; unit_price: number; po_status: string; imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  rn_date: string | null; rn_no: string | null; rn_qty: number | null; rn_uom: string | null; expiry_date: string | null; received_by_name: string | null; inspection_status: string | null
}
const REKAP_NO_PRICE = 'po_id,po_date,po_no,vendor_name,line_no,description,pn,qty,uom,condition,internal_ref,reference,po_status,imp_shipper,imp_awb,imp_ship_date,exim_note,rn_date,rn_no,rn_qty,rn_uom,expiry_date,received_by_name,inspection_status'
// Urutan kolom mengikuti sheet "REKAP PO" pada workbook US COMP-REKAP PO DAN RO.
const REKAP_PO: CsvColumn<RekapPo>[] = [
  { header: 'Date PO', value: (r) => r.po_date }, { header: 'PO Number', value: (r) => r.po_no }, { header: 'Name Vendor', value: (r) => r.vendor_name },
  { header: 'Description', value: (r) => r.description }, { header: 'Part Number', value: (r) => r.pn }, { header: 'Qty.', value: (r) => r.qty }, { header: 'UoM', value: (r) => r.uom },
  { header: 'Cond', value: (r) => r.condition }, { header: 'Internal Ref (MT)', value: (r) => r.internal_ref }, { header: 'Reff', value: (r) => r.reference },
  { header: 'Shipper', value: (r) => r.imp_shipper }, { header: 'AWB (Import)', value: (r) => r.imp_awb }, { header: 'Date Shipment', value: (r) => r.imp_ship_date },
  { header: 'Catatan Exim', value: (r) => r.exim_note }, { header: 'Date Received (RN)', value: (r) => r.rn_date }, { header: 'Number Receiving Notice', value: (r) => r.rn_no },
  { header: 'Qty. Received', value: (r) => r.rn_qty }, { header: 'UoM Received', value: (r) => r.rn_uom }, { header: 'EXP. Date', value: (r) => r.expiry_date },
  { header: 'Received By', value: (r) => r.received_by_name }, { header: 'Inspection', value: (r) => r.inspection_status }, { header: 'Status PO', value: (r) => r.po_status },
]

export default function PoList() {
  const nav = useNavigate(); const [sp] = useSearchParams(); const { role } = useAuth(); const toast = useToast(); const exp = useAction()
  const [status, setStatus] = useState(sp.get('status') ?? '')
  const noPrice = hidePrice(role)
  const statuses = status === 'open' ? PO_OPEN : status ? [status] : []
  const t = useServerTable<PurchaseOrder>({ table: 'purchase_orders', select: noPrice ? NO_PRICE_COLS.po : undefined, searchCols: ['no', 'vendor_name', 'reference', 'internal_ref'],
    inValues: { status: statuses }, defaultSort: { col: 'created_at', asc: false } })
  const exportRekap = () => exp.run(async () => {
    try {
      const rows = await listAll<RekapPo>({ table: 'v_rekap_po', select: noPrice ? REKAP_NO_PRICE : undefined, search: t.search, searchCols: ['po_no', 'vendor_name', 'reference', 'internal_ref', 'imp_awb', 'imp_shipper', 'exim_note', 'pn'],
        inValues: { po_status: statuses }, order: { col: 'po_date', asc: true } })
      if (!rows.length) return toast('warning', 'Tidak ada data PO untuk diekspor.')
      rows.sort((a, b) => a.po_date.localeCompare(b.po_date) || a.po_no.localeCompare(b.po_no) || a.line_no - b.line_no || (a.rn_no ?? '').localeCompare(b.rn_no ?? ''))
      downloadExcelCsv(`Rekap PO ${new Date().toISOString().slice(0, 10)}.csv`, toTsv(rows, REKAP_PO))
      toast('success', `Rekap PO diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) }
  })
  const cols: Column<PurchaseOrder>[] = [
    { key: 'no', header: 'PO #', sortKey: 'no', mobile: 'title', cell: (o) => <DocNo>{o.no}</DocNo> },
    { key: 'open', header: 'Open / Closed', cell: (o) => <PoOpenBadge status={o.status} /> },
    { key: 'date', header: 'Date', sortKey: 'po_date', cell: (o) => fmtDate(o.po_date) },
    { key: 'vendor', header: 'Vendor', sortKey: 'vendor_name', cell: (o) => o.vendor_name },
    { key: 'ref', header: 'Internal ref (MT)', cell: (o) => <span className="font-mono text-[12px]">{o.internal_ref || '-'}</span> },
    ...(noPrice ? [] : [{ key: 'cur', header: 'Currency', cell: (o: PurchaseOrder) => o.currency }]),
    { key: 'awb', header: 'AWB (Exim)', cell: (o) => <span className="font-mono text-[12px]">{o.imp_awb || '-'}</span> },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (o) => <Badge>{o.status}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Purchase Order (AT-069)" crumbs={[{ label: 'Inventory' }, { label: 'Purchase Order' }]} subtitle="Dibuat Purchasing. Item yang berasal dari MT menyimpan referensi MT & baris MT. Outstanding diperbarui dari Receiving Notice yang valid."
        actions={<><Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportRekap()}>Ekspor rekap</Button>
          {canDo(role, 'po.create') && <Button icon={Plus} onClick={() => nav('/purchasing/po/new')}>Buat PO</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="PO #, vendor, referensi, MT" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open (belum selesai)' }, 'Issued', 'Partially Received', 'Received', 'Cancelled']} /></Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(o) => nav(`/purchasing/po/${o.id}`)}
            empty={<EmptyState icon={ShoppingCart} title="Belum ada Purchase Order" />} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
    </>
  )
}
