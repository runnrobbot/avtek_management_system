import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router'
import { Pencil, PlaneLanding, PlaneTakeoff, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { listAll } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney } from '@/lib/format'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Badge, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'

/** Data Exim per item PO/RO (0105): satu isian = satu pengiriman Export atau Import untuk item terpilih, boleh lintas PO/RO.
 *  Diisi di Dashboard Exim; semua biaya manual dalam IDR dan dibagi ke item sesuai nilai barang. Tidak dicetak. */
export type EximDir = 'export' | 'import'
export interface ShipmentData {
  shipper: string; awb: string; ship_date: string; freight_cost: number
  pib_no: string; pib_date: string; pib_cn: string; fob_pib: number; bm: number; ppn: number; pph: number; duty_tax: number; ph_storage_cost: number
  note: string
}
export const EMPTY_SHIPMENT: ShipmentData = { shipper: '', awb: '', ship_date: '', freight_cost: 0, pib_no: '', pib_date: '', pib_cn: '', fob_pib: 0, bm: 0, ppn: 0, pph: 0, duty_tax: 0, ph_storage_cost: 0, note: '' }
type Def = { k: keyof ShipmentData; label: string; type: 'text' | 'date' | 'idr'; hint?: string }
/** Isian dikelompokkan per bagian agar mudah diisi dari dokumennya (Firman 24 Des); urutan kolom rekap tetap sesuai form Pak Donny (0095). */
export const EXIM_SHIP: Record<EximDir, Def[]> = {
  export: [{ k: 'awb', label: 'No. AWB', type: 'text' }, { k: 'shipper', label: 'Shipper', type: 'text' }, { k: 'ship_date', label: 'Date Shipment', type: 'date' }],
  import: [{ k: 'awb', label: 'No AWB', type: 'text' }, { k: 'shipper', label: 'Shipper', type: 'text' }, { k: 'ship_date', label: 'Ship Date', type: 'date' }],
}
export const EXIM_PIB: Def[] = [
  { k: 'pib_no', label: 'No PIB', type: 'text' }, { k: 'pib_date', label: 'Tgl PIB', type: 'date' }, { k: 'pib_cn', label: 'PIB / CN', type: 'text' },
  { k: 'fob_pib', label: 'Nilai FOB PIB', type: 'idr', hint: 'Catatan; tidak dijumlahkan ke biaya.' },
]
export const EXIM_FREIGHT: Def[] = [{ k: 'freight_cost', label: 'Freight Cost', type: 'idr' }]
export const EXIM_TAX: Def[] = [{ k: 'bm', label: 'BM', type: 'idr' }, { k: 'ppn', label: 'PPN', type: 'idr' }, { k: 'pph', label: 'PPH', type: 'idr' }]
export const EXIM_OTHER: Def[] = [
  { k: 'duty_tax', label: 'Duty Tax', type: 'idr', hint: 'Jangan diisi dobel bila sudah dirinci di BM / PPN / PPH.' }, { k: 'ph_storage_cost', label: 'Biaya PH & Storage', type: 'idr' },
]
/** Jumlah biaya satu isian (Nilai FOB PIB tidak dihitung). */
export const shipmentTotal = (f: ShipmentData, d: EximDir) => Number(f.freight_cost) + (d === 'import' ? Number(f.bm) + Number(f.ppn) + Number(f.pph) + Number(f.duty_tax) + Number(f.ph_storage_cost) : 0)

export function EximFields({ defs, value, onChange, disabled }: { defs: Def[]; value: ShipmentData; onChange: (v: ShipmentData) => void; disabled?: boolean }) {
  return <>{defs.map((x) => <Field key={x.k} label={x.type === 'idr' ? `${x.label} (IDR)` : x.label} hint={x.hint}>{(fid) =>
    x.type === 'idr' ? <MoneyInput id={fid} blankZero value={Number(value[x.k]) || 0} onChange={(n) => onChange({ ...value, [x.k]: n })} disabled={disabled} />
      : <input id={fid} type={x.type === 'date' ? 'date' : 'text'} className="input" disabled={disabled} value={String(value[x.k] ?? '')} onChange={(e) => onChange({ ...value, [x.k]: e.target.value })} />}</Field>)}</>
}

/** Baris v_exim_items yang dipakai panel detail PO/RO. */
interface Row {
  id: string; line_no: number; pn: string
  exp_shipment_id: string | null; exp_shipper: string; exp_awb: string; exp_ship_date: string | null; exp_freight_cost: number
  imp_shipment_id: string | null; imp_shipper: string; imp_awb: string; imp_ship_date: string | null; imp_pib_no: string; imp_pib_date: string | null; pib_cn: string
  freight_cost: number; imp_bm: number; imp_ppn: number; imp_pph: number; duty_tax: number; ph_storage_cost: number; exim_note: string
}
interface Group { id: string; dir: EximDir; row: Row; lines: number[] }

