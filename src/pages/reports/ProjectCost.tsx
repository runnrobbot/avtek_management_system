import { Fragment, useState } from 'react'
import { Link } from 'react-router'
import { ChevronDown, ChevronRight, Download, Wallet } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canRead } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { downloadXlsx } from '@/lib/xlsx'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Spinner } from '@/components/ui/primitives'
import { SearchInput, Toolbar } from '@/components/ui/DataTable'
import { useToast } from '@/components/ui/overlay'
import { DocNo } from '@/components/shared'

/** Ringkasan per RQ/SQ yang disetujui customer (project_cost_report). */
interface Row { quotation_id: string; no: string; type: 'RQ' | 'SQ'; customer: string; wo_ref: string; approval_date: string | null; currency: string; sell_subtotal: number; po_count: number; ro_count: number; cost: Record<string, number> }
/** Baris pengeluaran PO/RO yang tertaut ke RQ/SQ (project_cost_lines). */
interface Line { quotation_id: string; doc: 'po' | 'ro'; doc_id: string; doc_no: string; doc_date: string; status: string; vendor: string; pn: string; description: string; qty: number; uom: string; currency: string; unit_price: number; amount: number; via: string }

/** Biaya per baris dalam IDR (project_cost_idr): termasuk porsi Vat/Other/Discount, kurs, dan biaya Exim dokumen. */
interface IdrLine { quotation_id: string; doc: 'po' | 'ro'; doc_id: string; doc_no: string; pn: string; amount: number; currency: string; amount_idr: number | null }

const costText = (c: Record<string, number>) => Object.keys(c).length ? Object.entries(c).map(([cur, n]) => fmtMoney(Number(n), cur)).join(' + ') : '-'
const docPath = (l: Pick<Line, 'doc' | 'doc_id'>) => (l.doc === 'po' ? `/purchasing/po/${l.doc_id}` : `/purchasing/ro/${l.doc_id}`)

