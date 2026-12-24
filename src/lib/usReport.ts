/**
 * Laporan progress US Component (US Component Monitoring): workbook Excel berkop AVTEK dan CSV data lengkap.
 * Semua angka dihitung dari data yang sama dengan halaman (us_components + RPC us_component_report, 0107).
 */
import { getLang } from '@/i18n/lang'
import { tr } from '@/i18n/translate'
import { toTsv, type CsvColumn } from '@/lib/csv'
import { fmtDate } from '@/lib/format'
import { usDone, type ProgressCategory, type UsComponent, type UsStatus } from '@/lib/types'
import { colName } from '@/lib/xlsx'
import { PALETTE, ReportSheet, writeReport, xlDate, xlDateTime, type CellStyle } from '@/lib/xlsxReport'
import { PROD_STAGES, stageLabel, stagePct } from '@/components/ProgressChart'

export interface UsLink {
  id: string; rn_no: string | null; jo_no: string | null; jo_date: string | null; jo_ecd: string | null; jo_status: string | null; main_work: string | null
  mt_total: number; mt_open: number; po_open: number; pdr_open: number; /** kosong sebelum migration 0116 */ mts?: { id: string; no: string; status: string }[]; ros: { id?: string; no: string; vendor: string; status: string }[]; dos: { no: string; date: string }[]
}
export interface UsHistory { id: string; at: string; by: string; from: string | null; to: string | null; progress: number | null; mh_actual: number | null; note: string }
export interface UsReportData { links: UsLink[]; history: UsHistory[] }
export interface UsReportContext { today: string; now: string; by: string; period: string; filter: string; categories: Map<string, ProgressCategory>; /** alamat aplikasi (https://...) untuk link dokumen */ origin: string }

const STATUSES: UsStatus[] = ['At Store', 'WIP', 'WAP', 'WPT', 'WSP', 'At Vendor', 'Completed', 'Delivered']
/** Batas "jatuh tempo dekat" dan "progress lama tidak diperbarui" (hari). */
const SOON = 14, STALE = 14
const days = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 864e5)
/** Teks tetap laporan mengikuti bahasa tampilan (ID / EN); isian pengguna tidak diterjemahkan. */
const L = (s: string) => (getLang() === 'en' ? tr(s) : s)
const localDay = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? iso.slice(0, 10) : new Date(+d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) }

type Schedule = 'late' | 'soon' | 'ok' | 'none' | 'done_ok' | 'done_late' | 'done'
const schedules = (): Record<Schedule, string> => ({ late: L('Lewat target'), soon: L('Jatuh tempo dekat'), ok: L('Sesuai jadwal'), none: L('Belum ada target'), done_ok: L('Selesai tepat waktu'), done_late: L('Selesai terlambat'), done: L('Selesai') })

/** Satu baris laporan: komponen + dokumen terkait + hasil hitung. */
export interface UsReportRow {
  c: UsComponent; k: UsLink; cat?: ProgressCategory; pct: number; active: boolean; stage: string; schedule: Schedule
  /** Hari menuju target SVC (negatif = lewat); hanya komponen yang masih dikerjakan. */ left: number | null
  /** Hari sejak diterima sampai hari ini, atau sampai dikirim. */ age: number
  updated: string | null; updatedBy: string
}

const NO_LINK: Omit<UsLink, 'id'> = { rn_no: null, jo_no: null, jo_date: null, jo_ecd: null, jo_status: null, main_work: null, mt_total: 0, mt_open: 0, po_open: 0, pdr_open: 0, ros: [], dos: [] }
/** Tahap dengan bobot 0 pada jenis komponennya tidak dilalui komponen tersebut. */
const applies = (r: UsReportRow, s: string) => !r.cat || Number(r.cat.weights[s] ?? 0) > 0
const pctOf = (c: UsComponent, s: string) => Math.min(100, Math.max(0, Number(c.production_stages?.[s]?.pct ?? 0) || 0))

export function usReportRows(list: UsComponent[], data: UsReportData, ctx: Pick<UsReportContext, 'today' | 'categories'>): UsReportRow[] {
  const links = new Map(data.links.map((k) => [k.id, k])); const last = new Map<string, UsHistory>()
  for (const h of data.history) { const p = last.get(h.id); if (!p || h.at > p.at) last.set(h.id, h) }
  return list.map((c) => {
    const k = links.get(c.id) ?? { id: c.id, ...NO_LINK }; const cat = c.progress_category_id ? ctx.categories.get(c.progress_category_id) : undefined
    const active = !usDone(c) && c.status !== 'Delivered'; const pct = stagePct(c.production_stages, cat?.weights)
    const left = active && c.target_svc ? days(ctx.today, c.target_svc) : null
    const schedule: Schedule = active ? (left === null ? 'none' : left < 0 ? 'late' : left <= SOON ? 'soon' : 'ok')
      : c.target_svc && c.svc_date ? (c.svc_date <= c.target_svc ? 'done_ok' : 'done_late') : 'done'
    const r: UsReportRow = { c, k, cat, pct, active, stage: '', schedule, left, updated: last.get(c.id)?.at ?? null, updatedBy: last.get(c.id)?.by ?? '',
      age: Math.max(0, days(c.received_date, c.status === 'Delivered' && k.dos.length ? k.dos[k.dos.length - 1].date : ctx.today)) }
    const st = PROD_STAGES.filter((s) => applies(r, s)); const cur = [...st].reverse().find((s) => pctOf(c, s) > 0)
    r.stage = !cur ? L('Belum mulai') : st.every((s) => pctOf(c, s) === 100) ? L('Semua tahap selesai') : stageLabel(cur)
    return r
  })
}

const avg = (rs: UsReportRow[]) => (rs.length ? rs.reduce((n, r) => n + r.pct, 0) / rs.length / 100 : null)
const sum = (rs: UsReportRow[], f: (r: UsReportRow) => number) => rs.reduce((n, r) => n + f(r), 0)
const share = (n: number, of: number) => (of ? n / of : null)
const roText = (k: UsLink) => k.ros.map((r) => `${r.no} (${[r.vendor, r.status].filter(Boolean).join(', ')})`).join('; ')

