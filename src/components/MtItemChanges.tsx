import { useState } from 'react'
import { CheckCircle2, Replace, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDateTime, fmtQty } from '@/lib/format'
import { mtEndsAtPo, purchaseNeed } from '@/lib/rules'
import type { MaterialTicket, MtItem, MtItemChange, PartNumber } from '@/lib/types'
import { Alert, Badge, Button, Card, Field } from '@/components/ui/primitives'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { PnPicker } from '@/components/shared'

/**
 * Pengajuan perubahan item MT oleh Purchasing (Purchasing tidak mengedit / menghapus item MT langsung):
 *   ganti PN → approval Engineering dan Maintenance Manager; qty pembelian melebihi kebutuhan MT (MOQ) → approval Maintenance Manager.
 * Setelah approval lengkap perubahan langsung diterapkan; MT tetap Approved dan nomornya tetap.
 */
export function MtItemChanges({ m, items, onChanged }: { m: MaterialTicket; items: MtItem[]; onChanged: () => void }) {
  const { role, session } = useAuth(); const toast = useToast(); const act = useAction()
  const { data, reload } = useAsync(() => must<MtItemChange[]>(sb().from('mt_item_changes').select('*').eq('mt_id', m.id).order('created_at', { ascending: false })), [m.id])
  const [req, setReq] = useState<{ item: string; pn: PartNumber | null; qty: string; reason: string } | null>(null)
  const [decide, setDecide] = useState<{ c: MtItemChange; d: 'Approved' | 'Rejected' } | null>(null)
  const isMM = role === 'maintenance_manager'; const isEng = role === 'engineering'
  const canReq = canDo(role, 'po.create') && !isMM && (m.stage === 'Approved' || (m.stage === 'Closed' && mtEndsAtPo(m) && items.some((i) => i.qty_ordered > 0))) && m.mt_kind !== 'RO' && !m.edit_open
  const pending = new Set((data ?? []).filter((c) => c.status === 'Pending').map((c) => c.mt_item_id))
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setReq(null); setDecide(null); reload(); onChanged() } catch (e) { toast('error', (e as Error).message) } })
  const mine = (c: MtItemChange) => c.status === 'Pending' && ((isEng && !!c.new_part_number_id && !c.eng_at) || (isMM && !c.mm_at))
  const it = items.find((i) => i.id === req?.item)
  // 0084: total kebutuhan pembelian item (termasuk yang sudah dipesan); qty pembelian diisi total untuk item ini
  const needNow = it ? (req?.pn ? it.qty_request : purchaseNeed({ ...it, qty_ordered: 0 })) : 0
  if (!canReq && !(data ?? []).length) return null
  const step = (who: string, at: string | null, by: string, need: boolean) => !need ? null : <span className={at ? 'text-emerald-700' : 'text-amber-700'}>{who}: {at ? `${by} · ${fmtDateTime(at)}` : 'menunggu'}</span>
  return (
    <Card title="Pengajuan perubahan item (Purchasing)" subtitle="Ganti PN: approval Engineering dan Maintenance Manager. Qty pembelian melebihi kebutuhan MT (MOQ): approval Maintenance Manager. Disetujui = langsung diterapkan pada MT."
      actions={canReq && <Button size="sm" v="secondary" icon={Replace} onClick={() => setReq({ item: items.find((i) => !pending.has(i.id))?.id ?? '', pn: null, qty: '', reason: '' })}>Ajukan perubahan item</Button>}>
      {!(data ?? []).length ? <p className="text-[13px] text-ink-500">Belum ada pengajuan.</p> : <ul className="divide-y divide-ink-100">{data!.map((c) => (
        <li key={c.id} className="flex flex-wrap items-start gap-3 py-2.5 text-[13px]">
          <div className="min-w-0 flex-1">
            <p className="font-medium">Item {c.line_no} · <span className="font-mono">{c.pn}</span>
              {c.new_pn && <> → <span className="font-mono">{c.new_pn}</span></>}{c.po_qty != null && <> · qty pembelian {fmtQty(c.po_qty)} (kebutuhan {fmtQty(c.need_qty ?? 0)})</>}</p>
            <p className="text-ink-600">{c.reason}</p>
            <p className="flex flex-wrap gap-x-3 text-[12px] text-ink-500"><span>{c.requested_by_name} · {fmtDateTime(c.created_at)}</span>{step('Engineering', c.eng_at, c.eng_by_name, !!c.new_part_number_id)}{step('MM', c.mm_at, c.mm_by_name, true)}</p>
            {c.decision_note && <p className="text-[12px] text-ink-500">Catatan: {c.decision_note}</p>}
          </div>
          <Badge>{c.status}</Badge>
          {mine(c) && <span className="flex gap-1.5"><Button size="sm" v="danger" icon={XCircle} onClick={() => setDecide({ c, d: 'Rejected' })}>Tolak</Button><Button size="sm" v="success" icon={CheckCircle2} onClick={() => setDecide({ c, d: 'Approved' })}>Setujui</Button></span>}
          {c.status === 'Pending' && c.requested_by === session?.user.id && <Button size="sm" v="ghost" busy={act.busy} onClick={() => void run(() => rpc('mt_item_change_cancel', { p_id: c.id }), 'Pengajuan dibatalkan.')}>Batalkan</Button>}
        </li>))}</ul>}

      <Modal open={!!req} onClose={() => setReq(null)} title="Ajukan perubahan item MT"
        footer={<><Button v="secondary" onClick={() => setReq(null)}>Batal</Button><Button busy={act.busy} disabled={!req?.item || !req.reason.trim() || (!req.pn && !req.qty)}
          onClick={() => req && void run(() => rpc('mt_item_change_request', { p_item: req.item, p: { new_part_number_id: req.pn?.id ?? null, po_qty: req.qty ? Number(req.qty) : null, reason: req.reason } }), 'Pengajuan dikirim untuk approval.')}>Ajukan</Button></>}>
        {req && <div className="space-y-3">
          <Field label="Item MT" required>{(fid) => <select id={fid} className="input" value={req.item} onChange={(e) => setReq({ ...req, item: e.target.value })}>
            {items.map((i) => <option key={i.id} value={i.id} disabled={pending.has(i.id)}>{`${i.line_no}. ${i.pn} — ${i.description}${pending.has(i.id) ? ' (sedang diajukan)' : ''}`}</option>)}</select>}</Field>
          <Field label="PN pengganti (opsional)" hint="Wajib terdaftar di Master Part Number. Hanya untuk item yang belum dikeluarkan / dipesan. Perlu approval Engineering dan Maintenance Manager.">{(fid) => <PnPicker id={fid} value={req.pn?.id ?? null} label={req.pn?.pn} onChange={(p) => setReq({ ...req, pn: p })} />}</Field>
          <Field label="Qty pembelian (opsional)" hint={!it ? undefined : it.qty_ordered > 0
            ? `Total qty yang dibeli untuk item ini (semua PO), bila melebihi kebutuhan pembelian MT (${fmtQty(needNow)} ${it.uom}; sudah dipesan ${fmtQty(it.qty_ordered)}), mis. MOQ vendor. Perlu approval Maintenance Manager.`
            : `Total qty yang dibeli untuk item ini (semua PO), bila melebihi kebutuhan pembelian MT (${fmtQty(needNow)} ${it.uom}), mis. MOQ vendor. Perlu approval Maintenance Manager.`}>{(fid) => <input id={fid} type="number" min={0} step="any" className="input" value={req.qty} onChange={(e) => setReq({ ...req, qty: e.target.value })} />}</Field>
          <Field label="Alasan" required hint="Mis. PN interchangeable per IPC, MOQ vendor 10 EA. Alasan MOQ tercetak di Comments PO.">{(fid) => <textarea id={fid} className="input min-h-16" value={req.reason} onChange={(e) => setReq({ ...req, reason: e.target.value })} />}</Field>
          {it && (it.qty_issued > 0 || it.qty_ordered > 0) && req.pn && <Alert kind="warn">Item ini sudah dikeluarkan / dipesan; PN tidak dapat diganti (batalkan PO terlebih dahulu).</Alert>}
        </div>}
      </Modal>
      <ConfirmDialog open={!!decide} title={decide?.d === 'Approved' ? 'Setujui perubahan item' : 'Tolak perubahan item'} tone={decide?.d === 'Approved' ? 'success' : 'danger'} busy={act.busy}
        note={{ label: decide?.d === 'Approved' ? 'Catatan (opsional)' : 'Alasan penolakan', required: decide?.d === 'Rejected' }} onClose={() => setDecide(null)}
        onConfirm={(note) => decide && void run(() => rpc('mt_item_change_decide', { p_id: decide.c.id, p_decision: decide.d, p_note: note }), decide.d === 'Approved' ? 'Persetujuan dicatat.' : 'Pengajuan ditolak.')}>
        {decide && <p>Item {decide.c.line_no} {decide.c.pn}{decide.c.new_pn ? ` → ${decide.c.new_pn}` : ''}{decide.c.po_qty != null ? `, qty pembelian ${fmtQty(decide.c.po_qty)}` : ''}. {decide.d === 'Approved' && decide.c.new_part_number_id && (isEng ? !decide.c.mm_at : !decide.c.eng_at) ? 'Perubahan diterapkan setelah approval lainnya lengkap.' : ''}</p>}
      </ConfirmDialog>
    </Card>
  )
}