export default function ProjectCost() {
  const { role } = useAuth(); const toast = useToast(); const exp = useAction()
  const [search, setSearch] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const args = { p_search: search, p_from: from || null, p_to: to || null }
  const rep = useAsync(() => rpc<Row[]>('project_cost_report', args), [search, from, to])
  const idr = useAsync(() => rpc<IdrLine[]>('project_cost_idr', { p_quotation: null }), [])
  const idrOf = (qid: string) => { const ls = (idr.data ?? []).filter((l) => l.quotation_id === qid); return { total: ls.reduce((n, l) => n + Number(l.amount_idr ?? 0), 0), missing: ls.some((l) => l.amount_idr == null) } }
  const lineIdr = (l: Line) => (idr.data ?? []).find((x) => x.doc_id === l.doc_id && x.pn === l.pn && Number(x.amount) === Number(l.amount))?.amount_idr
  const lines = useAsync(() => (open ? rpc<Line[]>('project_cost_lines', { p_quotation: open }) : Promise.resolve([] as Line[])), [open])
  const canPo = canRead(role, 'po'), canRo = canRead(role, 'ro'), canQ = canRead(role, 'quotation')

  const exportXlsx = () => exp.run(async () => {
    try {
      const rows = await rpc<Row[]>('project_cost_report', args)
      if (!rows.length) return toast('warning', 'Tidak ada data untuk diekspor.')
      const all = await rpc<Line[]>('project_cost_lines', { p_quotation: null })
      const allIdr = await rpc<IdrLine[]>('project_cost_idr', { p_quotation: null })
      const idrSum = (qid: string) => allIdr.filter((l) => l.quotation_id === qid).reduce((n, l) => n + Number(l.amount_idr ?? 0), 0)
      const idrLine = (l: Line) => allIdr.find((x) => x.doc_id === l.doc_id && x.pn === l.pn && Number(x.amount) === Number(l.amount))?.amount_idr
      const ids = new Set(rows.map((r) => r.quotation_id)); const byId = new Map(rows.map((r) => [r.quotation_id, r]))
      const curs = [...new Set(rows.flatMap((r) => Object.keys(r.cost)))].sort()
      const day = new Date().toISOString().slice(0, 10)
      downloadXlsx(`Biaya per Proyek ${day}.xlsx`, [
        { name: 'Ringkasan', titleRow: 0, headerRow: 2, freeze: 3, widths: [16, 6, 34, 22, 14, 8, 16, 8, 8, ...curs.map(() => 16), 18],
          rows: [[`BIAYA PER PROYEK (RQ/SQ) · ${day}`], [], ['No. RQ/SQ', 'Jenis', 'Customer', 'No. WO Customer', 'Tgl WO', 'Kurs Jual', 'Nilai Jual (Sub Total)', 'Jml PO', 'Jml RO', ...curs.map((c) => `Biaya PO/RO (${c})`), 'Total Biaya (IDR)'],
            ...rows.map((r) => [r.no, r.type, r.customer, r.wo_ref, r.approval_date ?? '', r.currency, Number(r.sell_subtotal), r.po_count, r.ro_count, ...curs.map((c) => (r.cost[c] != null ? Number(r.cost[c]) : '')), idrSum(r.quotation_id)])] },
        { name: 'Rincian PO-RO', headerRow: 0, freeze: 1, widths: [16, 22, 6, 16, 12, 16, 26, 18, 30, 8, 6, 6, 14, 16, 18, 18],
          rows: [['No. RQ/SQ', 'No. WO Customer', 'Dok', 'Nomor', 'Tanggal', 'Status', 'Vendor', 'Part Number', 'Description', 'Qty', 'UoM', 'Kurs', 'Unit Price', 'Amount', 'Tertaut lewat', 'Biaya (IDR)'],
            ...all.filter((l) => ids.has(l.quotation_id)).map((l) => [byId.get(l.quotation_id)?.no ?? '', byId.get(l.quotation_id)?.wo_ref ?? '', l.doc.toUpperCase(), l.doc_no, l.doc_date, l.status, l.vendor, l.pn, l.description, Number(l.qty), l.uom, l.currency, Number(l.unit_price), Number(l.amount), l.via, idrLine(l) ?? ''])] },
      ])
      toast('success', `Laporan diekspor (${rows.length} proyek).`)
    } catch (e) { toast('error', (e as Error).message) }
  })

  return (
    <>
      <PageHeader title="Biaya per Proyek (RQ/SQ)" crumbs={[{ label: 'Laporan' }, { label: 'Biaya per Proyek' }]}
        subtitle="Pengeluaran PO/RO untuk setiap RQ/SQ yang disetujui customer. Kunci penghubung: No. RQ/SQ dan No. WO Customer."
        actions={<Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportXlsx()}>Export Excel</Button>} />
      <PageBody>
        <Alert kind="info" title="Cara PO/RO tertaut ke RQ/SQ">PO/RO otomatis terhitung bila itemnya berasal dari Material Ticket yang merujuk RQ/SQ (sumber MT, isian SQ No. pada MT, atau JO dari RQ/SQ). Purchasing juga dapat mengisi SQ No. pada PO atau RQ No. pada RO. Biaya PO/RO = Qty × Unit Price per mata uang dokumen. Total Biaya (IDR) = termasuk Vat/PPN, Other/Discount, kurs, Freight, Duty Tax, PH & Storage, dan biaya lain yang diisi Purchasing/Exim; “kurs belum diisi” berarti sebagian dokumen belum dapat dihitung.</Alert>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="No. RQ/SQ, No. WO Customer, customer" />
            <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Tanggal WO dari" />
            <input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Tanggal WO sampai" />
          </Toolbar>
          {rep.error ? <ErrorState error={rep.error} retry={rep.reload} /> : rep.loading && !rep.data ? <Spinner /> : !rep.data?.length ? <EmptyState icon={Wallet} title="Belum ada RQ/SQ yang disetujui pada filter ini" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-ink-50 text-left text-xs text-ink-600"><tr>
                  <th className="px-3 py-2" /><th className="px-3 py-2">No. RQ/SQ</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">No. WO Customer</th><th className="px-3 py-2">Tgl WO</th>
                  <th className="px-3 py-2 text-right">Nilai jual (Sub Total)</th><th className="px-3 py-2 text-right">PO / RO</th><th className="px-3 py-2 text-right">Biaya PO/RO</th><th className="px-3 py-2 text-right">Total biaya (IDR)</th>
                </tr></thead>
                <tbody className="divide-y divide-ink-100">{rep.data.map((r) => (
                  <Fragment key={r.quotation_id}>
                    <tr className="cursor-pointer hover:bg-ink-50" onClick={() => setOpen(open === r.quotation_id ? null : r.quotation_id)}>
                      <td className="px-3 py-2 text-ink-400">{open === r.quotation_id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                      <td className="px-3 py-2"><span className="flex items-center gap-2"><Badge tone={r.type === 'RQ' ? 'blue' : 'brand'}>{r.type}</Badge>{canQ ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${r.quotation_id}`} onClick={(e) => e.stopPropagation()}>{r.no}</Link> : <DocNo>{r.no}</DocNo>}</span></td>
                      <td className="px-3 py-2">{r.customer}</td>
                      <td className="px-3 py-2">{r.wo_ref || <Badge tone="amber">Belum diisi</Badge>}</td>
                      <td className="px-3 py-2">{fmtDate(r.approval_date)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtMoney(Number(r.sell_subtotal), r.currency)}</td>
                      <td className="px-3 py-2 text-right tabular">{r.po_count} / {r.ro_count}</td>
                      <td className="px-3 py-2 text-right tabular">{costText(r.cost)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular">{(() => { const x = idrOf(r.quotation_id); return <>{fmtMoney(x.total, 'IDR')}{x.missing && <span className="block text-[11px] font-normal text-amber-700">kurs belum diisi</span>}</> })()}</td>
                    </tr>
                    {open === r.quotation_id && <tr><td colSpan={9} className="bg-ink-50/60 px-3 py-3">
                      {lines.loading && !lines.data?.length ? <Spinner /> : lines.error ? <ErrorState error={lines.error} retry={lines.reload} /> : !lines.data?.length ? <p className="text-ink-500">Belum ada PO/RO yang tertaut.</p> : (
                        <table className="w-full text-[12.5px]">
                          <thead className="text-left text-ink-500"><tr><th className="py-1 pr-3">Dokumen</th><th className="py-1 pr-3">Tanggal</th><th className="py-1 pr-3">Vendor</th><th className="py-1 pr-3">Item</th><th className="py-1 pr-3 text-right">Qty</th><th className="py-1 pr-3 text-right">Amount</th><th className="py-1 pr-3 text-right">Biaya (IDR)</th><th className="py-1">Tertaut lewat</th></tr></thead>
                          <tbody>{lines.data.map((l, k) => (
                            <tr key={k} className="border-t border-ink-100">
                              <td className="py-1 pr-3"><span className="flex items-center gap-2"><Badge tone={l.doc === 'po' ? 'brand' : 'dark'}>{l.doc.toUpperCase()}</Badge>{(l.doc === 'po' ? canPo : canRo) ? <Link className="font-mono text-brand-600 hover:underline" to={docPath(l)}>{l.doc_no}</Link> : <DocNo>{l.doc_no}</DocNo>}</span></td>
                              <td className="py-1 pr-3">{fmtDate(l.doc_date)}</td><td className="py-1 pr-3">{l.vendor}</td>
                              <td className="py-1 pr-3"><span className="font-mono">{l.pn}</span> <span className="text-ink-500">{l.description}</span></td>
                              <td className="py-1 pr-3 text-right tabular">{fmtQty(Number(l.qty))} {l.uom}</td>
                              <td className="py-1 pr-3 text-right tabular">{fmtMoney(Number(l.amount), l.currency)}</td>
                              <td className="py-1 pr-3 text-right tabular">{(() => { const v = lineIdr(l); return v == null ? <span className="text-amber-700">kurs belum diisi</span> : fmtMoney(Number(v), 'IDR') })()}</td>
                              <td className="py-1 text-ink-500">{l.via}</td>
                            </tr>))}</tbody>
                        </table>)}
                    </td></tr>}
                  </Fragment>))}</tbody>
              </table>
            </div>)}
        </Card>
      </PageBody>
    </>
  )
}
