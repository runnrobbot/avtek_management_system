import { useState } from 'react'
import { Layers, Pencil, Plus, Ruler } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import { canDo } from '@/lib/roles'
import { PN_SPEC } from '@/lib/masterSheet'
import { MAT_CATEGORIES, MAT_TYPE, type MatCategory, type PartNumber } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Button, Card, EmptyState, Field, KV, KVGrid } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Drawer, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail } from '@/components/shared'
import { MasterIoButtons } from '@/components/MasterImport'
import { PnPhoto, PnPhotoInput, PnThumb, savePnPhoto, usePnPhotoPaths, type PhotoChoice } from '@/components/PnPhoto'
import { UomManager, UomSelect } from '@/components/Uom'
import { NumberInput } from '@/components/ui/NumberInput'

/* UOM dipilih dari daftar UOM (bawaan isi otomatis dokumen; dokumen tetap dapat mengetik UOM lain). Specification tidak diisi (revisi Pak Donny). */
type Form = Pick<PartNumber, 'pn' | 'description' | 'alt_pn' | 'uom' | 'manufacturer' | 'category' | 'effectivity' | 'remarks' | 'active' | 'cap_civil' | 'cap_military' | 'min_stock'>
const EMPTY: Form = { pn: '', description: '', alt_pn: '', uom: 'Each', manufacturer: '', category: 'CONSUMABLE', effectivity: '', remarks: '', active: true, cap_civil: false, cap_military: false, min_stock: 0 }
const capText = (p: Pick<PartNumber, 'cap_civil' | 'cap_military'>) => [p.cap_civil && 'Cap Civil', p.cap_military && 'Cap Military'].filter(Boolean).join(' · ') || 'No Cap'

function PnForm({ initial, onSaved, onClose }: { initial?: PartNumber; onSaved: () => void; onClose: () => void }) {
  const toast = useToast()
  const [f, setF] = useState<Form>(() => initial ? (Object.fromEntries((Object.keys(EMPTY) as (keyof Form)[]).map((k) => [k, initial[k]])) as Form) : EMPTY)
  const [err, setErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false); const [photo, setPhoto] = useState<PhotoChoice>(undefined)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    const e: Record<string, string> = {}
    if (!f.pn.trim()) e.pn = 'Part Number wajib diisi.'
    if (!f.description.trim()) e.description = 'Description wajib diisi.'
    setErr(e); if (Object.keys(e).length) return
    setBusy(true)
    const q = initial ? sb().from('part_numbers').update(f).eq('id', initial.id).select('id').single() : sb().from('part_numbers').insert(f).select('id').single()
    const { data, error } = await q
    if (error) { setBusy(false); const d = toDbError(error); return d.code === '23505' ? setErr({ pn: `PN ${f.pn} sudah terdaftar di Master.` }) : toast('error', d.message) }
    try { await savePnPhoto((data as { id: string }).id, photo) } catch (x) { toast('warning', `PN tersimpan, tetapi foto belum: ${(x as Error).message}`) }
    setBusy(false)
    toast('success', initial ? `PN ${f.pn} diperbarui.` : `PN ${f.pn} didaftarkan.`); onSaved()
  }
  return (
    <Drawer open onClose={onClose} title={initial ? `Ubah PN ${initial.pn}` : 'Daftarkan Part Number'} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={busy} onClick={save}>Simpan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Part Number" required error={err.pn} hint={initial ? 'Kode PN yang sudah dipakai dokumen tidak dapat diubah.' : undefined}>{(id) => <input id={id} className="input font-mono" value={f.pn} onChange={(e) => set('pn', e.target.value)} aria-invalid={!!err.pn} />}</Field>
        <Field label="Alt. Part Number">{(id) => <input id={id} className="input font-mono" value={f.alt_pn} onChange={(e) => set('alt_pn', e.target.value)} />}</Field>
        <Field label="Description" required error={err.description} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.description} onChange={(e) => set('description', e.target.value)} aria-invalid={!!err.description} />}</Field>
        <Field label="UOM (satuan)" required hint="Bawaan saat PN dipilih di dokumen; dokumen tetap dapat mengetik UOM lain. Stok dihitung per PN + UOM.">{(id) => <UomSelect id={id} value={f.uom} onChange={(v) => set('uom', v)} />}</Field>
        <Field label="Material Category" required>{(id) => <select id={id} className="input" value={f.category} onChange={(e) => set('category', e.target.value as MatCategory)}>{MAT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
        <Field label="Type" hint="Diturunkan otomatis dari kategori.">{() => <div className="input flex items-center bg-ink-50">{MAT_TYPE[f.category]}</div>}</Field>
        <Field label="Manufacturer">{(id) => <input id={id} className="input" value={f.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} />}</Field>
        <Field label="Effectivity">{(id) => <input id={id} className="input" value={f.effectivity} onChange={(e) => set('effectivity', e.target.value)} />}</Field>
        <Field label="Stok minimum" hint="Inventory Stock: kuning bila stok tersedia ≤ minimum, merah bila habis. 0 = tanpa batas minimum.">{(id) => <NumberInput id={id} value={f.min_stock} onChange={(n) => set('min_stock', Math.max(0, n || 0))} />}</Field>
        <Field label="Capability" hint="Dipakai otomatis saat PPIC menerbitkan JO sipil / militer." className="sm:col-span-2">{() => <div className="flex flex-wrap gap-3">
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f.cap_civil} onChange={(e) => set('cap_civil', e.target.checked)} />Cap Civil</label>
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f.cap_military} onChange={(e) => set('cap_military', e.target.checked)} />Cap Military</label>
        </div>}</Field>
        <Field label="Foto PN" className="sm:col-span-2">{() => <PnPhotoInput path={initial?.photo_path} value={photo} onChange={setPhoto} />}</Field>
        <Field label="Remarks" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-20" value={f.remarks} onChange={(e) => set('remarks', e.target.value)} />}</Field>
        {initial && <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" className="size-4 accent-brand-500" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Aktif (PN nonaktif tidak dapat dipilih pada transaksi baru)</label>}
      </div>
    </Drawer>
  )
}

