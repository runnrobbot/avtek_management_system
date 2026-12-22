import { useState } from 'react'
import { Calculator, Pencil, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtMoney } from '@/lib/format'
import type { DocCost, OtherCost } from '@/lib/types'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Alert, Button, Card, Field, Spinner } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Total biaya PO/RO dalam IDR (Pak Donny, item 16): nilai barang × kurs + biaya Exim + biaya lain-lain. Diisi Purchasing/Exim. */
export function CostPanel({ doc, id, currency, rate, otherCosts, stamp, canEdit: canEditDoc = true }: {
  doc: 'po' | 'ro'; id: string; currency: string; rate: number | null; otherCosts: OtherCost[]; canEdit?: boolean
  /** Data dokumen terakhir: perubahan (mis. Exim) memuat ulang rincian. */ stamp?: unknown
}) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const cost = useAsync(() => rpc<DocCost>('po_ro_cost', { p_doc: doc, p_id: id }), [doc, id, JSON.stringify(stamp ?? null)])
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [fx, setFx] = useState(0); const [oc, setOc] = useState<OtherCost[]>([])
  const canEdit = canEditDoc && canDo(role, doc === 'po' ? 'po.create' : 'ro.create')
  const edit = () => { setFx(Number(rate) || 0); setOc(otherCosts.length ? otherCosts.map((o) => ({ ...o })) : [{ label: '', amount: 0 }]); setErr(null); setOpen(true) }
  const save = () => act.run(async () => {
    setErr(null)
    if (currency !== 'IDR' && fx < 0) return setErr('Kurs tidak valid.')
    try {
      await rpc('po_ro_set_costs', { p_doc: doc, p_id: id, p: { cost_fx_rate: currency === 'IDR' || !fx ? null : fx, other_costs: oc } })
      toast('success', 'Biaya disimpan.'); setOpen(false); cost.reload()
    } catch (e) { setErr((e as Error).message) }
  })
  const c = cost.data
  const idr = (n: number | null | undefined) => fmtMoney(Number(n ?? 0), 'IDR')
  const row = (k: string, v: string, strong = false) => <div className={strong ? 'flex justify-between border-t border-ink-200 pt-1 font-bold' : 'flex justify-between'}><dt>{k}</dt><dd className="tabular">{v}</dd></div>
  return (
    <>
      <Card title="Total biaya (IDR)" subtitle="Semua biaya PO/RO dalam Rupiah: nilai barang × kurs + Freight + Duty Tax + PH & Storage + biaya lain-lain. Tidak dicetak."
        actions={canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={edit}>Kurs & biaya lain</Button>}>
        {cost.loading && !c ? <Spinner /> : cost.error ? <Alert kind="error">{cost.error.message}</Alert> : c && (
          <dl className="max-w-md space-y-1 text-[13px]">
            {row(doc === 'po' ? `Grand Total PO (${c.currency})` : `Nilai barang (Total ${c.currency})`, fmtMoney(c.total, c.currency))}
            {c.currency !== 'IDR' && row('Kurs', c.rate ? `Rp ${Number(c.rate).toLocaleString('id-ID')}${c.rate_source === 'print' ? ' (kurs dokumen)' : ''}` : 'belum diisi')}
            {row(doc === 'po' ? 'Grand Total PO (IDR)' : 'Nilai barang (IDR)',c.goods_idr == null ? '-' : idr(c.goods_idr))}
            {row('Freight Cost Export', idr(c.exp_freight))}
            {row('Freight Cost Import', idr(c.freight))}
            {row('BM + PPN + PPH', idr(c.import_tax ?? 0))}
            {row('Duty Tax', idr(c.duty))}
            {row('Biaya PH & Storage', idr(c.ph_storage))}
            {c.other_costs.map((o, i) => <div key={i}>{row(o.label, idr(o.amount))}</div>)}
            {row('Total biaya', c.total_idr == null ? '-' : idr(c.total_idr), true)}
            {c.total_idr == null && <p className="pt-1 text-[12px] text-amber-700">Isi kurs {c.currency} → IDR agar total dapat dihitung.</p>}
          </dl>)}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={`Kurs & biaya lain-lain ${doc.toUpperCase()}`}
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button icon={Calculator} busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
        <div className="space-y-4">
          <p className="text-[13px] text-ink-500">Biaya Exim (Freight, BM, PPN, PPH, Duty Tax, PH & Storage) diisi per item di Dashboard Exim; biaya satu isian dibagi ke item sesuai nilai barang. Di sini kurs dan biaya lain (mis. handling, asuransi, biaya bank) dalam IDR.</p>
          {currency !== 'IDR' && <Field label={`Kurs (Rp per 1 ${currency})`} hint="Kosong = memakai kurs dokumen (Mata uang cetak) bila ada.">{(fid) => <MoneyInput id={fid} value={fx} onChange={setFx} />}</Field>}
          <div className="space-y-2">{oc.map((o, i) => (
            <div key={i} className="grid grid-cols-[1fr_10rem_auto] items-end gap-2">
              <Field label={i === 0 ? 'Biaya lain-lain' : ''}>{(fid) => <input id={fid} className="input" value={o.label} placeholder="Nama biaya" onChange={(e) => setOc(oc.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />}</Field>
              <Field label={i === 0 ? 'IDR' : ''}>{(fid) => <MoneyInput id={fid} value={o.amount} onChange={(n) => setOc(oc.map((x, k) => (k === i ? { ...x, amount: n } : x)))} />}</Field>
              <Button v="ghost" size="sm" icon={Trash2} aria-label="Hapus" onClick={() => setOc(oc.filter((_, k) => k !== i))} />
            </div>))}</div>
          <Button size="sm" v="secondary" icon={Plus} onClick={() => setOc([...oc, { label: '', amount: 0 }])}>Tambah biaya</Button>
          {err && <Alert kind="error">{err}</Alert>}
        </div>
      </Modal>
    </>
  )
}
