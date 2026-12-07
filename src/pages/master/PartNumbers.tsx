import { useState } from 'react'
import { FileSpreadsheet, Layers, Pencil, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { sb } from '@/lib/supabase'
import { toDbError } from '@/services/db'
import { canDo } from '@/lib/roles'
import { parseCsv } from '@/lib/rules'
import type { MatCategory, PartNumber } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, Field, KV, KVGrid } from '@/components/ui/primitives'
import { DataTable, FilterSelect, Pagination, SearchInput, Toolbar, useServerTable, type Column } from '@/components/ui/DataTable'
import { Drawer, Modal, useToast } from '@/components/ui/overlay'
import { AttachmentsPanel, AuditTrail } from '@/components/shared'

export const CATEGORIES: MatCategory[] = ['ROTABLE', 'CONSUMABLE', 'RAW MATERIAL', 'CHEMICAL', 'TOOLS']
const typeOf = (c: MatCategory) => (c === 'ROTABLE' ? 'ROT' : c === 'CONSUMABLE' ? 'CON' : null)
/* UOM dan Specification tidak diisi di Master PN (revisi Pak Donny); UOM tersimpan bawaan EA. */
type Form = Pick<PartNumber, 'pn' | 'description' | 'alt_pn' | 'manufacturer' | 'category' | 'effectivity' | 'remarks' | 'active' | 'cap_civil' | 'cap_military'>
const EMPTY: Form = { pn: '', description: '', alt_pn: '', manufacturer: '', category: 'CONSUMABLE', effectivity: '', remarks: '', active: true, cap_civil: false, cap_military: false }
const capText = (p: Pick<PartNumber, 'cap_civil' | 'cap_military'>) => [p.cap_civil && 'Cap Civil', p.cap_military && 'Cap Military'].filter(Boolean).join(' · ') || 'No Cap'

function PnForm({ initial, onSaved, onClose }: { initial?: PartNumber; onSaved: () => void; onClose: () => void }) {
  const toast = useToast()
  const [f, setF] = useState<Form>(() => initial ? (Object.fromEntries((Object.keys(EMPTY) as (keyof Form)[]).map((k) => [k, initial[k]])) as Form) : EMPTY)
  const [err, setErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }))
  const save = async () => {
    const e: Record<string, string> = {}
    if (!f.pn.trim()) e.pn = 'Part Number wajib diisi.'
    if (!f.description.trim()) e.description = 'Description wajib diisi.'
    setErr(e); if (Object.keys(e).length) return
    setBusy(true)
    const q = initial ? sb().from('part_numbers').update(f).eq('id', initial.id) : sb().from('part_numbers').insert(f)
    const { error } = await q
    setBusy(false)
    if (error) { const d = toDbError(error); return d.code === '23505' ? setErr({ pn: `PN ${f.pn} sudah terdaftar di Master.` }) : toast('error', d.message) }
    toast('success', initial ? `PN ${f.pn} diperbarui.` : `PN ${f.pn} didaftarkan.`); onSaved()
  }
  const t = typeOf(f.category)
  return (
    <Drawer open onClose={onClose} title={initial ? `Ubah PN ${initial.pn}` : 'Daftarkan Part Number'} footer={<><Button v="secondary" onClick={onClose}>Batal</Button><Button busy={busy} onClick={save}>Simpan</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Part Number" required error={err.pn} hint={initial ? 'Kode PN yang sudah dipakai dokumen tidak dapat diubah.' : undefined}>{(id) => <input id={id} className="input font-mono" value={f.pn} onChange={(e) => set('pn', e.target.value)} aria-invalid={!!err.pn} />}</Field>
        <Field label="Alt. Part Number">{(id) => <input id={id} className="input font-mono" value={f.alt_pn} onChange={(e) => set('alt_pn', e.target.value)} />}</Field>
        <Field label="Description" required error={err.description} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.description} onChange={(e) => set('description', e.target.value)} aria-invalid={!!err.description} />}</Field>
        <Field label="Material Category" required>{(id) => <select id={id} className="input" value={f.category} onChange={(e) => set('category', e.target.value as MatCategory)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
        <Field label="Type" hint="Diturunkan otomatis dari kategori.">{() => <div className="input flex items-center bg-ink-50">{t ?? <span className="text-ink-500">Belum ditetapkan</span>}</div>}</Field>
        <Field label="Manufacturer">{(id) => <input id={id} className="input" value={f.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} />}</Field>
        <Field label="Effectivity">{(id) => <input id={id} className="input" value={f.effectivity} onChange={(e) => set('effectivity', e.target.value)} />}</Field>
        <Field label="Capability" hint="Dipakai otomatis saat PPIC menerbitkan JO sipil / militer." className="sm:col-span-2">{() => <div className="flex flex-wrap gap-3">
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f.cap_civil} onChange={(e) => set('cap_civil', e.target.checked)} />Cap Civil</label>
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-ink-200 px-3 text-[13px]"><input type="checkbox" className="size-4 accent-brand-500" checked={f.cap_military} onChange={(e) => set('cap_military', e.target.checked)} />Cap Military</label>
        </div>}</Field>
        <Field label="Remarks" className="sm:col-span-2">{(id) => <textarea id={id} className="input min-h-20" value={f.remarks} onChange={(e) => set('remarks', e.target.value)} />}</Field>
        {initial && <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" className="size-4 accent-brand-500" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Aktif (PN nonaktif tidak dapat dipilih pada transaksi baru)</label>}
      </div>
    </Drawer>
  )
}

