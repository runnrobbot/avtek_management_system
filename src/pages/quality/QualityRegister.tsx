import { useMemo, useState } from 'react'
import { Navigate, useParams } from 'react-router'
import { AlertTriangle, CalendarClock, Download, Plus, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { listAll, must } from '@/services/db'
import { canDo } from '@/lib/roles'
import { fmtDate, fmtQty, today } from '@/lib/format'
import { downloadExcelCsv, toTsv } from '@/lib/csv'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Modal, useToast } from '@/components/ui/overlay'
import { AuditTrail } from '@/components/shared'
import { qsRegister, type QsField, type QsRegister } from './registers'

type Row = Record<string, string | number | null> & { id: string; next_due?: string | null }
const SOON_DAYS = 30
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Status monitoring dari kolom next_due (tanggal kedaluwarsa / batas waktu terdekat). */
export function dueState(next: string | null | undefined, now = today()): 'none' | 'expired' | 'soon' | 'ok' {
  if (!next) return 'none'
  if (next < now) return 'expired'
  return next <= addDays(now, SOON_DAYS) ? 'soon' : 'ok'
}
function DueBadge({ next }: { next?: string | null }) {
  const s = dueState(next)
  if (s === 'none') return <span className="text-ink-400">-</span>
  const [tone, label] = s === 'expired' ? ['red', 'Kedaluwarsa'] as const : s === 'soon' ? ['amber', `≤ ${SOON_DAYS} hari`] as const : ['green', 'Berlaku'] as const
  return <span className="inline-flex flex-col"><Badge tone={tone}>{label}</Badge><span className="mt-0.5 text-[11px] text-ink-500">{fmtDate(next)}</span></span>
}
const show = (f: QsField, v: string | number | null | undefined) => v === null || v === undefined || v === '' ? '-' : f.type === 'date' ? fmtDate(String(v)) : f.type === 'number' ? fmtQty(Number(v)) : String(v)

export default function QualityRegister() {
  const { reg = '' } = useParams()
  const r = qsRegister(reg)
  if (!r) return <Navigate to="/quality/authorization" replace />
  return <RegisterPage key={r.slug} r={r} />
}

