import { useMemo, useRef, useState } from 'react'
import { FilePreviewButton } from '@/components/FilePreview'
import { useNavigate } from 'react-router'
import { FileSpreadsheet, Gauge, History, Save, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { listAll, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { cx, fmtDate, fmtDateTime } from '@/lib/format'
import { readBook } from '@/lib/xlsx'
import { findLegacySheet, LEGACY_COLS, LEGACY_DONE, legacyRows, type LegacyRow } from '@/lib/usLegacyImport'
import type { ProductionProgress, StageMh, UsLegacy } from '@/lib/types'
import { Alert, Badge, Button, Card, EmptyState, Field, KV, KVGrid } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { ConfirmDialog, Modal, useToast } from '@/components/ui/overlay'
import { CategorySelect, PctBar, StageChart, StagePctInputs, stagePct, useProgressCategories } from '@/components/ProgressChart'

const KIND = { us: 'US Component', legacy: 'Pekerjaan lama' } as const
const LEGACY_STATUSES = ['WIP', 'A/S', 'A/P', ...LEGACY_DONE]

/** Progress seluruh komponen yang masih dikerjakan (US Component + pekerjaan lama): rata-rata keseluruhan dan per komponen. */
export function ProgressBoard() {
  const nav = useNavigate(); const [q, setQ] = useState(''); const [kind, setKind] = useState(''); const [shop, setShop] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const { data, error, loading, reload } = useAsync(() => listAll<ProductionProgress>({ table: 'v_production_progress', order: { col: 'pct', asc: true } }, 5000), [])
  const shops = useMemo(() => [...new Set((data ?? []).map((r) => r.shop).filter(Boolean))].sort(), [data])
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data ?? []).filter((r) => (!kind || r.kind === kind) && (!shop || r.shop === shop)
      && (!s || [r.description, r.pn, r.sn, r.customer, r.job_no, r.stage_note].some((v) => (v ?? '').toLowerCase().includes(s))))
  }, [data, q, kind, shop])
  const avg = rows.length ? Math.round((rows.reduce((n, r) => n + Number(r.pct), 0) / rows.length) * 10) / 10 : 0
  const cols: Column<ProductionProgress>[] = [
    { key: 'comp', header: 'Komponen', mobile: 'title', cell: (r) => <><b>{r.description || r.pn}</b><span className="block font-mono text-[11.5px] text-ink-500">{r.pn} · SN {r.sn || '-'}</span></> },
    { key: 'ps', header: 'PIC Sales', cell: (r) => r.pic_sales || '-' },
    { key: 'pp', header: 'PIC Shop', cell: (r) => r.pic_shop || '-' },
    { key: 'cust', header: 'Customer · Job', cell: (r) => <>{r.customer || '-'}<span className="block font-mono text-[11.5px] text-ink-500">{r.job_no || 'Belum ada JO'}</span></> },
    { key: 'st', header: 'Status', cell: (r) => <span className="flex flex-col items-start gap-1"><Badge>{r.status}</Badge><Badge tone={r.kind === 'us' ? 'brand' : 'neutral'}>{KIND[r.kind]}</Badge></span> },
    { key: 'pct', header: 'Progress', cell: (r) => <div className="min-w-44"><PctBar pct={Number(r.pct)} label={r.description} /><span className="mt-0.5 block text-[11.5px] text-ink-500">{r.category_name ? `Bobot ${r.category_name}` : 'Rata-rata (jenis belum dipilih)'}</span></div> },
    { key: 'rm', header: 'Remarks PPIC', cell: (r) => <span className="text-[12.5px]">{r.stage_note || '-'}</span> },
    { key: 'tgt', header: 'Target SVC', cell: (r) => fmtDate(r.target_svc) },
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-ink-100 bg-white p-4 lg:col-span-2">
          <div className="text-xs text-ink-500">Progress keseluruhan (rata-rata komponen yang tampil)</div>
          <div className="mt-1 font-display text-3xl font-bold tabular">{data ? `${avg}%` : '…'}</div>
          <PctBar pct={avg} label="Progress keseluruhan" className="mt-2" />
        </div>
        {(['us', 'legacy'] as const).map((k) => <div key={k} className="rounded-xl border border-ink-100 bg-white p-4">
          <div className="text-xs text-ink-500">{KIND[k]} dikerjakan</div>
          <div className="mt-1 text-2xl font-semibold tabular">{data ? rows.filter((r) => r.kind === k).length : '…'}</div>
        </div>)}
      </div>
      <Card pad={false}>
        <Toolbar><SearchInput value={q} onChange={setQ} placeholder="Komponen, PN, SN, customer, job, remarks" />
          <FilterSelect label="Sumber" value={kind} onChange={setKind} options={[{ value: 'us', label: KIND.us }, { value: 'legacy', label: KIND.legacy }]} />
          <FilterSelect label="Shop" value={shop} onChange={setShop} options={shops} /></Toolbar>
        <DataTable columns={cols} rows={rows} loading={loading} error={error} retry={reload} onRowClick={(r) => (r.kind === 'us' ? nav(`/us/${r.id}`) : setOpen(r.id))}
          empty={<EmptyState icon={Gauge} title="Tidak ada komponen yang sedang dikerjakan" />} />
      </Card>
      {open && <LegacyModal id={open} onClose={() => setOpen(null)} onDone={reload} />}
    </div>
  )
}

