import { useRef, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { attachmentError } from '@/services/db'
import { Button } from './ui/primitives'
import { PendingFiles } from './FilePreview'

/** Dokumen pendukung PN baru (0135): dipilih saat PN diajukan, diunggah setelah pengajuan tersimpan. */
export function PnDocsPicker({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null); const [err, setErr] = useState('')
  const pick = (list: FileList | null) => {
    const all = Array.from(list ?? []); if (input.current) input.current.value = ''
    setErr(all.map(attachmentError).filter(Boolean).join(' ')); onChange([...files, ...all.filter((f) => !attachmentError(f))])
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input ref={input} type="file" multiple className="hidden" aria-label="Dokumen pendukung PN baru" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.csv" onChange={(e) => pick(e.target.files)} />
        <Button size="sm" v="secondary" icon={Paperclip} onClick={() => input.current?.click()}>Lampirkan dokumen pendukung</Button>
        <span className="text-[12px] text-ink-500">Opsional, maks. 10 MB per file. Terlihat di Pengajuan PN dan tersimpan di Master PN setelah didaftarkan.</span>
      </div>
      {err && <p className="text-[12px] text-signal-600">{err}</p>}
      <PendingFiles files={files} onRemove={(i) => onChange(files.filter((_, k) => k !== i))} />
    </div>
  )
}