function RegisterPage({ r }: { r: QsRegister }) {
  const { role } = useAuth(); const toast = useToast(); const exp = useAction()
  const canEdit = canDo(role, 'qs.manage')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [monitor, setMonitor] = useState('')
  const [edit, setEdit] = useState<Row | 'new' | null>(null)
  const now = today()
  const range = monitor === 'expired' ? { lte: { next_due: addDays(now, -1) } } : monitor === 'soon' ? { gte: { next_due: now }, lte: { next_due: addDays(now, SOON_DAYS) } } : {}
  const query = { table: r.table, searchCols: r.searchCols, eq: filters, ...range }
  const t = useServerTable<Row>({ ...query, defaultSort: { col: r.sortCol, asc: r.sortCol === 'name' } }, [monitor])
  const fieldOf = useMemo(() => Object.fromEntries(r.fields.map((f) => [f.key, f])), [r])

  // Ringkasan monitoring (jumlah kedaluwarsa & segera jatuh tempo), tidak terpengaruh filter tabel.
  const sum = useAsync(async () => {
    if (!r.due) return null
    const head = () => sb().from(r.table).select('id', { count: 'exact', head: true })
    const [a, b] = await Promise.all([head().lt('next_due', now), head().gte('next_due', now).lte('next_due', addDays(now, SOON_DAYS))])
    if (a.error) throw a.error
    if (b.error) throw b.error
    return { expired: a.count ?? 0, soon: b.count ?? 0 }
  }, [r.table, t.data])

  const listCols: Column<Row>[] = [
    ...r.list.map((k, i): Column<Row> => ({
      key: k, header: fieldOf[k].label, sortKey: fieldOf[k].type === 'textarea' ? undefined : k, mobile: i === 1 || (i === 0 && r.list.length < 2) ? 'title' : undefined,
      cell: (x) => fieldOf[k].type === 'select' && x[k] ? <Badge>{String(x[k])}</Badge>
        : <span className={fieldOf[k].mono ? 'font-mono text-[12px]' : fieldOf[k].type === 'textarea' || k === 'qualification' || k === 'training_name' ? 'line-clamp-2 max-w-xs' : ''}>{show(fieldOf[k], x[k])}</span>,
    })),
  ]
  // Kolom monitoring ditempatkan tepat setelah kolom identitas (nama) agar selalu terlihat tanpa scroll horizontal.
  const dueCol: Column<Row>[] = r.due ? [{ key: 'due', header: `Monitoring (${r.due})`, sortKey: 'next_due', cell: (x: Row) => <DueBadge next={x.next_due} /> }] : []
  const at = Math.max(r.list.indexOf('name'), r.list.indexOf('auditor')) + 1 || 2
  const cols = [...listCols.slice(0, at), ...dueCol, ...listCols.slice(at)]

  const exportRekap = () => exp.run(async () => {
    try {
      const rows = await listAll<Row>({ ...query, search: t.search, order: { col: r.sortCol, asc: true } })
      if (!rows.length) return toast('warning', 'Tidak ada data untuk diekspor.')
      const out = toTsv(rows, [
        ...r.fields.map((f) => ({ header: f.label, value: (x: Row) => x[f.key] ?? '' })),
        ...(r.due ? [{ header: `Monitoring (${r.due})`, value: (x: Row) => ({ expired: 'Kedaluwarsa', soon: `<= ${SOON_DAYS} hari`, ok: 'Berlaku', none: '' })[dueState(x.next_due, now)] },
          { header: 'Tanggal jatuh tempo', value: (x: Row) => x.next_due ?? '' }] : []),
        { header: 'Terakhir diubah', value: (x: Row) => String(x.updated_at ?? '').slice(0, 10) },
      ])
      downloadExcelCsv(`Rekap ${r.nav.replace(/[/\\]/g, '-')} ${now}.csv`, out)
      toast('success', `Rekap diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) }
  })

  return (
    <>
      <PageHeader title={r.title} crumbs={[{ label: 'Quality System' }, { label: r.nav }]} subtitle={r.subtitle}
        actions={<><Button v="secondary" icon={Download} busy={exp.busy} onClick={() => void exportRekap()}>Ekspor rekap</Button>
          {canEdit && <Button icon={Plus} onClick={() => setEdit('new')}>Tambah data</Button>}</>} />
      <PageBody>
        {r.due && sum.data && (sum.data.expired > 0 || sum.data.soon > 0) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => setMonitor(monitor === 'expired' ? '' : 'expired')} className={`flex items-center gap-3 rounded-2xl border bg-white p-4 text-left transition hover:border-signal-500 ${monitor === 'expired' ? 'border-signal-500 ring-2 ring-signal-500/15' : 'border-ink-200'}`}>
              <span className="grid size-10 place-items-center rounded-xl bg-signal-50 text-signal-500"><AlertTriangle size={20} /></span>
              <span><span className="block font-display text-xl font-bold text-ink-900">{sum.data.expired}</span><span className="text-[13px] text-ink-500">Kedaluwarsa / lewat batas waktu</span></span>
            </button>
            <button type="button" onClick={() => setMonitor(monitor === 'soon' ? '' : 'soon')} className={`flex items-center gap-3 rounded-2xl border bg-white p-4 text-left transition hover:border-gold-400 ${monitor === 'soon' ? 'border-gold-400 ring-2 ring-gold-400/20' : 'border-ink-200'}`}>
              <span className="grid size-10 place-items-center rounded-xl bg-gold-100 text-gold-600"><CalendarClock size={20} /></span>
              <span><span className="block font-display text-xl font-bold text-ink-900">{sum.data.soon}</span><span className="text-[13px] text-ink-500">Jatuh tempo dalam {SOON_DAYS} hari</span></span>
            </button>
          </div>
        )}
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder={`Cari ${r.searchCols.slice(0, 3).map((k) => fieldOf[k]?.label.toLowerCase() ?? k).join(', ')}…`} />
            {r.filters.map((f) => <FilterSelect key={f.key} label={f.label} value={filters[f.key] ?? ''} onChange={(v) => setFilters({ ...filters, [f.key]: v })} options={fieldOf[f.key].options ?? []} />)}
            {r.due && <FilterSelect label="Monitoring" value={monitor} onChange={setMonitor} options={[{ value: 'expired', label: 'Kedaluwarsa' }, { value: 'soon', label: `≤ ${SOON_DAYS} hari` }]} />}
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(x) => setEdit(x)}
            empty={<EmptyState icon={ShieldCheck} title="Belum ada data">{canEdit ? 'Tekan "Tambah data" untuk mulai mengisi register ini.' : 'Data diisi oleh Maintenance Manager.'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {edit && <EntryModal r={r} row={edit === 'new' ? null : edit} readOnly={!canEdit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); t.reload(); sum.reload() }} />}
    </>
  )
}

function EntryModal({ r, row, readOnly, onClose, onSaved }: { r: QsRegister; row: Row | null; readOnly: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const act = useAction()
  const init = () => Object.fromEntries(r.fields.map((f) => [f.key, row ? (row[f.key] ?? '').toString() : f.key === 'status' && f.options ? f.options[0] : '']))
  const [v, setV] = useState<Record<string, string>>(init)
  const [err, setErr] = useState<string | null>(null)
  const save = () => act.run(async () => {
    setErr(null)
    const miss = r.fields.find((f) => f.required && !v[f.key]?.trim())
    if (miss) return setErr(`${miss.label} wajib diisi.`)
    const bad = r.fields.find((f) => f.type === 'number' && v[f.key].trim() !== '' && (Number.isNaN(Number(v[f.key])) || Number(v[f.key]) < 0))
    if (bad) return setErr(`${bad.label} harus berupa angka ≥ 0.`)
    if (v.status === 'Closed' && 'closed_date' in v && !v.closed_date) return setErr('Tanggal close wajib diisi bila status Closed.')
    const payload = Object.fromEntries(r.fields.map((f) => {
      const x = v[f.key].trim()
      return [f.key, f.type === 'date' || f.type === 'number' ? (x === '' ? null : f.type === 'number' ? Number(x) : x) : x]
    }))
    try {
      if (row) await must(sb().from(r.table).update(payload).eq('id', row.id))
      else await must(sb().from(r.table).insert(payload))
      toast('success', row ? 'Data diperbarui.' : 'Data ditambahkan.'); onSaved()
    } catch (e) { setErr((e as Error).message) }
  })
  let sec = ''
  return (
    <Modal open onClose={onClose} size="xl" title={row ? (readOnly ? r.nav : `Ubah · ${r.nav}`) : `Tambah · ${r.nav}`}
      footer={readOnly ? <Button v="secondary" onClick={onClose}>Tutup</Button> : <><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={act.busy} onClick={() => void save()}>Simpan</Button></>}>
      <div className="space-y-4">
        <p className="text-[13px] text-ink-500">Register Quality System untuk rekap dan monitoring; tidak memengaruhi proses produksi maupun stok. Setiap perubahan tercatat di audit trail.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {r.fields.map((f) => {
            const head = r.section?.[f.key] && r.section[f.key] !== sec ? (sec = r.section[f.key]) : null
            const span = f.wide ? 'sm:col-span-3' : ''
            return (
              <div key={f.key} className={`contents`}>
                {head && <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-brand-600 sm:col-span-3">{head}</p>}
                <Field label={f.label} required={f.required} hint={f.hint} className={span}>{(id) =>
                  f.type === 'select' ? <select id={id} className="input" value={v[f.key]} disabled={readOnly} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>
                    {(!f.required || !v[f.key]) && <option value="">{f.required ? 'Pilih…' : '-'}</option>}{f.options!.map((o) => <option key={o}>{o}</option>)}</select>
                    : f.type === 'textarea' ? <textarea id={id} className="input min-h-20" value={v[f.key]} disabled={readOnly} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
                      : <input id={id} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} min={f.type === 'number' ? 0 : undefined} step={f.type === 'number' ? 'any' : undefined}
                        className={`input ${f.mono ? 'font-mono' : ''}`} value={v[f.key]} disabled={readOnly} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
                </Field>
              </div>
            )
          })}
        </div>
        {err && <Alert kind="error">{err}</Alert>}
        {row && <AuditTrail docType="qs" docId={row.id} />}
      </div>
    </Modal>
  )
}