/** Register pekerjaan lama (import rekap INCOMING US): seluruh baris termasuk yang sudah selesai. */
export function LegacyRegister() {
  const { role } = useAuth(); const [st, setSt] = useState('1'); const [open, setOpen] = useState<string | null>(null); const [imp, setImp] = useState(false); const cats = useProgressCategories()
  const t = useServerTable<UsLegacy>({ table: 'us_legacy', searchCols: ['rn_no', 'job_no', 'mt_no', 'customer', 'description', 'pn', 'sn', 'customer_wo'], eq: { active: st === '' ? '' : st === '1' }, defaultSort: { col: 'date_input', asc: false } })
  const cols: Column<UsLegacy>[] = [
    { key: 'comp', header: 'Komponen', mobile: 'title', cell: (r) => <><b>{r.description || r.pn}</b><span className="block font-mono text-[11.5px] text-ink-500">{r.pn} · SN {r.sn || '-'}</span></> },
    { key: 'date', header: 'Masuk', sortKey: 'date_input', cell: (r) => fmtDate(r.date_input) },
    { key: 'cust', header: 'Customer', cell: (r) => r.customer || '-' },
    { key: 'ref', header: 'RN · MT · Job', cell: (r) => <span className="font-mono text-[11.5px]">{[r.rn_no, r.mt_no, r.job_no].map((x) => x || '-').join(' · ')}</span> },
    { key: 'st', header: 'Status', sortKey: 'status', cell: (r) => <Badge>{r.status}</Badge> },
    { key: 'pct', header: 'Progress', cell: (r) => <div className="min-w-36"><PctBar pct={stagePct(r.production_stages, cats.weightsOf(r.progress_category_id))} /></div> },
    { key: 'rm', header: 'Remarks', cell: (r) => <span className="text-[12.5px]">{r.stage_note || r.remarks || '-'}</span> },
  ]
  return (
    <>
      <Alert kind="info" title="Pekerjaan lama — monitoring saja">Komponen yang sudah dikerjakan sebelum sistem dipakai, dari rekap INCOMING US. Nomor RN / MT / Job hanya teks dan tidak membuat dokumen atau stok. Komponen baru tetap wajib lewat Receiving Notice US lengkap. Status SVC, C/O, dan U/S dianggap selesai.</Alert>
      <Card pad={false}>
        <Toolbar><SearchInput value={t.search} onChange={t.setSearch} placeholder="RN, MT, Job, customer, PN, SN" />
          <FilterSelect label="Pengerjaan" value={st} onChange={setSt} options={[{ value: '1', label: 'Masih dikerjakan' }, { value: '0', label: 'Selesai' }]} />
          {canDo(role, 'jo.create') && <Button v="secondary" icon={FileSpreadsheet} onClick={() => setImp(true)}>Import Excel</Button>}</Toolbar>
        <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={(r) => setOpen(r.id)}
          empty={<EmptyState icon={History} title="Belum ada pekerjaan lama">PPIC dapat mengimpor rekap INCOMING US (tombol Import Excel).</EmptyState>} />
        <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
      </Card>
      {open && <LegacyModal id={open} onClose={() => setOpen(null)} onDone={t.reload} />}
      {imp && <LegacyImport onClose={() => setImp(false)} onDone={t.reload} />}
    </>
  )
}

function LegacyModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { role } = useAuth(); const toast = useToast(); const act = useAction()
  const { data: r, error } = useAsync(async () => (await listAll<UsLegacy>({ table: 'us_legacy', eq: { id }, order: { col: 'id', asc: true } }, 1))[0] ?? null, [id], { live: false })
  const [f, setF] = useState<{ status: string; stages: Record<string, StageMh>; note: string; cat: string } | null>(null); const [del, setDel] = useState(false)
  const canEdit = canDo(role, 'us.progress'); const cats = useProgressCategories()
  if (r && !f) setF({ status: r.status, stages: { ...r.production_stages }, note: r.stage_note, cat: r.progress_category_id ?? '' })
  const fCat = f?.cat ? cats.byId.get(f.cat) ?? null : null
  const save = async () => {
    if (!r || !f) return
    if ((f.cat || null) !== r.progress_category_id) await rpc('progress_set_category', { p_kind: 'legacy', p_id: id, p_category: f.cat || null })
    await rpc('us_legacy_progress', { p_id: id, p_status: f.status, p_stages: f.stages, p_note: f.note })
  }
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); onDone(); onClose() } catch (e) { toast('error', (e as Error).message) } })
  return (
    <Modal open onClose={onClose} size="lg" title={r ? `${r.description || r.pn} · SN ${r.sn || '-'}` : 'Pekerjaan lama'}
      footer={<>{role === 'maintenance_manager' && r && <Button v="ghost" icon={Trash2} onClick={() => setDel(true)}>Hapus</Button>}<Button v="secondary" onClick={onClose}>Tutup</Button>
        {canEdit && f && <Button icon={Save} busy={act.busy} onClick={() => void run(save, 'Progress disimpan.')}>Simpan progress</Button>}</>}>
      {error && <Alert kind="error">{error.message}</Alert>}
      {r && f && <div className="space-y-4">
        <KVGrid>
          <KV k="Customer" v={r.customer} /><KV k="RN" v={r.rn_no} mono /><KV k="MT" v={r.mt_no} mono /><KV k="Job No." v={r.job_no} mono />
          <KV k="Shop / Scope" v={[r.shop, r.scope].filter(Boolean).join(' · ')} /><KV k="Cap / No Cap" v={r.capability} /><KV k="Masuk" v={fmtDate(r.date_input)} /><KV k="Estimate (SVC)" v={fmtDate(r.estimate_svc)} />
          <KV k="Man hours plan / act" v={`${r.mh_plan ?? '-'} / ${r.mh_actual ?? '-'}`} /><KV k="Remarks rekap" v={r.remarks} /><KV k="WO customer" v={r.customer_wo} /><KV k="Diperbarui" v={`${fmtDateTime(r.updated_at)} · ${r.updated_by_name}`} />
        </KVGrid>
        <StageChart stages={f.stages} category={fCat} />
        {canEdit ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Jenis komponen" className="sm:col-span-3" hint={cats.error ? cats.error.message : 'Menentukan bobot % tiap tahap. Belum dipilih = rata-rata 9 tahap.'}>{(fid) =>
              <CategorySelect id={fid} value={f.cat} onChange={(v) => setF({ ...f, cat: v })} list={cats.list} />}</Field>
            <Field label="Status">{(fid) => <><input id={fid} list="legacy-status" className="input uppercase" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} /><datalist id="legacy-status">{LEGACY_STATUSES.map((s) => <option key={s} value={s} />)}</datalist></>}</Field>
            <Field label="Remarks PPIC (rapat produksi)" className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
          </div>
          <StagePctInputs value={f.stages} onChange={(v) => setF({ ...f, stages: v })} weights={fCat?.weights} />
        </> : f.note && <p className="rounded-lg bg-ink-50 p-2.5 text-[13px]"><b>Remarks PPIC:</b> {f.note}</p>}
      </div>}
      <ConfirmDialog open={del} title="Hapus pekerjaan lama" tone="danger" busy={act.busy} onClose={() => setDel(false)} onConfirm={() => void run(() => rpc('us_legacy_delete', { p_id: id }), 'Pekerjaan lama dihapus.')}>
        <p>Baris hasil import ini dihapus dari register beserta progress-nya. Gunakan bila baris salah import.</p>
      </ConfirmDialog>
    </Modal>
  )
}

