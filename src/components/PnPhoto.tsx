import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Package, Trash2 } from 'lucide-react'
import { sb, STORAGE_BUCKET } from '@/lib/supabase'
import { loadPhoto } from '@/lib/signature'
import { DbError, must, uuid } from '@/services/db'
import { cx } from '@/lib/format'
import { Button } from './ui/primitives'
import { Modal } from './ui/overlay'

/* Foto PN (0137): satu foto utama per PN, disimpan di bucket privat; URL bertanda tangan dipakai ulang selama masih berlaku. */
const TTL = 3600
const urls = new Map<string, { url: string; until: number }>()
const fresh = (path: string) => { const u = urls.get(path); return u && u.until > Date.now() ? u.url : undefined }

async function sign(paths: string[]): Promise<void> {
  const need = [...new Set(paths)].filter((p) => p && !fresh(p))
  if (!need.length) return
  const { data, error } = await sb().storage.from(STORAGE_BUCKET).createSignedUrls(need, TTL)
  if (error) throw new DbError(error.message)
  for (const d of data ?? []) if (d.path && d.signedUrl) urls.set(d.path, { url: d.signedUrl, until: Date.now() + (TTL - 300) * 1000 })
}

/** Alamat foto per path; kosong sampai siap. Foto gagal dimuat tidak mengganggu halaman. */
export function useSignedUrls(paths: string[]): Record<string, string> {
  const key = [...new Set(paths.filter(Boolean))].sort().join('|')
  const [map, setMap] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true; const list = key ? key.split('|') : []
    const put = () => { if (live) setMap(Object.fromEntries(list.flatMap((p) => { const u = fresh(p); return u ? [[p, u]] : [] }))) }
    sign(list).then(put, put)
    return () => { live = false }
  }, [key])
  return map
}

/** Foto untuk daftar yang barisnya hanya membawa id PN (mis. Inventory Stock). */
export function usePnPhotos(ids: string[]): (id: string) => string | undefined {
  const key = [...new Set(ids)].sort().join(',')
  const [paths, setPaths] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    if (!key) return
    must<{ id: string; photo_path: string }[]>(sb().from('part_numbers').select('id, photo_path').in('id', key.split(',')).neq('photo_path', ''))
      .then((r) => { if (live) setPaths(Object.fromEntries(r.map((x) => [x.id, x.photo_path]))) }, () => {})
    return () => { live = false }
  }, [key])
  const map = useSignedUrls(Object.values(paths))
  return (id) => map[paths[id]]
}
/** Foto untuk daftar yang barisnya sudah membawa photo_path (Master PN). */
export function usePnPhotoPaths(paths: (string | undefined)[]): (path?: string) => string | undefined {
  const map = useSignedUrls(paths.map((p) => p ?? '')); return (path) => (path ? map[path] : undefined)
}

function Pic({ url, alt, className, icon }: { url?: string; alt: string; className: string; icon: number }) {
  const [bad, setBad] = useState<string>()
  return url && url !== bad ? <img src={url} alt={alt} loading="lazy" onError={() => setBad(url)} className={cx('shrink-0 rounded-lg border border-ink-200 bg-white object-contain', className)} />
    : <span className={cx('grid shrink-0 place-items-center rounded-lg border border-ink-200 bg-ink-50 text-ink-300', className)} aria-hidden="true"><Package size={icon} /></span>
}
/** Foto kecil di samping PN pada daftar. */
export const PnThumb = ({ url, pn }: { url?: string; pn: string }) => <Pic url={url} alt={`Foto ${pn}`} className="size-11" icon={18} />

/** Foto besar di samping data PN; klik untuk memperbesar. */
export function PnPhoto({ path, pn }: { path?: string; pn: string }) {
  const url = usePnPhotoPaths([path])(path); const [open, setOpen] = useState(false)
  return (
    <>
      {url ? <button type="button" className="block shrink-0 cursor-zoom-in" onClick={() => setOpen(true)} aria-label={`Perbesar foto ${pn}`}><Pic url={url} alt={`Foto ${pn}`} className="size-44" icon={44} /></button>
        : <div className="shrink-0 text-center"><Pic alt="" className="size-44" icon={44} /><p className="mt-1 text-[11px] text-ink-500">Belum ada foto</p></div>}
      <Modal open={open} onClose={() => setOpen(false)} size="lg" title={`Foto ${pn}`} footer={<Button v="secondary" onClick={() => setOpen(false)}>Tutup</Button>}>
        {url && <img src={url} alt={`Foto ${pn}`} className="mx-auto max-h-[70vh] rounded-lg object-contain" />}
      </Modal>
    </>
  )
}

/** Pilihan foto pada form PN: undefined = tidak berubah, null = dihapus. */
export type PhotoChoice = Blob | null | undefined
export function PnPhotoInput({ path, value, onChange }: { path?: string; value: PhotoChoice; onChange: (v: PhotoChoice) => void }) {
  const input = useRef<HTMLInputElement>(null); const [err, setErr] = useState('')
  const saved = usePnPhotoPaths([path])(path)
  const [local, setLocal] = useState<string>()
  useEffect(() => { if (!value) { setLocal(undefined); return } const u = URL.createObjectURL(value); setLocal(u); return () => URL.revokeObjectURL(u) }, [value])
  const pick = async (f: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!f) return
    setErr('')
    try {   // diperkecil di browser (sisi terpanjang 1000 px, JPG) supaya daftar tetap ringan
      const src = await loadPhoto(f); const k = Math.min(1, 1000 / Math.max(src.width, src.height))
      const c = document.createElement('canvas'); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k)
      const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height)
      const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85))
      if (!b) throw new Error('Foto tidak dapat dibaca. Coba foto lain.')
      onChange(b)
    } catch (e) { setErr((e as Error).message) }
  }
  const has = value ? true : value === undefined && !!path
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Pic url={value === null ? undefined : local ?? saved} alt="Foto PN" className="size-24" icon={28} />
      <div className="space-y-1.5">
        <input ref={input} type="file" className="hidden" accept="image/jpeg,image/png,image/webp" aria-label="Foto PN" onChange={(e) => void pick(e.target.files?.[0])} />
        <div className="flex flex-wrap gap-2"><Button size="sm" v="secondary" icon={ImagePlus} onClick={() => input.current?.click()}>{has ? 'Ganti foto' : 'Pilih foto'}</Button>
          {has && <Button size="sm" v="ghost" icon={Trash2} onClick={() => onChange(path ? null : undefined)}>Hapus foto</Button>}</div>
        <p className="text-[12px] text-ink-500">Opsional. JPG, PNG, atau WEBP. Tampil di Master Part Number dan Inventory Stock.</p>
        {err && <p className="text-[12px] text-signal-600">{err}</p>}
      </div>
    </div>
  )
}
/** Simpan pilihan foto untuk PN yang sudah tersimpan. */
export async function savePnPhoto(pnId: string, v: PhotoChoice): Promise<void> {
  if (v === undefined) return
  let path = ''
  if (v) {
    path = ['part_number', pnId, 'foto-' + uuid() + '.jpg'].join('/')
    const up = await sb().storage.from(STORAGE_BUCKET).upload(path, v, { contentType: 'image/jpeg', upsert: false })
    if (up.error) throw new DbError(up.error.message)
  }
  await must(sb().from('part_numbers').update({ photo_path: path }).eq('id', pnId).select('id'))
}
