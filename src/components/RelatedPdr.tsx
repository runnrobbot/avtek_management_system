import { Link, useNavigate } from 'react-router'
import { FileWarning, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'
import { canDo, canRead } from '@/lib/roles'
import { fmtDate } from '@/lib/format'
import type { Pdr } from '@/lib/types'
import { Alert, Button, Card, StatusBadge } from '@/components/ui/primitives'

/** Daftar PDR (AT-059R1) yang terkait dengan US Component atau Job Order, plus tombol membuat PDR baru yang terisi otomatis. */
export function RelatedPdr({ by, id }: { by: 'us' | 'jo'; id: string }) {
  const { role, pages } = useAuth(); const nav = useNavigate()
  const show = canRead(role, 'pdr', pages)
  const { data } = useAsync(async () => show
    ? must<Pdr[]>(sb().from('pdrs').select('*').eq(by === 'us' ? 'us_component_id' : 'jo_id', id).order('created_at', { ascending: false }))
    : [], [by, id, show])
  if (!show) return null
  const open = (data ?? []).filter((p) => p.status === 'Open')
  return (
    <Card title={<span className="inline-flex items-center gap-2"><FileWarning size={15} />Product Discrepancy Report (AT-059R1)</span>}
      actions={canDo(role, 'pdr.manage') && <Button size="sm" v="secondary" icon={Plus} onClick={() => nav(`/pdr/new?${by}=${id}`)}>Buat PDR</Button>}>
      {open.length > 0 && <div className="mb-3"><Alert kind="warn">{by === 'us' ? `${open.length} PDR masih Open untuk komponen ini.` : `${open.length} PDR masih Open untuk Job Order ini.`}</Alert></div>}
      {!data?.length ? <p className="text-[13px] text-ink-500">Belum ada PDR.</p> : (
        <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">{data.map((p) => (
          <li key={p.id}><Link to={`/pdr/${p.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-ink-50">
            <span className="font-mono text-[12.5px]">{p.no}</span><StatusBadge value={p.status} />
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink-700">{p.part_name} · {p.description}</span>
            <span className="text-xs text-ink-500">{fmtDate(p.pdr_date)}</span>
          </Link></li>))}</ul>)}
    </Card>
  )
}
