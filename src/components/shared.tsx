import { useCallback, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { FileUp, History } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { attachmentUrl, listAttachments, must, rpc, uploadAttachments } from '@/services/db'
import { fmtDateTime } from '@/lib/format'
import { auditFor, ROLE_LABEL } from '@/lib/roles'
import { searchTerm } from '@/lib/rules'
import type { AuditRow, Customer, DocType, JobOrder, PartNumber, Vendor } from '@/lib/types'
import { Alert, Badge, Button, Card, ErrorState, Field, Skeleton } from './ui/primitives'
import { AsyncCombobox, type Option } from './ui/Combobox'
import { Modal, useToast } from './ui/overlay'
import { AttachmentColumns } from './Attachments'

export function AttachmentsPanel({ docType, docId, canUpload, onUploaded }: { docType: DocType; docId: string; canUpload: boolean; onUploaded?: () => void }) {
  const { session } = useAuth()
  const toast = useToast()
  const { data, error, loading, reload } = useAsync(() => listAttachments(docType, docId), [docType, docId])
  const [busy, setBusy] = useState(false); const [sent, setSent] = useState(0)
  // file terpilih ditahan dulu: dapat di-preview / dikeluarkan, lalu diunggah dengan tombol "Unggah"
  const [pending, setPending] = useState<File[]>([])
  const upload = async () => {
    if (!pending.length || !session) return
    setBusy(true); setSent(0)
    const fail = await uploadAttachments(docType, docId, pending, session.user.id, () => setSent((x) => x + 1))
    const n = pending.length - fail.length
    if (n) toast('success', `${n} lampiran diunggah.`)
    if (fail.length) toast('error', [...new Set(fail.map((x) => x.message))].join(' '))   // yang gagal tetap di daftar untuk dicoba lagi
    setPending(fail.map((x) => x.file)); setBusy(false); reload(); onUploaded?.()
  }
  const open = async (path: string) => { try { window.open(await attachmentUrl(path), '_blank', 'noopener') } catch (e) { toast('error', (e as Error).message) } }
  return (
    <Card title="Dokumen pendukung" subtitle="Hanya dapat dibuka pengguna yang berwenang.">
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : <AttachmentColumns files={pending} onChange={setPending} saved={data ?? []} canPick={canUpload} disabled={busy} onOpen={(p) => void open(p)} />}
      {pending.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-[12px] font-semibold text-ink-600">{`${pending.length} lampiran siap diunggah — periksa dengan Preview sebelum mengunggah.`}</p>
        <Button size="sm" v="secondary" disabled={busy} onClick={() => setPending([])}>Batal</Button><Button size="sm" icon={FileUp} busy={busy} onClick={() => void upload()}>{busy ? `Mengunggah ${sent}/${pending.length}` : `Unggah ${pending.length} lampiran`}</Button>
      </div>}
    </Card>
  )
}

