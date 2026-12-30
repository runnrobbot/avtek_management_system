import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, FileUp, ImagePlus, Image as ImageIcon, Paperclip, Trash2 } from 'lucide-react'
import { attachmentError } from '@/services/db'
import { prepareFile } from '@/lib/upload'
import { bytes, fmtDateTime } from '@/lib/format'
import type { Attachment } from '@/lib/types'
import { FilePreview, PendingFiles } from './FilePreview'
import { useSignedUrls } from './PnPhoto'
import { Button } from './ui/primitives'
import { Modal } from './ui/overlay'

/* Lampiran dua kolom di semua tempat unggah: File (PDF, Excel, Word, CSV) dan Foto (JPG, PNG, WEBP).
   Dibedakan dari tipe filenya, sehingga lampiran lama otomatis masuk ke kolom yang sesuai. */
const isPhoto = (mime: string) => mime.startsWith('image/')

function Column({ icon: Icon, title, hint, count, action, error, children }: { icon: typeof Paperclip; title: string; hint: string; count: number; action?: ReactNode; error: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2.5 rounded-xl border border-ink-200 p-3" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-800"><Icon size={15} className="text-ink-400" />{title}{count > 0 && <span className="tabular font-normal text-ink-500">({count})</span>}</h4>
        {action}
      </div>
      <p className="text-[11px] text-ink-500">{hint}</p>
      {error && <p className="text-[12px] text-signal-700">{error}</p>}
      {children}
    </section>
  )
}

function PendingPhoto({ file, onOpen, onRemove }: { file: File; onOpen: () => void; onRemove: () => void }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => { const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u) }, [file])
  return (
    <li className="min-w-0">
      <button type="button" onClick={onOpen} aria-label={`Preview ${file.name}`} className="block aspect-square w-full cursor-zoom-in overflow-hidden rounded-lg border border-ink-200 bg-ink-50">{url && <img src={url} alt={file.name} className="size-full object-cover" />}</button>
      <p className="mt-1 truncate text-[11px] font-medium" title={file.name}>{file.name}</p>
      <Button size="sm" v="ghost" icon={Trash2} onClick={onRemove}>Keluarkan</Button>
    </li>
  )
}

