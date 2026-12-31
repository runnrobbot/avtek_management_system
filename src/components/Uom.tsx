import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { loadUoms, normUom, useUoms } from '@/lib/uom'
import { rpc } from '@/services/db'
import { Badge, Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'
import { ComboInput } from '@/components/ui/ComboInput'

/** Isian UOM dokumen: terisi otomatis dari PN / dokumen sumber, dapat dipilih dari daftar UOM (tombol panah / fokus menampilkan
 *  seluruh daftar) dan tetap dapat diketik bebas. Daftar dirender di body agar tidak terpotong tabel / dialog. */
export function UomInput({ id, value, onChange, disabled, className }: { id?: string; value: string; onChange: (v: string) => void; disabled?: boolean; className?: string }) {
  const { active, names } = useUoms()
  return <ComboInput id={id} value={value} onChange={onChange} options={active} disabled={disabled} className={className} label="Pilih UOM" normalize={(v) => normUom(names, v)}
    emptyText={(t) => `Tidak ada di daftar UOM; "${t}" tetap dipakai sesuai ketikan.`} />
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

/** Kelola daftar UOM: Engineering dan Maintenance Manager menambah; aktif / nonaktif hanya Maintenance Manager (0153). */
export function UomManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast(); const { all } = useUoms(); const { role } = useAuth(); const mm = role === 'maintenance_manager'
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
            {mm && <Button size="sm" v="ghost" disabled={busy} onClick={() => void save(u.name, !u.active)}>{u.active ? 'Nonaktifkan' : 'Aktifkan'}</Button>}
          </li>
        ))}
      </ul>
    </Modal>
  )
}
