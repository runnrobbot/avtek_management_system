import type { Step } from '@/components/ui/anime'
import { fmtDate } from './format'
import { usDone, type UsComponent } from './types'

/** Tahapan satu US Component (RN US → JO → pengerjaan → SVC → DO); dipakai detail US Component dan ringkasan RQ. */
export function usSteps(c: Pick<UsComponent, 'received_date' | 'jo_id' | 'status' | 'svc'>, joNo?: string | null, doNo?: string | null): Step[] {
  const done = usDone(c)
  return [
    { label: 'Diterima (RN US)', state: 'done', sub: fmtDate(c.received_date) },
    { label: 'Job Order', state: c.jo_id ? 'done' : 'now', sub: joNo ?? undefined },
    { label: 'Pengerjaan', state: done || c.status === 'Delivered' ? 'done' : c.status === 'At Store' ? 'todo' : 'now', sub: ['Completed', 'Delivered', 'At Store'].includes(c.status) ? undefined : c.status },
    { label: 'SVC', state: c.svc === 'SVC' ? 'done' : c.svc === 'Not Assessed' ? 'todo' : 'blocked', sub: ['U/S', 'RAI'].includes(c.svc) ? c.svc : undefined },
    { label: 'Delivery (AT-031)', state: c.status === 'Delivered' ? 'done' : c.svc === 'SVC' && done ? (c.status === 'WPT' ? 'blocked' : 'now') : 'todo', sub: c.status === 'WPT' && done ? 'Menunggu pembayaran' : doNo ?? undefined },
  ]
}