// ---------------------------------------------------------------- Tren per waktu (grafik Excel dan CSV)
export interface TrendPoint { label: string; end: string; received: number; completed: number; delivered: number; /** rata-rata progress (0-1) semua komponen yang sudah masuk */ progress: number | null }
const TREND_MAX = 12
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10)

/**
 * Per minggu (tujuh hari yang berakhir pada hari laporan) bila data belum lebih dari 12 minggu, selain itu per bulan, 12 bulan terakhir.
 * Progress masa lalu dari riwayat update; titik terakhir = progress saat ini, sama dengan angka di Ringkasan.
 */
export function usTrend(rows: UsReportRow[], history: UsHistory[], today: string): { weekly: boolean; points: TrendPoint[] } {
  const first = rows.reduce((m, r) => (r.c.received_date < m ? r.c.received_date : m), today); const span = days(first, today); const weekly = span < TREND_MAX * 7
  const [y, m] = today.split('-').map(Number); const months = (y - +first.slice(0, 4)) * 12 + m - +first.slice(5, 7) + 1
  const n = weekly ? Math.max(6, Math.floor(span / 7) + 1) : Math.min(TREND_MAX, months)
  const log = new Map<string, { day: string; at: string; pct: number }[]>()
  for (const h of history) if (h.progress != null) { const g = log.get(h.id) ?? []; g.push({ day: localDay(h.at), at: h.at, pct: Number(h.progress) }); log.set(h.id, g) }
  for (const g of log.values()) g.sort((a, b) => a.at.localeCompare(b.at))
  const points = Array.from({ length: n }, (_, i): TrendPoint => {
    const back = n - 1 - i
    const start = weekly ? addDays(today, -7 * back - 6) : new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10)
    const end = weekly ? addDays(today, -7 * back) : back ? new Date(Date.UTC(y, m - back, 0)).toISOString().slice(0, 10) : today
    const within = (d: string | null | undefined) => !!d && d.slice(0, 10) >= start && d.slice(0, 10) <= end
    const pcts = rows.filter((r) => r.c.received_date <= end).flatMap((r) => {
      if (!back) return [r.pct]
      const g = log.get(r.c.id); if (!g) return r.pct ? [] : [0]      // sudah ada progress tetapi tanpa riwayat: nilai masa lalunya tidak diketahui
      return [g.filter((h) => h.day <= end).pop()?.pct ?? 0]
    })
    return { label: weekly ? fmtDate(end) : fmtDate(end).replace(/^\d+ /, ''), end, received: rows.filter((r) => within(r.c.received_date)).length, completed: rows.filter((r) => !r.active && within(r.c.svc_date)).length,
      delivered: rows.filter((r) => r.c.status === 'Delivered' && within(r.k.dos[r.k.dos.length - 1]?.date)).length, progress: pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length / 100 : null }
  })
  return { weekly, points }
}
const trendHeads = (weekly: boolean) => [weekly ? L('Minggu sampai') : L('Bulan'), L('Komponen masuk'), L('Selesai'), L('Dikirim'), L('Rata-rata progress')]
/** Rata-rata progress (0-1) satu tahap, hanya komponen yang masih dikerjakan dan melalui tahap itu. */
const stageAvg = (rows: UsReportRow[], st: string) => { const v = rows.filter((r) => r.active && applies(r, st)).map((r) => pctOf(r.c, st)); return v.length ? v.reduce((n, m) => n + m, 0) / v.length / 100 : null }

const mtText = (k: UsLink) => (k.mts ?? []).map((m) => `${m.no} (${m.status})`).join('; ')
export const mtUrls = (k: UsLink, origin: string) => (k.mts ?? []).map((m) => `${origin}/mt/${m.id}`)
export const roUrls = (k: UsLink, origin: string) => k.ros.flatMap((r) => (r.id ? [`${origin}/purchasing/ro/${r.id}`] : []))

/** Hal yang perlu ditindaklanjuti pada komponen yang masih dikerjakan. */
export function usIssues(r: UsReportRow, today: string): string[] {
  if (!r.active) return []
  const out: string[] = []
  if (r.schedule === 'late') out.push(L('Lewat target SVC'))
  if (r.schedule === 'soon') out.push(L('Target SVC sudah dekat'))
  if (!r.c.jo_id) out.push(L('Belum ada JO'))
  if (!r.c.target_svc) out.push(L('Target SVC belum diisi'))
  if (r.k.pdr_open > 0) out.push(L('Ada PDR terbuka'))
  // At Vendor: progress tidak dapat diperbarui di sistem, jadi tidak dihitung
  if (r.c.jo_id && r.c.status !== 'At Vendor' && days(r.updated ? localDay(r.updated) : r.k.jo_date ?? r.c.received_date, today) > STALE) out.push(L('Progress lama tidak diperbarui'))
  return out
}

