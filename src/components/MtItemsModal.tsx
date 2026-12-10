import { useState } from 'react'
import { Link } from 'react-router'
import { CheckCircle2, XCircle } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtQty } from '@/lib/format'
import { mtRequirementText, type MaterialTicket, type MtItem } from '@/lib/types'
import { Badge, Button, ErrorState, Field, KV, KVGrid, Skeleton } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Tabel ringkas item MT untuk diperiksa sebelum approve (pop-up Maintenance Manager). */
export function MtItemsTable({ items }: { items: MtItem[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-ink-200">
      <table className="w-full text-[12.5px]">
        <thead className="bg-ink-50 text-left text-[11px] uppercase text-ink-500"><tr>
          <th className="px-2 py-1.5">No.</th><th className="px-2 py-1.5">Part Number</th><th className="px-2 py-1.5">Description</th><th className="px-2 py-1.5">Alt. P/N</th><th className="px-2 py-1.5">S/N</th>
          <th className="px-2 py-1.5 text-right">Qty request</th><th className="px-2 py-1.5 text-right">Stok tersedia</th><th className="px-2 py-1.5 text-right">Perlu dibeli</th><th className="px-2 py-1.5">Remarks</th>
        </tr></thead>
        <tbody className="divide-y divide-ink-100">{items.map((i) => {
          const buy = Math.max(0, i.qty_request - (i.qty_available ?? 0))
          return (
            <tr key={i.id}>
              <td className="px-2 py-1.5">{i.line_no}</td>
              <td className="px-2 py-1.5 font-mono">{i.pn}{i.pn_status === 'Pending' && <Badge tone="amber">PENDING</Badge>}</td>
              <td className="px-2 py-1.5">{i.description}</td><td className="px-2 py-1.5 font-mono">{i.alt_pn || '-'}</td><td className="px-2 py-1.5 font-mono">{i.sn || '-'}</td>
              <td className="px-2 py-1.5 text-right">{fmtQty(i.qty_request)} {i.uom}</td>
              <td className="px-2 py-1.5 text-right">{i.qty_available === null ? '-' : fmtQty(i.qty_available)}</td>
              <td className={`px-2 py-1.5 text-right ${buy > 0 ? 'font-semibold text-amber-700' : ''}`}>{fmtQty(buy)}</td>
              <td className="px-2 py-1.5">{i.remarks || '-'}</td>
            </tr>)
        })}</tbody>
      </table>
    </div>
  )
}

/** Pop-up detail item MT dari daftar MT: Maintenance Manager dapat memeriksa rincian barang lalu langsung Approve / Tolak. */
export function MtItemsModal({ mtId, onClose, onDecided }: { mtId: string | null; onClose: () => void; onDecided?: () => void }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const [note, setNote] = useState('')
  const { data, error, loading, reload } = useAsync(async () => {
    if (!mtId) return null
    const [m, items] = await Promise.all([
      must<MaterialTicket & { job_orders: { jo_no: string } | null }>(sb().from('material_tickets').select('*, job_orders(jo_no)').eq('id', mtId).single()),
      must<MtItem[]>(sb().from('mt_items').select('*').eq('mt_id', mtId).order('line_no')),
    ])
    return { m, items }
  }, [mtId], { live: false })
  const canDecide = !!data && canDo(role, 'mt.approve') && (data.m.stage === 'Pending Approval' || (data.m.mt_kind === 'RO' && data.m.stage === 'Submitted' && data.items.every((i) => i.pn_status === 'OK')))
  const decide = (d: 'Approved' | 'Rejected') => act.run(async () => {
    if (d === 'Rejected' && !note.trim()) return toast('error', 'Isi alasan penolakan.')
    try { await rpc('mt_decide', { p_id: mtId, p_decision: d, p_note: note.trim() }); toast('success', d === 'Approved' ? 'MT disetujui.' : 'MT ditolak.'); setNote(''); onDecided?.(); onClose() }
    catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <Modal open={!!mtId} onClose={onClose} size="lg" title={data ? `Material Ticket ${data.m.no}` : 'Material Ticket'}
      footer={<>
        {data && <Link to={`/mt/${data.m.id}`} className="mr-auto text-[13px] font-medium text-brand-600 hover:underline">Buka halaman MT</Link>}
        <Button v="secondary" onClick={onClose}>Tutup</Button>
        {canDecide && <><Button v="danger" icon={XCircle} busy={act.busy} onClick={() => void decide('Rejected')}>Tolak</Button><Button v="success" icon={CheckCircle2} busy={act.busy} onClick={() => void decide('Approved')}>Approve</Button></>}
      </>}>
      {error ? <ErrorState error={error} retry={reload} /> : loading || !data ? <Skeleton rows={4} /> : <div className="space-y-3">
        <KVGrid>
          <KV k="Tanggal" v={fmtDate(data.m.mt_date)} /><KV k="Requirement" v={mtRequirementText(data.m) || '-'} /><KV k="JO" v={data.m.job_orders?.jo_no ?? '-'} />
          <KV k="Customer" v={data.m.header_customer || '-'} /><KV k="Description" v={data.m.header_description || '-'} /><KV k="Requested by" v={data.m.requested_by_name} />
          <KV k="Stage" v={<Badge>{data.m.stage}</Badge>} />
        </KVGrid>
        <MtItemsTable items={data.items} />
        {canDecide && <Field label="Catatan / alasan penolakan" hint="Wajib diisi bila menolak.">{(fid) => <textarea id={fid} className="input min-h-16" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>}
      </div>}
    </Modal>
  )
}