/** Data Exim item PO/RO (hanya tampilan); diisi dan diubah di Dashboard Exim. */
export function EximPanel({ doc, id }: { doc: 'po' | 'ro'; id: string }) {
  const { role } = useAuth(); const nav = useNavigate()
  const canEdit = canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const q = useAsync(() => listAll<Row>({ table: 'v_exim_items', eq: { doc: doc.toUpperCase(), doc_id: id }, order: { col: 'line_no', asc: true } }), [doc, id], { live: ['exim_shipments', 'exim_shipment_items'] })
  const rows = useMemo(() => q.data ?? [], [q.data])
  const groups = useMemo(() => {
    const m = new Map<string, Group>()
    for (const r of rows) for (const [dir, sid] of [['export', r.exp_shipment_id], ['import', r.imp_shipment_id]] as const) {
      if (!sid) continue
      const g = m.get(sid) ?? { id: sid, dir, row: r, lines: [] }
      g.lines.push(r.line_no); m.set(sid, g)
    }
    return [...m.values()].sort((a, b) => (a.dir === b.dir ? a.lines[0] - b.lines[0] : a.dir === 'export' ? -1 : 1))
  }, [rows])
  const none = rows.filter((r) => !r.exp_shipment_id && !r.imp_shipment_id).map((r) => r.line_no)
  const idr = (n: number) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
  return (
    <Card title="Exim (Export / Import)" subtitle="Diisi per item di Dashboard Exim · semua biaya manual dalam IDR, dibagi ke item sesuai nilai barang · tidak dicetak."
      actions={canEdit && <Button size="sm" v="secondary" icon={Plus} onClick={() => nav(`/purchasing/exim/new?doc=${doc}&id=${id}`)}>Isi data Exim</Button>}>
      {q.loading && !q.data ? <p className="text-[13px] text-ink-500">Memuat…</p> : !groups.length ? <p className="text-[13px] text-ink-500">Belum ada data Exim untuk item dokumen ini.</p> : (
        <div className="space-y-4">
          {groups.map((g) => {
            const r = g.row; const exp = g.dir === 'export'
            return (
              <div key={g.id} className="rounded-lg border border-ink-100 p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge tone={exp ? 'blue' : 'green'}>{exp ? <PlaneTakeoff size={12} className="mr-1 inline" /> : <PlaneLanding size={12} className="mr-1 inline" />}{exp ? 'EXPORT' : 'IMPORT'}</Badge>
                  <span className="text-[13px] text-ink-600">Line {g.lines.join(', ')}</span>
                  {canEdit && <Link to={`/purchasing/exim/${g.id}`} className="ml-auto inline-flex items-center gap-1 text-[13px] text-brand-600 hover:underline"><Pencil size={13} />Ubah</Link>}
                </div>
                <KVGrid>
                  <KV k="Shipper" v={(exp ? r.exp_shipper : r.imp_shipper) || '-'} />
                  <KV k="No. AWB" v={(exp ? r.exp_awb : r.imp_awb) || '-'} mono />
                  <KV k={exp ? 'Date Shipment' : 'Ship Date'} v={(exp ? r.exp_ship_date : r.imp_ship_date) ? fmtDate(String(exp ? r.exp_ship_date : r.imp_ship_date)) : '-'} />
                  <KV k="Freight Cost" v={idr(exp ? r.exp_freight_cost : r.freight_cost)} />
                  {!exp && <>
                    <KV k="No PIB" v={r.imp_pib_no ? `${r.imp_pib_no}${r.imp_pib_date ? ` (${fmtDate(r.imp_pib_date)})` : ''}` : '-'} mono />
                    <KV k="PIB / CN" v={r.pib_cn || '-'} mono />
                    <KV k="BM + PPN + PPH" v={idr(Number(r.imp_bm) + Number(r.imp_ppn) + Number(r.imp_pph))} />
                    <KV k="Duty Tax" v={idr(r.duty_tax)} />
                    <KV k="Biaya PH & Storage" v={idr(r.ph_storage_cost)} />
                  </>}
                </KVGrid>
              </div>
            )
          })}
          <p className="text-[12px] text-ink-500">Biaya di atas adalah nilai satu isian (bisa mencakup item PO/RO lain); porsi dokumen ini ada di kartu Total biaya.{none.length ? ` Line tanpa data Exim: ${none.join(', ')}.` : ''}</p>
        </div>
      )}
    </Card>
  )
}