// ---------------------------------------------------------------- CSV: satu baris per komponen, semua kolom
export function usReportCsv(rows: UsReportRow[], origin: string): CsvColumn<UsReportRow>[] {
  const sch = schedules()
  // satu kolom per link: rumus HYPERLINK (hanya satu link per sel) membuatnya dapat diklik saat CSV dibuka di Excel
  const linkCols = (name: string, urls: (k: UsLink, origin: string) => string[]) => Array.from({ length: rows.reduce((n, r) => Math.max(n, urls(r.k, origin).length), 1) }, (_, i): CsvColumn<UsReportRow> =>
    ({ header: i ? `${name} ${i + 1}` : name, value: ({ k }) => { const u = urls(k, origin)[i]; return u ? `=HYPERLINK("${u}")` : '' } }))
  return [
    { header: L('Tanggal masuk'), value: ({ c }) => c.received_date }, { header: L('Umur (hari)'), value: (r) => r.age }, { header: 'RN No.', value: ({ k }) => k.rn_no },
    { header: 'Customer', value: ({ c }) => c.customer_name }, { header: 'Civil / Military', value: ({ c }) => c.civ_mil }, { header: 'Customer WO', value: ({ c }) => c.customer_wo },
    { header: L('Komponen'), value: ({ c }) => c.description }, { header: 'P/N', value: ({ c }) => c.pn }, { header: 'S/N', value: ({ c }) => c.sn }, { header: 'Manufacturer', value: ({ c }) => c.manufacturer }, { header: L('Alasan customer'), value: ({ c }) => c.reason },
    { header: 'Job No.', value: ({ k }) => k.jo_no }, { header: L('Tgl JO'), value: ({ k }) => k.jo_date }, { header: 'ECD JO', value: ({ k }) => k.jo_ecd }, { header: L('Status JO'), value: ({ k }) => k.jo_status },
    { header: 'Main work', value: ({ k }) => k.main_work }, { header: 'Capability', value: ({ c }) => c.capability }, { header: 'Manual', value: ({ c }) => c.manual_ref }, { header: 'Scope', value: ({ c }) => c.scope }, { header: 'Shop', value: ({ c }) => c.shop },
    { header: 'Status', value: ({ c }) => c.status }, { header: L('Jenis komponen'), value: (r) => r.cat?.name }, { header: L('Tahap terakhir'), value: (r) => r.stage }, { header: 'Progress %', value: (r) => r.pct },
    ...PROD_STAGES.map((s): CsvColumn<UsReportRow> => ({ header: `${stageLabel(s)} %`, value: (r) => (applies(r, s) || pctOf(r.c, s) ? pctOf(r.c, s) : '') })),
    { header: 'Remarks PPIC', value: ({ c }) => c.stage_note }, { header: L('Update progress terakhir'), value: (r) => (r.updated ? localDay(r.updated) : '') }, { header: L('Diperbarui oleh'), value: (r) => r.updatedBy },
    { header: 'Target SVC', value: ({ c }) => c.target_svc }, { header: L('Sisa hari'), value: (r) => r.left }, { header: L('Jadwal'), value: (r) => sch[r.schedule] },
    { header: 'Mhrs plan', value: ({ c }) => c.mh_plan }, { header: 'Mhrs actual', value: ({ c }) => c.mh_actual },
    ...PROD_STAGES.flatMap((s): CsvColumn<UsReportRow>[] => [{ header: `Mhrs plan ${stageLabel(s)}`, value: ({ c }) => c.production_stages?.[s]?.plan }, { header: `Mhrs actual ${stageLabel(s)}`, value: ({ c }) => c.production_stages?.[s]?.actual }]),
    { header: L('MT terbuka'), value: ({ k }) => k.mt_open }, { header: L('Total MT'), value: ({ k }) => k.mt_total }, { header: 'Material Ticket', value: ({ k }) => mtText(k) }, ...linkCols('Link MT', mtUrls), { header: L('PO terbuka'), value: ({ k }) => k.po_open }, { header: 'Repair Order', value: ({ k }) => roText(k) }, ...linkCols('Link RO', roUrls), { header: L('PDR terbuka'), value: ({ k }) => k.pdr_open },
    { header: 'SVC', value: ({ c }) => c.svc }, { header: L('Tgl SVC'), value: ({ c }) => c.svc_date }, { header: L('Catatan SVC'), value: ({ c }) => c.svc_note },
    { header: 'DO No.', value: ({ k }) => k.dos.map((d) => d.no).join('; ') }, { header: L('Tgl DO'), value: ({ k }) => k.dos.map((d) => d.date).join('; ') },
  ]
}