/** files = file terpilih yang belum diunggah (kedua kolom dalam satu daftar); saved = lampiran yang sudah tersimpan. */
export function AttachmentColumns({ files, onChange, saved = [], canPick = true, disabled, onOpen }: {
  files: File[]; onChange: (f: File[]) => void; saved?: Attachment[]; canPick?: boolean; disabled?: boolean; onOpen?: (path: string) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null); const photoInput = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState({ file: '', photo: '' }); const [local, setLocal] = useState<File | null>(null); const [view, setView] = useState<Attachment | null>(null)
  const pick = (kind: 'file' | 'photo', list: FileList | null) => {
    const all = Array.from(list ?? []); const input = kind === 'file' ? fileInput : photoInput; if (input.current) input.current.value = ''
    const bad = (f: File) => kind === 'photo' && !isPhoto(f.type) ? `${f.name} bukan foto; pilih lewat kolom File.` : kind === 'file' && isPhoto(f.type) ? `${f.name} adalah foto; pilih lewat kolom Foto.` : attachmentError(f)
    setErr((x) => ({ ...x, [kind]: all.map(bad).filter(Boolean).join(' ') })); const ok = all.filter((f) => !bad(f)); if (ok.length) onChange([...files, ...ok])
    ok.forEach((f) => void prepareFile(f))   // foto besar mulai diperkecil sejak dipilih, siap saat form disimpan
  }
  const remove = (f: File) => onChange(files.filter((x) => x !== f))
  const docs = files.filter((f) => !isPhoto(f.type)); const photos = files.filter((f) => isPhoto(f.type))
  const savedDocs = saved.filter((a) => !isPhoto(a.mime_type)); const savedPhotos = saved.filter((a) => isPhoto(a.mime_type))
  const urls = useSignedUrls(savedPhotos.map((a) => a.storage_path))
  const none = <p className="py-3 text-center text-[12px] text-ink-400">Belum ada lampiran</p>
  return (
    <div className="@container">
      <div className="grid items-start gap-3 @lg:grid-cols-2">
        <Column icon={Paperclip} title="Lampiran file" hint="PDF, Excel, Word, atau CSV. Maks. 10 MB per file." count={docs.length + savedDocs.length} error={err.file}
          action={canPick && <><input ref={fileInput} type="file" multiple className="hidden" accept=".pdf,.xlsx,.xls,.docx,.doc,.csv" aria-label="Lampiran file" onChange={(e) => pick('file', e.target.files)} />
            <Button size="sm" v="secondary" icon={FileUp} disabled={disabled} onClick={() => fileInput.current?.click()}>Pilih file</Button></>}>
          <PendingFiles files={docs} onRemove={(i) => remove(docs[i])} />
          {savedDocs.length > 0 && <ul className="divide-y divide-ink-100">{savedDocs.map((a) => (
            <li key={a.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium" title={a.file_name}>{a.file_name}</p><p className="text-[11px] text-ink-500">{bytes(a.size_bytes)} · {fmtDateTime(a.uploaded_at)}</p></div>
              <Button size="sm" v="ghost" icon={ExternalLink} onClick={() => onOpen?.(a.storage_path)}>Buka</Button>
            </li>))}</ul>}
          {!docs.length && !savedDocs.length && none}
        </Column>
        <Column icon={ImageIcon} title="Lampiran foto" hint="JPG, PNG, atau WEBP. Maks. 10 MB per foto." count={photos.length + savedPhotos.length} error={err.photo}
          action={canPick && <><input ref={photoInput} type="file" multiple className="hidden" accept="image/jpeg,image/png,image/webp" aria-label="Lampiran foto" onChange={(e) => pick('photo', e.target.files)} />
            <Button size="sm" v="secondary" icon={ImagePlus} disabled={disabled} onClick={() => photoInput.current?.click()}>Pilih foto</Button></>}>
          {photos.length > 0 && <ul className="grid grid-cols-3 gap-2 rounded-lg border border-dashed border-ink-300 p-2">{photos.map((f, i) => <PendingPhoto key={`${f.name}-${i}`} file={f} onOpen={() => setLocal(f)} onRemove={() => remove(f)} />)}</ul>}
          {savedPhotos.length > 0 && <ul className="grid grid-cols-3 gap-2">{savedPhotos.map((a) => (
            <li key={a.id} className="min-w-0">
              <button type="button" onClick={() => setView(a)} aria-label={`Lihat foto ${a.file_name}`} className="grid aspect-square w-full cursor-zoom-in place-items-center overflow-hidden rounded-lg border border-ink-200 bg-ink-50 text-ink-300">
                {urls[a.storage_path] ? <img src={urls[a.storage_path]} alt={a.file_name} loading="lazy" className="size-full object-cover" /> : <ImageIcon size={22} />}</button>
              <p className="mt-1 truncate text-[11px] font-medium" title={a.file_name}>{a.file_name}</p><p className="text-[11px] text-ink-500">{fmtDateTime(a.uploaded_at)}</p>
            </li>))}</ul>}
          {!photos.length && !savedPhotos.length && none}
        </Column>
      </div>
      <FilePreview file={local} onClose={() => setLocal(null)} />
      <Modal open={!!view} onClose={() => setView(null)} size="xl" title={view?.file_name ?? ''}
        footer={<><Button v="ghost" icon={ExternalLink} onClick={() => view && onOpen?.(view.storage_path)}>Buka di tab baru</Button><Button v="secondary" onClick={() => setView(null)}>Tutup</Button></>}>
        {view && urls[view.storage_path] && <img src={urls[view.storage_path]} alt={view.file_name} className="mx-auto max-h-[70dvh] max-w-full rounded-lg object-contain" />}
      </Modal>
    </div>
  )
}
