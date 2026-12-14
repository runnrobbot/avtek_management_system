import { useState } from 'react'
import { Pencil, Plane, PlaneLanding, PlaneTakeoff } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney } from '@/lib/format'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Data Exim PO & RO (biaya dalam IDR). PO hanya Impor; RO Ekspor (kirim ke vendor) dan Impor (kembali dari vendor). Tidak dicetak, tampil di rekap. */
export interface EximData {
  exp_shipper?: string; exp_awb?: string; exp_ship_date?: string | null; exp_freight_cost?: number
  pib_cn?: string; imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  freight_cost?: number; duty_tax?: number
}
type Part = 'exp' | 'imp'
type Form = { shipper: string; awb: string; ship_date: string; pib_cn: string; freight: number; duty_tax: number; exim_note: string }

export function EximPanel({ doc, id, data, onSaved, readOnly = false }: { doc: 'po' | 'ro'; id: string; data: EximData; onSaved: () => void; /** PO: diedit lewat Edit PO */ readOnly?: boolean }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState<Part | null>(null); const [err, setErr] = useState<string | null>(null)
  const init = (p: Part): Form => p === 'exp'
    ? { shipper: data.exp_shipper ?? '', awb: data.exp_awb ?? '', ship_date: data.exp_ship_date ?? '', pib_cn: '', freight: Number(data.exp_freight_cost ?? 0), duty_tax: 0, exim_note: data.exim_note }
    : { shipper: data.imp_shipper, awb: data.imp_awb, ship_date: data.imp_ship_date ?? '', pib_cn: data.pib_cn ?? '', freight: Number(data.freight_cost ?? 0), duty_tax: Number(data.duty_tax ?? 0), exim_note: data.exim_note }
  const [f, setF] = useState<Form>(() => init('imp'))
  const ro = doc === 'ro'
  const canEdit = !readOnly && canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const expEmpty = !data.exp_shipper && !data.exp_awb && !data.exp_ship_date && !Number(data.exp_freight_cost)
  const impEmpty = !data.pib_cn && !data.imp_shipper && !data.imp_awb && !data.imp_ship_date && !Number(data.freight_cost) && !Number(data.duty_tax)
  const edit = (p: Part) => { setF(init(p)); setErr(null); setOpen(p) }
  const save = () => act.run(async () => {
    setErr(null)
    const p = open === 'exp'
      ? { exp_shipper: f.shipper, exp_awb: f.awb, exp_ship_date: f.ship_date, exp_freight_cost: f.freight, exim_note: f.exim_note }
      : { pib_cn: f.pib_cn, imp_shipper: f.shipper, imp_awb: f.awb, imp_ship_date: f.ship_date, freight_cost: f.freight, duty_tax: f.duty_tax, exim_note: f.exim_note }
    try {
      await rpc('exim_update', { p_doc: doc, p_id: id, p })
      toast('success', open === 'exp' ? 'Data Exim Ekspor disimpan.' : 'Data Exim Impor disimpan.'); setOpen(null); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  const text = (k: 'shipper' | 'awb' | 'ship_date' | 'pib_cn', label: string, type = 'text') => (
    <Field label={label}>{(fid) => <input id={fid} type={type} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
  )
  const idr = (n: number | undefined) => (Number(n) ? fmtMoney(Number(n), 'IDR') : '-')
  const btn = (p: Part, empty: boolean) => canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => edit(p)}>{empty ? (p === 'exp' ? 'Isi Ekspor' : 'Isi Impor') : (p === 'exp' ? 'Ubah Ekspor' : 'Ubah Impor')}</Button>
  return (
    <>
      <Card title={ro ? 'Exim Ekspor / Impor' : 'Exim Impor'} subtitle="Opsional · diisi Purchasing · biaya dalam IDR · tidak dicetak pada form, tampil di rekap PO/RO."
        actions={<div className="flex gap-2">{ro && btn('exp', expEmpty)}{btn('imp', impEmpty)}</div>}>
        <div className="space-y-4">
          {ro && <div><p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-700"><PlaneTakeoff size={14} />Ekspor (kirim ke vendor)</p>
            {expEmpty ? <p className="text-[13px] text-ink-500">Belum ada data Ekspor.</p> : <KVGrid>
              <KV k="Shipper" v={data.exp_shipper || '-'} /><KV k="Date of Shipment" v={data.exp_ship_date ? fmtDate(data.exp_ship_date) : '-'} />
              <KV k="AWB" v={data.exp_awb || '-'} mono /><KV k="Freight Cost" v={idr(data.exp_freight_cost)} />
            </KVGrid>}</div>}
          <div>{ro && <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-700"><PlaneLanding size={14} />Impor (kembali dari vendor)</p>}
            {impEmpty ? <p className="flex items-center gap-2 text-[13px] text-ink-500">{!ro && <Plane size={16} className="text-ink-400" />}Belum ada data Impor.</p> : <KVGrid>
              <KV k="PIB / CN" v={data.pib_cn || '-'} mono /><KV k="Shipper" v={data.imp_shipper || '-'} /><KV k="Date of Shipment" v={data.imp_ship_date ? fmtDate(data.imp_ship_date) : '-'} />
              <KV k="AWB" v={data.imp_awb || '-'} mono /><KV k="Freight Cost" v={idr(data.freight_cost)} /><KV k="Duty Tax" v={idr(data.duty_tax)} />
            </KVGrid>}</div>
          {data.exim_note && <KVGrid><KV k="Catatan Exim" v={<span className="whitespace-pre-line">{data.exim_note}</span>} /></KVGrid>}
        </div>
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} title={`${open === 'exp' ? 'Exim Ekspor' : 'Exim Impor'} ${doc.toUpperCase()}`}
        footer={<><Button v="secondary" onClick={() => setOpen(null)}>Batal</Button><Button busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-4">
          <p className="text-[13px] text-ink-500">Semua isian opsional, biaya dalam IDR, dan tidak tampil pada preview/PDF {doc === 'po' ? 'AT-069' : 'Repair Order'}. Perubahan tercatat di audit trail.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {open === 'imp' && text('pib_cn', 'PIB / CN')}
            {text('shipper', 'Shipper')}{text('ship_date', 'Date of Shipment', 'date')}{text('awb', 'AWB')}
            <Field label="Freight Cost (IDR)">{(fid) => <MoneyInput id={fid} value={f.freight} onChange={(n) => setF({ ...f, freight: n })} />}</Field>
            {open === 'imp' && <Field label="Duty Tax (IDR)" hint="Diisi manual oleh Exim.">{(fid) => <MoneyInput id={fid} value={f.duty_tax} onChange={(n) => setF({ ...f, duty_tax: n })} />}</Field>}
          </div>
          <Field label="Catatan Exim" hint="Mis. forwarder, status bea cukai.">{(fid) => <textarea id={fid} className="input min-h-20" value={f.exim_note} onChange={(e) => setF({ ...f, exim_note: e.target.value })} />}</Field>
          {err && <Alert kind="error">{err}</Alert>}
        </div>
      </Modal>
    </>
  )
}