/** CSV hanya teks: grafik ditulis sebagai batang karakter di bawah tabel, dipisah baris kosong supaya filter/tabel Excel hanya memuat data komponen. */
export function usReportCsvText(rows: UsReportRow[], history: UsHistory[], today: string, origin: string): string {
  const { weekly, points } = usTrend(rows, history, today); const bar = (v: number) => { const n = Math.round(Math.min(1, v) * 20); return '█'.repeat(n) + '░'.repeat(20 - n) }
  const pct = (v: number | null) => (v === null ? '' : Math.round(v * 1000) / 10); const top = Math.max(1, ...STATUSES.map((st) => rows.filter((r) => r.c.status === st).length))
  const block = (title: string, heads: string[], body: (string | number)[][]) => [title, toTsv(body, heads.map((header, i) => ({ header, value: (b: (string | number)[]) => b[i] })))].join('\r\n')
  const h = trendHeads(weekly); h[4] += ' %'
  return [toTsv(rows, usReportCsv(rows, origin)),
    // tanggal minggu tanpa tahun: Excel mengubahnya jadi tanggal, dan bentuk pendek muat di lebar kolom bawaan (tidak tampil ####)
    block(`${weekly ? L('Tren per minggu') : L('Tren per bulan')} (${fmtDate(points[0].end)} - ${fmtDate(today)})`, [...h, L('Grafik'), L('Perubahan (poin %)')], points.map((p, i) => {
      const prev = points[i - 1]?.progress ?? null; const d = p.progress === null || prev === null ? null : Math.round((p.progress - prev) * 1000) / 10
      return [weekly ? p.label.slice(0, -5) : p.label, p.received, p.completed, p.delivered, pct(p.progress), p.progress === null ? '' : bar(p.progress), d === null ? '' : d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${-d}` : '= 0']
    })),
    block(L('Progress per tahap produksi'), [L('Tahap'), `${L('Rata-rata progress')} %`, L('Grafik')], PROD_STAGES.map((st) => { const v = stageAvg(rows, st); return [stageLabel(st), pct(v), v === null ? '' : bar(v)] })),
    block(L('Posisi komponen per status'), ['Status', L('Jumlah'), L('Grafik')], STATUSES.map((st) => { const n = rows.filter((r) => r.c.status === st).length; return [st, n, bar(n / top)] })),
  ].join('\r\n\r\n')
}

// ---------------------------------------------------------------- Excel
const { INK, BAND, BRAND, BAR, RED, MUTED, WHITE, BLUE } = PALETTE
const HEAD_S: CellStyle = { bold: true, color: WHITE, fill: INK, border: 'all', wrap: true, h: 'center' }
const BODY: CellStyle = { border: 'all', h: 'left' }
const TOTAL: CellStyle = { bold: true, fill: BAND, border: 'total', h: 'left' }
const LINK: CellStyle = { color: BLUE, underline: true }
const C: CellStyle = { h: 'center' }, W: CellStyle = { wrap: true }, D: CellStyle = { fmt: 'date', h: 'center' }, N: CellStyle = { fmt: 'dec', h: 'right' }, I: CellStyle = { fmt: 'int', h: 'center' }, P: CellStyle = { fmt: 'pct', h: 'right' }

/** Kop: logo, nama perusahaan, judul, cakupan data. Mengembalikan baris pertama isi. */
function letterhead(s: ReportSheet, title: string, ctx: UsReportContext, col: number, last: number) {
  s.logo = { height: 66 }; Object.assign(s.heights, { 0: 15, 1: 21, 2: 15, 3: 15, 4: 6 })
  s.set(0, col, 'PT AVTEK TRANSUTAMA', { bold: true, color: MUTED }); s.set(1, col, title, { bold: true, size: 16, color: INK })
  s.set(2, col, `${L('Tanggal masuk')}: ${ctx.period}   |   ${L('Filter')}: ${ctx.filter}`, { color: MUTED, size: 9 })
  s.set(3, col, `${L('Data per')}: ${ctx.now}   |   ${L('Dibuat oleh')}: ${ctx.by}`, { color: MUTED, size: 9 })
  for (let c = 0; c <= last; c++) s.set(4, c, null, { border: 'bottom' })
  return 6
}

interface Col { h: string; w: number; v: (r: UsReportRow, i: number) => string | number | null | undefined; s?: CellStyle; bar?: boolean; total?: 'sum' | 'avg'; red?: (r: UsReportRow) => boolean; link?: (r: UsReportRow) => { url?: string; loc?: { sheet: ReportSheet; r: number; c: number } } | null }
interface Group { title: string; cols: Col[] }
const flat = (g: Group[]) => g.flatMap((x) => x.cols)

/** Tabel data: baris grup (bila lebih dari satu) + judul kolom, filter otomatis, baris/kolom beku, dan total yang mengikuti filter (SUBTOTAL). */
function table(s: ReportSheet, r0: number, groups: Group[], rows: UsReportRow[], rowH: number) {
  const cols = flat(groups); s.widths = cols.map((c) => c.w); const grouped = groups.length > 1
  if (grouped) {
    let c = 0
    for (const g of groups) { s.merge(r0, c, r0, c + g.cols.length - 1, g.title, { bold: true, fill: BAND, color: INK, border: 'all', h: 'center' }); c += g.cols.length }
    s.heights[r0] = 18; r0++
  }
  cols.forEach((c, i) => s.set(r0, i, c.h, HEAD_S)); s.heights[r0] = 32
  const a = r0 + 1, z = r0 + rows.length
  rows.forEach((r, ri) => {
    const linked = cols.filter((c) => c.link).map((c) => String(c.v(r, ri) ?? '').split('\n').length)      // satu baris teks per link
    s.heights[a + ri] = Math.min(400, Math.max(rowH, ...linked.map((n) => n * 14 + 4)))
    cols.forEach((c, i) => {
      const to = c.link?.(r); if (to) s.links.push({ r: a + ri, c: i, ...to })
      s.set(a + ri, i, c.v(r, ri), { ...BODY, ...c.s, ...(to ? LINK : {}), ...(c.red?.(r) ? { color: RED, bold: true } : {}) })
    })
  })
  cols.forEach((c, i) => { if (c.bar) s.bar(a, i, z, i, BAR) })
  const totalText = cols.every((c) => c.total !== 'avg') ? L('Total') : cols.every((c) => c.total !== 'sum') ? L('Rata-rata') : L('Total / rata-rata')
  if (rows.length && cols.some((c) => c.total)) s.heights[z + 1] = 20
  if (rows.length && cols.some((c) => c.total)) cols.forEach((c, i) => {
    const vals = c.total ? rows.map((r, ri) => c.v(r, ri)).filter((v): v is number => typeof v === 'number') : []
    if (!vals.length) return void s.set(z + 1, i, i === 2 ? totalText : null, TOTAL)
    const n = vals.reduce((x, v) => x + v, 0)
    s.set(z + 1, i, c.total === 'sum' ? n : n / vals.length, { ...TOTAL, ...c.s }, `SUBTOTAL(${c.total === 'sum' ? 109 : 101},${colName(i)}${a + 1}:${colName(i)}${z + 1})`)
  })
  s.filter = { r1: r0, c1: 0, r2: Math.max(r0, z), c2: cols.length - 1 }; s.freeze = { row: a, col: 4 }; s.titleRows = [grouped ? r0 - 1 : r0, r0]; s.landscape = true
}

const ident = (): Col[] => [
  { h: 'No.', w: 6, v: (_, i) => i + 1, s: C }, { h: 'Job No.', w: 19, v: ({ k }) => k.jo_no ?? '-' }, { h: L('Komponen'), w: 28, v: ({ c }) => c.description, s: { ...W, bold: true } },
  { h: 'P/N', w: 18, v: ({ c }) => c.pn }, { h: 'S/N', w: 14, v: ({ c }) => c.sn || '-' }, { h: 'Customer', w: 24, v: ({ c }) => c.customer_name, s: W },
]
const isLate = (r: UsReportRow) => r.schedule === 'late'

function summary(rows: UsReportRow[], ctx: UsReportContext) {
  const s = new ReportSheet(L('Ringkasan')); s.widths = [32, 13, 13, 16, 13, 13, 13]
  let r = letterhead(s, L('Laporan Progress US Component'), ctx, 1, 6)
  const act = rows.filter((x) => x.active), done = rows.filter((x) => usDone(x.c)), sent = rows.filter((x) => x.c.status === 'Delivered')
  const late = act.filter(isLate), rated = rows.filter((x) => x.schedule === 'done_ok' || x.schedule === 'done_late'), onTime = rated.filter((x) => x.schedule === 'done_ok')
  const tiles: [string, string | number, CellStyle?][] = [
    [L('Total komponen'), rows.length], [L('Masih dikerjakan'), act.length], [L('Selesai, belum dikirim'), done.length], [L('Sudah dikirim'), sent.length],
    [L('Rata-rata progress (masih dikerjakan)'), avg(act) ?? '-', { fmt: 'pct' }], [L('Lewat target SVC'), late.length, late.length ? { color: RED } : {}], [L('Belum ada JO'), act.filter((x) => !x.c.jo_id).length],
    [L('Selesai tepat waktu'), rated.length ? onTime.length / rated.length : '-', { fmt: 'pct' }],
  ]
  const at = [[0, 0], [1, 2], [3, 4], [5, 6]]
  tiles.forEach(([k, v, st], i) => {
    const [a, b] = at[i % 4]; const y = r + Math.floor(i / 4) * 2
    s.merge(y, a, y, b, k, { size: 9, color: MUTED, border: 'all', h: 'center', wrap: true }); s.merge(y + 1, a, y + 1, b, v, { size: 18, bold: true, color: INK, border: 'all', h: 'center', fmt: 'int', ...st })
    s.heights[y] = 18; s.heights[y + 1] = 30
  })
  r += 5
  const lateHead = L('Lewat target')
  const section = (title: string, note: string, heads: string[], body: (string | number | null)[][], fmts: (CellStyle | undefined)[], total?: (string | number | null)[]) => {
    s.set(r, 0, title, { bold: true, size: 12, color: BRAND }); s.heights[r] = 20; r++
    if (note) { s.set(r, 0, note, { size: 9, italic: true, color: MUTED }); r++ }
    heads.forEach((h, c) => s.set(r, c, h, c ? HEAD_S : { ...HEAD_S, h: 'left' })); s.heights[r] = 32; r++
    const a = r; first.push(a)
    for (const b of body) { b.forEach((v, c) => s.set(r, c, v ?? '-', { ...BODY, ...fmts[c], ...(heads[c] === lateHead && v ? { color: RED, bold: true } : {}) })); r++ }
    s.bar(a, 3, r - 1, 3, BAR)      // kolom ke-4 selalu "Rata-rata progress"
    if (total) { total.forEach((v, c) => s.set(r, c, v ?? '-', { ...TOTAL, ...fmts[c] })); r++ }
    r++
  }
  const lateN = (x: UsReportRow[]) => x.filter(isLate).length
  const first: number[] = []      // baris data pertama tiap bagian, dirujuk grafik
  const plan = (x: UsReportRow[]) => sum(x, (y) => Number(y.c.mh_plan) || 0), actual = (x: UsReportRow[]) => sum(x, (y) => Number(y.c.mh_actual) || 0)
  const avgHead = L('Rata-rata progress')

  section(L('Posisi komponen per status'), '', ['Status', L('Jumlah'), L('Porsi'), avgHead, lateHead, 'Mhrs plan', 'Mhrs actual'],
    STATUSES.map((st) => { const x = rows.filter((y) => y.c.status === st); return [st, x.length, share(x.length, rows.length), avg(x), lateN(x), plan(x), actual(x)] }),
    [W, I, P, P, I, N, N], [L('Total'), rows.length, rows.length ? 1 : null, avg(rows), late.length, plan(rows), actual(rows)])
  section(L('Progress per tahap produksi'), L('Hanya komponen yang masih dikerjakan. Tahap berbobot 0 pada jenis komponennya tidak dihitung.'), [L('Tahap'), L('Selesai'), L('Berjalan'), avgHead, L('Belum mulai'), 'Mhrs plan', 'Mhrs actual'],
    PROD_STAGES.map((st) => {
      const x = act.filter((y) => applies(y, st)); const v = x.map((y) => pctOf(y.c, st))
      return [stageLabel(st), v.filter((n) => n === 100).length, v.filter((n) => n > 0 && n < 100).length, stageAvg(rows, st), v.filter((n) => n === 0).length,
        sum(act, (y) => Number(y.c.production_stages?.[st]?.plan ?? 0)), sum(act, (y) => Number(y.c.production_stages?.[st]?.actual ?? 0))]
    }), [W, I, I, P, I, N, N])
  const by = (key: (x: UsReportRow) => string) => {
    const m = new Map<string, UsReportRow[]>(); for (const x of rows) { const k = key(x); const g = m.get(k); if (g) g.push(x); else m.set(k, [x]) }
    return [...m].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([k, x]) => { const y = x.filter((z) => z.active); return [k, x.length, y.length, avg(y), lateN(x), x.filter((z) => usDone(z.c)).length, x.filter((z) => z.c.status === 'Delivered').length] })
  }
  const heads = (k: string) => [k, L('Total'), L('Masih dikerjakan'), avgHead, lateHead, L('Selesai'), L('Dikirim')]; const f = [W, I, I, P, I, I, I]
  const tot = [L('Total'), rows.length, act.length, avg(act), late.length, done.length, sent.length]
  s.breaks.push(r)      // halaman cetak kedua: rekap per customer, shop, dan umur
  section(L('Rekap per customer'), L('Rata-rata progress dihitung dari komponen yang masih dikerjakan.'), heads('Customer'), by((x) => x.c.customer_name), f, tot)
  section(L('Rekap per shop'), L('Rata-rata progress dihitung dari komponen yang masih dikerjakan.'), heads('Shop'), by((x) => x.c.shop.trim() || L('Belum diisi')), f, tot)
  const ages: [string, number, number][] = [[L('0-30 hari'), 0, 30], [L('31-60 hari'), 31, 60], [L('61-90 hari'), 61, 90], [L('Lebih dari 90 hari'), 91, Infinity]]
  section(L('Umur komponen yang masih dikerjakan'), L('Dihitung sejak tanggal masuk.'), [L('Umur'), L('Jumlah'), L('Porsi'), avgHead, lateHead],
    ages.map(([k, a, b]) => { const x = act.filter((y) => y.age >= a && y.age <= b); return [k, x.length, share(x.length, act.length), avg(x), lateN(x)] }), [W, I, P, P, I])
  return { s, statusRow: first[0], stageRow: first[1] }
}

/** Grafik: tren per waktu (garis) serta posisi per tahap dan status (batang), dengan tabel angka tren di bawahnya. */
function chartSheet(rows: UsReportRow[], history: UsHistory[], ctx: UsReportContext, sum: ReturnType<typeof summary>) {
  const s = new ReportSheet(L('Grafik')); s.widths = Array(12).fill(14); s.landscape = true
  const r = letterhead(s, L('Grafik Progress US Component'), ctx, 2, 11); const { weekly, points } = usTrend(rows, history, ctx.today); const H = 15
  const t = r + 2 * (H + 1); const heads = trendHeads(weekly)
  s.set(t, 0, weekly ? L('Tren per minggu') : L('Tren per bulan'), { bold: true, size: 12, color: BRAND }); s.heights[t] = 20
  s.set(t + 1, 0, L('Rata-rata progress dihitung dari semua komponen yang sudah masuk, termasuk yang sudah selesai. Periode terakhir dihitung sampai hari laporan.'), { size: 9, italic: true, color: MUTED })
  heads.forEach((h, c) => s.set(t + 2, c, h, HEAD_S)); s.heights[t + 2] = 32; const a = t + 3, z = a + points.length - 1
  points.forEach((p, i) => [p.label, p.received, p.completed, p.delivered, p.progress].forEach((v, c) => s.set(a + i, c, v, { ...BODY, ...[C, I, I, I, P][c] })))
  const own = (c: number) => ({ sheet: s, c, r1: a, r2: z }); const from = (r1: number, n: number, c: number) => ({ sheet: sum.s, c, r1, r2: r1 + n - 1 })
  const place = (row: number, col: number) => ({ r1: r + row * (H + 1), r2: r + row * (H + 1) + H - 1, c1: col * 6, c2: col * 6 + 5 })
  s.charts = [
    { kind: 'line', title: weekly ? L('Tren rata-rata progress per minggu') : L('Tren rata-rata progress per bulan'), at: place(0, 0), cats: own(0), pct: true, series: [{ name: heads[4], values: own(4), color: BRAND, trend: L('Garis tren') }] },
    { kind: 'line', title: weekly ? L('Komponen masuk, selesai, dan dikirim per minggu') : L('Komponen masuk, selesai, dan dikirim per bulan'), at: place(0, 1), cats: own(0),
      series: [{ name: heads[1], values: own(1), color: INK, marker: 'square' }, { name: heads[2], values: own(2), color: BRAND }, { name: heads[3], values: own(3), color: BLUE, marker: 'triangle' }] },
    { kind: 'bar', title: L('Rata-rata progress per tahap (masih dikerjakan)'), at: place(1, 0), cats: from(sum.stageRow, PROD_STAGES.length, 0), pct: true, series: [{ name: heads[4], values: from(sum.stageRow, PROD_STAGES.length, 3), color: BRAND }] },
    { kind: 'bar', title: L('Jumlah komponen per status'), at: place(1, 1), cats: from(sum.statusRow, STATUSES.length, 0), series: [{ name: L('Jumlah'), values: from(sum.statusRow, STATUSES.length, 1), color: BRAND }] },
  ]
  return s
}

/** Semua MT dan RO, satu baris per dokumen dengan link masing-masing; at = baris pertama tiap komponen (dirujuk Register). */
function linkSheet(rows: UsReportRow[], ctx: UsReportContext) {
  const s = new ReportSheet(L('Link MT dan RO')); const at = new Map<string, number>()
  const cols: [string, number, CellStyle?][] = [[L('Dokumen'), 11, C], [L('Nomor'), 22], ['Status', 18, C], ['Link', 78, LINK], ['Job No.', 19], [L('Komponen'), 28, { ...W, bold: true }], ['P/N', 18], ['S/N', 14], ['Customer', 24, W]]
  const h = letterhead(s, L('Link MT dan RO per US Component'), ctx, 2, cols.length - 1); s.widths = cols.map((c) => c[1]); s.heights[h] = 24; cols.forEach((c, i) => s.set(h, i, c[0], HEAD_S)); let y = h
  for (const { c, k } of rows) {
    const docs = [...(k.mts ?? []).map((m, i) => ['MT', m.no, m.status, mtUrls(k, ctx.origin)[i]]), ...k.ros.filter((x) => x.id).map((x, i) => ['RO', x.no, x.status, roUrls(k, ctx.origin)[i]])]
    for (const d of docs) {
      y++; if (!at.has(`${c.id}${d[0]}`)) at.set(`${c.id}${d[0]}`, y)
      s.heights[y] = 20; [...d, k.jo_no ?? '-', c.description, c.pn, c.sn || '-', c.customer_name].forEach((v, i) => s.set(y, i, v, { ...BODY, ...cols[i][2] })); s.links.push({ r: y, c: 3, url: d[3] })
    }
  }
  if (y === h) s.set(h + 1, 0, L('Belum ada MT atau RO pada komponen di laporan ini.'), { italic: true, color: MUTED })
  s.filter = { r1: h, c1: 0, r2: y, c2: cols.length - 1 }; s.freeze = { row: h + 1, col: 0 }; s.titleRows = [h, h]; s.landscape = true
  /** Satu dokumen: link langsung. Lebih dari satu: Excel hanya mengizinkan satu link per sel, jadi menuju daftarnya di sheet ini. */
  const target = (r: UsReportRow, kind: 'MT' | 'RO') => { const u = (kind === 'MT' ? mtUrls : roUrls)(r.k, ctx.origin); return !u.length ? null : u.length === 1 ? { url: u[0] } : { loc: { sheet: s, r: at.get(`${r.c.id}${kind}`)!, c: 3 } } }
  return { s, target }
}

export function usReportSheets(rows: UsReportRow[], history: UsHistory[], ctx: UsReportContext): ReportSheet[] {
  const sch = schedules(); const sum = summary(rows, ctx); const sheets = [sum.s, chartSheet(rows, history, ctx, sum)]
  const add = (name: string, title: string, groups: Group[], data: UsReportRow[], rowH: number, empty = '', pagesWide = 1) => {
    const s = new ReportSheet(name); const r0 = letterhead(s, title, ctx, 2, flat(groups).length - 1); table(s, r0, groups, data, rowH); s.pagesWide = pagesWide
    if (!data.length && empty) s.set(s.freeze!.row, 0, empty, { italic: true, color: MUTED })
    sheets.push(s)
  }
  const docs = linkSheet(rows, ctx)
  const mhOf = (r: UsReportRow, s: string) => r.c.production_stages?.[s]

  add(L('Register Komponen'), L('Register US Component'), [
    { title: L('Komponen'), cols: [...ident(), { h: 'Customer WO', w: 16, v: ({ c }) => c.customer_wo, s: W }, { h: 'Civil / Military', w: 10, v: ({ c }) => c.civ_mil, s: C }, { h: 'Manufacturer', w: 16, v: ({ c }) => c.manufacturer, s: W }, { h: L('Alasan customer'), w: 22, v: ({ c }) => c.reason, s: W }] },
    { title: 'Progress', cols: [{ h: 'Status', w: 15, v: ({ c }) => c.status, s: C }, { h: 'Progress', w: 13, v: (r) => r.pct / 100, s: P, bar: true, total: 'avg' }, { h: L('Tahap terakhir'), w: 24, v: (r) => r.stage }, { h: 'Remarks PPIC', w: 34, v: ({ c }) => c.stage_note, s: W },
      { h: L('Update progress terakhir'), w: 18, v: (r) => xlDateTime(r.updated), s: { fmt: 'datetime', h: 'center' } }, { h: L('Diperbarui oleh'), w: 18, v: (r) => r.updatedBy, s: W }] },
    { title: L('Jadwal'), cols: [{ h: L('Tanggal masuk'), w: 13, v: ({ c }) => xlDate(c.received_date), s: D }, { h: L('Umur (hari)'), w: 10, v: (r) => r.age, s: I }, { h: 'Target SVC', w: 13, v: ({ c }) => xlDate(c.target_svc), s: D, red: isLate }, { h: L('Sisa hari'), w: 10, v: (r) => r.left, s: { fmt: 'days', h: 'center' } }, { h: L('Jadwal'), w: 20, v: (r) => sch[r.schedule], s: C, red: isLate }] },
    { title: L('Pekerjaan'), cols: [{ h: 'RN No.', w: 20, v: ({ k }) => k.rn_no }, { h: L('Tgl JO'), w: 13, v: ({ k }) => xlDate(k.jo_date), s: D }, { h: 'ECD JO', w: 13, v: ({ k }) => xlDate(k.jo_ecd), s: D }, { h: L('Status JO'), w: 10, v: ({ k }) => k.jo_status, s: C }, { h: 'Main work', w: 24, v: ({ k }) => k.main_work, s: W },
      { h: 'Capability', w: 12, v: ({ c }) => c.capability, s: C }, { h: 'Manual', w: 24, v: ({ c }) => c.manual_ref, s: W }, { h: 'Scope', w: 18, v: ({ c }) => c.scope, s: W }, { h: 'Shop', w: 14, v: ({ c }) => c.shop, s: C }, { h: L('Jenis komponen'), w: 16, v: (r) => r.cat?.name, s: W }] },
    { title: 'Man-hours', cols: [{ h: 'Plan', w: 10, v: ({ c }) => Number(c.mh_plan) || 0, s: N, total: 'sum' }, { h: 'Actual', w: 10, v: ({ c }) => Number(c.mh_actual) || 0, s: N, total: 'sum' }] },
    { title: L('Material dan subkontrak'), cols: [{ h: L('MT terbuka'), w: 10, v: ({ k }) => k.mt_open, s: I }, { h: L('Total MT'), w: 10, v: ({ k }) => k.mt_total, s: I }, { h: 'Material Ticket', w: 32, v: ({ k }) => mtText(k), s: W }, { h: 'Link MT', w: 78, v: ({ k }) => mtUrls(k, ctx.origin).join('\n'), s: W, link: (r) => docs.target(r, 'MT') }, { h: L('PO terbuka'), w: 10, v: ({ k }) => k.po_open, s: I }, { h: 'Repair Order', w: 36, v: ({ k }) => roText(k), s: W }, { h: 'Link RO', w: 86, v: ({ k }) => roUrls(k, ctx.origin).join('\n'), s: W, link: (r) => docs.target(r, 'RO') }, { h: L('PDR terbuka'), w: 10, v: ({ k }) => k.pdr_open, s: I }] },
    { title: L('Penyelesaian'), cols: [{ h: 'SVC', w: 14, v: ({ c }) => c.svc, s: C }, { h: L('Tgl SVC'), w: 13, v: ({ c }) => xlDate(c.svc_date), s: D }, { h: L('Catatan SVC'), w: 24, v: ({ c }) => c.svc_note, s: W }, { h: 'DO No.', w: 20, v: ({ k }) => k.dos.map((d) => d.no).join('; '), s: W }, { h: L('Tgl DO'), w: 13, v: ({ k }) => xlDate(k.dos[k.dos.length - 1]?.date), s: D }] },
  ], rows, 30, '', 4)
  sheets.push(docs.s)

  add(L('Progress per Tahap'), L('Progress per Tahap Produksi'), [
    { title: L('Komponen'), cols: [...ident(), { h: L('Jenis komponen'), w: 16, v: (r) => r.cat?.name ?? '-', s: W }] },
    { title: 'Progress', cols: [{ h: 'Status', w: 15, v: (r) => r.c.status, s: C }, { h: 'Total', w: 13, v: (r) => r.pct / 100, s: { ...P, bold: true }, bar: true, total: 'avg' },
      ...PROD_STAGES.map((s): Col => ({ h: stageLabel(s), w: 14, v: (r) => (applies(r, s) || pctOf(r.c, s) ? pctOf(r.c, s) / 100 : 'n/a'), s: P, bar: true, total: 'avg' }))] },
  ], rows, 28)

  const mhRows = rows.filter((r) => PROD_STAGES.some((s) => mhOf(r, s)?.plan != null || mhOf(r, s)?.actual != null))
  if (mhRows.length) add(L('Man-hours per Tahap'), L('Man-hours per Tahap Produksi'), [
    { title: L('Komponen'), cols: ident() },
    ...PROD_STAGES.map((s): Group => ({ title: stageLabel(s), cols: [{ h: 'Plan', w: 12, v: (r) => mhOf(r, s)?.plan ?? null, s: N, total: 'sum' }, { h: 'Actual', w: 12, v: (r) => mhOf(r, s)?.actual ?? null, s: N, total: 'sum' }] })),
  ], mhRows, 28)

  const why = new Map(rows.map((r) => [r, usIssues(r, ctx.today)])); const todo = rows.filter((r) => why.get(r)!.length).sort((a, b) => (a.left ?? 1e6) - (b.left ?? 1e6) || b.age - a.age)
  add(L('Perlu Tindak Lanjut'), L('Komponen yang Perlu Tindak Lanjut'), [{ title: '', cols: [
    ...ident(), { h: L('Yang perlu ditindaklanjuti'), w: 42, v: (r) => why.get(r)!.join('; '), s: W }, { h: 'Status', w: 15, v: ({ c }) => c.status, s: C }, { h: 'Progress', w: 13, v: (r) => r.pct / 100, s: P, bar: true },
    { h: 'Target SVC', w: 13, v: ({ c }) => xlDate(c.target_svc), s: D, red: isLate }, { h: L('Sisa hari'), w: 10, v: (r) => r.left, s: { fmt: 'days', h: 'center' } }, { h: L('Umur (hari)'), w: 10, v: (r) => r.age, s: I }, { h: 'Remarks PPIC', w: 36, v: ({ c }) => c.stage_note, s: W },
  ] }], todo, 30, L('Tidak ada komponen yang perlu ditindaklanjuti.'))

  // Riwayat: satu baris per update progress (audit trail), terbaru di atas
  const byId = new Map(rows.map((r) => [r.c.id, r])); const hist = history.filter((h) => byId.has(h.id)).sort((a, b) => b.at.localeCompare(a.at)); const hs = new ReportSheet(L('Riwayat Progress'))
  const hc: [string, number, (h: UsHistory, r: UsReportRow) => string | number | null | undefined, CellStyle?][] = [
    [L('Waktu'), 18, (h) => xlDateTime(h.at), { fmt: 'datetime', h: 'center' }], ['Job No.', 17, (_, r) => r.k.jo_no ?? '-'], [L('Komponen'), 28, (_, r) => r.c.description, { ...W, bold: true }], ['P/N', 18, (_, r) => r.c.pn], ['S/N', 14, (_, r) => r.c.sn || '-'],
    [L('Status sebelum'), 15, (h) => h.from, C], [L('Status sesudah'), 15, (h) => h.to, C], ['Progress', 13, (h) => (h.progress == null ? null : Number(h.progress) / 100), P], ['Mhrs actual', 12, (h) => (h.mh_actual == null ? null : Number(h.mh_actual)), N], ['Remarks PPIC', 44, (h) => h.note, W], [L('Diperbarui oleh'), 20, (h) => h.by, W]]
  const h0 = letterhead(hs, L('Riwayat Update Progress'), ctx, 2, hc.length - 1); hs.widths = hc.map((c) => c[1]); hs.heights[h0] = 24; hc.forEach((c, i) => hs.set(h0, i, c[0], HEAD_S))
  hist.forEach((h, ri) => { hs.heights[h0 + 1 + ri] = 28; hc.forEach((c, i) => hs.set(h0 + 1 + ri, i, c[2](h, byId.get(h.id)!), { ...BODY, ...c[3] })) })
  hs.bar(h0 + 1, 7, h0 + hist.length, 7, BAR); hs.filter = { r1: h0, c1: 0, r2: h0 + hist.length, c2: hc.length - 1 }; hs.freeze = { row: h0 + 1, col: 0 }; hs.titleRows = [h0, h0]; hs.landscape = true
  if (!hist.length) hs.set(h0 + 1, 0, L('Belum ada update progress.'), { italic: true, color: MUTED })
  sheets.push(hs)

  const kt = new ReportSheet(L('Keterangan')); kt.widths = [32, 90]; const k0 = letterhead(kt, L('Cara Membaca Laporan'), ctx, 1, 1)
  const defs: [string, string][] = [
    ['Progress', L('Jumlah % tiap tahap dikali bobot jenis komponennya. Bila jenis komponen belum dipilih, progress adalah rata-rata 9 tahap.')],
    [L('Tahap terakhir'), L('Tahap paling akhir yang sudah diisi progress-nya. Tahap sebelumnya bisa saja belum 100%.')],
    [L('Masih dikerjakan'), L('Semua status selain Completed dan Delivered. WPT / WSP setelah Penilaian SVC dihitung selesai.')],
    ['WIP / WAP / WPT / WSP', 'WIP = Work in Progress, WAP = Waiting Approval, WPT = Waiting Payment, WSP = Waiting Shipment.'],
    [L('Lewat target'), L('Komponen masih dikerjakan dan tanggal Target SVC sudah lewat.')],
    [L('Jatuh tempo dekat'), L(`Target SVC jatuh dalam ${SOON} hari ke depan.`)],
    [L('Selesai tepat waktu'), L('Tanggal SVC tidak melewati Target SVC. Komponen tanpa salah satu tanggal itu tidak dihitung.')],
    [L('Umur (hari)'), L('Sejak tanggal masuk sampai hari laporan, atau sampai tanggal DO bila sudah dikirim.')],
    [L('Progress lama tidak diperbarui'), L(`Tidak ada update progress lebih dari ${STALE} hari. Komponen di vendor tidak dihitung.`)],
    [L('PO terbuka'), L('PO dari MT milik JO komponen yang belum diterima penuh.')],
    [L('Baris total'), L('Mengikuti baris yang tampil bila tabel difilter di Excel.')],
    [L('Garis tren'), L('Garis lurus putus-putus yang dihitung Excel dari rata-rata progress; menunjukkan arah naik atau turun, bukan perkiraan tanggal selesai.')],
    ['Link MT / Link RO', L('Satu dokumen: klik langsung membuka halamannya. Lebih dari satu: klik menuju sheet Link MT dan RO, tempat tiap link dapat diklik atau disalin. Perlu login dan hak akses halaman tersebut.')],
    ['n/a', L('Tahap tidak berlaku untuk jenis komponen tersebut (bobot 0).')],
  ]
  kt.set(k0, 0, L('Istilah'), { ...HEAD_S, h: 'left' }).set(k0, 1, L('Arti'), { ...HEAD_S, h: 'left' })
  defs.forEach(([a, b], i) => { kt.heights[k0 + 1 + i] = b.length > 170 ? 44 : 30; kt.set(k0 + 1 + i, 0, a, { ...BODY, bold: true, wrap: true }).set(k0 + 1 + i, 1, b, { ...BODY, wrap: true }) })
  sheets.push(kt)
  return sheets
}

export const usReportXlsx = (rows: UsReportRow[], history: UsHistory[], ctx: UsReportContext, logo: Uint8Array) =>
  writeReport(usReportSheets(rows, history, ctx), { title: L('Laporan Progress US Component'), author: ctx.by, footer: `PT AVTEK TRANSUTAMA - ${L('Laporan Progress US Component')} - ${ctx.now}`, logo })

export const periodText = (from: string, to: string) => (from && to ? `${fmtDate(from)} - ${fmtDate(to)}` : from ? `${L('sejak')} ${fmtDate(from)}` : to ? `${L('sampai')} ${fmtDate(to)}` : L('semua tanggal'))
export const allText = () => L('semua')
