import { useState } from 'react'
import { FilePen } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Alert, Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Isian yang dapat dikoreksi. lines = teks multi-baris yang disimpan sebagai daftar baris (text[]); checks = centang dari `options`, disimpan sebagai { nama: true }. */
export interface CorrField { key: string; label: string; type?: 'text' | 'textarea' | 'date' | 'money' | 'number' | 'lines' | 'checks'; required?: boolean; options?: readonly string[] }
type Vals = Record<string, unknown>
export interface CorrItem { id: string; label: string; values: Vals }

const checked = (v: unknown): Record<string, boolean> => Object.fromEntries(Object.entries((v ?? {}) as Record<string, unknown>).filter(([, x]) => x).map(([k]) => [k, true]))
const toForm = (f: CorrField, v: unknown): unknown => (f.type === 'checks' ? checked(v) : f.type === 'lines' ? (Array.isArray(v) ? v.join('\n') : '') : f.type === 'money' || f.type === 'number' ? Number(v ?? 0) : (v ?? '') as string)
const fromForm = (f: CorrField, v: unknown): unknown => (f.type === 'checks' ? checked(v) : f.type === 'lines' ? String(v).split('\n').map((x) => x.trimEnd()).filter((x, i, a) => x !== '' || i < a.length - 1) : f.type === 'date' ? (v || null) : f.type === 'text' || f.type === 'textarea' || !f.type ? String(v ?? '').trim() : v)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Koreksi dokumen dengan alasan (Pak Donny, item 9): hanya pembuat dokumen (MM sebagai administrator). Qty & stok tidak dikoreksi di sini. */
export function CorrectionButton({ doc, id, ownerId, title, fields, values, itemFields = [], items = [], onSaved, note }: {
  doc: 'ro' | 'rn' | 'do' | 'pl' | 'jo'; id: string; ownerId: string | null | undefined; title: string
  fields: CorrField[]; values: Vals; itemFields?: CorrField[]; items?: CorrItem[]; onSaved: () => void; note?: string
}) {
  const { profile, role } = useAuth(); const toast = useToast(); const act = useAction()
  const [open, setOpen] = useState(false); const [err, setErr] = useState<string | null>(null)
  const [h, setH] = useState<Vals>({}); const [its, setIts] = useState<Record<string, Vals>>({}); const [reason, setReason] = useState('')
  if (!profile || !(profile.id === ownerId || role === 'maintenance_manager')) return null
  const start = () => {
    setH(Object.fromEntries(fields.map((f) => [f.key, toForm(f, values[f.key])])))
    setIts(Object.fromEntries(items.map((i) => [i.id, Object.fromEntries(itemFields.map((f) => [f.key, toForm(f, i.values[f.key])]))])))
    setReason(''); setErr(null); setOpen(true)
  }
  const save = () => act.run(async () => {
    setErr(null)
    if (!reason.trim()) return setErr('Alasan koreksi wajib diisi.')
    const miss = fields.find((f) => f.required && !String(h[f.key] ?? '').trim())
    if (miss) return setErr(`${miss.label} wajib diisi.`)
    const header: Vals = {}
    for (const f of fields) { const v = fromForm(f, h[f.key]); if (!same(v, f.type === 'checks' ? checked(values[f.key]) : f.type === 'lines' ? values[f.key] ?? [] : values[f.key] ?? (f.type === 'date' ? null : f.type === 'money' || f.type === 'number' ? 0 : ''))) header[f.key] = v }
    const itemRows = items.map((i) => {
      const ch: Vals = {}
      for (const f of itemFields) { const v = fromForm(f, its[i.id]?.[f.key]); if (!same(v, i.values[f.key] ?? (f.type === 'date' ? null : f.type === 'money' || f.type === 'number' ? 0 : ''))) ch[f.key] = v }
      return Object.keys(ch).length ? { id: i.id, ...ch } : null
    }).filter(Boolean)
    if (!Object.keys(header).length && !itemRows.length) return setErr('Belum ada isian yang diubah.')
    try {
      await rpc('doc_correct', { p_doc: doc, p_id: id, p: { header, items: itemRows }, p_reason: reason.trim() })
      toast('success', 'Koreksi disimpan dan tercatat di audit trail.'); setOpen(false); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  const input = (f: CorrField, v: unknown, set: (x: unknown) => void) => (fid: string) =>
    f.type === 'checks' ? <div id={fid} className="grid gap-2 sm:grid-cols-2">{(f.options ?? []).map((o) => { const cur = (v ?? {}) as Record<string, boolean>; return <label key={o} className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={!!cur[o]} onChange={(e) => set({ ...cur, [o]: e.target.checked })} />{o}</label> })}</div>
    : f.type === 'textarea' || f.type === 'lines' ? <textarea id={fid} className="input min-h-20" value={String(v ?? '')} onChange={(e) => set(e.target.value)} />
      : f.type === 'money' || f.type === 'number' ? <MoneyInput id={fid} value={Number(v ?? 0)} onChange={set} />
      : <input id={fid} type={f.type === 'date' ? 'date' : 'text'} className="input" value={String(v ?? '')} onChange={(e) => set(e.target.value)} />
  return (
    <>
      <Button v="ghost" icon={FilePen} onClick={start}>Koreksi</Button>
      <Modal open={open} onClose={() => setOpen(false)} size="lg" title={`Koreksi ${title}`}
        footer={<><Button v="secondary" onClick={() => setOpen(false)}>Batal</Button><Button busy={act.busy} disabled={!reason.trim()} onClick={() => void save()}>Simpan koreksi</Button></>}>
        <div className="space-y-4">
          <Alert kind="info">{note ?? 'Koreksi dilakukan oleh pembuat dokumen dengan alasan dan tercatat di audit trail (isi sebelum & sesudah). Qty dan stok tidak dikoreksi di sini — gunakan Material Return atau Koreksi Stok.'}</Alert>
          {fields.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{fields.map((f) => (
            <Field key={f.key} label={f.label} required={f.required} className={f.type === 'textarea' || f.type === 'lines' || f.type === 'checks' ? 'sm:col-span-2' : undefined}>{input(f, h[f.key], (x) => setH({ ...h, [f.key]: x }))}</Field>))}</div>}
          {itemFields.length > 0 && items.map((i) => (
            <div key={i.id} className="rounded-xl border border-ink-200 p-3">
              <p className="mb-2 text-[12.5px] font-semibold text-ink-700">{i.label}</p>
              <div className="grid gap-3 sm:grid-cols-3">{itemFields.map((f) => (
                <Field key={f.key} label={f.label}>{input(f, its[i.id]?.[f.key], (x) => setIts({ ...its, [i.id]: { ...its[i.id], [f.key]: x } }))}</Field>))}</div>
            </div>))}
          <Field label="Alasan koreksi" required>{(fid) => <textarea id={fid} className="input min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mis. salah ketik nomor invoice" />}</Field>
          {err && <Alert kind="error">{err}</Alert>}
        </div>
      </Modal>
    </>
  )
}
