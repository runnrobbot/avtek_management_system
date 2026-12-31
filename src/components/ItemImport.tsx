import { useMemo, useRef, useState } from 'react'
import { Download, FileSpreadsheet, ListPlus } from 'lucide-react'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'
import { cx, fmtQty } from '@/lib/format'
import { downloadXlsx, readBook, type SheetSpec, type SheetTable } from '@/lib/xlsx'
import { findItemSheet, ITEM_COLS, itemTemplate, planItems, type ItemField, type ItemRow } from '@/lib/itemImport'
import { pnKey } from '@/lib/stockImport'
import { useUoms } from '@/lib/uom'
import type { PartNumber } from '@/lib/types'
import { FilePreviewButton } from '@/components/FilePreview'
import { Alert, Badge, Button } from '@/components/ui/primitives'
import { Modal } from '@/components/ui/overlay'

/** Aturan PN yang belum terdaftar di Master:
 *  new = boleh, menjadi PN baru yang diajukan ke Engineering (Description wajib) · free / typed = boleh sebagai teks bebas (Description wajib; typed dipakai RQ / SQ) · required = ditolak. */
export type ItemImportRule = 'new' | 'free' | 'typed' | 'required'
export interface ImportedItem { row: ItemRow; pn: PartNumber | null }
type Status = 'master' | 'new' | 'nopn' | 'error'
const STATUS: Record<Status, { tone: 'green' | 'amber' | 'red' }> = { master: { tone: 'green' }, new: { tone: 'amber' }, nopn: { tone: 'green' }, error: { tone: 'red' } }
const PREVIEW_MAX = 300

interface Props { title: string; fields: readonly ItemField[]; rule: ItemImportRule; /** RQ (0148): baris tanpa PN diterima bila Description terisi. */ pnOptional?: boolean; /** Template pengganti (bawaan: kolom dari fields). */ template?: () => SheetSpec[]; onAdd: (items: ImportedItem[]) => void }

