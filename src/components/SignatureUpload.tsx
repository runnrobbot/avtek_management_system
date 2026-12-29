import { useEffect, useRef, useState } from 'react'
import { Check, ImageUp, RotateCw, ScanLine } from 'lucide-react'
import { autoFrame, drawFramed, loadPhoto, SIGN_RATIO, signatureFromPhoto, type Frame } from '@/lib/signature'
import { Modal } from './ui/overlay'
import { Alert, Button } from './ui/primitives'

/** Ukuran area atur (px canvas); bingkai template di tengahnya. */
const VW = 960, VH = 480, FW = 780, FH = FW / SIGN_RATIO
/** Kolom tanda tangan pada form cetak, ukuran sebenarnya (px layar 100%). */
const BOXES = [['Job Order', 151, 35], ['Receiving Notice', 185, 52], ['Material Ticket', 210, 50]] as const

/** Editor bingkai: geser foto, zoom (roda mouse / slider), putar. */
function Framer({ photo, frame, onChange }: { photo: HTMLCanvasElement; frame: Frame; onChange: (f: Frame) => void }) {
  const cv = useRef<HTMLCanvasElement>(null); const last = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const g = cv.current?.getContext('2d'); if (!g) return
    g.fillStyle = '#d1d5db'; g.fillRect(0, 0, VW, VH); g.imageSmoothingQuality = 'high'; drawFramed(g, photo, frame, FW)
    const x = (VW - FW) / 2, y = (VH - FH) / 2
    g.fillStyle = '#00000080'; g.beginPath(); g.rect(0, 0, VW, VH); g.rect(x, y, FW, FH); g.fill('evenodd')
    g.strokeStyle = '#e0672f'; g.lineWidth = 4; g.strokeRect(x, y, FW, FH)
  }, [photo, frame])
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return
    const k = (VW / e.currentTarget.getBoundingClientRect().width) * (frame.w / FW), a = (frame.rot * Math.PI) / 180
    const dx = (e.clientX - last.current.x) * k, dy = (e.clientY - last.current.y) * k; last.current = { x: e.clientX, y: e.clientY }
    const fit = (v: number, max: number) => Math.min(max, Math.max(0, v))
    onChange({ ...frame, cx: fit(frame.cx - dx * Math.cos(a) - dy * Math.sin(a), photo.width), cy: fit(frame.cy + dx * Math.sin(a) - dy * Math.cos(a), photo.height) })
  }
  const up = () => { last.current = null }
  return <canvas ref={cv} width={VW} height={VH} aria-label="Atur posisi tanda tangan" style={{ touchAction: 'none' }} className="block w-full cursor-grab rounded-xl border border-ink-200 active:cursor-grabbing"
    onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); last.current = { x: e.clientX, y: e.clientY } }} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
}

