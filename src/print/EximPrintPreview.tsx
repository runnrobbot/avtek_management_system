import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import type { EximView } from '@/lib/eximTable'
import { Button, Spinner } from '@/components/ui/primitives'
import { Modal } from '@/components/ui/overlay'
import { EXIM_H, EXIM_PAD, EXIM_W, EximFoot, EximHead, EximPaper, EximTable, eximFileName, printedText, type EximSheet } from './EximDoc'
import { printDoc } from './PrintPreview'

const ROOM = EXIM_H - EXIM_PAD * 2 - 14   // sisa tinggi setelah margin dan nomor halaman

/** Membagi item ke halaman memakai tinggi sebenarnya (diukur dari render tersembunyi). */
function paginate(root: HTMLElement): { zoom: number; sheets: EximSheet[] } {
  const part = (n: string) => root.querySelector<HTMLElement>(`[data-part="${n}"]`)!
  const table = part('table') as HTMLTableElement; const width = EXIM_W - EXIM_PAD * 2
  const zoom = Math.min(1, Math.floor((width / table.offsetWidth) * 990) / 1000)   // isi lebih lebar dari kertas: diperkecil
  const head = part('head').offsetHeight, foot = part('foot').offsetHeight, th = table.tHead!.offsetHeight * zoom
  const rows = [...table.tBodies[0].rows].map((r) => r.getBoundingClientRect().height * zoom)
  const sheets: EximSheet[] = []; let from = 0, used = head + th
  rows.forEach((h, i) => { if (used + h > ROOM && i > from) { sheets.push({ from, to: i, foot: false }); from = i; used = th } used += h })
  const fits = used + foot <= ROOM
  sheets.push({ from, to: rows.length, foot: fits }); if (!fits) sheets.push({ from: rows.length, to: rows.length, foot: true })
  return { zoom, sheets }
}

/** Preview dan simpan PDF data Exim. Memakai dialog cetak browser seperti dokumen lain (tujuan "Save as PDF"). */
export function EximPrintPreview({ view, onClose }: { view: EximView; onClose: () => void }) {
  const { profile } = useAuth(); const box = useRef<HTMLDivElement>(null)
  const [lay, setLay] = useState<{ zoom: number; sheets: EximSheet[] } | null>(null); const [printing, setPrinting] = useState(false)
  const [printed] = useState(() => printedText(profile?.full_name))
  const [fit, setFit] = useState(1); const file = eximFileName(view)   // fit: lembar mengikuti lebar pop-up
  useLayoutEffect(() => { if (box.current) setLay(paginate(box.current)) }, [view])
  useEffect(() => { if (printing) printDoc({ fileName: file }, () => setPrinting(false)) }, [printing, file])
  const papers = lay?.sheets.map((sheet, i) => <EximPaper key={i} v={view} sheet={sheet} page={i} pages={lay.sheets.length} zoom={lay.zoom} printed={printed} />)
  return (
    <>
      <Modal open onClose={onClose} size="xl" title="Preview PDF data Exim" footer={<><Button v="secondary" onClick={onClose}>Tutup</Button><Button icon={Download} disabled={!lay} onClick={() => setPrinting(true)}>Simpan PDF</Button></>}>
        <p className="mb-3 text-[12px] text-ink-500">Pilih tujuan <b>Save as PDF</b> pada dialog cetak. Kertas A4 mendatar dan nama file sudah terisi.</p>
        {papers ? <div ref={(el) => { if (el) setFit(Math.max(0.5, Math.min(1, Math.floor(((el.clientWidth - 32) / EXIM_W) * 100) / 100))) }} translate="no" className="-mx-5 overflow-auto bg-ink-200/70 p-4" style={{ maxHeight: '65dvh', scrollbarGutter: 'stable' }}><div className="mx-auto space-y-4" style={{ width: '297mm', zoom: fit }}>{papers}</div></div> : <Spinner />}
      </Modal>
      {createPortal(<div ref={box} aria-hidden translate="no" className="exim-measure" style={{ width: EXIM_W - EXIM_PAD * 2 }}><EximHead v={view} /><EximTable v={view} /><EximFoot v={view} /></div>, document.body)}
      {printing && createPortal(<div className="print-root" translate="no">{papers}</div>, document.body)}
    </>
  )
}
