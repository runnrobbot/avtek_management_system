import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ArrowLeft, Download, Pencil } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney, fmtQty } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, ErrorState, Spinner } from '@/components/ui/primitives'
import { DocNo } from '@/components/shared'
import { shipmentTotal, type EximDir } from '@/components/EximPanel'
import { allShips, COST_ABOVE, docNos, EXIM_COLS as COLS, EXIM_DIRS as DIRS, itemCount, loadEximView, notesOf, shipKeys, shipsOf, shownBefore, spanOf } from '@/lib/eximTable'
import { EximPrintPreview } from '@/print/EximPrintPreview'

/* Preview data Exim (0125): dibuka saat data yang sudah diisi diklik; mengubah lewat tombol "Ubah data".
   Semua isian untuk PO/RO yang sama digabung dalam satu tabel (Firman, 24 Des); sel satu pengiriman digabung untuk semua itemnya. */
/** Kepala tabel: hitam lembut untuk EXPORT, abu terang untuk IMPORT, supaya berlawanan (Firman, 24 Des). */
const HEAD: Record<EximDir, string> = { export: 'bg-ink-700 text-white', import: 'bg-ink-100 text-ink-900' }

export default function EximPreview() {
  const { id = '' } = useParams(); const nav = useNavigate(); const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(() => loadEximView(id), [id]); const [pdf, setPdf] = useState(false)
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Data Exim tidak ditemukan.')} retry={reload} /></PageBody>
  const { s, dir, mains, rows } = data; const ships = allShips(data); const note = notesOf(data)
  const imp = dir === 'import'; const dirName = imp ? 'Import' : 'Export'
  const docKeys = rows.map((x) => x.r.doc_id), itemKeys = rows.map((x) => x.r.id); const docs = docNos(data); const canEdit = canDo(role, 'po.create')
  const keys = { export: shipKeys(data, 'export'), import: shipKeys(data, 'import') }
  return (
    <>
      <PageHeader title={<span className="flex flex-wrap items-center gap-3">{`Data ${dirName}`}{mains.map((x) => <Badge key={x.id} tone={imp ? 'green' : 'blue'}>{x.awb ? `AWB ${x.awb}` : 'Tanpa AWB'}</Badge>)}</span>}
        crumbs={[{ label: 'Inventory' }, { label: 'Dashboard Exim', to: '/purchasing/exim?tab=data' }, { label: mains.length > 1 ? docs[0] : s.awb || dirName }]}
        subtitle={`${itemCount(data)} item dari ${docs.length} PO/RO dalam ${mains.length} pengiriman ${dirName}`}
        actions={<div className="flex flex-wrap gap-2">
          <Button v="ghost" icon={ArrowLeft} onClick={() => nav('/purchasing/exim?tab=data')}>Daftar</Button>
          <Button v="secondary" icon={Download} onClick={() => setPdf(true)}>Simpan PDF</Button>
          {canEdit && ships.length === 1 && <Button icon={Pencil} onClick={() => nav(`/purchasing/exim/${s.id}/edit`)}>Ubah data</Button>}
        </div>} />
      <PageBody>
        {ships.length > 1 && <Card title="Isian yang digabung" subtitle="Semua isian Exim untuk PO/RO yang sama. Mengubah data dilakukan per isian." pad={false}>
          <ul className="divide-y divide-ink-100">{ships.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-[13px]">
              <Badge tone={x.direction === 'import' ? 'green' : 'blue'}>{x.direction === 'import' ? 'Import' : 'Export'}</Badge>
              <span className="font-mono text-[12px]">{x.awb || 'Tanpa AWB'}</span><span className="text-ink-500">{fmtDate(x.ship_date || null)}</span><span className="text-ink-500">{x.shipper}</span>
              <span className="tabular ml-auto">{fmtMoney(shipmentTotal(x, x.direction), 'IDR')}</span>
              {canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => nav(`/purchasing/exim/${x.id}/edit`)}>Ubah data</Button>}
            </li>))}</ul>
        </Card>}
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
              <tbody>{rows.map((x, i) => {
                const { r } = x; const left = x.last ? Number(imp ? r.imp_left : r.exp_left) : 0; const n = spanOf(docKeys, i), ni = spanOf(itemKeys, i)
                return (
                  <tr key={x.key}>
                    {n > 0 && <td rowSpan={n}><button type="button" className="text-left hover:underline" onClick={() => nav(`/purchasing/${r.doc.toLowerCase()}/${r.doc_id}`)}><span className="flex items-center gap-2 whitespace-nowrap"><Badge tone={r.doc === 'PO' ? 'brand' : 'dark'}>{r.doc}</Badge><DocNo>{r.doc_no}</DocNo></span></button><span className="mt-1 block text-xs text-ink-500">{r.vendor_name}</span></td>}
                    {ni > 0 && <td rowSpan={ni} className="min-w-52"><span className="font-mono text-[12px]">{r.pn}</span>{r.sn && <span className="text-ink-500"> · S/N {r.sn}</span>}<span className="block text-xs text-ink-500">Line {r.line_no} · {r.description}</span></td>}
                    <td className="tabular whitespace-nowrap text-center"><span className="font-semibold">{x.ship ? `${fmtQty(x.qty)} ${r.uom}` : '-'}</span><span className="block text-xs text-ink-500">{`dari ${fmtQty(r.qty)}`}</span>{left > 0 && <span className="block text-xs font-semibold text-amber-700">{`Sisa ${fmtQty(left)}`}</span>}</td>
                    {DIRS.flatMap((d) => {
                      const k = spanOf(keys[d], i); if (!k) return []
                      const list = shipsOf(data, x, d), above = shownBefore(data, d, i)
                      return COLS[d].map((c) => <td key={d + c.h} rowSpan={k} className={`whitespace-nowrap text-center ${c.money ? 'tabular' : ''}`}>{list.length ? list.map((y) => <span key={y.id} className="block">{c.money && above.has(y.id) ? <span className="text-xs text-ink-400">{COST_ABOVE}</span> : c.v(y)}</span>) : '-'}</td>)
                    })}
                  </tr>)
              })}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3 border-t border-ink-100 px-4 py-3 text-[13px]">
            <div className="whitespace-pre-line text-ink-600">{note && <><span className="font-semibold">Catatan Exim</span>{`: ${note}`}</>}</div>
            <div className="font-bold">{`Total biaya ${dirName}`}<span className="tabular ml-3 whitespace-nowrap">{fmtMoney(mains.reduce((t, x) => t + shipmentTotal(x, dir), 0), 'IDR')}</span></div>
          </div>
        </Card>
      </PageBody>
      {pdf && <EximPrintPreview view={data} onClose={() => setPdf(false)} />}
    </>
  )
}