const BATCH = 300
function LegacyImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast(); const picker = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<LegacyRow[] | null>(null); const [info, setInfo] = useState(''); const [file, setFile] = useState<File | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ inserted: number; updated: number } | null>(null)
  const read = async (file: File) => {
    setErr(''); setRows(null); setRes(null); setBusy(true); setFile(file)
    try {
      const f = findLegacySheet(await readBook(file))
      if (!f) throw new Error(`Kolom wajib tidak ditemukan: ${LEGACY_COLS.filter((c) => c.required).map((c) => c.header).join(', ')}.`)
      setRows(legacyRows(f.sheet.rows, f.row, f.idx)); setInfo(`${file.name} · sheet ${f.sheet.name}`)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const ok = rows?.filter((r) => r.status === 'ok') ?? []; const bad = rows?.filter((r) => r.status === 'error') ?? []; const warn = ok.filter((r) => r.note)
  const run = async () => {
    setBusy(true); setErr(''); const tot = { inserted: 0, updated: 0 }
    try {
      for (let i = 0; i < ok.length; i += BATCH) { const x = await rpc<{ inserted: number; updated: number }>('us_legacy_import', { p_rows: ok.slice(i, i + BATCH).map((r) => r.data) }); tot.inserted += x.inserted; tot.updated += x.updated }
      setRes(tot); toast('success', `${tot.inserted} baru, ${tot.updated} diperbarui.`); onDone()
    } catch (e) { setErr(`${(e as Error).message}${tot.inserted + tot.updated ? ` — ${tot.inserted + tot.updated} baris sebelumnya sudah tersimpan; import ulang aman (baris yang sama diperbarui).` : ''}`) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="xl" title="Import pekerjaan lama (rekap INCOMING US)"
      footer={<><Button v="secondary" onClick={onClose}>Tutup</Button><Button busy={busy} disabled={!ok.length || !!res} onClick={() => void run()}>{`Impor ${ok.length} baris`}</Button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-700">Sheet dan baris judul dicari otomatis; wajib kolom Number Receiving Notice, Part Number, dan Job Number. Baris dicocokkan dengan RN + Part Number + Serial Number: import ulang memperbarui isian rekap tanpa menimpa progress % dan remarks PPIC.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={picker} type="file" className="hidden" accept=".xlsx,.csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
          <Button icon={FileSpreadsheet} busy={busy && !rows} onClick={() => picker.current?.click()}>Pilih file</Button>{info && <span className="text-ink-500">{info}</span>}<FilePreviewButton file={file} />
        </div>
        {err && <Alert kind="error">{err}</Alert>}
        {res && <Alert kind="success" title={`${res.inserted} pekerjaan baru, ${res.updated} diperbarui.`} />}
        {rows && <>
          <div className="flex flex-wrap gap-2"><Badge tone="green">{`Siap ${ok.length}`}</Badge>{warn.length > 0 && <Badge tone="amber">{`Ada isian dikosongkan ${warn.length}`}</Badge>}{bad.length > 0 && <Badge tone="red">{`Error ${bad.length}`}</Badge>}</div>
          <div className="max-h-[45dvh] overflow-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead className="sticky top-0 bg-ink-50 text-ink-600"><tr>{['Baris', 'RN', 'Customer', 'Description', 'PN', 'SN', 'Job', 'Status', 'Keterangan'].map((x) => <th key={x} className="px-2 py-1.5 font-semibold">{x}</th>)}</tr></thead>
              <tbody className="divide-y divide-ink-100">{[...bad, ...warn, ...ok.filter((r) => !r.note)].slice(0, 300).map((r) => (
                <tr key={r.line} className={r.status === 'error' ? 'bg-signal-50/60' : undefined}>
                  <td className="px-2 py-1 tabular text-ink-500">{r.line}</td><td className="px-2 py-1 font-mono">{r.data.rn_no}</td><td className="px-2 py-1">{r.data.customer}</td>
                  <td className="max-w-48 truncate px-2 py-1">{r.data.description}</td><td className="px-2 py-1 font-mono">{r.data.pn}</td><td className="px-2 py-1 font-mono">{r.data.sn}</td>
                  <td className="px-2 py-1 font-mono">{r.data.job_no}</td><td className="px-2 py-1">{r.data.status || 'WIP'}</td>
                  <td className={cx('px-2 py-1', r.status === 'error' ? 'text-signal-700' : 'text-ink-500')}>{r.note ?? ''}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </>}
      </div>
    </Modal>
  )
}
