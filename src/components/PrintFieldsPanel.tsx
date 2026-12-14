import { useState } from 'react'
import { Pencil, Printer } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtDate } from '@/lib/format'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Isian yang hanya tampil di cetakan (Attn, penanda tangan, tanggal referensi). Dapat dilengkapi setelah dokumen terbit;
 *  isi transaksi tetap terkunci dan setiap perubahan tercatat di audit trail. */
/** lines: teks per baris (disimpan sebagai array); checks: pilihan centang dari options (disimpan sebagai array); area: teks panjang. */
export interface PrintField { key: string; label: string; type?: 'text' | 'date' | 'lines' | 'checks' | 'area'; hint?: string; options?: readonly string[]; wide?: boolean }
export function PrintFieldsPanel({ title = 'Isian cetak', subtitle, fields, values, canEdit, save, onSaved }: {
  title?: string; subtitle?: string; fields: PrintField[]; values: object; canEdit: boolean
  save: (v: Record<string, unknown>) => { fn: string; args: Record<string, unknown> }; onSaved: () => void
}) {
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const val = (k: string) => { const x = (values as Record<string, unknown>)[k]; return x === null || x === undefined ? '' : Array.isArray(x) ? x.join('\n') : String(x) }
  const init = () => Object.fromEntries(fields.map((f) => [f.key, val(f.key)]))
  const [v, setV] = useState<Record<string, string>>(init)
  const submit = () => act.run(async () => {
    setErr(null)
    // lines/checks dikirim sebagai array
    const out: Record<string, unknown> = Object.fromEntries(fields.map((f) => [f.key, f.type === 'lines' || f.type === 'checks' ? v[f.key].split('\n').map((x) => x.trim()).filter(Boolean) : v[f.key]]))
    try { const c = save(out); await rpc(c.fn, c.args); toast('success', 'Isian cetak disimpan.'); setOpen(false); onSaved() } catch (e) { setErr((e as Error).message) }
  })
  const show = (f: PrintField) => { const x = val(f.key); return x ? (f.type === 'date' ? fmtDate(x) : f.type === 'checks' ? x.split('\n').join(' · ') : <span className="whitespace-pre-line">{x}</span>) : '-' }
  const toggle = (k: string, o: string, on: boolean) => { const cur = v[k].split('\n').filter(Boolean); setV({ ...v, [k]: (on ? [...cur, o] : cur.filter((x) => x !== o)).join('\n') }) }
  return (
    <>
      <Card title={<span className="inline-flex items-center gap-2"><Printer size={15} />{title}</span>} subtitle={subtitle}
        actions={canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => { setV(init()); setErr(null); setOpen(true) }}>Ubah</Button>}>
        <KVGrid>{fields.map((f) => <KV key={f.key} k={f.label} v={show(f)} />)}</KVGrid>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={title}
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} onClick={() => void submit()}>Simpan</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => <Field key={f.key} label={f.label} hint={f.hint} className={f.wide || f.type === 'checks' || f.type === 'area' ? 'sm:col-span-2' : undefined}>{(id) =>
            f.type === 'checks' ? <div id={id} className="space-y-1.5">{(f.options ?? []).map((o) => <label key={o} className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={v[f.key].split('\n').includes(o)} onChange={(e) => toggle(f.key, o, e.target.checked)} />{o}</label>)}</div>
            : f.type === 'lines' || f.type === 'area' ? <textarea id={id} className="input min-h-24" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
            : <input id={id} type={f.type === 'date' ? 'date' : 'text'} className="input" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}</Field>)}
          {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
        </div>
      </Modal>
    </>
  )
}
