import { useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtQty } from '@/lib/format'
import type { QuotationStatus } from '@/lib/types'
import { Alert, Card } from '@/components/ui/primitives'
import { DataTable, type Column } from '@/components/ui/DataTable'

interface Row { id: string; part_number_id: string; pn: string; uom: string; qty: number; available: number; free: number; reserved: number; shortage: number }

/** Ketersediaan stok per PN pada SQ. Draft/Submitted: stok bebas saat ini (peringatan bila kurang, belum mengikat).
 *  Approved: stok dicadangkan otomatis sebatas stok bebas; kekurangannya perlu dibeli (PO). */
export function SqStockPanel({ qid, status, stamp }: { qid: string; status: QuotationStatus; stamp: string }) {
  const { data, error, loading, reload } = useAsync(async () => (await rpc<Omit<Row, 'id'>[]>('quotation_stock', { p_id: qid })).map((r) => ({ ...r, id: `${r.part_number_id}|${r.uom}` })), [qid, status, stamp])
  const approved = status === 'Approved'
  const short = (data ?? []).filter((r) => Number(r.shortage) > 0)
  const cols: Column<Row>[] = [
    { key: 'pn', header: 'Part Number', mobile: 'title', cell: (r) => <span className="font-mono">{r.pn}</span> },
    { key: 'qty', header: 'Qty SQ', align: 'right', cell: (r) => `${fmtQty(r.qty)} ${r.uom}` },
    { key: 'av', header: 'Stok Available', align: 'right', cell: (r) => fmtQty(r.available) },
    { key: 'free', header: 'Stok bebas', align: 'right', cell: (r) => fmtQty(r.free) },
    { key: 'res', header: 'Dicadangkan', align: 'right', cell: (r) => fmtQty(r.reserved) },
    { key: 'short', header: approved ? 'Kekurangan (perlu PO)' : 'Kekurangan', align: 'right', cell: (r) => Number(r.shortage) > 0 ? <b className="text-red-700">{fmtQty(r.shortage)}</b> : '-' },
  ]
  return (
    <Card title="Ketersediaan stok" subtitle={approved ? 'Stok dicadangkan untuk SQ ini saat customer approve, sebatas stok bebas.' : 'Belum mengikat stok: cadangan dibuat saat customer approve.'}>
      {short.length > 0 && <div className="mb-3"><Alert kind="warn" title={approved ? `${short.length} PN kurang: perlu pembelian (PO)` : `${short.length} PN: stok bebas tidak cukup saat ini`}>
        {approved ? 'Sisa kebutuhan dibeli lewat MT/PO dengan SQ ini sebagai referensi; barang yang datang otomatis dicadangkan untuk SQ ini.' : 'Stok bebas = stok Available dikurangi cadangan RQ/SQ lain dan qty yang sudah dijanjikan ke MT lain. Pertimbangkan lead time pembelian sebelum mengirim penawaran.'}
      </Alert></div>}
      <DataTable columns={cols} rows={data} loading={loading} error={error} retry={reload} empty="Tidak ada item dengan PN terdaftar." />
    </Card>
  )
}
