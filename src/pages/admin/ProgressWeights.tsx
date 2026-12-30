import { useState } from 'react'
import { Gauge, Pencil, Plus } from 'lucide-react'
import { useAction } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { cx, fmtDateTime } from '@/lib/format'
import type { ProgressCategory } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Skeleton } from '@/components/ui/primitives'
import { Switch } from '@/components/ui/Switch'
import { Modal, useToast } from '@/components/ui/overlay'
import { PROD_STAGES, stageLabel, useProgressCategories } from '@/components/ProgressChart'

interface Draft { id: string | null; name: string; active: boolean; w: Record<string, string> }
const total = (w: Record<string, string>) => Math.round(PROD_STAGES.reduce((n, s) => n + (Number(w[s]) || 0), 0) * 100) / 100

/** Bobot progress produksi per jenis komponen (Maintenance Manager). Total per jenis wajib 100%. */
export default function ProgressWeights() {
  const toast = useToast(); const act = useAction()
  const cats = useProgressCategories()
  const [d, setD] = useState<Draft | null>(null)
  const edit = (c: ProgressCategory | null) => setD(c
    ? { id: c.id, name: c.name, active: c.active, w: Object.fromEntries(PROD_STAGES.map((s) => [s, String(c.weights[s] ?? 0)])) }
    : { id: null, name: '', active: true, w: Object.fromEntries(PROD_STAGES.map((s) => [s, '0'])) })
  const sum = d ? total(d.w) : 0
  const save = () => act.run(async () => {
    if (!d) return
    try {
      await rpc('progress_category_save', { p_id: d.id, p_name: d.name, p_weights: Object.fromEntries(PROD_STAGES.map((s) => [s, Number(d.w[s]) || 0])), p_active: d.active, p_sort: null })
      toast('success', `Bobot ${d.name.trim()} disimpan.`); setD(null); cats.reload()
    } catch (e) { toast('error', (e as Error).message) }
  })
  const list = cats.list
  return (
    <>
      <PageHeader title="Bobot Progress Produksi" crumbs={[{ label: 'Administrasi' }, { label: 'Bobot Progress' }]}
        subtitle="Bobot % tiap tahap produksi per jenis komponen. Progress komponen = Σ (% tahap × bobot). PPIC memilih jenis komponen di Update progress; tanpa jenis = rata-rata 9 tahap."
        actions={<Button icon={Plus} onClick={() => edit(null)}>Tambah jenis</Button>} />
      <PageBody>
        <Alert kind="info" title="Perubahan langsung berlaku">Mengubah bobot langsung menghitung ulang progress semua komponen dengan jenis tersebut (termasuk US Component & Production Monitoring) dan tercatat di Audit Trail. Jenis yang tidak dipakai lagi dinonaktifkan; komponen yang sudah memakainya tetap dihitung dengan bobotnya.</Alert>
        <Card pad={false}>
          {cats.error ? <ErrorState error={cats.error} retry={cats.reload} /> : cats.loading && !cats.data ? <Skeleton rows={6} /> : !list.length ? <EmptyState icon={Gauge} title="Belum ada jenis komponen" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead className="bg-ink-50 text-[12px] text-ink-600">
                  <tr><th className="px-4 py-2 text-left font-semibold">Tahap</th>{list.map((c) => (
                    <th key={c.id} className="px-3 py-2 text-center font-semibold">
                      <button type="button" className="inline-flex items-center gap-1 hover:text-brand-600" onClick={() => edit(c)} title={`Ubah bobot ${c.name}`}>{c.name}<Pencil className="size-3" aria-hidden /></button>
                      {!c.active && <span className="block"><Badge>Nonaktif</Badge></span>}
                    </th>))}</tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {PROD_STAGES.map((s) => <tr key={s}><td className="px-4 py-2">{stageLabel(s)}</td>{list.map((c) => <td key={c.id} className={cx('px-3 py-2 text-center tabular', !c.active && 'text-ink-400')}>{`${Number(c.weights[s] ?? 0)}%`}</td>)}</tr>)}
                  <tr className="border-t-2 border-ink-300 font-semibold"><td className="px-4 py-2">Total</td>{list.map((c) => <td key={c.id} className="px-3 py-2 text-center tabular">{`${PROD_STAGES.reduce((n, s) => n + Number(c.weights[s] ?? 0), 0)}%`}</td>)}</tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {list.length > 0 && <p className="text-xs text-ink-500">{`Terakhir diubah: ${fmtDateTime(list.reduce((a, c) => (c.updated_at > a ? c.updated_at : a), list[0].updated_at))}`}</p>}
      </PageBody>
      <Modal open={!!d} onClose={() => setD(null)} size="lg" title={d?.id ? `Ubah bobot ${d.name}` : 'Tambah jenis komponen'}
        footer={<><Button v="secondary" onClick={() => setD(null)}>Batal</Button><Button busy={act.busy} disabled={!d?.name.trim() || sum !== 100} onClick={() => void save()}>Simpan</Button></>}>
        {d && <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label="Nama jenis komponen" required>{(id) => <input id={id} className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="mis. Propeller" />}</Field>
            <div className="flex items-center gap-2 pb-2 text-[13px]"><Switch checked={d.active} onChange={(v) => setD({ ...d, active: v })} label="Aktif" />Aktif</div>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">{PROD_STAGES.map((s) => (
            <Field key={s} label={stageLabel(s)}>{(id) => <span className="flex items-center gap-1"><input id={id} type="number" min={0} max={100} step="any" className="input text-right" value={d.w[s]} onChange={(e) => setD({ ...d, w: { ...d.w, [s]: e.target.value } })} />%</span>}</Field>
          ))}</div>
          <p className={cx('text-sm font-semibold', sum === 100 ? 'text-emerald-700' : 'text-signal-700')}>{`Total ${sum}%${sum === 100 ? '' : ' — harus tepat 100%'}`}</p>
        </div>}
      </Modal>
    </>
  )
}
