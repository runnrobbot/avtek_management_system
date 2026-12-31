import { useState } from 'react'
import { ListPlus, Plus, Trash2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { canDo } from '@/lib/roles'
import { Button, Field } from '@/components/ui/primitives'
import { Modal, useToast } from '@/components/ui/overlay'

type Kind = 'capability' | 'shop'
interface Option { id: string; kind: Kind; label: string }

/** Daftar pilihan Capability dan Shop pada JO (0146). */
export function useJoOptions() {
  const { data, reload } = useAsync(() => must<Option[]>(sb().from('jo_options').select('id, kind, label').order('created_at').order('label')), [])
  const of = (k: Kind) => (data ?? []).filter((o) => o.kind === k)
  return { of, labels: (k: Kind) => of(k).map((o) => o.label), reload }
}

/** Tombol dan jendela tambah / hapus pilihan; hanya PPIC Workshop dan Maintenance Manager. */
export function JoOptionsButton({ options }: { options: ReturnType<typeof useJoOptions> }) {
  const { role } = useAuth(); const [open, setOpen] = useState(false)
  if (!canDo(role, 'jo.options')) return null
  return (
    <>
      <Button size="sm" v="ghost" icon={ListPlus} onClick={() => setOpen(true)}>Kelola pilihan</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Pilihan Capability dan Shop" size="lg" footer={<Button v="secondary" onClick={() => setOpen(false)}>Tutup</Button>}>
        <p className="mb-4 text-[13px] text-ink-500">Berlaku untuk semua JO berikutnya. Menghapus pilihan tidak mengubah JO yang sudah memakainya.</p>
        <div className="grid gap-6 sm:grid-cols-2">
          <OptionList kind="capability" title="Capability" options={options} />
          <OptionList kind="shop" title="Shop" options={options} />
        </div>
      </Modal>
    </>
  )
}

function OptionList({ kind, title, options }: { kind: Kind; title: string; options: ReturnType<typeof useJoOptions> }) {
  const toast = useToast(); const act = useAction(); const [v, setV] = useState('')
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(async () => { try { await fn(); toast('success', ok); setV(''); options.reload() } catch (e) { toast('error', (e as Error).message) } })
  const add = () => { if (v.trim() && !act.busy) void run(() => rpc('jo_option_add', { p_kind: kind, p_label: v }), 'Pilihan ditambahkan.') }
  const list = options.of(kind)
  return (
    <div>
      <Field label={`Tambah ${title}`}>{(id) => <div className="flex gap-2"><input id={id} className="input" maxLength={60} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Button v="secondary" icon={Plus} busy={act.busy} disabled={!v.trim()} onClick={add}>Tambah</Button></div>}</Field>
      <ul className="mt-3 divide-y divide-ink-100 rounded-xl border border-ink-200">
        {list.map((o) => <li key={o.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-[13px]"><span translate="no">{o.label}</span>
          <Button size="sm" v="ghost" icon={Trash2} disabled={act.busy} aria-label={`Hapus ${o.label}`} onClick={() => void run(() => rpc('jo_option_remove', { p_id: o.id }), 'Pilihan dihapus.')}>Hapus</Button></li>)}
        {!list.length && <li className="px-3 py-3 text-[13px] text-ink-500">Daftar masih kosong.</li>}
      </ul>
    </div>
  )
}
