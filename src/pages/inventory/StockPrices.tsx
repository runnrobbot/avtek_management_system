import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Boxes, Pencil, Tags } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canRead } from '@/lib/roles'
import { CURRENCIES } from '@/lib/currency'
import { fmtDateTime, fmtMoney, fmtPrice, fmtQty } from '@/lib/format'
import type { StockPrice } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, EmptyState, Field, Tabs } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { DataTable, Pagination, SearchInput, Toolbar, type Column } from '@/components/ui/DataTable'

type Filter = 'stock' | 'no_base' | 'no_price' | 'all'
/** null pada isian = kosong: harga dasar mengikuti PO, unit price belum diisi. */
interface Edit { lot: StockPrice; base: number | null; price: number | null; cur: string }
const SIZE = 20

/** Harga dasar dan unit price per lot stok: hanya Purchasing dan Maintenance Manager (0131). */
export default function StockPrices() {
  const { role, pages } = useAuth(); const toast = useToast(); const act = useAction(); const [sp] = useSearchParams()
  const [text, setText] = useState(sp.get('q') ?? ''); const [search, setSearch] = useState(text); const [f, setF] = useState<Filter>(sp.get('q') ? 'all' : 'stock'); const [page, setPage] = useState(1)
  const [ed, setEd] = useState<Edit | null>(null)
  useEffect(() => { const t = setTimeout(() => { setSearch(text); setPage(1) }, 300); return () => clearTimeout(t) }, [text])
  const { data, error, loading, reload } = useAsync(() => rpc<{ count: number; rows: StockPrice[] }>('stock_price_list', { p: { search, filter: f, page, size: SIZE } }), [search, f, page])
  const save = () => act.run(async () => {
    if (!ed) return
    try {
      // harga dasar hanya dikirim bila diubah, supaya angka dari PO tidak berubah menjadi isian manual
      const base = ed.base === (ed.lot.base_cost ?? null) ? {} : { base_cost: ed.base }
      await rpc('stock_price_set', { p_lot: ed.lot.id, p: { ...base, unit_price: ed.price, currency: ed.cur } })
      toast('success', 'Harga stok disimpan.'); setEd(null); reload()
    } catch (e) { toast('error', (e as Error).message) }
  })
  const none = <span className="text-ink-400">Belum diisi</span>
  const cols: Column<StockPrice>[] = [
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (l) => <>{canRead(role, 'stock', pages) ? <Link to={`/stock/${l.part_number_id}`} className="font-mono font-medium text-brand-600 hover:underline">{l.pn}</Link> : <span className="font-mono font-medium">{l.pn}</span>}<span className="block text-[12px] text-ink-500">{l.description}</span></> },
    { key: 'qty', header: 'Qty', align: 'right', cell: (l) => <b className="tabular">{fmtQty(l.qty)} <span className="font-normal text-ink-500">{l.uom}</span></b> },
    { key: 'cond', header: 'Kondisi', cell: (l) => l.condition },
    { key: 'sn', header: 'S/N · Lot', cell: (l) => [l.sn, l.batch_lot].filter(Boolean).join(' · ') || '-' },
    { key: 'src', header: 'Sumber', cell: (l) => <span className="font-mono text-[12px]">{l.source_doc_no}</span> },
    { key: 'base', header: 'Harga dasar (IDR)', align: 'right', cell: (l) => l.base_cost === null ? none : <span className="tabular">{fmtMoney(l.base_cost, 'IDR')}<span className="block text-[11px] text-ink-500">{l.base_source}</span></span> },
    { key: 'price', header: 'Unit Price', align: 'right', cell: (l) => l.unit_price === null ? none : <b className="tabular">{fmtPrice(l.unit_price, l.currency)}</b> },
    { key: 'by', header: 'Diperbarui', cell: (l) => l.updated_by_name ? <span className="text-[12px]">{l.updated_by_name}<span className="block text-ink-500">{fmtDateTime(l.updated_at)}</span></span> : '-' },
    { key: 'act', header: '', cell: (l) => <Button v="ghost" size="sm" icon={Pencil} onClick={() => setEd({ lot: l, base: l.base_cost, price: l.unit_price, cur: l.currency })}>Isi harga</Button> },
  ]
  return (
    <>
      <PageHeader title="Harga Stok" crumbs={[{ label: 'Purchasing' }, { label: 'Harga Stok' }]} subtitle="Harga dasar dan unit price per lot Inventory Stock. Hanya dapat dibuka Purchasing dan Maintenance Manager; Store dan divisi lain tidak melihat harga." />
      <PageBody>
        <Card pad={false}>
          <Toolbar><Tabs value={f} onChange={(v) => { setF(v); setPage(1) }} tabs={[{ value: 'stock', label: 'Ada stok fisik' }, { value: 'no_base', label: 'Belum ada harga dasar' }, { value: 'no_price', label: 'Belum ada unit price' }, { value: 'all', label: 'Semua lot' }]} /></Toolbar>
          <Toolbar><SearchInput value={text} onChange={setText} placeholder="PN, description, S/N, lot, sumber" /></Toolbar>
          <DataTable columns={cols} rows={data?.rows ?? []} loading={loading} error={error} retry={reload} empty={<EmptyState icon={Boxes} title="Tidak ada lot stok" />} />
          <Pagination page={page} pageSize={SIZE} count={data?.count ?? 0} onPage={setPage} />
        </Card>
      </PageBody>
      <Modal open={!!ed} onClose={() => setEd(null)} title="Harga stok"
        footer={<><Button v="secondary" onClick={() => setEd(null)}>Batal</Button><Button icon={Tags} busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        {ed && <div className="space-y-4">
          <p className="text-[13px] text-ink-600"><b className="font-mono">{ed.lot.pn}</b> · {fmtQty(ed.lot.qty)} {ed.lot.uom} · {ed.lot.source_doc_no}{ed.lot.sn && <> · S/N {ed.lot.sn}</>}</p>
          <Field label="Harga dasar per unit (IDR)" hint="Lot dari PO otomatis memakai harga PO × kurs termasuk biaya Exim. Isi manual untuk saldo awal atau koreksi; kosongkan untuk mengikuti PO lagi.">{(id) => <MoneyInput id={id} blankZero value={ed.base ?? 0} onChange={(v) => setEd({ ...ed, base: v || null })} />}</Field>
          {ed.lot.base_manual && ed.base === null && <Alert kind="info">Harga dasar manual akan dihapus dan kembali mengikuti PO asal (kosong bila lot tidak berasal dari PO).</Alert>}
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label="Unit price (harga jual)">{(id) => <MoneyInput id={id} decimals={4} blankZero value={ed.price ?? 0} onChange={(v) => setEd({ ...ed, price: v || null })} />}</Field>
            <Field label="Currency">{(id) => <select id={id} className="input" value={ed.cur} onChange={(e) => setEd({ ...ed, cur: e.target.value })}>{CURRENCIES.map((x) => <option key={x}>{x}</option>)}</select>}</Field>
          </div>
        </div>}
      </Modal>
    </>
  )
}
