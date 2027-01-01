import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, FileText, Printer } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { hidePrice } from '@/lib/roles'
import { Alert, Button, ErrorState, Spinner } from '@/components/ui/primitives'
import { Modal } from '@/components/ui/overlay'
import { buildDoc, type DocKind } from './build'
import { Pages, type DocBuild } from './Docs'

/* Cetak memakai mesin cetak browser (A4, margin dari workbook). "Unduh PDF" membuka dialog yang sama dengan nama file terisi;
   pengguna memilih tujuan "Save as PDF". Tidak ada library PDF tambahan sehingga hasil tetap vektor & teks dapat dipilih. */
export function printDoc(doc: Pick<DocBuild, 'fileName'>, onDone: () => void) {
  const prevTitle = document.title
  document.title = doc.fileName
  document.body.classList.add('printing')
  const done = () => { document.body.classList.remove('printing'); document.title = prevTitle; onDone() }
  window.addEventListener('afterprint', done, { once: true })
  setTimeout(() => window.print(), 120)
}

export function PrintButton({ kind, id, label = 'Preview & Cetak' }: { kind: DocKind; id: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return <><Button v="secondary" icon={FileText} onClick={() => setOpen(true)}>{label}</Button>{open && <PrintPreview kind={kind} id={id} onClose={() => setOpen(false)} />}</>
}

export function PrintPreview({ kind, id, onClose }: { kind: DocKind; id: string; onClose: () => void }) {
  const { role } = useAuth(); const noPrice = hidePrice(role)
  const { data: doc, error, loading, reload } = useAsync(() => buildDoc(kind, id, noPrice), [kind, id, noPrice], { live: false })
  const [printing, setPrinting] = useState<DocBuild | null>(null)
  useEffect(() => { if (printing) printDoc(printing, () => setPrinting(null)) }, [printing])
  return (
    <>
      <Modal open onClose={onClose} size="xl" title={doc ? `Preview ${doc.code} — ${doc.title}` : 'Preview dokumen'}
        footer={doc && <>
          {doc.note && <span className="mr-auto max-w-xl text-[11.5px] text-amber-800">{doc.note}</span>}
          <Button v="secondary" icon={Download} onClick={() => setPrinting(doc)}>Unduh PDF</Button>
          <Button icon={Printer} onClick={() => setPrinting(doc)}>Cetak</Button>
        </>}>
        {loading && !doc ? <Spinner label="Menyiapkan dokumen…" /> : error ? <ErrorState error={error} retry={reload} /> : doc && (
          <div className="space-y-3">
            {doc.draft && <Alert kind="warn" title="Dokumen bertanda DRAFT">Dokumen ini bukan dokumen resmi final (status draft/batal atau format resmi belum tersedia).</Alert>}
            <p className="text-[12px] text-ink-500">{doc.pages.length} halaman A4. Untuk PDF pilih tujuan <b>Save as PDF</b> pada dialog cetak; nama file sudah terisi <code>{doc.fileName}.pdf</code>.</p>
            <div translate="no" className="-mx-5 overflow-auto bg-ink-200/70 p-4" style={{ maxHeight: '65dvh' }}>
              <div style={{ width: '210mm', margin: '0 auto' }}><Pages doc={doc} preview /></div>
            </div>
          </div>
        )}
      </Modal>
      {printing && createPortal(<div className="print-root" translate="no"><Pages doc={printing} /></div>, document.body)}
    </>
  )
}
