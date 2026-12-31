import { useState, type ReactNode } from 'react'
import { ListPlus, Pencil } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtDate, fmtMoney } from '@/lib/format'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { ComboInput } from '@/components/ui/ComboInput'

/** Isian tambahan (ADD. ISIAN FIELD) per dokumen: opsional, tidak tercetak pada form AT,
 *  dapat dilengkapi kapan saja setelah dokumen terbit, dan setiap perubahan tercatat di audit trail. */
export interface ExtraField {
  key: string; label: string; hint?: string; wide?: boolean
  /** combo = pilih dari options atau ketik bebas */
  type?: 'text' | 'date' | 'number' | 'money' | 'textarea' | 'select' | 'combo'
  options?: string[]
  required?: boolean
}
export function ExtraFieldsPanel({ title = 'Isian tambahan', subtitle = 'Opsional dan tidak tercetak pada form. Dapat dilengkapi kapan saja; perubahan tercatat di audit trail.', fields, values, canEdit, save, onSaved, currency = 'IDR', actions }: {
  title?: string; subtitle?: string; fields: ExtraField[]; values: object; canEdit: boolean; currency?: string; actions?: ReactNode
  save: (v: Record<string, string>) => { fn: string; args: Record<string, unknown> }; onSaved: () => void
}) {
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const val = (k: string) => { const x = (values as Record<string, unknown>)[k]; return x === null || x === undefined ? '' : String(x) }
  const init = () => Object.fromEntries(fields.map((f) => [f.key, val(f.key)]))
  const [v, setV] = useState<Record<string, string>>(init)
  const submit = () => act.run(async () => {
    setErr(null)
    const kosong = fields.find((f) => f.required && !v[f.key].trim())
    if (kosong) return setErr(`${kosong.label} wajib diisi.`)
    try { const c = save(v); await rpc(c.fn, c.args); toast('success', 'Isian tambahan disimpan.'); setOpen(false); onSaved() } catch (e) { setErr((e as Error).message) }
  })
  const show = (f: ExtraField) => {
    const x = val(f.key)
    if (!x) return '-'
    if (f.type === 'date') return fmtDate(x)
    if (f.type === 'money') return Number(x) ? fmtMoney(Number(x), currency) : '-'
    return <span className="whitespace-pre-line">{x}</span>
  }
  const input = (f: ExtraField, id: string) => {
    const set = (x: string) => setV({ ...v, [f.key]: x })
    switch (f.type) {
      case 'textarea': return <textarea id={id} className="input min-h-20" value={v[f.key]} onChange={(e) => set(e.target.value)} />
      case 'select': return <select id={id} className="input" value={v[f.key]} onChange={(e) => set(e.target.value)}><option value="">—</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
      case 'combo': return <ComboInput id={id} value={v[f.key]} onChange={set} options={f.options ?? []} label={`Pilih ${f.label}`} />
      case 'money': return <MoneyInput id={id} value={Number(v[f.key]) || 0} onChange={(n) => set(String(n))} />
      default: return <input id={id} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} min={f.type === 'number' ? 0 : undefined} step={f.type === 'number' ? 'any' : undefined}
        className="input" value={v[f.key]} onChange={(e) => set(e.target.value)} />
    }
  }
  if (!fields.length) return null
  return (
    <>
      <Card title={<span className="inline-flex items-center gap-2"><ListPlus size={15} />{title}</span>} subtitle={subtitle}
        actions={<>{actions}{canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => { setV(init()); setErr(null); setOpen(true) }}>Ubah</Button>}</>}>
        <KVGrid>{fields.map((f) => <KV key={f.key} k={f.label} v={show(f)} />)}</KVGrid>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={title} size="lg"
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} onClick={() => void submit()}>Simpan</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => <Field key={f.key} label={f.label} required={f.required} hint={f.hint} className={f.wide || f.type === 'textarea' ? 'sm:col-span-2' : undefined}>{(id) => input(f, id)}</Field>)}
          {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
        </div>
      </Modal>
    </>
  )
}
