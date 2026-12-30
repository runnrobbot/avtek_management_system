import { useMemo, useState } from 'react'
import { ChevronDown, Download, FileArchive, FileSpreadsheet, FileText, RotateCcw } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction } from '@/hooks/useAsync'
import { listAll, rpc } from '@/services/db'
import { saveFile } from '@/lib/csv'
import { cx, fmtDateTime, today } from '@/lib/format'
import { CYCLE, DIVISIONS, hasRef, loadReport, refFilter, reportFile, reportPage, REPORTS, type FetchTable, type Report, type ReportFormat, type ReportResult, type Row } from '@/lib/reports'
import { canRead, ROLE_LABEL, ROLES } from '@/lib/roles'
import type { Role, StockPrice } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, Field } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'
import logoUrl from '@/assets/avtek-logo.png'

const FORMATS = [
  { key: 'xlsx', icon: FileSpreadsheet, title: 'Satu file Excel', desc: 'Sheet Ringkasan, lalu satu sheet per laporan.' },
  { key: 'xlsx_div', icon: FileArchive, title: 'Excel per divisi (ZIP)', desc: 'Satu file Excel untuk tiap divisi.' },
  { key: 'csv', icon: FileText, title: 'CSV (ZIP)', desc: 'Satu file CSV per laporan, tanpa kop dan warna.' },
] as const

/** Kolom yang DISEMBUNYIKAN per laporan disimpan, jadi kolom baru di versi berikutnya otomatis ikut. */
interface Choice { off: string[]; hidden: Record<string, string[]>; format: ReportFormat }
const KEY = 'avims.reports'; const DEFAULT: Choice = { off: [], hidden: {}, format: 'xlsx' }
const stored = (): Choice => { try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice> } } catch { return DEFAULT } }

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
function presets() {
  const [y, m] = today().split('-').map(Number)
  return [{ label: 'Semua tanggal', from: '', to: '' }, { label: 'Bulan ini', from: iso(y, m - 1, 1), to: iso(y, m, 0) }, { label: 'Bulan lalu', from: iso(y, m - 2, 1), to: iso(y, m - 1, 0) }, { label: '3 bulan terakhir', from: iso(y, m - 3, 1), to: iso(y, m, 0) }, { label: 'Tahun ini', from: iso(y, 0, 1), to: iso(y, 11, 31) }]
}

/** Seluruh baris tabel; tabel yang sama hanya diambil sekali per unduhan. */
function fetcher(): FetchTable {
  const cache = new Map<string, Promise<Row[]>>()
  const prices = async () => { const out: StockPrice[] = []; for (let page = 1; ; page++) { const r = await rpc<{ count: number; rows: StockPrice[] }>('stock_price_list', { p: { filter: 'all', page, size: 1000 } }); out.push(...r.rows); if (!r.rows.length || out.length >= r.count) return out as unknown as Row[] } }
  return (table, order, range) => {
    const k = JSON.stringify([table, range]); const hit = cache.get(k); if (hit) return hit
    const p = table === 'rpc:stock_price_list' ? prices()
      : listAll<Row>({ table, order: { col: order, asc: true }, gte: range ? { [range.col]: range.from } : undefined, lte: range ? { [range.col]: range.to } : undefined }, Infinity)
    cache.set(k, p); return p
  }
}

const Check = ({ checked, some, onChange, label }: { checked: boolean; some?: boolean; onChange: () => void; label: string }) =>
  <input type="checkbox" className="size-4 shrink-0 accent-brand-600" aria-label={label} checked={checked} ref={(e) => { if (e) e.indeterminate = !!some && !checked }} onChange={onChange} />

