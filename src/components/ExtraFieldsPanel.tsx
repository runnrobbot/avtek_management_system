import { useCallback, useState } from 'react'
import { ListPlus, Pencil } from 'lucide-react'
import { Link } from 'react-router'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtDate, fmtMoney } from '@/lib/format'
import { Alert, Button, Card, Field, KV, KVGrid } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { ComboInput } from '@/components/ui/ComboInput'
import { AsyncCombobox, type Option } from '@/components/ui/Combobox'
import { salesOn } from '@/lib/roles'

interface QRef { id: string; no: string; customer: string; subject: string; status: string }
/** Pilih RQ/SQ sebagai referensi tanpa membuka harga (RPC quotation_refs). */
export function QuotationRefPicker({ type, value, label, onChange, id }: { type: 'RQ' | 'SQ'; value: string | null; label?: string; onChange: (q: QRef | null) => void; id?: string }) {
  const [cache] = useState(() => new Map<string, QRef>())
  const search = useCallback(async (q: string): Promise<Option[]> => {
    const rows = await rpc<QRef[]>('quotation_refs', { p_type: type, p_search: q.trim(), p_approved: true })
    rows.forEach((r) => cache.set(r.id, r))
    return rows.map((r) => ({ value: r.id, label: r.no, sub: [r.customer, type === 'SQ' ? r.subject : '', r.status].filter(Boolean).join(' · ') }))
  }, [type, cache])
  return <AsyncCombobox id={id} value={value} label={label} search={search} onChange={(o) => onChange(o ? cache.get(o.value) ?? null : null)} placeholder={`Cari ${type} yang Approved…`} emptyHint={`Tidak ada ${type} Approved yang cocok.`} />
}
/** Nomor RQ/SQ untuk ditampilkan (tanpa harga). */
export async function quotationNo(type: 'RQ' | 'SQ', qid: string | null): Promise<string | null> {
  if (!qid) return null
  const r = await rpc<QRef[]>('quotation_refs', { p_type: type, p_search: '', p_ids: [qid] }).catch(() => [])
  return r[0]?.no ?? null
}

/** Isian tambahan (ADD. ISIAN FIELD) per dokumen: opsional, tidak tercetak pada form AT,
 *  dapat dilengkapi kapan saja setelah dokumen terbit, dan setiap perubahan tercatat di audit trail. */
export interface ExtraField {
  key: string; label: string; hint?: string; wide?: boolean
  /** combo = pilih dari options atau ketik bebas */
  type?: 'text' | 'date' | 'number' | 'money' | 'textarea' | 'select' | 'combo' | 'quotation'
  options?: string[]
  /** untuk type quotation: jenis RQ/SQ dan label (nomor) yang sedang tertaut */
  qtype?: 'RQ' | 'SQ'; qlabel?: string | null
}
export function ExtraFieldsPanel({ title = 'Isian tambahan', fields: all, values, canEdit, save, onSaved, currency = 'IDR', linkQuotation = false }: {
  title?: string; fields: ExtraField[]; values: object; canEdit: boolean; currency?: string; linkQuotation?: boolean
  save: (v: Record<string, string>) => { fn: string; args: Record<string, unknown> }; onSaved: () => void
}) {
  // Modul Sales OFF: isian SQ/RQ disembunyikan (kunci yang tidak dikirim tetap dipertahankan server, tautan lama tidak hilang)
  const fields = salesOn() ? all : all.filter((f) => f.type !== 'quotation')
  const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const val = (k: string) => { const x = (values as Record<string, unknown>)[k]; return x === null || x === undefined ? '' : String(x) }
  const init = () => Object.fromEntries(fields.map((f) => [f.key, val(f.key)]))
  const [v, setV] = useState<Record<string, string>>(init)
  const [qlabels, setQlabels] = useState<Record<string, string | undefined>>({})
  const submit = () => act.run(async () => {
    setErr(null)
    try { const c = save(v); await rpc(c.fn, c.args); toast('success', 'Isian tambahan disimpan.'); setOpen(false); onSaved() } catch (e) { setErr((e as Error).message) }
  })
  const show = (f: ExtraField) => {
    const x = val(f.key)
    if (!x) return '-'
    if (f.type === 'date') return fmtDate(x)
    if (f.type === 'money') return Number(x) ? fmtMoney(Number(x), currency) : '-'
    if (f.type === 'quotation') return f.qlabel ? (linkQuotation ? <Link className="font-mono text-brand-600 hover:underline" to={`/sales/q/${x}`}>{f.qlabel}</Link> : <span className="font-mono">{f.qlabel}</span>) : 'Terhubung'
    return <span className="whitespace-pre-line">{x}</span>
  }
  const input = (f: ExtraField, id: string) => {
    const set = (x: string) => setV({ ...v, [f.key]: x })
    switch (f.type) {
      case 'textarea': return <textarea id={id} className="input min-h-20" value={v[f.key]} onChange={(e) => set(e.target.value)} />
      case 'select': return <select id={id} className="input" value={v[f.key]} onChange={(e) => set(e.target.value)}><option value="">—</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
      case 'combo': return <ComboInput id={id} value={v[f.key]} onChange={set} options={f.options ?? []} label={`Pilih ${f.label}`} />
      case 'money': return <MoneyInput id={id} value={Number(v[f.key]) || 0} onChange={(n) => set(String(n))} />
      case 'quotation': return <QuotationRefPicker id={id} type={f.qtype ?? 'SQ'} value={v[f.key] || null} label={qlabels[f.key] ?? f.qlabel ?? undefined}
        onChange={(q) => { set(q?.id ?? ''); setQlabels({ ...qlabels, [f.key]: q?.no }) }} />
      default: return <input id={id} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} min={f.type === 'number' ? 0 : undefined} step={f.type === 'number' ? 'any' : undefined}
        className="input" value={v[f.key]} onChange={(e) => set(e.target.value)} />
    }
  }
  if (!fields.length) return null
  return (
    <>
      <Card title={<span className="inline-flex items-center gap-2"><ListPlus size={15} />{title}</span>} subtitle="Opsional dan tidak tercetak pada form. Dapat dilengkapi kapan saja; perubahan tercatat di audit trail."
        actions={canEdit && <Button size="sm" v="secondary" icon={Pencil} onClick={() => { setV(init()); setQlabels({}); setErr(null); setOpen(true) }}>Ubah</Button>}>
        <KVGrid>{fields.map((f) => <KV key={f.key} k={f.label} v={show(f)} />)}</KVGrid>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={title} size="lg"
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} onClick={() => void submit()}>Simpan</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => <Field key={f.key} label={f.label} hint={f.hint} className={f.wide || f.type === 'textarea' ? 'sm:col-span-2' : undefined}>{(id) => input(f, id)}</Field>)}
          {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
        </div>
      </Modal>
    </>
  )
}
