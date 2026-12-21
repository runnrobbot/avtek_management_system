import { useState, type ReactNode } from 'react'
import { Pencil, PlaneLanding, PlaneTakeoff } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney } from '@/lib/format'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Data Exim PO & RO — form isian Dashboard Exim Pak Donny (0095): EXPORT + IMPORT di setiap PO dan RO, semua manual dalam IDR.
 *  Tidak dicetak; tampil di Dashboard Exim dan rekap. Freight, BM, PPN, PPH, Duty Tax, PH & Storage masuk Total biaya (IDR). */
export interface EximData {
  exp_shipper?: string; exp_ship_date?: string | null; exp_awb?: string; exp_freight_cost?: number
  imp_awb: string; imp_pib_no?: string; imp_pib_date?: string | null; pib_cn?: string; imp_ship_date: string | null; imp_shipper: string
  freight_cost?: number; imp_fob_pib?: number; imp_bm?: number; imp_ppn?: number; imp_pph?: number; duty_tax?: number; ph_storage_cost?: number
  exim_note: string
}
type Part = 'exp' | 'imp'
type Def = { k: keyof EximData; label: string; type: 'text' | 'date' | 'idr'; hint?: string }
/** Urutan kolom sesuai form Pak Donny. */
export const EXIM_EXPORT: Def[] = [
  { k: 'exp_shipper', label: 'Shipper', type: 'text' }, { k: 'exp_ship_date', label: 'Date Shipment', type: 'date' },
  { k: 'exp_awb', label: 'No. AWB', type: 'text' }, { k: 'exp_freight_cost', label: 'Freight Cost', type: 'idr' },
]
export const EXIM_IMPORT: Def[] = [
  { k: 'imp_awb', label: 'No AWB', type: 'text' }, { k: 'imp_pib_no', label: 'No PIB', type: 'text' }, { k: 'imp_pib_date', label: 'Tgl PIB', type: 'date' },
  { k: 'pib_cn', label: 'PIB / CN', type: 'text' }, { k: 'imp_ship_date', label: 'Ship Date', type: 'date' }, { k: 'imp_shipper', label: 'Shipper', type: 'text' },
  { k: 'freight_cost', label: 'Freight Cost', type: 'idr' }, { k: 'imp_fob_pib', label: 'Nilai FOB PIB', type: 'idr', hint: 'Catatan; tidak dijumlahkan ke biaya.' },
  { k: 'imp_bm', label: 'BM', type: 'idr' }, { k: 'imp_ppn', label: 'PPN', type: 'idr' }, { k: 'imp_pph', label: 'PPH', type: 'idr' },
  { k: 'duty_tax', label: 'Duty Tax', type: 'idr' }, { k: 'ph_storage_cost', label: 'Biaya PH & Storage', type: 'idr' },
]
const val = (d: EximData, k: keyof EximData) => d[k] ?? (EXIM_IMPORT.concat(EXIM_EXPORT).find((x) => x.k === k)?.type === 'idr' ? 0 : '')
const empty = (d: EximData, defs: Def[]) => defs.every((x) => (x.type === 'idr' ? !Number(d[x.k]) : !d[x.k]))
const show = (d: EximData, x: Def) => {
  const v = d[x.k]
  if (x.type === 'idr') return Number(v) ? fmtMoney(Number(v), 'IDR') : '-'
  if (x.type === 'date') return v ? fmtDate(String(v)) : '-'
  return v ? String(v) : '-'
}

/** Isian Export / Import (dipakai panel detail dan halaman Edit PO). */
export function EximFields({ part, value, onChange }: { part: Part; value: EximData; onChange: (v: EximData) => void }) {
  return <>{(part === 'exp' ? EXIM_EXPORT : EXIM_IMPORT).map((x) => <Field key={x.k} label={x.type === 'idr' ? `${x.label} (IDR)` : x.label} hint={x.hint}>{(fid) =>
    x.type === 'idr' ? <MoneyInput id={fid} value={Number(val(value, x.k)) || 0} onChange={(n) => onChange({ ...value, [x.k]: n })} />
      : <input id={fid} type={x.type === 'date' ? 'date' : 'text'} className="input" value={String(val(value, x.k) ?? '')} onChange={(e) => onChange({ ...value, [x.k]: e.target.value })} />}</Field>)}</>
}
/** Payload exim_update dari data form. */
export const eximPayload = (d: EximData, part?: Part) => Object.fromEntries([...(part !== 'imp' ? EXIM_EXPORT : []), ...(part !== 'exp' ? EXIM_IMPORT : [])]
  .map((x) => [x.k, x.type === 'idr' ? Number(d[x.k]) || 0 : (d[x.k] ?? '')]).concat([['exim_note', d.exim_note ?? '']]))

