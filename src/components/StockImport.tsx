import { useMemo, useRef, useState } from 'react'
import { FilePreviewButton } from '@/components/FilePreview'
import { Download, FileSpreadsheet, Send, UserPlus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { must, rpc, toDbError } from '@/services/db'
import { canDo } from '@/lib/roles'
import { cx, fmtQty, today } from '@/lib/format'
import { downloadXlsx, readBook, type SheetTable } from '@/lib/xlsx'
import { exportMaster, PN_SPEC } from '@/lib/masterSheet'
import { findStockSheet, missingAltLinks, newMasterPns, planStock, pnKey, splitPns, STOCK_COLS, stockLots, stockTemplate, type StockRow, type StockRowStatus } from '@/lib/stockImport'
import { Alert, Badge, Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { useUoms } from '@/lib/uom'

type MasterPn = { id: string; pn: string; alt_pn: string; active: boolean }
/** PN OEM + PN alternate dari baris valid (dicek ke Master). */
const codesOf = (rows: StockRow[]) => rows.filter((r) => r.status === 'ok').flatMap((r) => [r.pn, ...splitPns(r.alt)])
const BATCH = 300   // baris per dokumen Saldo Awal (menghindari batas waktu query)
const PREVIEW_MAX = 300
const STATUS: Record<StockRowStatus | 'nopn', { label: string; tone: 'green' | 'amber' | 'red' }> = {
  ok: { label: 'Siap', tone: 'green' }, nopn: { label: 'PN belum terdaftar', tone: 'red' }, skip: { label: 'Dilewati', tone: 'amber' }, error: { label: 'Error', tone: 'red' },
}

/** Import stok awal (Saldo Awal / OPENING) dari rekap Store; satu baris dapat memuat qty PN OEM dan qty PN alternate. */
export function StockImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  useUoms()   // memuat daftar UOM untuk validasi kolom UOM file
  const { role } = useAuth(); const toast = useToast(); const picker = useRef<HTMLInputElement>(null)
  const canPn = canDo(role, 'pn.manage'); const canPost = canDo(role, 'so.create')
  const [book, setBook] = useState<SheetTable[] | null>(null); const [sheet, setSheet] = useState(''); const [fileName, setFileName] = useState(''); const [file, setFile] = useState<File | null>(null)
  const [master, setMaster] = useState<Map<string, MasterPn>>(new Map()); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [h, setH] = useState({ reference: '', so_date: today() }); const [filter, setFilter] = useState<StockRowStatus | 'nopn' | ''>('')
  const [done, setDone] = useState<{ docs: string[]; lots: number; fail?: string } | null>(null)

  const loadMaster = async (codes: string[]) => {
    const all = [...new Set(codes.flatMap((c) => [c.trim(), pnKey(c)]))]; const found: MasterPn[] = []
    for (let i = 0; i < all.length; i += 200) found.push(...await must<MasterPn[]>(sb().from('part_numbers').select('id, pn, alt_pn, active').in('pn', all.slice(i, i + 200))))
    setMaster(new Map(found.map((p) => [pnKey(p.pn), p])))
  }
  const sel = useMemo(() => { const s = book?.find((x) => x.name === sheet); return s ? findStockSheet([s]) ?? { sheet: s, row: -1, idx: null } : null }, [book, sheet])
  const rows = useMemo(() => (sel?.idx ? planStock(sel.sheet.rows, sel.row, sel.idx) : []), [sel])
  const lots = useMemo(() => stockLots(rows), [rows])
  const known = useMemo(() => new Set(master.keys()), [master])
  const nopnLines = useMemo(() => new Set(lots.filter((l) => !master.get(pnKey(l.pn))?.active).map((l) => l.line)), [lots, master])
  const statusOf = (r: (typeof rows)[number]) => (r.status === 'ok' && nopnLines.has(r.line) ? 'nopn' : r.status)
  const newPns = useMemo(() => newMasterPns(rows, known), [rows, known])
  const links = useMemo(() => missingAltLinks(rows, master), [rows, master])
  const ready = lots.filter((l) => !nopnLines.has(l.line))
  const count = (s: StockRowStatus | 'nopn') => rows.filter((r) => statusOf(r) === s).length
  const shown = rows.filter((r) => !filter || statusOf(r) === filter)

  const read = async (file: File) => {
    setErr(''); setBook(null); setDone(null); setFilter(''); setFileName(file.name); setFile(file); setBusy(true)
    try {
      const b = await readBook(file); const f = findStockSheet(b)
      if (!f) throw new Error(`Kolom wajib tidak ditemukan di sheet mana pun: ${STOCK_COLS.filter((c) => c.required).map((c) => c.header).join(', ')}.`)
      setBook(b); setSheet(f.sheet.name)
      await loadMaster(codesOf(planStock(f.sheet.rows, f.row, f.idx)))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const changeSheet = async (name: string) => {
    setSheet(name); setFilter(''); const s = book?.find((x) => x.name === name); const f = s && findStockSheet([s]); if (!f) return
    setBusy(true); try { await loadMaster(codesOf(planStock(f.sheet.rows, f.row, f.idx))) } finally { setBusy(false) }
  }
  // Engineering / MM: daftarkan PN baru dan lengkapi Alt. PN pada PN OEM yang sudah ada
  const register = async () => {
    setBusy(true); setErr('')
    try {
      const ok = newPns.filter((p) => p.category && p.description)
      for (let i = 0; i < ok.length; i += 200) {
        const { error } = await sb().from('part_numbers').insert(ok.slice(i, i + 200).map((p) => ({ pn: p.pn, description: p.description, category: p.category, uom: p.uom, alt_pn: p.alt_pn, effectivity: p.effectivity })))
        if (error) throw toDbError(error)
      }
      for (const l of links) { const { error } = await sb().from('part_numbers').update({ alt_pn: l.alt_pn }).eq('id', l.id); if (error) throw toDbError(error) }
      toast('success', `${ok.length} PN baru didaftarkan; ${links.length} PN OEM dilengkapi Alt. PN.`)
      await loadMaster(codesOf(rows))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const post = async () => {
    setErr('')
    if (!h.reference.trim()) return setErr('Referensi wajib diisi (mis. REKAP STORE BIZHUB per tanggal).')
    setBusy(true); const docs: string[] = []; const n = Math.ceil(ready.length / BATCH)
    try {
      for (let k = 0; k < n; k++) {
        const part = ready.slice(k * BATCH, (k + 1) * BATCH)
        const id = await rpc<string>('stock_opening_create', { p: { reference: n > 1 ? `${h.reference.trim()} (${k + 1}/${n})` : h.reference.trim(), so_date: h.so_date, note: `Import ${fileName} · sheet ${sheet}` },
          p_lines: part.map((l) => ({ part_number_id: master.get(pnKey(l.pn))!.id, qty: l.qty, uom: l.uom, sn: l.sn, batch_lot: l.batch_lot, condition: l.condition, expiry_date: l.expiry_date || null, store_location: l.store_location, rack: l.rack, status: 'Available' })) })
        const { data } = await sb().from('stock_openings').select('no').eq('id', id).maybeSingle(); docs.push((data as { no: string } | null)?.no ?? id)
      }
      setDone({ docs, lots: ready.length }); onDone()
    } catch (e) {
      setDone({ docs, lots: docs.length * BATCH, fail: `${(e as Error).message} — dokumen ${docs.length + 1}/${n} gagal; ${docs.length ? `${docs.join(', ')} sudah terposting (baris file s.d. ${ready[docs.length * BATCH - 1]?.line}). Hapus baris tersebut dari file sebelum mengimpor ulang.` : 'belum ada yang terposting.'}` })
    } finally { setBusy(false) }
  }
  const exportNew = () => exportMaster(PN_SPEC, newPns.map((p) => ({ id: '', pn: p.pn, description: p.description, category: p.category ?? '', uom: p.uom, alt_pn: p.alt_pn, effectivity: p.effectivity, remarks: '' })))
  const sumQty = ready.reduce((n, l) => n + l.qty, 0)

  return (
    <Modal open onClose={onClose} size="xl" title="Import stok awal dari Excel"
      footer={<><Button v="secondary" onClick={onClose}>Tutup</Button>{canPost && <Button icon={Send} busy={busy} disabled={!ready.length || !!done} onClick={() => void post()}>{`Posting ${ready.length} lot`}</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <ol className="list-decimal space-y-1 pl-5 text-ink-700">
          <li>Unduh template, atau pakai file rekap stok sendiri (.xlsx/.csv). Sheet dan baris judul kolom dicari otomatis; wajib kolom PART NUMBER dan QTY. Kolom lain bila ada: {STOCK_COLS.filter((c) => !c.required).map((c) => c.header).join(', ')}.</li>
          <li>Satu baris boleh berisi qty PN (OEM) dan qty PN alternate (QTY ALT.PN); masing-masing menjadi lot pada PN-nya sendiri dan tampil satu baris di Inventory Stock.</li>
          <li>Dilewati: PN tidak valid (-, NPN, UNK), barang milik customer (kolom CUSTOMER selain AVTEK), qty 0, dan baris yang sama persis.</li>
          <li>PN yang belum terdaftar didaftarkan Engineering / Maintenance Manager terlebih dahulu (tombol di bawah, atau unduh daftarnya dalam format Master PN).</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={picker} type="file" className="hidden" accept=".xlsx,.csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
          <Button v="secondary" icon={Download} onClick={() => downloadXlsx('Template import stok awal.xlsx', stockTemplate())}>Unduh template</Button>
          <Button icon={FileSpreadsheet} busy={busy && !book} onClick={() => picker.current?.click()}>Pilih file</Button>
          {fileName && <span className="truncate text-ink-500">{fileName}</span>}<FilePreviewButton file={file} />
          {book && book.length > 1 && <select aria-label="Sheet" className="input max-w-64" value={sheet} onChange={(e) => void changeSheet(e.target.value)}>{book.map((s) => <option key={s.name}>{s.name}</option>)}</select>}
        </div>
        {err && <Alert kind="error">{err}</Alert>}
        {sel && !sel.idx && <Alert kind="error" title="Kolom wajib tidak ditemukan di sheet ini">{`Sheet ${sheet} harus memuat kolom PART NUMBER dan QTY.`}</Alert>}
        {done && <Alert kind={done.fail ? 'warn' : 'success'} title={done.fail ? 'Import berhenti' : `${done.lots} lot diposting sebagai Saldo Awal.`}>{done.fail ?? `Dokumen: ${done.docs.join(', ')}.`}</Alert>}

        {rows.length > 0 && <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Referensi" required hint="Contoh: REKAP STORE BIZHUB 31-12-2026">{(id) => <input id={id} className="input" value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} />}</Field>
            <Field label="Tanggal saldo awal">{(id) => <input id={id} type="date" className="input" value={h.so_date} onChange={(e) => setH({ ...h, so_date: e.target.value })} />}</Field>
            <div className="self-end rounded-lg bg-ink-50 p-2.5 text-[12.5px]">{`${ready.length} lot siap · total qty ${fmtQty(sumQty)}`}{ready.length > BATCH && <span className="block text-ink-500">{`Diposting dalam ${Math.ceil(ready.length / BATCH)} dokumen Saldo Awal.`}</span>}</div>
          </div>
          {(newPns.length > 0 || links.length > 0) && <Alert kind={canPn ? 'warn' : 'error'} title={`${newPns.length} PN belum terdaftar di Master${links.length ? `; ${links.length} PN OEM belum mencantumkan Alt. PN dari file` : ''}`}>
            <p>{newPns.filter((p) => !p.category).length > 0 ? `${newPns.filter((p) => !p.category).length} PN tidak dapat didaftarkan otomatis karena TYPE kosong/tidak dikenal (EXP, ROT, CON, TOOLS). ` : ''}
              {canPn ? 'Daftarkan otomatis (deskripsi, kategori dari TYPE, UOM, effectivity; PN alternate mendapat Alt. PN = PN OEM) atau unduh daftarnya untuk dilengkapi lalu diimpor lewat Master Part Number.' : 'Minta Engineering mendaftarkan PN tersebut (unduh daftarnya dalam format Import Master PN), lalu pilih file ini lagi.'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" v="secondary" icon={Download} onClick={exportNew} disabled={!newPns.length}>Unduh daftar PN baru</Button>
              {canPn && <Button size="sm" icon={UserPlus} busy={busy} onClick={() => void register()}>{`Daftarkan ${newPns.filter((p) => p.category && p.description).length} PN & lengkapi ${links.length} Alt. PN`}</Button>}
            </div></Alert>}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink-700">{`Preview ${rows.length} baris:`}</span>
            {(['ok', 'nopn', 'skip', 'error'] as const).filter((s) => count(s) > 0).map((s) => (
              <button key={s} type="button" onClick={() => setFilter(filter === s ? '' : s)} className={cx('rounded-full', filter === s && 'ring-2 ring-brand-400')}><Badge tone={STATUS[s].tone}>{STATUS[s].label}<span className="tabular">{count(s)}</span></Badge></button>))}
          </div>
          <div className="max-h-[42dvh] overflow-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead className="sticky top-0 bg-ink-50 text-ink-600"><tr>{['Baris', 'Status', 'PN', 'Qty', 'Alt PN', 'Qty alt', 'Description', 'S/N', 'Kondisi', 'Type', 'Exp.', 'Lokasi', 'Keterangan'].map((x) => <th key={x} className="px-2 py-1.5 font-semibold">{x}</th>)}</tr></thead>
              <tbody className="divide-y divide-ink-100">{shown.slice(0, PREVIEW_MAX).map((r) => { const st = statusOf(r); return (
                <tr key={r.line} className={st === 'error' || st === 'nopn' ? 'bg-signal-50/60' : undefined}>
                  <td className="px-2 py-1 tabular text-ink-500">{r.line}</td><td className="px-2 py-1"><Badge tone={STATUS[st].tone}>{STATUS[st].label}</Badge></td>
                  <td className="px-2 py-1 font-mono">{r.pn}</td><td className="px-2 py-1 text-right tabular">{fmtQty(r.qty)}</td>
                  <td className="max-w-40 truncate px-2 py-1 font-mono" title={r.alt}>{r.alt || '-'}</td><td className="px-2 py-1 text-right tabular">{r.altQty ? fmtQty(r.altQty) : '-'}</td>
                  <td className="max-w-48 truncate px-2 py-1">{r.description}</td><td className="px-2 py-1">{r.sn || '-'}</td><td className="px-2 py-1">{r.condition || '-'}</td>
                  <td className="px-2 py-1">{r.category ?? (r.type || '-')}</td><td className="px-2 py-1">{r.expiry || '-'}</td><td className="px-2 py-1">{[r.store, r.rack].filter(Boolean).join(' / ') || '-'}</td>
                  <td className={cx('px-2 py-1', st === 'error' || st === 'nopn' ? 'text-signal-700' : 'text-ink-500')}>{st === 'nopn' ? 'PN / PN alternate belum terdaftar (atau tidak aktif) di Master.' : r.note ?? ''}</td>
                </tr>) })}</tbody>
            </table>
          </div>
          {shown.length > PREVIEW_MAX && <p className="text-xs text-ink-500">{`Menampilkan ${PREVIEW_MAX} dari ${shown.length} baris; semua baris siap tetap diposting.`}</p>}
        </>}
        {!canPost && rows.length > 0 && <Alert kind="info">Posting saldo awal dilakukan Store; Anda dapat mendaftarkan PN baru dari sini.</Alert>}
      </div>
    </Modal>
  )
}