const HEAD = ['pn', 'description', 'category', 'alt_pn', 'manufacturer', 'effectivity', 'remarks', 'cap_civil', 'cap_military'] as const
const yes = (v: string) => /^(y|ya|yes|1|true|x|v)$/i.test(v.trim())
function ImportCsv({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<Form[]>([]); const [problems, setProblems] = useState<string[]>([]); const [result, setResult] = useState<string[] | null>(null); const [busy, setBusy] = useState(false)
  const read = async (file: File) => {
    const data = parseCsv(await file.text()); const head = data[0]?.map((h) => h.toLowerCase().trim()) ?? []
    const idx = Object.fromEntries(HEAD.map((h) => [h, head.indexOf(h)]))
    const p: string[] = []; const out: Form[] = []; const seen = new Set<string>()
    if (idx.pn < 0 || idx.description < 0 || idx.category < 0) p.push('Header wajib memuat kolom: pn, description, category.')
    else data.slice(1).forEach((r, i) => {
      const g = (k: (typeof HEAD)[number]) => (idx[k] >= 0 ? r[idx[k]] ?? '' : '').trim()
      const cat = g('category').toUpperCase() as MatCategory
      if (!g('pn') || !g('description')) return p.push(`Baris ${i + 2}: pn/description kosong.`)
      if (!CATEGORIES.includes(cat)) return p.push(`Baris ${i + 2}: kategori "${g('category')}" tidak valid.`)
      if (seen.has(g('pn').toUpperCase())) return p.push(`Baris ${i + 2}: PN ${g('pn')} duplikat di file.`)
      seen.add(g('pn').toUpperCase())
      out.push({ ...EMPTY, pn: g('pn'), description: g('description'), category: cat, alt_pn: g('alt_pn'), manufacturer: g('manufacturer'), effectivity: g('effectivity'), remarks: g('remarks'), cap_civil: yes(g('cap_civil')), cap_military: yes(g('cap_military')) })
    })
    setRows(out); setProblems(p); setResult(null)
  }
  const run = async () => {
    setBusy(true); const msgs: string[] = []; let ok = 0
    for (let i = 0; i < rows.length; i += 200) {
      const batch = rows.slice(i, i + 200)
      const { error } = await sb().from('part_numbers').insert(batch)
      if (!error) { ok += batch.length; continue }
      for (const r of batch) { const { error: e } = await sb().from('part_numbers').insert(r); if (e) msgs.push(`${r.pn}: ${toDbError(e).code === '23505' ? 'sudah terdaftar' : toDbError(e).message}`); else ok++ }
    }
    setBusy(false); setResult([`${ok} PN berhasil diimpor.`, ...msgs]); if (ok) onDone()
  }
  return (
    <Modal open onClose={onClose} size="lg" title="Import Master Part Number (CSV)" footer={<><Button v="secondary" onClick={onClose}>Tutup</Button><Button busy={busy} disabled={!rows.length || !!result} onClick={run}>Impor {rows.length} PN</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p>Kolom: <code className="rounded bg-ink-100 px-1">{HEAD.join(', ')}</code>. Pemisah koma atau titik koma. cap_civil / cap_military diisi Y bila dicentang. PN yang sudah terdaftar dilewati dan dilaporkan.</p>
        <input type="file" accept=".csv,text/csv" className="input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f) }} />
        {problems.length > 0 && <Alert kind="warn" title={`${problems.length} baris dilewati`}><ul className="max-h-32 list-disc overflow-auto pl-5">{problems.slice(0, 50).map((x) => <li key={x}>{x}</li>)}</ul></Alert>}
        {rows.length > 0 && !result && <Alert kind="info">{rows.length} baris valid siap diimpor.</Alert>}
        {result && <Alert kind={result.length > 1 ? 'warn' : 'success'} title={result[0]}>{result.length > 1 && <ul className="max-h-40 list-disc overflow-auto pl-5">{result.slice(1, 80).map((x) => <li key={x}>{x}</li>)}</ul>}</Alert>}
      </div>
    </Modal>
  )
}

export default function PartNumbers() {
  const { role } = useAuth()
  const [cat, setCat] = useState(''); const [active, setActive] = useState('true')
  const [edit, setEdit] = useState<PartNumber | 'new' | null>(null); const [view, setView] = useState<PartNumber | null>(null); const [imp, setImp] = useState(false)
  const t = useServerTable<PartNumber>({ table: 'part_numbers', searchCols: ['pn', 'description', 'alt_pn', 'manufacturer'], eq: { category: cat, active: active === '' ? undefined : active === 'true' }, defaultSort: { col: 'pn', asc: true } })
  const can = canDo(role, 'pn.manage')
  const cols: Column<PartNumber>[] = [
    { key: 'pn', header: 'Part Number', sortKey: 'pn', mobile: 'title', cell: (p) => <span className="font-mono font-medium">{p.pn}</span> },
    { key: 'desc', header: 'Description', sortKey: 'description', cell: (p) => p.description },
    { key: 'alt', header: 'Alt. PN', cell: (p) => <span className="font-mono text-[12px]">{p.alt_pn || '-'}</span> },
    { key: 'cat', header: 'Category', sortKey: 'category', cell: (p) => p.category },
    { key: 'type', header: 'Type', cell: (p) => p.type_code ?? <span className="text-ink-400">Belum ditetapkan</span> },
    { key: 'cap', header: 'Capability', cell: (p) => <span className="text-[12px]">{capText(p)}</span> },
    { key: 'st', header: 'Status', cell: (p) => <Badge>{p.active ? 'Active' : 'Inactive'}</Badge> },
  ]
  return (
    <>
      <PageHeader title="Master Part Number" crumbs={[{ label: 'Master Data' }, { label: 'Part Number' }]}
        subtitle="Referensi utama transaksi material. Dikelola Engineering; role lain hanya memilih PN yang tersedia. Perubahan master tidak mengubah dokumen yang sudah terbit."
        actions={can && <><Button v="secondary" icon={FileSpreadsheet} onClick={() => setImp(true)}>Import CSV</Button><Button icon={Plus} onClick={() => setEdit('new')}>Daftarkan PN</Button></>} />
      <PageBody>
        <Card pad={false}>
          <Toolbar>
            <SearchInput value={t.search} onChange={t.setSearch} placeholder="Cari PN, description, alt PN, manufacturer" />
            <FilterSelect label="Kategori" value={cat} onChange={setCat} options={CATEGORIES} />
            <FilterSelect label="Status" value={active} onChange={setActive} options={[{ value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }]} />
          </Toolbar>
          <DataTable columns={cols} rows={t.rows} loading={t.loading} error={t.error} retry={t.reload} sort={t.sort} onSort={t.setSort} onRowClick={setView}
            empty={<EmptyState icon={Layers} title={t.search || cat ? 'Tidak ada PN yang cocok' : 'Master Part Number masih kosong'} action={can && !t.search && <Button icon={Plus} onClick={() => setEdit('new')}>Daftarkan PN pertama</Button>}>
              {!can && 'PN didaftarkan oleh Engineering.'}</EmptyState>} />
          <Pagination page={t.page} pageSize={t.pageSize} count={t.count} onPage={t.setPage} />
        </Card>
      </PageBody>
      {edit && <PnForm initial={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setView(null); t.reload() }} />}
      {imp && <ImportCsv onClose={() => setImp(false)} onDone={t.reload} />}
      <Drawer open={!!view} onClose={() => setView(null)} title={view ? `PN ${view.pn}` : ''} footer={can && view && <Button icon={Pencil} onClick={() => setEdit(view)}>Ubah</Button>}>
        {view && <div className="space-y-4">
          <KVGrid><KV k="Description" v={view.description} /><KV k="Alt PN" v={view.alt_pn} mono /><KV k="Category" v={view.category} /><KV k="Type" v={view.type_code ?? 'Belum ditetapkan'} /><KV k="Manufacturer" v={view.manufacturer} /><KV k="Effectivity" v={view.effectivity} /><KV k="Capability" v={capText(view)} /><KV k="Status" v={<Badge>{view.active ? 'Active' : 'Inactive'}</Badge>} /></KVGrid>
          {view.remarks && <p className="text-[13px] text-ink-700">{view.remarks}</p>}
          <AttachmentsPanel docType="part_number" docId={view.id} canUpload={can} />
          <AuditTrail docType="part_number" docId={view.id} />
        </div>}
      </Drawer>
    </>
  )
}
