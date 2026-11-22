import { useState } from 'react'
import { Pencil, Printer } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtDate } from '@/lib/format'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Isian yang hanya tampil di cetakan (Attn, penanda tangan, tanggal referensi). Dapat dilengkapi setelah dokumen terbit;
 *  isi transaksi tetap terkunci dan setiap perubahan tercatat di audit trail. */
export interface PrintField { key: string; label: string; type?: 'text' | 'date'; hint?: string }
export function PrintFieldsPanel({ title = 'Isian cetak', subtitle, fields, values, canEdit, save, onSaved }: {
  title?: string; subtitle?: string; fields: PrintField[]; values: object; canEdit: boolean
  save: (v: Record<string, string>) => { fn: string; args: Record<string, unknown> }; onSaved: () => void
}) {
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const val = (k: string) => { const x = (values as Record<string, unknown>)[k]; return x === null || x === undefined ? '' : String(x) }
  const init = () => Object.fromEntries(fields.map((f) => [f.key, val(f.key)]))
  const [v, setV] = useState<Record<string, string>>(init)
  const submit = () => act.run(async () => {
    setErr(null)
    try { const c = save(v); await rpc(c.fn, c.args); toast('success', 'Isian cetak disimpan.'); setOpen(false); onSaved() } catch (e) { setErr((e as Error).message) }
  })
  const show = (f: PrintField) => { const x = val(f.key); return x ? (f.type === 'date' ? fmtDate(x) : x) : '-' }
  return (
    <>
      <Card title={<span className="inline-flex items-center gap-2"><Printer size={15} />{title}</span>} subtitle={subtitle}
        actions={canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => { setV(init()); setErr(null); setOpen(true) }}>Ubah</Button>}>
        <KVGrid>{fields.map((f) => <KV key={f.key} k={f.label} v={show(f)} />)}</KVGrid>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={title}
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} onClick={() => void submit()}>Simpan</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => <Field key={f.key} label={f.label} hint={f.hint}>{(id) => <input id={id} type={f.type === 'date' ? 'date' : 'text'} className="input" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}</Field>)}
          {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
        </div>
      </Modal>
    </>
  )
}
