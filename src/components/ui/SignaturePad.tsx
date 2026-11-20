import { useEffect, useRef, useState } from 'react'
import { Eraser, PenLine } from 'lucide-react'
import { Button } from './primitives'

/** Tanda tangan digital: digambar dengan mouse / jari / stylus, disimpan sebagai PNG data URL (latar transparan, dipangkas ke area goresan). */
export function SignaturePad({ value, onChange, label = 'Tanda tangan', height = 150 }: { value: string | null; onChange: (dataUrl: string | null) => void; label?: string; height?: number }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false); const dirty = useRef(false); const last = useRef<{ x: number; y: number } | null>(null)
  const [editing, setEditing] = useState(!value)
  useEffect(() => {
    const c = cv.current; if (!c || !editing) return
    const r = c.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1
    c.width = Math.round(r.width * dpr); c.height = Math.round(height * dpr)
    const g = c.getContext('2d')!; g.scale(dpr, dpr); g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2.2; g.strokeStyle = '#111'
    dirty.current = false
  }, [editing, height])
  const pos = (e: React.PointerEvent) => { const r = cv.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const down = (e: React.PointerEvent) => { e.preventDefault(); cv.current!.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e); const g = cv.current!.getContext('2d')!; g.beginPath(); g.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2); g.fillStyle = '#111'; g.fill(); dirty.current = true }
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return
    const p = pos(e); const g = cv.current!.getContext('2d')!
    g.beginPath(); g.moveTo(last.current.x, last.current.y); g.lineTo(p.x, p.y); g.stroke(); last.current = p; dirty.current = true
  }
  const up = () => { if (!drawing.current) return; drawing.current = false; last.current = null; onChange(dirty.current ? trimmed(cv.current!) : null) }
  const clear = () => { const c = cv.current; if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null) }
  if (!editing && value) return (
    <div>
      <p className="mb-1 text-xs font-semibold text-ink-700">{label}</p>
      <div className="flex items-center gap-3 rounded-xl border border-ink-200 bg-white p-2"><img src={value} alt={label} className="h-20 max-w-60 object-contain" />
        <Button size="sm" v="secondary" icon={PenLine} onClick={() => { onChange(null); setEditing(true) }}>Ganti</Button></div>
    </div>
  )
  return (
    <div>
      <div className="mb-1 flex items-center justify-between"><p className="text-xs font-semibold text-ink-700">{label}</p><Button size="sm" v="ghost" icon={Eraser} onClick={clear}>Hapus</Button></div>
      <canvas ref={cv} aria-label={`${label} (goreskan di area ini)`} style={{ height, touchAction: 'none' }}
        className="block w-full cursor-crosshair rounded-xl border border-dashed border-ink-300 bg-[repeating-linear-gradient(0deg,transparent_0_31px,#eee_31px_32px)]"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      <p className="mt-1 text-[11px] text-ink-500">Goreskan tanda tangan dengan mouse, jari, atau stylus.</p>
    </div>
  )
}

/** Pangkas canvas ke kotak goresan + margin agar tanda tangan proporsional saat dicetak. */
function trimmed(c: HTMLCanvasElement): string {
  const g = c.getContext('2d')!; const { width: w, height: h } = c; const d = g.getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) return c.toDataURL('image/png')
  const m = 6; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m)
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1
  o.getContext('2d')!.drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height)
  return o.toDataURL('image/png')
}