/** Tombol "Import Excel" + modal: baca file, cocokkan ke Master Part Number, lalu tambahkan baris ke form. Isian baris tetap dapat diubah setelahnya. */
export function ItemImportButton(props: Props & { disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button size="sm" v="secondary" icon={FileSpreadsheet} disabled={props.disabled} onClick={() => setOpen(true)}>Import Excel</Button>
    {open && <ItemImport {...props} onClose={() => setOpen(false)} />}
  </>
}

export function ItemImport({ title, fields, rule, pnOptional = false, template, onAdd, onClose }: Props & { onClose: () => void }) {
  useUoms()   // daftar UOM untuk mencocokkan kolom UOM
  const picker = useRef<HTMLInputElement>(null)
  const [book, setBook] = useState<SheetTable[] | null>(null); const [sheet, setSheet] = useState(''); const [file, setFile] = useState<File | null>(null)
  const [master, setMaster] = useState<Map<string, PartNumber>>(new Map()); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [filter, setFilter] = useState<Status | ''>('')

  const sel = useMemo(() => { const s = book?.find((x) => x.name === sheet); return s ? findItemSheet([s], fields) : null }, [book, sheet, fields])
  const rows = useMemo(() => (sel ? planItems(sel.sheet.rows, sel.row, sel.idx, pnOptional) : []), [sel, pnOptional])
  const label = { master: 'Terdaftar di Master', new: rule === 'new' ? 'PN baru (diajukan ke Engineering)' : 'Belum terdaftar', nopn: 'Tanpa PN', error: 'Ditolak' }
  const judge = (r: ItemRow): { st: Status; note: string } => {
    if (r.error) return { st: 'error', note: r.error }
    if (!r.pn) return { st: 'nopn', note: r.warn ?? '' }
    const p = master.get(pnKey(r.pn))
    if (p && !p.active) return { st: 'error', note: `PN ${p.pn} berstatus Inactive di Master.` }
    if (p) return { st: 'master', note: [r.description && r.description.trim().toUpperCase() !== p.description.trim().toUpperCase() ? 'Description diambil dari Master.' : '', r.warn ?? ''].filter(Boolean).join(' ') }
    if (rule === 'required') return { st: 'error', note: 'PN belum terdaftar di Master Part Number. Daftarkan lewat Engineering terlebih dahulu.' }
    if (!r.description && rule !== 'typed') return { st: 'error', note: 'PN belum terdaftar di Master: kolom DESCRIPTION wajib diisi.' }
    return { st: 'new', note: [rule === 'new' ? 'Saat dokumen disimpan, PN diajukan otomatis ke Engineering (PENDING).' : rule === 'typed' ? 'Dipakai sesuai ketikan, tidak diajukan ke Engineering.' : 'Tidak terhubung ke Master; DO barang stok tetap mewajibkan PN terdaftar.', r.warn ?? ''].filter(Boolean).join(' ') }
  }
  const judged = rows.map((r) => ({ r, ...judge(r) }))
  const ok = judged.filter((x) => x.st !== 'error')
  const count = (s: Status) => judged.filter((x) => x.st === s).length

  const loadMaster = async (rs: ItemRow[]) => {
    const codes = [...new Set(rs.filter((r) => r.pn).flatMap((r) => [r.pn.trim(), pnKey(r.pn)]))]; const found: PartNumber[] = []
    for (let i = 0; i < codes.length; i += 200) found.push(...await must<PartNumber[]>(sb().from('part_numbers').select('*').in('pn', codes.slice(i, i + 200))))
    // PN aktif didahulukan bila ada duplikat beda huruf besar-kecil
    setMaster(new Map(found.sort((a, b) => Number(a.active) - Number(b.active)).map((p) => [pnKey(p.pn), p])))
  }
  const read = async (f: File) => {
    setErr(''); setBook(null); setFilter(''); setFile(f); setBusy(true)
    try {
      const b = await readBook(f); const s = findItemSheet(b, fields)
      if (!s) throw new Error('Kolom PART NUMBER dan QTY tidak ditemukan di sheet mana pun (judul kolom dicari di 20 baris teratas). Gunakan template.')
      setBook(b); setSheet(s.sheet.name); await loadMaster(planItems(s.sheet.rows, s.row, s.idx))
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const changeSheet = async (name: string) => {
    setSheet(name); setFilter(''); const s = book?.find((x) => x.name === name); const f = s && findItemSheet([s], fields); if (!f) return
    setBusy(true); try { await loadMaster(planItems(f.sheet.rows, f.row, f.idx)) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const add = () => {
    onAdd(ok.map((x) => ({ row: x.r, pn: x.st === 'master' ? master.get(pnKey(x.r.pn)) ?? null : null }))); onClose()
  }
  const shown = judged.filter((x) => !filter || x.st === filter)
  const extra = fields.filter((f) => !['pn', 'description', 'qty', 'uom', 'alt_pn', 'alt_qty'].includes(f))

  return (
    <Modal open onClose={onClose} size="xl" title={`Import item ${title} dari Excel`}
      footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button icon={ListPlus} busy={busy} disabled={!ok.length} onClick={add}>{`Tambahkan ${ok.length} baris`}</Button></>}>
      <div className="space-y-4 text-[13px]">
        <ol className="list-decimal space-y-1 pl-5 text-ink-700">
          <li>Unduh template, atau pakai file sendiri (.xlsx/.csv) yang memuat kolom PART NUMBER dan QTY. Kolom lain bila ada: {fields.filter((f) => f !== 'pn' && f !== 'qty').map((f) => ITEM_COLS[f].header).join(', ')}.</li>
          <li>Setiap PN dicocokkan ke Master Part Number: PN terdaftar memakai Description dari Master, dan UOM Master bila kolom UOM kosong. {rule === 'new' ? 'PN yang belum terdaftar menjadi PN baru (Description wajib) dan diajukan ke Engineering saat dokumen disimpan.' : rule === 'typed' ? 'PN yang belum terdaftar dipakai sesuai ketikan dan tidak diajukan ke Engineering.' : rule === 'free' ? 'PN yang belum terdaftar tetap dapat dipakai sebagai teks bebas (Description wajib).' : 'PN yang belum terdaftar ditolak.'}</li>
          {fields.includes('alt_qty') && <li>Satu baris boleh berisi QTY dan QTY (ALT.PN); qty PN alternate menjadi baris tersendiri pada PN alternate.</li>}
          {pnOptional && <li>PART NUMBER boleh dikosongkan bila DESCRIPTION terisi.</li>}
          <li>Baris ditambahkan ke daftar item (baris kosong diganti); semua isian tetap dapat diubah, dan tombol Tambah baris tetap dapat dipakai.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <Button v="secondary" icon={Download} onClick={() => downloadXlsx(`Template import item ${title.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`, template?.() ?? itemTemplate(fields, title, pnOptional))}>Unduh template</Button>
          <input ref={picker} type="file" className="hidden" accept=".xlsx,.csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f) }} />
          <Button icon={FileSpreadsheet} busy={busy && !book} onClick={() => picker.current?.click()}>Pilih file</Button>
          {file && <span className="truncate text-ink-500">{file.name}</span>}<FilePreviewButton file={file} />
          {book && book.length > 1 && <select aria-label="Sheet" className="input max-w-64" value={sheet} onChange={(e) => void changeSheet(e.target.value)}>{book.map((s) => <option key={s.name}>{s.name}</option>)}</select>}
        </div>
        {err && <Alert kind="error">{err}</Alert>}
        {book && !sel && <Alert kind="error" title="Kolom wajib tidak ditemukan di sheet ini">{`Sheet ${sheet} harus memuat kolom PART NUMBER dan QTY.`}</Alert>}
        {rows.length > 0 && <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink-700">{`Preview ${rows.length} baris:`}</span>
            {(['master', 'new', 'nopn', 'error'] as const).filter((s) => count(s) > 0).map((s) => (
              <button key={s} type="button" onClick={() => setFilter(filter === s ? '' : s)} className={cx('rounded-full', filter === s && 'ring-2 ring-brand-400')}><Badge tone={STATUS[s].tone}>{label[s]}<span className="tabular">{count(s)}</span></Badge></button>))}
          </div>
          {count('error') > 0 && <Alert kind="warn">{`${count('error')} baris ditolak dan tidak ditambahkan. Perbaiki file lalu impor ulang, atau tambahkan barisnya secara manual.`}</Alert>}
          <div className="max-h-[42dvh] overflow-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-max text-left text-[12px]">
              <thead className="sticky top-0 bg-ink-50 text-ink-600"><tr>{['Baris', 'Status', 'PN', 'Description', 'Qty', 'UOM', ...extra.map((f) => ITEM_COLS[f].header), 'Keterangan'].map((x) => <th key={x} className="px-2 py-1.5 font-semibold">{x}</th>)}</tr></thead>
              <tbody className="divide-y divide-ink-100">{shown.slice(0, PREVIEW_MAX).map(({ r, st, note }) => { const p = st === 'master' ? master.get(pnKey(r.pn)) : undefined; return (
                <tr key={`${r.line}${r.alt ? 'a' : ''}`} className={st === 'error' ? 'bg-signal-50/60' : undefined}>
                  <td className="px-2 py-1 tabular text-ink-500">{r.line}</td><td className="px-2 py-1"><Badge tone={STATUS[st].tone}>{label[st]}</Badge></td>
                  <td className="px-2 py-1 font-mono">{p?.pn ?? r.pn}</td><td className="max-w-56 truncate px-2 py-1" title={p?.description ?? r.description}>{p?.description ?? r.description}</td>
                  <td className="px-2 py-1 text-right tabular">{fmtQty(r.qty)}</td><td className="px-2 py-1">{r.uom || p?.uom || (st === 'new' || st === 'nopn' ? 'Each' : '-')}</td>
                  {extra.map((f) => { const v = (r as unknown as Record<string, unknown>)[f === 'expiry' ? 'expiry' : f]; return <td key={f} className="max-w-40 truncate px-2 py-1">{v === null || v === undefined || v === '' ? '-' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</td> })}
                  <td className={cx('px-2 py-1', st === 'error' ? 'text-signal-700' : 'text-ink-500')}>{note}</td>
                </tr>) })}</tbody>
            </table>
          </div>
          {shown.length > PREVIEW_MAX && <p className="text-xs text-ink-500">{`Menampilkan ${PREVIEW_MAX} dari ${shown.length} baris; semua baris yang tidak ditolak tetap ditambahkan.`}</p>}
        </>}
      </div>
    </Modal>
  )
}

/** Baris form yang masih kosong (belum ada PN) diganti hasil import; selebihnya ditambahkan di bawah. */
export const mergeImported = <L,>(lines: L[], isBlank: (l: L) => boolean, added: L[]) => [...lines.filter((l) => !isBlank(l)), ...added]
