import { useEffect, useState } from 'react'
import { Eye, ExternalLink, FileText, Trash2 } from 'lucide-react'
import { readBook, type SheetTable } from '@/lib/xlsx'
import { bytes } from '@/lib/format'
import { Alert, Button, Spinner } from './ui/primitives'
import { Modal } from './ui/overlay'

/* Preview file sebelum diunggah / diimpor (belum dikirim ke server):
   PDF dan gambar ditampilkan langsung; .xlsx/.csv/.txt sebagai tabel per sheet; format lain (Word, .xls) dapat dibuka di tab baru. */
const ROWS_MAX = 300
const kindOf = (f: File) => {
  const n = f.name.toLowerCase()
  if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(n)) return 'image'
  if (f.type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  if (/\.(xlsx|csv|txt)$/.test(n)) return 'table'
  return 'other'
}

export function FilePreview({ file, onClose }: { file: File | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [book, setBook] = useState<SheetTable[] | null>(null); const [sheet, setSheet] = useState(0); const [err, setErr] = useState('')
  const kind = file ? kindOf(file) : 'other'
  useEffect(() => {
    if (!file) return
    const u = URL.createObjectURL(file); setUrl(u); setBook(null); setSheet(0); setErr('')
    if (kindOf(file) === 'table') readBook(file).then(setBook).catch((e: Error) => setErr(e.message))
    return () => URL.revokeObjectURL(u)
  }, [file])
  const t = book?.[sheet]
  return (
    <Modal open={!!file} onClose={onClose} size="xl" title={file ? `Preview: ${file.name}` : 'Preview'}
      footer={<>{url && <Button v="ghost" icon={ExternalLink} onClick={() => window.open(url, '_blank', 'noopener')}>Buka di tab baru</Button>}<Button v="secondary" onClick={onClose}>Tutup</Button></>}>
      {file && <div className="space-y-3 text-[13px]">
        <p className="text-ink-500">{`${bytes(file.size)} · belum diunggah`}</p>
        {kind === 'image' && url && <img src={url} alt={file.name} className="mx-auto max-h-[70dvh] max-w-full rounded-lg border border-ink-200 object-contain" />}
        {kind === 'pdf' && url && <iframe src={url} title={file.name} className="h-[70dvh] w-full rounded-lg border border-ink-200" />}
        {kind === 'table' && (err ? <Alert kind="error" title="File tidak dapat dibaca">{err}</Alert> : !book ? <Spinner /> : <>
          {book.length > 1 && <select aria-label="Sheet" className="input max-w-64" value={sheet} onChange={(e) => setSheet(Number(e.target.value))}>{book.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</select>}
          {!t?.rows.length ? <p className="text-ink-500">Sheet kosong.</p> : <div className="max-h-[62dvh] overflow-auto rounded-lg border border-ink-200">
            <table className="w-full min-w-max text-left text-[12px]"><tbody className="divide-y divide-ink-100">
              {t.rows.slice(0, ROWS_MAX).map((r, i) => <tr key={i} className={i === 0 ? 'bg-ink-50 font-semibold' : undefined}>
                <td className="px-2 py-1 tabular text-ink-400">{i + 1}</td>{r.map((c, k) => <td key={k} className="max-w-64 truncate px-2 py-1" title={c}>{c}</td>)}</tr>)}
            </tbody></table></div>}
          {t && t.rows.length > ROWS_MAX && <p className="text-xs text-ink-500">{`Menampilkan ${ROWS_MAX} dari ${t.rows.length} baris.`}</p>}
        </>)}
        {kind === 'other' && <Alert kind="info" title="Preview tidak tersedia untuk format ini">Gunakan "Buka di tab baru" untuk membuka/mengunduh file dan memeriksanya di aplikasi (mis. Word/Excel lama).</Alert>}
      </div>}
    </Modal>
  )
}

/** Tombol Preview untuk satu file yang dipilih (belum diunggah). */
export function FilePreviewButton({ file, size = 'sm' }: { file: File | null; size?: 'sm' | 'md' }) {
  const [open, setOpen] = useState(false)
  if (!file) return null
  return <><Button size={size} v="ghost" icon={Eye} onClick={() => setOpen(true)}>Preview</Button><FilePreview file={open ? file : null} onClose={() => setOpen(false)} /></>
}

/** Daftar file terpilih sebelum diunggah: tiap file dapat di-preview atau dikeluarkan. */
export function PendingFiles({ files, onRemove, maxBytes }: { files: File[]; onRemove: (i: number) => void; maxBytes?: number }) {
  if (!files.length) return null
  return (
    <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
      {files.map((f, i) => (
        <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-2">
          <FileText size={15} className="shrink-0 text-ink-400" />
          <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium">{f.name}</p>
            <p className={maxBytes && f.size > maxBytes ? 'text-[11px] text-signal-600' : 'text-[11px] text-ink-500'}>{bytes(f.size)}{maxBytes && f.size > maxBytes ? ' · melebihi batas ukuran' : ''}</p></div>
          <FilePreviewButton file={f} />
          <Button size="sm" v="ghost" icon={Trash2} onClick={() => onRemove(i)}>Keluarkan</Button>
        </li>))}
    </ul>
  )
}
