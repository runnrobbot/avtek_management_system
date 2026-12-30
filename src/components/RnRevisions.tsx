import { useState } from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { shopLineLabel, type DocsReceived, type MissingItem, type RnRevision, type ShopLine } from '@/lib/types'
import { rpc } from '@/services/db'
import { Badge, Button, Card, Field } from './ui/primitives'
import { Modal, useToast } from './ui/overlay'

/** Nama isian RN pada daftar perubahan revisi (kunci = kolom yang dapat direvisi). */
const LABEL: Record<string, string> = {
  supplier: '(3) Supplier / Cust', shop_line: 'Jalur', your_ref: '(4) Your Ref', your_ref_date: '(5) Date (Your Ref)', our_ref: '(6) Our Ref', our_ref_date: 'Our Ref date',
  missing_items: '(9) Missing Item', docs_received: '(10) Document Received', nonconformity: '(11) Non-Conformity', suggestion: '(12) Suggestion', others_note: 'Others — catatan',
  description: 'Description', sn: 'S/N', conform: 'Conform', batch_lot: 'Batch/Lot', condition: 'Kondisi', shelf_life: 'Shelf life', expiry_date: 'Expiry', location: 'Location', location_rack: 'Location Rack',
}
const DOC: Record<keyof DocsReceived, string> = { po: 'PO/RO/WO', dn: 'Delivery Note', tag: 'Identification/Unserviceable Tag', other: 'Other' }
export function revisionText(field: string, v: unknown): string {
  if (field === 'shop_line') return shopLineLabel(v as ShopLine | null)
  if (v === null || v === undefined || v === '') return '-'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (field === 'missing_items') return (v as MissingItem[]).map((m) => `${m.pn} ${m.desc} (${m.qty})`).join('; ') || 'NIL'
  if (field === 'docs_received') return (Object.keys(DOC) as (keyof DocsReceived)[]).filter((k) => (v as DocsReceived)[k]).map((k) => DOC[k]).join(', ') || '-'
  return field.endsWith('_date') ? fmtDate(String(v)) : String(v)
}

/** Revisi RN (0137): pengajuan Store dengan isi sebelum dan sesudah; Maintenance Manager menyetujui atau menolak. */
export function RnRevisions({ rows, source, onChanged }: { rows: RnRevision[]; source: string; onChanged: () => void }) {
  const { role, session } = useAuth(); const toast = useToast(); const act = useAction()
  const [dec, setDec] = useState<{ r: RnRevision; d: 'Approved' | 'Rejected' } | null>(null); const [note, setNote] = useState('')
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setDec(null); onChanged() } catch (e) { toast('error', (e as Error).message) } })
  const label = (k: string): string | undefined => (k === 'quote_ref' ? (source === 'US' ? 'No. RQ' : 'No. SQ') : LABEL[k])
  if (!rows.length) return null
  const mm = canDo(role, 'mt.approve')
  return (
    <Card title="Revisi RN" subtitle="RN, lot stok, US Component, dan JO berubah setelah revisi disetujui Maintenance Manager." pad={false}>
      <ul className="divide-y divide-ink-100">{rows.map((r) => (
        <li key={r.id} className="space-y-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge tone={r.status === 'Pending' ? 'amber' : r.status === 'Approved' ? 'green' : r.status === 'Rejected' ? 'red' : 'neutral'}>{r.status === 'Pending' ? 'Menunggu approval MM' : r.status}</Badge>
            <span className="text-ink-600">{r.requested_by_name} · {fmtDateTime(r.requested_at)}</span>
            {r.status === 'Pending' && <span className="ml-auto flex gap-2">
              {mm && <><Button size="sm" v="danger" icon={XCircle} onClick={() => { setNote(''); setDec({ r, d: 'Rejected' }) }}>Tolak</Button><Button size="sm" v="success" icon={CheckCircle2} onClick={() => { setNote(''); setDec({ r, d: 'Approved' }) }}>Setujui</Button></>}
              {r.requested_by === session?.user.id && <Button size="sm" v="ghost" busy={act.busy} onClick={() => void run(() => rpc('rn_revision_cancel', { p_id: r.id }), 'Pengajuan revisi dibatalkan.')}>Batalkan</Button>}</span>}
          </div>
          <p className="text-[13px]"><span className="text-ink-500">Alasan:</span> {r.reason}</p>
          <ul className="space-y-1 text-[13px]">{r.changes.map((c, k) => (
            <li key={k} className="grid gap-x-3 rounded-lg bg-ink-50 px-3 py-1.5 sm:grid-cols-[minmax(0,220px)_1fr]">
              <span className="text-ink-600">{c.item && <span className="font-mono text-[12px]">{c.item} · </span>}{label(c.field) ?? c.field}</span>
              <span className="min-w-0 break-words"><span className="text-ink-500 line-through">{revisionText(c.field, c.from)}</span> → <b>{revisionText(c.field, c.to)}</b></span></li>))}</ul>
          {r.decided_by_name && <p className="text-xs text-ink-500">{r.decided_by_name} · {fmtDateTime(r.decided_at)}{r.decision_note && ` · ${r.decision_note}`}</p>}
        </li>))}</ul>
      <Modal open={!!dec} onClose={() => setDec(null)} title={dec?.d === 'Approved' ? 'Setujui revisi RN' : 'Tolak revisi RN'}
        footer={<><Button v="secondary" onClick={() => setDec(null)}>Batal</Button><Button v={dec?.d === 'Approved' ? 'success' : 'danger'} busy={act.busy} disabled={dec?.d === 'Rejected' && !note.trim()}
          onClick={() => dec && void run(() => rpc('rn_revision_decide', { p_id: dec.r.id, p_decision: dec.d, p_note: note }), dec.d === 'Approved' ? 'Revisi disetujui; RN diperbarui.' : 'Revisi ditolak; RN tidak berubah.')}>{dec?.d === 'Approved' ? 'Setujui' : 'Tolak'}</Button></>}>
        <Field label={dec?.d === 'Approved' ? 'Catatan (opsional)' : 'Alasan penolakan'} required={dec?.d === 'Rejected'}>{(id) => <textarea id={id} className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </Modal>
    </Card>
  )
}