export default function Reports() {
  const { profile } = useAuth(); const toast = useToast(); const act = useAction()
  const [ch, setCh] = useState(stored); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [ref, setRef] = useState(''); const [openCols, setOpenCols] = useState(''); const [step, setStep] = useState('')
  const ranges = useMemo(presets, []); const bad = !!from && !!to && from > to
  const save = (p: Partial<Choice>) => setCh((x) => { const v = { ...x, ...p }; try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* penyimpanan browser penuh / dimatikan: pilihan tetap berlaku di halaman ini */ } return v })
  const q = ref.trim(); const isOn = (r: Report) => !ch.off.includes(r.key); const ticked = REPORTS.filter(isOn)
  /** Yang diunduh: laporan yang dicentang; bila mencari satu nomor, hanya laporan yang memuat referensi itu. */
  const picked = q ? ticked.filter(hasRef) : ticked; const all = ticked.length === REPORTS.length && !q
  const toggle = (rs: Report[], on: boolean) => { const keys = rs.map((r) => r.key); save({ off: on ? ch.off.filter((k) => !keys.includes(k)) : [...new Set([...ch.off, ...keys])] }) }
  const only = (f: (r: Report) => boolean) => save({ off: REPORTS.filter((r) => !f(r)).map((r) => r.key) })
  /** Centang laporan dari halaman yang dapat dibuka role tersebut (mengikuti Pengguna & Role). */
  const pickRole = (role: Role) => act.run(async () => {
    try {
      const m = await rpc<{ role: Role; page: string; enabled: boolean }[]>('role_access_matrix', {}); const pages = Object.fromEntries(m.filter((x) => x.role === role).map((x) => [x.page, x.enabled]))
      only((r) => canRead(role, reportPage(r), pages))
    } catch (e) { toast('error', (e as Error).message) }
  })
  const colsOf = (r: Report) => r.cols.filter((c) => !ch.hidden[r.key]?.includes(c.k))
  const toggleCol = (r: Report, k: string) => { const h = ch.hidden[r.key] ?? []; const v = h.includes(k) ? h.filter((x) => x !== k) : [...h, k]; if (v.length < r.cols.length) save({ hidden: { ...ch.hidden, [r.key]: v } }) }

  const run = () => act.run(async () => {
    const list = picked; const period = { from, to }
    try {
      const res = await fetch(logoUrl); if (!res.ok) throw new Error('Logo laporan gagal dimuat. Periksa koneksi lalu coba lagi.')
      const get = fetcher(); const out: ReportResult[] = []; const match = q ? refFilter(q, ...(await Promise.all([get('quotations', 'id'), get('receiving_notices', 'id'), get('job_orders', 'id')]))) : null
      for (const [i, r] of list.entries()) {
        setStep(`Mengambil data ${i + 1} dari ${list.length}`)
        try { const rows = await loadReport(r, period, get); out.push({ report: r, cols: colsOf(r), rows: match ? rows.filter((x) => match(r, x)) : rows }) } catch (e) { throw new Error(`Laporan ${r.title} gagal diambil: ${(e as Error).message}`) }
      }
      if (q && !out.some((x) => x.rows.length)) throw new Error(`Tidak ada dokumen dengan referensi ${q} pada laporan dan periode yang dipilih.`)
      setStep('Menyusun file'); await new Promise((ok) => setTimeout(ok))
      const f = reportFile(out, ch.format, { period, now: fmtDateTime(new Date().toISOString()), by: profile?.full_name || '-', logo: new Uint8Array(await res.arrayBuffer()), origin: window.location.origin, ref: q || undefined }, today())
      saveFile(f.name, f.data, f.type); toast('success', `${list.length} laporan diunduh (${out.reduce((a, x) => a + x.rows.length, 0)} baris).`)
    } catch (e) { toast('error', (e as Error).message) } finally { setStep('') }
  })

  return (
    <>
      <PageHeader title="Pusat Laporan" crumbs={[{ label: 'Laporan' }, { label: 'Pusat Laporan' }]} subtitle="Unduh rekap semua halaman dan semua divisi. Halaman ini hanya untuk Maintenance Manager."
        actions={<Button icon={Download} busy={act.busy} disabled={!picked.length || bad} onClick={() => void run()}>{all ? 'Unduh semua laporan' : 'Unduh laporan terpilih'}</Button>} />
      <PageBody>
        <Alert kind="info">Hanya laporan yang dicentang yang diunduh, sesuai periode, kolom, dan format yang dipilih. Pilihan diingat di browser ini; tekan “Atur ulang” untuk kembali ke semua laporan.</Alert>
        <Card title="Format dan periode" actions={<Button v="ghost" size="sm" icon={RotateCcw} onClick={() => { save(DEFAULT); setFrom(''); setTo(''); setRef('') }}>Atur ulang</Button>}>
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Format laporan">{FORMATS.map((f) => (
              <button key={f.key} type="button" role="radio" aria-checked={ch.format === f.key} onClick={() => save({ format: f.key })} className={cx('flex items-start gap-3 rounded-xl border p-3 text-left transition', ch.format === f.key ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500' : 'border-ink-200 hover:border-ink-300')}>
                <f.icon size={20} className={cx('mt-0.5 shrink-0', ch.format === f.key ? 'text-brand-600' : 'text-ink-500')} />
                <span><b className="block text-[13.5px] text-ink-900">{f.title}</b><span className="mt-0.5 block text-[12.5px] text-ink-600">{f.desc}</span></span>
              </button>))}</div>
            <div className="flex flex-wrap gap-2">{ranges.map((p) => <button key={p.label} type="button" aria-pressed={from === p.from && to === p.to} onClick={() => { setFrom(p.from); setTo(p.to) }} className={cx('min-h-9 rounded-lg border px-3 text-[13px] transition', from === p.from && to === p.to ? 'border-brand-500 bg-brand-50 font-semibold text-brand-700' : 'border-ink-200 text-ink-600 hover:border-ink-300')}>{p.label}</button>)}</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
              <Field label="Dari tanggal">{(id) => <input id={id} type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
              <Field label="Sampai tanggal">{(id) => <input id={id} type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
            </div>
            {bad && <Alert kind="error">Tanggal awal melewati tanggal akhir.</Alert>}
            <Field label="Nomor RQ / SQ / WO customer / JO" hint="Opsional. Isi untuk mengunduh dokumen satu pekerjaan saja; sebagian nomor boleh. Hanya laporan yang memuat JO dan WO, serta RQ dan SQ, yang ikut diunduh." className="lg:max-w-xl">{(id) => <input id={id} className="input font-mono" maxLength={200} value={ref} onChange={(e) => setRef(e.target.value)} />}</Field>
            <p className="text-[12.5px] text-ink-500">Periode memakai tanggal dokumen. Laporan bertanda “Posisi saat ini” (stok, harga, master data) tidak disaring periode.</p>
          </div>
        </Card>
        <Card title="Pilih laporan" subtitle="Pilihan cepat mengganti centang di bawah; setelah itu centang per divisi atau per laporan tetap dapat diubah.">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" v="secondary" onClick={() => only(() => true)}>Semua laporan</Button>
            <Button size="sm" v="secondary" onClick={() => only((r) => CYCLE.includes(r.key))}>Siklus pekerjaan</Button>
            <select className="input w-auto min-w-52" aria-label="Pilih menurut role" value="" disabled={act.busy} onChange={(e) => { if (e.target.value) void pickRole(e.target.value as Role) }}>
              <option value="">Menurut role…</option>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </div>
        </Card>
        <div className="grid items-start gap-4 lg:grid-cols-2">{DIVISIONS.map((d) => {
          const rs = REPORTS.filter((r) => r.div === d); const on = rs.filter(isOn).length
          return (
            <Card key={d} pad={false} title={<label className="flex items-center gap-2.5"><Check checked={on === rs.length} some={on > 0} onChange={() => toggle(rs, on < rs.length)} label={d} />{d}</label>} actions={<span className="text-[12px] tabular text-ink-500">{on}/{rs.length}</span>}>
              <ul className="divide-y divide-ink-100">{rs.map((r) => { const shown = colsOf(r).length; const open = openCols === r.key; return (
                <li key={r.key} className="px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <label className="flex min-w-0 flex-1 items-center gap-2.5 text-[13.5px]"><Check checked={isOn(r)} onChange={() => toggle([r], !isOn(r))} label={r.title} /><span className="min-w-0"><span className={isOn(r) ? 'text-ink-900' : 'text-ink-400'}>{r.title}</span>{!r.date && <span className="block text-[11.5px] text-ink-500">Posisi saat ini</span>}</span></label>
                    <button type="button" aria-expanded={open} onClick={() => setOpenCols(open ? '' : r.key)} className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[12px] text-ink-600 hover:bg-ink-100"><span>Kolom</span> <span className={cx('tabular', shown < r.cols.length && 'font-semibold text-brand-600')}>{shown}/{r.cols.length}</span><ChevronDown size={14} className={cx('transition', open && 'rotate-180')} /></button>
                  </div>
                  {open && <div className="mt-2 rounded-lg bg-ink-50 p-3">
                    <div className="grid gap-x-3 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">{r.cols.map((c) => <label key={c.k} className="flex items-center gap-2 text-[12.5px]"><Check checked={!ch.hidden[r.key]?.includes(c.k)} onChange={() => toggleCol(r, c.k)} label={c.h} />{c.h}</label>)}</div>
                    {shown < r.cols.length && <button type="button" className="mt-2 text-[12.5px] text-brand-600 hover:underline" onClick={() => save({ hidden: { ...ch.hidden, [r.key]: [] } })}>Pilih semua kolom</button>}
                  </div>}
                </li>) })}</ul>
            </Card>)
        })}</div>
        <div className="sticky bottom-16 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-ink-200 bg-white p-3 shadow-lg lg:bottom-3">
          <span className="text-[13px] text-ink-600" aria-live="polite">{step || `${picked.length} dari ${REPORTS.length} laporan dipilih`}</span>
          <button type="button" className="text-[12.5px] text-brand-600 hover:underline" onClick={() => toggle(REPORTS, ticked.length < REPORTS.length)}>{ticked.length < REPORTS.length ? 'Pilih semua' : 'Kosongkan pilihan'}</button>
          <Button className="ml-auto" icon={Download} busy={act.busy} disabled={!picked.length || bad} onClick={() => void run()}>{all ? 'Unduh semua laporan' : 'Unduh laporan terpilih'}</Button>
        </div>
      </PageBody>
    </>
  )
}
