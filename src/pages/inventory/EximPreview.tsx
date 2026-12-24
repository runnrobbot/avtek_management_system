import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Download, Pencil } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { canDo } from '@/lib/roles'
import { fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui/primitives'
import { DocNo } from '@/components/shared'
import { shipmentTotal, type EximDir } from '@/components/EximPanel'
import { EXIM_COLS as COLS, EXIM_DIRS as DIRS, loadEximView, shipKeys, shipsOf, spanOf } from '@/lib/eximTable'
import { EximPrintPreview } from '@/print/EximPrintPreview'

/* Preview data Exim (0125): dibuka saat data yang sudah diisi diklik; mengubah lewat tombol "Ubah data".
   Satu tabel melebar ke samping dengan susunan kolom form Pak Donny (EXPORT lalu IMPORT); sel satu pengiriman digabung untuk semua itemnya. */
/** Kepala tabel: hitam lembut untuk EXPORT, abu terang untuk IMPORT, supaya berlawanan (Firman, 24 Des). */
const HEAD: Record<EximDir, string> = { export: 'bg-ink-700 text-white', import: 'bg-ink-100 text-ink-900' }

export default function EximPreview() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(() => loadEximView(id), [id]); const [pdf, setPdf] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Data Exim tidak ditemukan.')} retry={reload} /></PageBody>
  const { s, items } = data
  const imp = s.direction === 'import'; const dirName = imp ? 'Import' : 'Export'
  const docKeys = items.map((r) => r.doc_id); const docs = new Set(docKeys).size
  const keys = { export: shipKeys(data, 'export'), import: shipKeys(data, 'import') }
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{`Data ${dirName}`}<Badge tone={imp ? 'green' : 'blue'}>{s.awb ? `AWB ${s.awb}` : 'Tanpa AWB'}</Badge></span>}
        crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim', to: '/purchasing/exim?tab=data' }, { label: s.awb || dirName }]}
        subtitle={`${items.length} item dari ${docs} PO/RO dalam satu pengiriman`}
        actions={<div className="flex flex-wrap gap-2">
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/exim?tab=data')}>Daftar</Button>
          <Button v="secondary" icon={Download} onClick={() => setPdf(true)}>Simpan PDF</Button>
          {canDo(role, 'po.create') && <Button icon={Pencil} onClick={() => nav(`/purchasing/exim/${s.id}/edit`)}>Ubah data</Button>}
        </div>} />
      <PageBody>
        <Card title="Item & biaya" subtitle="Biaya dalam IDR dan berlaku untuk seluruh item dalam pengiriman yang sama. Geser ke samping untuk melihat semua kolom." pad={false}>
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full border-collapse text-[13px] [&_td]:border [&_td]:border-ink-300 [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-middle [&_th]:border [&_th]:border-ink-300 [&_th]:px-3 [&_th]:py-2 [&_th]:text-center [&_th]:font-bold">
              <thead className="text-[12px] text-ink-900">
                <tr>
                  <th rowSpan={2} className="bg-ink-50">PO/RO</th><th rowSpan={2} className="bg-ink-50">Item</th><th rowSpan={2} className="bg-ink-50">Qty dikirim</th>
                  {DIRS.map((d) => <th key={d} colSpan={COLS[d].length} className={HEAD[d]}>{d.toUpperCase()}</th>)}
                </tr>
                <tr>{DIRS.flatMap((d) => COLS[d].map((c) => <th key={d + c.h} className={HEAD[d]}>{c.h}</th>))}</tr>
              </thead>
              <tbody>{items.map((r, i) => {
                const left = Number(imp ? r.imp_left : r.exp_left); const n = spanOf(docKeys, i)
                return (
                  <tr key={r.id}>
                    {n > 0 && <td rowSpan={n}><button type="button" className="text-left hover:underline" onClick={() => nav(`/purchasing/${r.doc.toLowerCase()}/${r.doc_id}`)}><span className="flex items-center gap-2 whitespace-nowrap"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span></button><span className="mt-1 block text-xs text-ink-500">{r.vendor_name}</span></td>}
                    <td className="min-w-52"><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<span className="block text-xs text-ink-500">Line {r.line_no} · {r.description}</span></td>
                    <td className="tabular whitespace-nowrap text-center"><span className="font-semibold">{fmtQty(r.ship_qty)} {r.uom}</span><span className="block text-xs text-ink-500">{`dari ${fmtQty(r.qty)}`}</span>{left > 0 && <span className="block text-xs font-semibold text-amber-700">{`Sisa ${fmtQty(left)}`}</span>}</td>
                    {DIRS.flatMap((d) => {
                      const k = spanOf(keys[d], i); if (!k) return []
                      const list = shipsOf(data, r, d)
                      return COLS[d].map((c) => <td key={d + c.h} rowSpan={k} className={`whitespace-nowrap text-center ${c.money ? 'tabular' : ''}`}>{list.length ? list.map((x) => <span key={x.id} className="block">{c.v(x)}</span>) : '-'}</td>)
                    })}
                  </tr>)
              })}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-ink-100 px-4 py-3 text-[13px]">
            <div className="whitespace-pre-line text-ink-600">{s.note && <><span className="font-semibold">Catatan Exim</span>{`: ${s.note}`}</>}</div>
            <div className="font-bold">{`Total biaya ${dirName}`}<span className="tabular ml-3 whitespace-nowrap">{fmtMoney(shipmentTotal(s, s.direction), 'IDR')}</span></div>
          </div>
        </Card>
      </PageBody>
      {pdf && <EximPrintPreview view={data} onClose={() => setPdf(false)} />}
    </>
  )
}
