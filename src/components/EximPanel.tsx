import { useState } from 'react'
import { Pencil, Plane } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtMoney } from '@/lib/format'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Data Export/Import PO & RO. Diisi Purchasing (opsional), tidak dicetak pada form, muncul di rekap PO/RO. */
export interface EximData {
  exp_shipper?: string; exp_awb?: string; exp_ship_date?: string | null
  imp_shipper: string; imp_awb: string; imp_ship_date: string | null; exim_note: string
  freight_cost?: number; duty_tax?: number; exim_currency?: string
}
type Form = Record<'exp_shipper' | 'exp_awb' | 'exp_ship_date' | 'imp_shipper' | 'imp_awb' | 'imp_ship_date' | 'exim_note' | 'exim_currency', string> & { freight_cost: number; duty_tax: number }

export function EximPanel({ doc, id, data, onSaved }: { doc: 'po' | 'ro'; id: string; data: EximData; onSaved: () => void }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const init = (): Form => ({ exp_shipper: data.exp_shipper ?? '', exp_awb: data.exp_awb ?? '', exp_ship_date: data.exp_ship_date ?? '',
    imp_shipper: data.imp_shipper, imp_awb: data.imp_awb, imp_ship_date: data.imp_ship_date ?? '', exim_note: data.exim_note,
    freight_cost: Number(data.freight_cost ?? 0), duty_tax: Number(data.duty_tax ?? 0), exim_currency: data.exim_currency || 'IDR' })
  const [f, setF] = useState<Form>(init)
  const ro = doc === 'ro'
  const canEdit = canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const empty = !data.imp_shipper && !data.imp_awb && !data.imp_ship_date && !data.exim_note && !data.exp_shipper && !data.exp_awb && !data.exp_ship_date && !Number(data.freight_cost) && !Number(data.duty_tax)
  const save = () => act.run(async () => {
    setErr(null)
    try {
      await rpc('exim_update', { p_doc: doc, p_id: id, p: ro ? f : { imp_shipper: f.imp_shipper, imp_awb: f.imp_awb, imp_ship_date: f.imp_ship_date, exim_note: f.exim_note, freight_cost: f.freight_cost, duty_tax: f.duty_tax, exim_currency: f.exim_currency } })
      toast('success', 'Data Exim disimpan.'); setOpen(false); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  const input = (k: Exclude<keyof Form, 'freight_cost' | 'duty_tax'>, label: string, type = 'text') => (
    <Field label={label}>{(fid) => <input id={fid} type={type} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
  )
  const cur = data.exim_currency || 'IDR'
  return (
    <>
      <Card title="Export / Import (Exim)" subtitle="Opsional · diisi Purchasing · tidak dicetak pada form, tampil di rekap PO/RO."
        actions={canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => { setF(init()); setErr(null); setOpen(true) }}>{empty ? 'Isi data Exim' : 'Ubah'}</Button>}>
        {empty ? <p className="flex items-center gap-2 text-[13px] text-ink-500"><Plane size={16} className="text-ink-400" />Belum ada data Exim.</p> : (
          <KVGrid>
            {ro && <><KV k="Shipper (Export)" v={data.exp_shipper || '-'} /><KV k="AWB (Export)" v={data.exp_awb || '-'} mono /><KV k="Date Shipment (Export)" v={data.exp_ship_date ? fmtDate(data.exp_ship_date) : '-'} /></>}
            <KV k={ro ? 'Shipper (Import)' : 'Shipper'} v={data.imp_shipper || '-'} /><KV k="AWB (Import)" v={data.imp_awb || '-'} mono /><KV k={ro ? 'Date Shipment (Import)' : 'Date Shipment'} v={data.imp_ship_date ? fmtDate(data.imp_ship_date) : '-'} />
            <KV k="Freight Cost" v={Number(data.freight_cost) ? fmtMoney(Number(data.freight_cost), cur) : '-'} /><KV k="Duty Tax" v={Number(data.duty_tax) ? fmtMoney(Number(data.duty_tax), cur) : '-'} />
            {data.exim_note && <KV k="Catatan Exim" v={<span className="whitespace-pre-line">{data.exim_note}</span>} />}
          </KVGrid>)}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={`Data Exim ${doc.toUpperCase()}`}
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-4">
          <p className="text-[13px] text-ink-500">Semua isian opsional dan tidak tampil pada preview/PDF {doc === 'po' ? 'AT-069' : 'Repair Order'}. Perubahan tercatat di audit trail.</p>
          {ro && <div><p className="mb-2 text-xs font-semibold text-ink-700">Export (kirim ke vendor)</p>
            <div className="grid gap-3 sm:grid-cols-3">{input('exp_shipper', 'Shipper')}{input('exp_awb', 'AWB')}{input('exp_ship_date', 'Date Shipment', 'date')}</div></div>}
          <div>{ro && <p className="mb-2 text-xs font-semibold text-ink-700">Import (kembali dari vendor)</p>}
            <div className="grid gap-3 sm:grid-cols-3">{input('imp_shipper', 'Shipper')}{input('imp_awb', 'AWB')}{input('imp_ship_date', 'Date Shipment', 'date')}</div></div>
          <div><p className="mb-2 text-xs font-semibold text-ink-700">Biaya pengiriman & bea</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Mata uang biaya">{(fid) => <select id={fid} className="input" value={f.exim_currency} onChange={(e) => setF({ ...f, exim_currency: e.target.value })}>{['IDR', 'USD', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</select>}</Field>
              <Field label="Freight Cost">{(fid) => <MoneyInput id={fid} value={f.freight_cost} onChange={(n) => setF({ ...f, freight_cost: n })} />}</Field>
              <Field label="Duty Tax">{(fid) => <MoneyInput id={fid} value={f.duty_tax} onChange={(n) => setF({ ...f, duty_tax: n })} />}</Field>
            </div></div>
          <Field label="Catatan Exim" hint="Mis. nomor PIB/PEB, forwarder, status bea cukai.">{(fid) => <textarea id={fid} className="input min-h-24" value={f.exim_note} onChange={(e) => setF({ ...f, exim_note: e.target.value })} />}</Field>
          {err && <Alert kind="error">{err}</Alert>}
        </div>
      </Modal>
    </>
  )
}