export function AuditTrail({ docType, docId, title = 'Riwayat & audit trail' }: { docType: string; docId: string; title?: string }) {
  const { role } = useAuth()
  const { data, error, loading, reload } = useAsync(() => must<AuditRow[]>(sb().from('audit_log').select('*').eq('doc_type', docType).eq('doc_id', docId).order('id', { ascending: false })), [docType, docId])
  return (
    <Card title={<span className="inline-flex items-center gap-2"><History size={15} />{title}</span>}>
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={3} /> : !data?.length ? <p className="text-[13px] text-ink-500">Belum ada riwayat.</p> : (
        <ol className="relative space-y-4 border-l-2 border-ink-100 pl-5">
          {data.map((row) => auditFor(role, row)).map((a, i) => (
            <motion.li key={a.id} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }} className="relative">
              <span className="absolute -left-[27px] top-1 size-3 rounded-full border-2 border-white bg-brand-500 ring-2 ring-brand-100" />
              <p className="text-[13px] font-semibold text-ink-900">{a.action}{a.from_status || a.to_status ? <span className="ml-2 font-normal text-ink-500">{a.from_status ?? '–'} → {a.to_status ?? '–'}</span> : null}</p>
              <p className="text-[12px] text-ink-500">{fmtDateTime(a.at)} · {a.user_name || '-'}{a.user_role && ` (${ROLE_LABEL[a.user_role]})`}{a.related && ` · ${a.related}`}</p>
              {typeof a.details.note === 'string' && a.details.note && <p className="mt-0.5 text-[12px] text-ink-700">“{a.details.note}”</p>}
            </motion.li>
          ))}
        </ol>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------ picker master data (pencarian server)
/** onRequestNew: PN yang belum ada di Master dapat langsung diajukan ke Engineering dari kotak pencarian (seperti tambah customer baru). */
export function PnPicker({ value, label, onChange, invalid, id, onlyActive = true, onRequestNew, onFree }: { value: string | null; label?: string; onChange: (p: PartNumber | null) => void; invalid?: boolean; id?: string; onlyActive?: boolean; onRequestNew?: (pn: string) => void; /** RQ (0151): PN boleh diketik bebas tanpa pengajuan ke Engineering */ onFree?: (pn: string) => void }) {
  const cache = useRef(new Map<string, PartNumber>())
  const search = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('part_numbers').select('*').order('pn').limit(30)
    if (onlyActive) r = r.eq('active', true)
    const s = searchTerm(q); if (s) r = r.or(`pn.ilike.*${s}*,description.ilike.*${s}*,alt_pn.ilike.*${s}*`)
    const rows = await must<PartNumber[]>(r)
    rows.forEach((p) => cache.current.set(p.id, p))
    return rows.map((p) => ({ value: p.id, label: p.pn, sub: `${p.description} · ${p.uom} · ${p.category}` }))
  }, [onlyActive])
  return <AsyncCombobox id={id} value={value} label={label} invalid={invalid} search={search} onChange={(o) => onChange(o ? cache.current.get(o.value) ?? null : null)}
    placeholder="Cari PN / description…" onFree={onFree} emptyHint={onFree ? 'Tidak ada di Master; PN tetap dipakai sesuai ketikan.' : onRequestNew ? 'PN tidak ditemukan. Ketik PN lengkap untuk mengajukannya ke Engineering.' : 'PN tidak ditemukan. PN baru didaftarkan Engineering melalui Master Part Number.'}
    onCreate={onRequestNew} createLabel={(q) => `Ajukan PN baru "${q}" ke Engineering`} />
}
export function CustomerPicker({ value, label, onChange, invalid, id, allowCreate = false }: { value: string | null; label?: string; onChange: (c: Customer | null) => void; invalid?: boolean; id?: string; allowCreate?: boolean }) {
  const cache = useRef(new Map<string, Customer>())
  const [draft, setDraft] = useState<null | { name: string; code: string; address: string; contact: string; country: string; phone: string; email: string }>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const search = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('customers').select('*').eq('active', true).order('name').limit(30)   // customer Deactive tidak ditampilkan
    const s = searchTerm(q); if (s) r = r.or(`name.ilike.*${s}*,code.ilike.*${s}*,contact.ilike.*${s}*`)
    const rows = await must<Customer[]>(r)
    rows.forEach((c) => cache.current.set(c.id, c))
    return rows.map((c) => ({ value: c.id, label: c.name, sub: [c.contact && `PIC ${c.contact}`, c.country, c.code].filter(Boolean).join(' · ') || undefined }))
  }, [])
  const save = async () => {
    if (!draft) return
    if (!draft.name.trim()) return setErr('Nama customer wajib diisi.')
    setBusy(true); setErr(null)
    try {
      const cid = await rpc<string>('customer_quick_create', { p: draft })
      const c = await must<Customer>(sb().from('customers').select('*').eq('id', cid).single())
      cache.current.set(c.id, c); onChange(c); setDraft(null)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const set = (k: string, v: string) => setDraft((d) => (d ? { ...d, [k]: v } : d))
  return <>
    <AsyncCombobox id={id} value={value} label={label} invalid={invalid} search={search} onChange={(o) => onChange(o ? cache.current.get(o.value) ?? null : null)}
      placeholder="Cari customer…" emptyHint={allowCreate ? 'Ketik nama customer untuk menambahkannya.' : 'Customer tidak ditemukan. Master Customer dikelola Maintenance Manager.'}
      onCreate={allowCreate ? (q) => { setErr(null); setDraft({ name: q, code: '', address: '', contact: '', country: 'Indonesia', phone: '', email: '' }) } : undefined}
      createLabel={(q) => `Tambah customer baru "${q}"`} />
    <Modal open={!!draft} onClose={() => setDraft(null)} title="Customer baru" size="lg"
      footer={<><Button v="secondary" onClick={() => setDraft(null)}>Batal</Button><Button busy={busy} onClick={() => void save()}>Simpan ke Master Customer</Button></>}>
      {draft && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nama perusahaan" required className="sm:col-span-2">{(f) => <input id={f} className="input" value={draft.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <Field label="Nama PIC">{(f) => <input id={f} className="input" value={draft.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
        <Field label="Kode">{(f) => <input id={f} className="input uppercase" value={draft.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Alamat" hint="Satu baris alamat per baris (tercetak pada quotation dan Delivery Order)." className="sm:col-span-2">{(f) => <textarea id={f} className="input min-h-20" value={draft.address} onChange={(e) => set('address', e.target.value)} />}</Field>
        <Field label="Negara">{(f) => <input id={f} className="input" value={draft.country} onChange={(e) => set('country', e.target.value)} />}</Field>
        <Field label="Telepon">{(f) => <input id={f} className="input" value={draft.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email">{(f) => <input id={f} type="email" className="input" value={draft.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <p className="text-xs text-ink-500 sm:col-span-2">Customer otomatis tersimpan di Master Customer dan tercatat di audit trail. Bila nama yang sama sudah ada, data yang sudah ada yang dipakai.</p>
        {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
      </div>}
    </Modal>
  </>
}
/** Pilih vendor dari Master Vendor; vendor Deactive tidak ditampilkan. allowCreate = vendor baru langsung tersimpan ke Master Vendor. */
export function VendorPicker({ value, label, onChange, invalid, id, allowCreate = false }: { value: string | null; label?: string; onChange: (c: Vendor | null) => void; invalid?: boolean; id?: string; allowCreate?: boolean }) {
  const cache = useRef(new Map<string, Vendor>())
  const [draft, setDraft] = useState<null | { name: string; code: string; address: string; contact: string; country: string; phone: string; email: string }>(null)
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null)
  const search = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('vendors').select('*').eq('active', true).order('name').limit(30)   // vendor Deactive tidak ditampilkan
    const s = searchTerm(q); if (s) r = r.or(`name.ilike.*${s}*,code.ilike.*${s}*,contact.ilike.*${s}*`)
    const rows = await must<Vendor[]>(r)
    rows.forEach((c) => cache.current.set(c.id, c))
    return rows.map((c) => ({ value: c.id, label: c.name, sub: [c.contact && `PIC ${c.contact}`, c.country, c.code].filter(Boolean).join(' · ') || undefined }))
  }, [])
  const save = async () => {
    if (!draft) return
    if (!draft.name.trim()) return setErr('Nama vendor wajib diisi.')
    setBusy(true); setErr(null)
    try {
      const cid = await rpc<string>('vendor_quick_create', { p: draft })
      const c = await must<Vendor>(sb().from('vendors').select('*').eq('id', cid).single())
      cache.current.set(c.id, c); onChange(c); setDraft(null)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const set = (k: string, v: string) => setDraft((d) => (d ? { ...d, [k]: v } : d))
  return <>
    <AsyncCombobox id={id} value={value} label={label} invalid={invalid} search={search} onChange={(o) => onChange(o ? cache.current.get(o.value) ?? null : null)}
      placeholder="Cari vendor…" emptyHint={allowCreate ? 'Ketik nama vendor untuk menambahkannya.' : 'Vendor tidak ditemukan. Master Vendor dikelola Maintenance Manager.'}
      onCreate={allowCreate ? (q) => { setErr(null); setDraft({ name: q, code: '', address: '', contact: '', country: 'Indonesia', phone: '', email: '' }) } : undefined}
      createLabel={(q) => `Tambah vendor baru "${q}"`} />
    <Modal open={!!draft} onClose={() => setDraft(null)} title="Vendor baru" size="lg"
      footer={<><Button v="secondary" onClick={() => setDraft(null)}>Batal</Button><Button busy={busy} onClick={() => void save()}>Simpan ke Master Vendor</Button></>}>
      {draft && <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nama perusahaan" required className="sm:col-span-2">{(f) => <input id={f} className="input" value={draft.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <Field label="Nama PIC">{(f) => <input id={f} className="input" value={draft.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
        <Field label="Kode">{(f) => <input id={f} className="input uppercase" value={draft.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Alamat" hint="Satu baris alamat per baris (tercetak pada PO/RO)." className="sm:col-span-2">{(f) => <textarea id={f} className="input min-h-20" value={draft.address} onChange={(e) => set('address', e.target.value)} />}</Field>
        <Field label="Negara">{(f) => <input id={f} className="input" value={draft.country} onChange={(e) => set('country', e.target.value)} />}</Field>
        <Field label="Telepon">{(f) => <input id={f} className="input" value={draft.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email">{(f) => <input id={f} type="email" className="input" value={draft.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <p className="text-xs text-ink-500 sm:col-span-2">Vendor otomatis tersimpan di Master Vendor dan tercatat di audit trail. Bila nama yang sama sudah ada, data yang sudah ada yang dipakai.</p>
        {err && <div className="sm:col-span-2"><Alert kind="error">{err}</Alert></div>}
      </div>}
    </Modal>
  </>
}
export function JoPicker({ value, label, onChange, id, openOnly = true }: { value: string | null; label?: string; onChange: (j: JobOrder | null) => void; id?: string; openOnly?: boolean }) {
  const cache = useRef(new Map<string, JobOrder>())
  const search = useCallback(async (q: string): Promise<Option[]> => {
    let r = sb().from('job_orders').select('*').order('created_at', { ascending: false }).limit(30)
    if (openOnly) r = r.eq('status', 'Open')
    const s = searchTerm(q); if (s) r = r.or(`jo_no.ilike.*${s}*,customer_name.ilike.*${s}*,pn.ilike.*${s}*`)
    const rows = await must<JobOrder[]>(r)
    rows.forEach((j) => cache.current.set(j.id, j))
    return rows.map((j) => ({ value: j.id, label: j.jo_no, sub: `${j.customer_name} · ${j.part_description} ${j.sn ? '· SN ' + j.sn : ''}` }))
  }, [openOnly])
  return <AsyncCombobox id={id} value={value} label={label} search={search} onChange={(o) => onChange(o ? cache.current.get(o.value) ?? null : null)} placeholder="Cari nomor JO…" />
}

export const DocNo = ({ children }: { children: string }) => <span className="font-mono text-[12.5px] font-medium text-ink-900">{children}</span>
/** Barang RO hanya pencatatan: tidak pernah masuk atau mengurangi stok (0119). */
export const TempStockTag = () => <Badge tone="amber" className="ml-1">Temporary Stock</Badge>
export const Pending = ({ children }: { children: string }) => <Badge tone="gold">Menunggu konfirmasi: {children}</Badge>