export default function PartNumbers() {
  const { role } = useAuth()
  const [cat, setCat] = useState(''); const [active, setActive] = useState('true')
  const [edit, setEdit] = useState<PartNumber | 'new' | null>(null); const [view, setView] = useState<PartNumber | null>(null)
  const searchCols = ['pn', 'description', 'alt_pn', 'manufacturer']; const eq = { category: cat, active: active === '' ? undefined : active === 'true' }
  const t = useServerTable<PartNumber>({ table: 'part_numbers', searchCols, eq, defaultSort: { col: 'pn', asc: true } })
  const photoOf = usePnPhotoPaths((t.rows ?? []).map((p) => p.photo_path))
  const can = canDo(role, 'pn.manage'); const canUom = role === 'maintenance_manager'; const [uomOpen, setUomOpen] = useState(false)
  const cols: Column<PartNumber>[] = [
    { key: 'pn', header: 'Part Number', sortKey: 'pn', mobile: 'title', cell: (p) => <span className="flex items-center gap-3"><PnThumb url={photoOf(p.photo_path)} pn={p.pn} /><span className="font-mono font-medium">{p.pn}</span></span> },
    { key: 'desc', header: 'Description', sortKey: 'description', cell: (p) => p.description },
    { key: 'alt', header: 'Alt. PN', cell: (p) => <span className="font-mono text-[12px]">{p.alt_pn || '-'}</span> },
    { key: 'uom', header: 'UOM', sortKey: 'uom', cell: (p) => p.uom },
    { key: 'cat', header: 'Category', sortKey: 'category', cell: (p) => p.category },
    { key: 'type', header: 'Type', cell: (p) => p.type_code ?? <span className="text-ink-400">Belum ditetapkan</span> },
    { key: 'cap', header: 'Capability', cell: (p) => <span className="text-[12px]">{capText(p)}</span> },
    { key: 'st', header: 'Status', cell: (p) => <Badge>{p.active ? 'Active' : 'Inactive'}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Master Part Number" crumbs={[{ label: 'Master Data' }, { label: 'Part Number' }]}
        subtitle="Referensi utama transaksi material. Dikelola Engineering; role lain hanya memilih PN yang tersedia. Perubahan master tidak mengubah dokumen yang sudah terbit."
        actions={<><MasterIoButtons spec={PN_SPEC} can={can} query={{ search: t.search, searchCols, eq }} onDone={t.reload} />
          {canUom && <Button v="secondary" icon={Ruler} onClick={() => setUomOpen(true)}>Daftar UOM</Button>}
          {can && <Button icon={Plus} onClick={() => setEdit('new')}>Daftarkan PN</Button>}</>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN, description, alt PN, manufacturer" />
            <FilterSelect label="Kategori" value={cat} onChange={setCat} options={MAT_CATEGORIES} />
            <FilterSelect label="Status" value={active} onChange={setActive} options={[{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }]} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={setView}
            empty={<EmptyState icon={Layers} title={t.search || cat ? 'Tidak ada PN yang cocok' : 'Master Part Number masih kosong'} action={can && !t.search && <Button icon={Plus} onClick={() => setEdit('new')}>Daftarkan PN pertama</Button>}>
              {!can && 'PN didaftarkan oleh Engineering.'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      <UomManager open={uomOpen} onClose={() => setUomOpen(false)} />
      {edit && <PnForm initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setView(null); t.reload() }} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view ? `PN ${view.pn}` : ''} footer={can && view && <Button icon={Pencil} onClick={() => setEdit(view)}>Ubah</Button>}>
        {view && <div className="space-y-4">
          <div className="flex flex-wrap items-start gap-4"><PnPhoto path={view.photo_path} pn={view.pn} /><div className="min-w-0 flex-1 basis-60 [&>dl]:!grid-cols-2"><KVGrid><KV k="Description" v={view.description} /><KV k="Alt PN" v={view.alt_pn} mono /><KV k="UOM" v={view.uom} /><KV k="Category" v={view.category} /><KV k="Type" v={view.type_code ?? 'Belum ditetapkan'} /><KV k="Manufacturer" v={view.manufacturer} /><KV k="Effectivity" v={view.effectivity} /><KV k="Stok minimum" v={String(Number(view.min_stock ?? 0))} /><KV k="Capability" v={capText(view)} /><KV k="Status" v={<Badge>{view.active ? 'Active' : 'Inactive'}</Badge>} /></KVGrid></div></div>
          {view.remarks && <p className="text-[13px] text-ink-700">{view.remarks}</p>}
          <AttachmentsPanel docType="part_number" docId={view.id} canUpload={can} />
          <AuditTrail docType="part_number" docId={view.id} />
        </div>}
      </Drawer>
    </>
  )
}
