import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Plus } from 'lucide-react'
import { loadUoms, normUom, useUoms } from '@/lib/uom'
import { rpc } from '@/services/db'
import { cx } from '@/lib/format'
import { Badge, Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

/** Isian UOM dokumen: terisi otomatis dari PN / dokumen sumber, dapat dipilih dari daftar UOM (tombol panah / fokus menampilkan
 *  seluruh daftar) dan tetap dapat diketik bebas. Daftar dirender di body agar tidak terpotong tabel / dialog. */
export function UomInput({ id, value, onChange, disabled, className }: { id?: string; value: string; onChange: (v: string) => void; disabled?: boolean; className?: string }) {
  const { active, names } = useUoms(); const listId = useId()
  const [open, setOpen] = useState(false); const [typed, setTyped] = useState(false); const [hi, setHi] = useState(-1)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null)
  const box = useRef<HTMLDivElement>(null); const list = useRef<HTMLUListElement>(null); const inp = useRef<HTMLInputElement>(null)
  const q = value.trim().toLowerCase()
  const opts = typed && q ? active.filter((n) => n.toLowerCase().includes(q)) : active
  // lebar wadah mengikuti kelas lebar yang diberikan (mis. "input w-24 shrink-0"); kelas "input" dipakai di kotak isian
  const wrap = (className ?? '').split(/\s+/).filter((c) => c && c !== 'input').join(' ')
  const place = () => {
    const r = box.current?.getBoundingClientRect(); if (!r) return
    const up = window.innerHeight - r.bottom < 240 && r.top > 240
    setPos({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 160), up })
  }
  useLayoutEffect(() => { if (open) place() }, [open])
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { const t = e.target as Node; if (!box.current?.contains(t) && !list.current?.contains(t)) setOpen(false) }
    const move = () => place()
    document.addEventListener('mousedown', out); window.addEventListener('scroll', move, true); window.addEventListener('resize', move)
    return () => { document.removeEventListener('mousedown', out); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move) }
  }, [open])
  const show = () => { if (disabled) return; setTyped(false); setHi(Math.max(0, active.indexOf(value))); setOpen(true) }
  const pick = (n: string) => { onChange(n); setOpen(false); setTyped(false) }
  return (
    <div ref={box} className={cx('relative min-w-0', wrap || 'w-full')}>
      <input ref={inp} id={id} className="input w-full pr-8" value={value} disabled={disabled} autoComplete="off" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        onFocus={show} onClick={() => { if (!open) show() }}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setHi(0); setOpen(true) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else setHi((h) => Math.min(h + 1, opts.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter' && open && opts[hi]) { e.preventDefault(); pick(opts[hi]) }
          else if (e.key === 'Escape' || e.key === 'Tab') setOpen(false)
        }}
        onBlur={(e) => { const v = normUom(names, e.target.value); if (v !== e.target.value) onChange(v) }} />
      <button type="button" tabIndex={-1} disabled={disabled} aria-label="Pilih UOM" className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-ink-400 hover:text-ink-700 disabled:opacity-40"
        onMouseDown={(e) => { e.preventDefault(); if (open) setOpen(false); else { inp.current?.focus(); show() } }}><ChevronDown size={15} /></button>
      {open && pos && createPortal(
        <ul ref={list} id={listId} role="listbox" style={{ position: 'fixed', left: pos.left, top: pos.top, width: pos.width, transform: pos.up ? 'translateY(-100%)' : undefined }}
          className="z-[1000] max-h-60 overflow-y-auto rounded-xl border border-ink-200 bg-white p-1 text-[13px] shadow-xl">
          {opts.map((n, i) => (
            <li key={n} role="option" aria-selected={n === value} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(n) }}
              className={cx('flex cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-1.5', i === hi && 'bg-brand-50')}>
              {n}{n === value && <Check size={14} className="text-brand-600" />}
            </li>))}
          {!opts.length && <li className="px-3 py-2 text-xs text-ink-500">{`Tidak ada di daftar UOM; "${value.trim()}" tetap dipakai sesuai ketikan.`}</li>}
        </ul>, document.body)}
    </div>
  )
}

/** Pilihan UOM Master PN: hanya dari daftar aktif (nilai lama di luar daftar ditampilkan agar terlihat dan dapat diganti). */
export function UomSelect({ id, value, onChange, invalid }: { id?: string; value: string; onChange: (v: string) => void; invalid?: boolean }) {
  const { active } = useUoms()
  const legacy = value && !active.includes(value)
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || !!legacy}>
      {legacy && <option value={value}>{value} (tidak ada di daftar)</option>}
      {active.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  )
}

/** Kelola daftar UOM (Maintenance Manager): tambah, aktif / nonaktif. */
export function UomManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast(); const { all } = useUoms()
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false)
  const save = async (n: string, active: boolean) => {
    setBusy(true)
    try { await rpc('uom_save', { p_name: n, p_active: active, p_sort: null }); await loadUoms(true); toast('success', `UOM ${n} disimpan.`); setName('') }
    catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Daftar UOM (Unit of Measure)" footer={<Button v="secondary" onClick={onClose}>Tutup</Button>}>
      <p className="mb-3 text-[13px] text-ink-600">UOM aktif dapat dipilih di Master Part Number dan muncul sebagai saran di dokumen. UOM nonaktif tetap tersimpan pada PN / dokumen lama.</p>
      <div className="mb-4 flex items-end gap-2">
        <Field label="UOM baru" className="flex-1">{(fid) => <input id={fid} className="input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Box" />}</Field>
        <Button icon={Plus} busy={busy} disabled={!name.trim()} onClick={() => void save(name.trim(), true)}>Tambah</Button>
      </div>
      <ul className="divide-y divide-ink-100 rounded-lg border border-ink-200">
        {all.map((u) => (
          <li key={u.name} className="flex items-center justify-between px-3 py-2 text-[13px]">
            <span className="flex items-center gap-2">{u.name}{!u.active && <Badge>Inactive</Badge>}</span>
            <Button size="sm" v="ghost" disabled={busy} onClick={() => void save(u.name, !u.active)}>{u.active ? 'Nonaktifkan' : 'Aktifkan'}</Button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