export function EximPanel({ doc, id, data, onSaved, readOnly = false }: { doc: 'po' | 'ro'; id: string; data: EximData; onSaved: () => void; /** PO: diedit lewat Edit PO */ readOnly?: boolean }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState<Part | null>(null); const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState<EximData>(data)
  const canEdit = !readOnly && canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const expEmpty = empty(data, EXIM_EXPORT); const impEmpty = empty(data, EXIM_IMPORT)
  const edit = (p: Part) => { setF({ ...data }); setErr(null); setOpen(p) }
  const save = () => act.run(async () => {
    setErr(null)
    try {
      await rpc('exim_update', { p_doc: doc, p_id: id, p: eximPayload(f, open ?? undefined) })
      toast('success', open === 'exp' ? 'Data Export disimpan.' : 'Data Import disimpan.'); setOpen(null); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  const btn = (p: Part, isEmpty: boolean) => canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => edit(p)}>{isEmpty ? (p === 'exp' ? 'Isi Export' : 'Isi Import') : (p === 'exp' ? 'Ubah Export' : 'Ubah Import')}</Button>
  const section = (p: Part, icon: ReactNode, title: string, defs: Def[], isEmpty: boolean) => (
    <div><p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-700">{icon}{title}</p>
      {isEmpty ? <p className="text-[13px] text-ink-500">{p === 'exp' ? 'Belum ada data Export.' : 'Belum ada data Import.'}</p>
        : <KVGrid>{defs.map((x) => <KV key={x.k} k={x.label} v={show(data, x)} mono={x.k === 'exp_awb' || x.k === 'imp_awb' || x.k === 'imp_pib_no' || x.k === 'pib_cn'} />)}</KVGrid>}</div>)
  return (
    <>
      <Card title="Exim (Export / Import)" subtitle={`Opsional · diisi Purchasing/Exim · semua biaya manual dalam IDR · tidak dicetak, tampil di Dashboard Exim.${readOnly ? ' Ubah lewat tombol Edit PO.' : ''}`}
        actions={<div className="flex gap-2">{btn('exp', expEmpty)}{btn('imp', impEmpty)}</div>}>
        <div className="space-y-4">
          {section('exp', <PlaneTakeoff size={14} />, 'EXPORT', EXIM_EXPORT, expEmpty)}
          {section('imp', <PlaneLanding size={14} />, 'IMPORT', EXIM_IMPORT, impEmpty)}
          {data.exim_note && <KVGrid><KV k="Catatan Exim" v={<span className="whitespace-pre-line">{data.exim_note}</span>} /></KVGrid>}
        </div>
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} size="lg" title={`${open === 'exp' ? 'Export' : 'Import'} — ${doc.toUpperCase()}`}
        footer={<><Button v="secondary" onClick={() => setOpen(null)}>Batal</Button><Button busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        {open && <div className="space-y-4">
          <p className="text-[13px] text-ink-500">Semua isian opsional dan diisi manual dalam IDR; tidak tampil pada cetakan {doc === 'po' ? 'AT-069' : 'Repair Order'}. Perubahan tercatat di audit trail.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"><EximFields part={open} value={f} onChange={setF} /></div>
          <Field label="Catatan Exim" hint="Mis. forwarder, status bea cukai.">{(fid) => <textarea id={fid} className="input min-h-20" value={f.exim_note ?? ''} onChange={(e) => setF({ ...f, exim_note: e.target.value })} />}</Field>
          {err && <Alert kind="error">{err}</Alert>}
        </div>}
      </Modal>
    </>
  )
}