/** Unggah foto tanda tangan: atur posisi dalam bingkai template, latar dihapus otomatis, lihat hasilnya, lalu konfirmasi. onConfirm → true bila tersimpan. */
export function SignatureUpload({ name, busy, onConfirm }: { name: string; busy: boolean; onConfirm: (png: string) => Promise<boolean> }) {
  const input = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null); const [frame, setFrame] = useState<Frame | null>(null); const [auto, setAuto] = useState<Frame | null>(null)
  const [strength, setStrength] = useState(50); const [png, setPng] = useState<string | null>(null); const [stale, setStale] = useState(false); const [err, setErr] = useState('')
  const fit = (p: HTMLCanvasElement, rot: number) => { const f = autoFrame(p, rot); setAuto(f); setFrame(f) }
  const pick = async (f?: File) => {
    if (input.current) input.current.value = ''
    if (!f) return
    setErr(''); try { const p = await loadPhoto(f); setStrength(50); setPng(null); fit(p, 0); setPhoto(p) } catch (e) { setErr((e as Error).message) }
  }
  // hasil dihitung ulang sesaat setelah foto berhenti digeser; tombol konfirmasi menunggu hasil terbaru
  useEffect(() => {
    if (!photo || !frame) return
    setStale(true); const t = setTimeout(() => { setPng(signatureFromPhoto(photo, frame, strength)); setStale(false) }, 120)
    return () => clearTimeout(t)
  }, [photo, frame, strength])
  const close = () => { setPhoto(null); setFrame(null); setPng(null) }
  const base = auto?.w ?? 1; const zoom = frame ? Math.round((base / frame.w) * 100) : 100
  const slider = 'mt-1 block w-full accent-brand-500'
  return (
    <div>
      <input ref={input} type="file" className="hidden" aria-label="Foto tanda tangan" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={(e) => void pick(e.target.files?.[0])} />
      <Button v="secondary" size="sm" icon={ImageUp} onClick={() => input.current?.click()}>Unggah foto tanda tangan</Button>
      <p className="mt-1 text-[11px] text-ink-500">JPG, JPEG, PNG, atau WEBP. Latar foto dibuat transparan otomatis; hasilnya dapat diperiksa sebelum disimpan.</p>
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
      <Modal open={!!photo} onClose={close} title="Atur tanda tangan" size="xl"
        footer={<><Button v="secondary" onClick={close}>Batal</Button><Button v="secondary" icon={ImageUp} onClick={() => input.current?.click()}>Ganti foto</Button>
          <Button icon={Check} busy={busy} disabled={!png || stale} onClick={() => { if (png) void onConfirm(png).then((ok) => { if (ok) close() }) }}>Konfirmasi dan simpan</Button></>}>
        {photo && frame && <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
          <div className="space-y-3">
            <div>
              <p className="mb-1 text-xs font-semibold text-ink-700">1. Atur posisi dan ukuran</p>
              <Framer photo={photo} frame={frame} onChange={setFrame} />
              <p className="mt-1 text-[11px] text-ink-500">Geser foto sampai tanda tangan mengisi bingkai. Bagian di luar bingkai tidak dipakai.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink-700">Ukuran<input type="range" min={30} max={300} value={Math.min(300, Math.max(30, zoom))} onChange={(e) => setFrame({ ...frame, w: base / (Number(e.target.value) / 100) })} className={slider} /></label>
              <label className="block text-xs font-semibold text-ink-700">Kemiringan<input type="range" min={-30} max={30} value={((frame.rot + 45) % 90 + 90) % 90 - 45} onChange={(e) => setFrame({ ...frame, rot: Math.round(frame.rot / 90) * 90 + Number(e.target.value) })} className={slider} /></label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" v="secondary" icon={ScanLine} onClick={() => fit(photo, frame.rot)}>Paskan otomatis</Button>
              <Button size="sm" v="secondary" icon={RotateCw} onClick={() => fit(photo, (Math.round(frame.rot / 90) * 90 + 90) % 360)}>Putar 90°</Button>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <p className="mb-1 text-xs font-semibold text-ink-700">2. Hasil (kotak-kotak = transparan)</p>
              <div className="aspect-3/1 rounded-xl border border-ink-200 bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#fff_0%_50%)] bg-[length:16px_16px]">{png && <img src={png} alt="Hasil tanda tangan transparan" className="size-full object-contain" />}</div>
            </div>
            <label className="block text-xs font-semibold text-ink-700">Kebersihan latar
              <input type="range" min={0} max={100} step={5} value={strength} onChange={(e) => setStrength(Number(e.target.value))} className={slider} />
              <span className="mt-0.5 flex justify-between text-[11px] font-normal text-ink-500"><span>Goresan lebih tebal</span><span>Latar lebih bersih</span></span></label>
            <div>
              <p className="mb-1 text-xs font-semibold text-ink-700">Ukuran sebenarnya di dokumen</p>
              <div className="grid grid-cols-1 gap-2 rounded-xl border border-ink-200 bg-white p-3 text-center text-[11px] text-black">
                {BOXES.map(([t, w, h]) => <div key={t}><div className="mx-auto" style={{ width: w, height: h }}>{png && <img src={png} alt="" className="size-full object-contain" />}</div><p>{name}</p><p className="text-[10px] text-ink-500">{t}</p></div>)}
              </div>
            </div>
          </div>
          {!png && !stale && <div className="lg:col-span-2"><Alert kind="warn">Tanda tangan tidak terbaca. Geser foto sampai tanda tangan masuk bingkai, geser Kebersihan latar ke kiri, atau pakai foto yang lebih terang.</Alert></div>}
        </div>}
      </Modal>
    </div>
  )
}
