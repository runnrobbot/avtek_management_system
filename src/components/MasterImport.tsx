import { useMemo, useRef, useState } from 'react'
import { FilePreviewButton } from '@/components/FilePreview'
import { Download, FileSpreadsheet } from 'lucide-react'
import { sb } from '@/lib/supabase'
import { listAll, toDbError, type PageQuery } from '@/services/db'
import { cx } from '@/lib/format'
import { readTable } from '@/lib/xlsx'
import { downloadTemplate, exportMaster, importCols, planImport, type MasterSpec, type PlanRow, type PlanStatus, type Rec } from '@/lib/masterSheet'
import { Alert, Badge, Button } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { useUoms } from '@/lib/uom'

const STATUS: Record<PlanStatus, { label: string; tone: 'green' | 'blue' | 'neutral' | 'amber' | 'red' }> = {
  new: { label: 'Baru', tone: 'green' }, update: { label: 'Diperbarui', tone: 'blue' }, same: { label: 'Tidak berubah', tone: 'neutral' },
  exists: { label: 'Dilewati', tone: 'amber' }, error: { label: 'Error', tone: 'red' },
}
const PREVIEW_MAX = 300

/** Tombol Export Excel (semua yang dapat membuka halaman) dan Import Excel (yang boleh mengelola master). */
export function MasterIoButtons({ spec, can, query, onDone }: { spec: MasterSpec; can: boolean; query: Omit<PageQuery, 'table' | 'page' | 'pageSize'>; onDone: () => void }) {
  const toast = useToast(); const [busy, setBusy] = useState(false); const [imp, setImp] = useState(false)
  const doExport = async () => {
    setBusy(true)
    try {
      const rows = await listAll<Rec>({ ...query, table: spec.table, order: { col: spec.key, asc: true } }, 100000)
      if (!rows.length) return toast('warning', 'Tidak ada data untuk diekspor.')
      exportMaster(spec, rows)
      toast('success', `${spec.title} diekspor (${rows.length} baris).`)
    } catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <Button v="secondary" icon={Download} busy={busy} onClick={() => void doExport()}>Export Excel</Button>
    {can && <Button v="secondary" icon={FileSpreadsheet} onClick={() => setImp(true)}>Import Excel</Button>}
    {imp && <MasterImport spec={spec} onClose={() => setImp(false)} onDone={onDone} />}
  </>
}

/** Import master dari Excel/CSV: unduh template → pilih file → preview per baris → impor. */
export function MasterImport({ spec, onClose, onDone }: { spec: MasterSpec; onClose: () => void; onDone: () => void }) {
  useUoms()   // memuat daftar UOM untuk validasi kolom UOM file
  const picker = useRef<HTMLInputElement>(null)
  const [table, setTable] = useState<string[][] | null>(null); const [existing, setExisting] = useState<Rec[]>([])
  const [fileName, setFileName] = useState(''); const [file, setFile] = useState<File | null>(null); const [readErr, setReadErr] = useState(''); const [reading, setReading] = useState(false)
  const [update, setUpdate] = useState(false); const [filter, setFilter] = useState<PlanStatus | ''>('')
  const [busy, setBusy] = useState(false); const [result, setResult] = useState<{ ok: number; fail: string[] } | null>(null)

  const read = async (file: File) => {
    setReading(true); setReadErr(''); setTable(null); setResult(null); setFilter(''); setFileName(file.name); setFile(file)
    try {
      const [t, ex] = await Promise.all([readTable(file), listAll<Rec>({ table: spec.table, eq: spec.scope, order: { col: spec.key, asc: true } }, 100000)])
      if (!t.length) throw new Error('File kosong.')
      setTable(t); setExisting(ex)
    } catch (e) { setReadErr(e instanceof Error ? e.message : String(e)) } finally { setReading(false) }
  }
  const plan = useMemo(() => (table ? planImport(spec, table, existing, update) : null), [spec, table, existing, update])
  const count = (s: PlanStatus) => plan?.rows.filter((r) => r.status === s).length ?? 0
  const todo = plan?.rows.filter((r) => r.status === 'new' || r.status === 'update') ?? []
  const shown = (plan?.rows ?? []).filter((r) => !filter || r.status === filter)
  const keyHeader = spec.cols.find((c) => c.field === spec.key)!.header; const cols = importCols(spec)

  const run = async () => {
    setBusy(true); let ok = 0; const fail: string[] = []
    const label = (r: PlanRow) => `Baris ${r.line} (${String(r.data?.[spec.key] ?? '')})`
    const msg = (e: { code?: string; message: string }) => (e.code === '23505' ? `${keyHeader} atau kode sudah terdaftar.` : e.message)
    const news = todo.filter((r) => r.status === 'new')
    for (let i = 0; i < news.length; i += 200) {
      const batch = news.slice(i, i + 200)
      const { error } = await sb().from(spec.table).insert(batch.map((r) => ({ ...spec.scope, ...r.data! })))
      if (!error) { ok += batch.length; continue }
      for (const r of batch) { const { error: e } = await sb().from(spec.table).insert({ ...spec.scope, ...r.data! }); if (e) fail.push(`${label(r)}: ${msg(toDbError(e))}`); else ok++ }
    }
    const ups = todo.filter((r) => r.status === 'update')
    for (let i = 0; i < ups.length; i += 8) {
      await Promise.all(ups.slice(i, i + 8).map(async (r) => {
        const data = { ...r.data! }; delete data[spec.key]
        const { error } = await sb().from(spec.table).update(data).eq('id', r.id!)
        if (error) fail.push(`${label(r)}: ${msg(toDbError(error))}`); else ok++
      }))
    }
    setBusy(false); setResult({ ok, fail }); if (ok) onDone()
  }

  return (
    <Modal open onClose={onClose} size="xl" title={`Import ${spec.title}`}
      footer={<><Button v="secondary" onClick={onClose}>Tutup</Button><Button busy={busy} disabled={!todo.length || !!result} onClick={() => void run()}>{`Impor ${todo.length} data`}</Button></>}>
      <div className="space-y-4 text-[13px]">
        <ol className="list-decimal space-y-1 pl-5 text-ink-700">
          <li>Unduh template lalu isi data pada sheet "Data"; keterangan tiap kolom ada di sheet "Petunjuk". File hasil Export Excel juga dapat dipakai.</li>
          <li>Pilih file .xlsx atau .csv, lalu periksa preview. Baris berstatus Error tidak diimpor.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <Button v="secondary" icon={Download} onClick={() => downloadTemplate(spec)}>Download template</Button>
          <input ref={picker} type="file" className="hidden" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
          <Button icon={FileSpreadsheet} busy={reading} disabled={busy} onClick={() => picker.current?.click()}>Pilih file</Button>
          {fileName && <span className="truncate text-ink-500">{fileName}</span>}<FilePreviewButton file={file} />
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-500" checked={update} disabled={!!result} onChange={(e) => setUpdate(e.target.checked)} />
          {`Perbarui data yang sudah terdaftar (dicocokkan dengan ${keyHeader}); sel kosong tidak mengubah data lama`}</label>

        {readErr && <Alert kind="error" title="File tidak dapat dibaca">{readErr}</Alert>}
        {plan && plan.missing.length > 0 && <Alert kind="error" title="Kolom wajib tidak ditemukan">{`File harus memuat kolom: ${plan.missing.join(', ')}. Gunakan template yang disediakan.`}</Alert>}
        {result && <Alert kind={result.fail.length ? 'warn' : 'success'} title={`${result.ok} data berhasil diimpor.`}>
          {result.fail.length > 0 && <><p>{`${result.fail.length} data gagal:`}</p><ul className="max-h-40 list-disc overflow-auto pl-5">{result.fail.slice(0, 100).map((x) => <li key={x}>{x}</li>)}</ul></>}</Alert>}

        {plan && plan.rows.length > 0 && <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink-700">{`Preview ${plan.rows.length} baris:`}</span>
            {(['new', 'update', 'same', 'exists', 'error'] as PlanStatus[]).filter((s) => count(s) > 0).map((s) => (
              <button key={s} type="button" onClick={() => setFilter(filter === s ? '' : s)} className={cx('rounded-full', filter === s && 'ring-2 ring-brand-400')}>
                <Badge tone={STATUS[s].tone}>{STATUS[s].label}<span className="tabular">{count(s)}</span></Badge></button>))}
            {filter && <button type="button" className="text-xs text-brand-700 underline" onClick={() => setFilter('')}>Tampilkan semua</button>}
          </div>
          <div className="max-h-[45dvh] overflow-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead className="sticky top-0 bg-ink-50 text-ink-600"><tr>
                <th className="px-2 py-1.5 font-semibold">Baris</th><th className="px-2 py-1.5 font-semibold">Status</th>
                <th className="px-2 py-1.5 font-semibold">Keterangan</th>
                {cols.map((c) => <th key={c.field} className="px-2 py-1.5 font-semibold">{c.header}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-ink-100">
                {shown.slice(0, PREVIEW_MAX).map((r) => <tr key={r.line} className={r.status === 'error' ? 'bg-signal-50/60' : undefined}>
                  <td className="px-2 py-1 tabular text-ink-500">{r.line}</td>
                  <td className="px-2 py-1"><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></td>
                  <td className={cx('max-w-80 whitespace-normal px-2 py-1', r.status === 'error' ? 'font-medium text-signal-700' : 'text-ink-500')}>{r.note ?? ''}</td>
                  {cols.map((c) => <td key={c.field} className={cx('max-w-56 truncate px-2 py-1', c.field === spec.key && 'font-mono font-medium')} title={r.raw[c.field]}>{r.raw[c.field] || <span className="text-ink-300">-</span>}</td>)}
                </tr>)}
              </tbody>
            </table>
          </div>
          {shown.length > PREVIEW_MAX && <p className="text-xs text-ink-500">{`Menampilkan ${PREVIEW_MAX} dari ${shown.length} baris; semua baris valid tetap diimpor.`}</p>}
        </div>}
        {plan && !plan.missing.length && !plan.rows.length && <Alert kind="warn">Tidak ada baris data di file.</Alert>}
      </div>
    </Modal>
  )
}
