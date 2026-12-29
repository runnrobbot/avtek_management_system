import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Crop, ImageUp } from 'lucide-react'
import { loadPhoto, signatureFromPhoto, type Box } from '@/lib/signature'
import { Modal } from './ui/overlay'
import { Alert, Button } from './ui/primitives'

const FULL: Box = { x: 0, y: 0, w: 1, h: 1 }

/** Unggah foto tanda tangan: latar dihapus otomatis, hasilnya dilihat dulu, baru disimpan setelah dikonfirmasi. onConfirm → true bila tersimpan. */
export function SignatureUpload({ name, busy, onConfirm }: { name: string; busy: boolean; onConfirm: (png: string) => Promise<boolean> }) {
  const input = useRef<HTMLInputElement>(null); const from = useRef<{ x: number; y: number } | null>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null); const [err, setErr] = useState('')
  const [area, setArea] = useState<Box>(FULL); const [drag, setDrag] = useState<Box | null>(null); const [strength, setStrength] = useState(50)
  useEffect(() => () => { if (img) URL.revokeObjectURL(img.src) }, [img])
  const pick = async (f?: File) => {
    if (input.current) input.current.value = ''
    if (!f) return
    setErr(''); try { const i = await loadPhoto(f); setArea(FULL); setDrag(null); setStrength(50); setImg(i) } catch (e) { setErr((e as Error).message) }
  }
  const png = useMemo(() => (img ? signatureFromPhoto(img, area, strength) : null), [img, area, strength])
  const at = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); const f = (v: number) => Math.min(1, Math.max(0, v)); return { x: f((e.clientX - r.left) / r.width), y: f((e.clientY - r.top) / r.height) } }
  const move = (e: React.PointerEvent) => { const a = from.current; if (!a) return; const b = at(e); setDrag({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }) }
  const up = () => { if (!from.current) return; from.current = null; if (drag && drag.w > 0.03 && drag.h > 0.03) setArea(drag); setDrag(null) }
  const box = drag ?? area; const pc = (v: number) => `${v * 100}%`
  return (
    <div>
      <input ref={input} type="file" className="hidden" aria-label="Foto tanda tangan" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={(e) => void pick(e.target.files?.[0])} />
      <Button v="secondary" size="sm" icon={ImageUp} onClick={() => input.current?.click()}>Unggah foto tanda tangan</Button>
      <p className="mt-1 text-[11px] text-ink-500">JPG, JPEG, PNG, atau WEBP. Latar foto dibuat transparan otomatis; hasilnya dapat diperiksa sebelum disimpan.</p>
      {err && <div className="mt-2"><Alert kind="error">{err}</Alert></div>}
      <Modal open={!!img} onClose={() => setImg(null)} title="Preview tanda tangan" size="lg"
        footer={<><Button v="secondary" onClick={() => setImg(null)}>Batal</Button><Button v="secondary" icon={ImageUp} onClick={() => input.current?.click()}>Ganti foto</Button>
          <Button icon={Check} busy={busy} disabled={!png} onClick={() => { if (png) void onConfirm(png).then((ok) => { if (ok) setImg(null) }) }}>Konfirmasi dan simpan</Button></>}>
        {img && <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1 flex min-h-8 items-center justify-between"><p className="text-xs font-semibold text-ink-700">Foto asli</p>
              {area !== FULL && <Button size="sm" v="ghost" icon={Crop} onClick={() => setArea(FULL)}>Pakai seluruh foto</Button>}</div>
            <div className="relative mx-auto w-fit cursor-crosshair select-none overflow-hidden rounded-xl border border-ink-200" style={{ touchAction: 'none' }} aria-label="Pilih area tanda tangan"
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); from.current = at(e) }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              <img src={img.src} alt="Foto asli tanda tangan" draggable={false} className="block max-h-72 max-w-full" />
              {box !== FULL && <div className="pointer-events-none absolute border-2 border-brand-500 shadow-[0_0_0_9999px_rgba(0,0,0,.45)]" style={{ left: pc(box.x), top: pc(box.y), width: pc(box.w), height: pc(box.h) }} />}
            </div>
            <p className="mt-1 text-[11px] text-ink-500">Bila ada benda lain di foto, tarik kotak di sekitar tanda tangan agar hanya bagian itu yang dipakai.</p>
          </div>
          <div className="space-y-3">
            <div>
              <p className="mb-1 flex min-h-8 items-center text-xs font-semibold text-ink-700">Hasil (kotak-kotak = transparan)</p>
              <div className="grid h-32 place-items-center rounded-xl border border-ink-200 bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] p-2">{png && <img src={png} alt="Hasil tanda tangan transparan" className="max-h-28 max-w-full object-contain" />}</div>
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold text-ink-700">Contoh di dokumen</p>
              <div className="rounded-xl border border-ink-200 bg-white p-3 text-center text-[12px] text-black"><p>Received by,</p><div className="grid h-14 place-items-center">{png && <img src={png} alt="" className="max-h-13 max-w-48 object-contain" />}</div><p>( {name} )</p></div>
            </div>
            <label className="block text-xs font-semibold text-ink-700">Kebersihan latar
              <input type="range" min={0} max={100} step={5} value={strength} onChange={(e) => setStrength(Number(e.target.value))} className="mt-1 block w-full accent-brand-500" />
              <span className="mt-0.5 flex justify-between text-[11px] font-normal text-ink-500"><span>Goresan lebih tebal</span><span>Latar lebih bersih</span></span></label>
          </div>
          {!png && <div className="sm:col-span-2"><Alert kind="warn">Tanda tangan tidak terbaca. Geser Kebersihan latar ke kiri, pilih areanya, atau pakai foto yang lebih terang.</Alert></div>}
        </div>}
      </Modal>
    </div>
  )
}
