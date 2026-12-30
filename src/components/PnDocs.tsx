import { AttachmentColumns } from './Attachments'

/** Dokumen pendukung PN baru (0135): dipilih saat PN diajukan, diunggah setelah pengajuan tersimpan. */
export function PnDocsPicker({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-[12px] text-ink-500"><b className="text-ink-700">Dokumen pendukung PN baru</b> · Opsional. Terlihat di Pengajuan PN dan tersimpan di Master PN setelah didaftarkan.</p>
      <AttachmentColumns files={files} onChange={onChange} />
    </div>
  )
}
