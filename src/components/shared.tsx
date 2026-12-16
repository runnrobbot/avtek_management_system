import { useCallback, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ExternalLink, FileUp, History, Paperclip } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { attachmentUrl, listAttachments, must, rpc, uploadAttachment } from '@/services/db'
import { bytes, fmtDateTime } from '@/lib/format'
import { ROLE_LABEL } from '@/lib/roles'
import { searchTerm } from '@/lib/rules'
import type { AuditRow, Customer, DocType, JobOrder, PartNumber, Quotation, Vendor } from '@/lib/types'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Skeleton } from './ui/primitives'
import { AsyncCombobox, type Option } from './ui/Combobox'
import { Modal, useToast } from './ui/overlay'
import { PendingFiles } from './FilePreview'

export function AttachmentsPanel({ docType, docId, canUpload }: { docType: DocType; docId: string; canUpload: boolean }) {
  const { session } = useAuth()
  const toast = useToast()
  const { data, error, loading, reload } = useAsync(() => listAttachments(docType, docId), [docType, docId])
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  // file terpilih ditahan dulu: dapat di-preview / dikeluarkan, lalu diunggah dengan tombol "Unggah"
  const [pending, setPending] = useState<File[]>([])
  const pick = (files: FileList | null) => { if (files?.length) setPending((x) => [...x, ...Array.from(files)]); if (input.current) input.current.value = '' }
  const upload = async () => {
    if (!pending.length || !session) return
    setBusy(true); let n = 0
    try {
      for (const f of pending) { await uploadAttachment(docType, docId, f, session.user.id); n++ }
      toast('success', `${n} lampiran diunggah.`); setPending([])
    } catch (e) { toast('error', (e as Error).message); setPending((x) => x.slice(n)) } finally { setBusy(false); reload() }
  }
  const open = async (path: string) => { try { window.open(await attachmentUrl(path), '_blank', 'noopener') } catch (e) { toast('error', (e as Error).message) } }
  return (
    <Card title="Dokumen pendukung" subtitle="Hanya dapat dibuka pengguna yang berwenang. Maks. 10 MB per file." pad={false}
      actions={canUpload && <><input ref={input} type="file" multiple className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.csv" onChange={(e) => pick(e.target.files)} />
        <Button size="sm" v="secondary" icon={FileUp} disabled={busy} onClick={() => input.current?.click()}>Pilih file</Button></>}>
      {pending.length > 0 && <div className="space-y-2 border-b border-ink-100 p-4">
        <p className="text-[12px] font-semibold text-ink-600">{`${pending.length} file siap diunggah — periksa dengan Preview sebelum mengunggah.`}</p>
        <PendingFiles files={pending} maxBytes={10 * 1024 * 1024} onRemove={(i) => setPending((x) => x.filter((_, k) => k !== i))} />
        <div className="flex justify-end gap-2"><Button size="sm" v="secondary" disabled={busy} onClick={() => setPending([])}>Batal</Button><Button size="sm" icon={FileUp} busy={busy} onClick={() => void upload()}>{`Unggah ${pending.length} file`}</Button></div>
      </div>}
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={2} /> : !data?.length ? (pending.length ? null : <EmptyState icon={Paperclip} title="Belum ada lampiran" />) : (
        <ul className="divide-y divide-ink-100">
          {data.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
              <Paperclip size={15} className="shrink-0 text-ink-400" />
              <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium">{a.file_name}</p><p className="text-[11px] text-ink-500">{bytes(a.size_bytes)} · {fmtDateTime(a.uploaded_at)}</p></div>
              <Button size="sm" v="ghost" icon={ExternalLink} onClick={() => void open(a.storage_path)}>Buka</Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function AuditTrail({ docType, docId, title = 'Riwayat & audit trail' }: { docType: string; docId: string; title?: string }) {
  const { data, error, loading, reload } = useAsync(() => must<AuditRow[]>(sb().from('audit_log').select('*').eq('doc_type', docType).eq('doc_id', docId).order('id', { ascending: false })), [docType, docId])
  return (
    <Card title={<span className="inline-flex items-center gap-2"><History size={15} />{title}</span>}>
      {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={3} /> : !data?.length ? <p className="text-[13px] text-ink-500">Belum ada riwayat.</p> : (
        <ol className="relative space-y-4 border-l-2 border-ink-100 pl-5">
          {data.map((a, i) => (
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
export function PnPicker({ value, label, onChange, invalid, id, onlyActive = true, onRequestNew }: { value: string | null; label?: string; onChange: (p: PartNumber | null) => void; invalid?: boolean; id?: string; onlyActive?: boolean; onRequestNew?: (pn: string) => void }) {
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
    placeholder="Cari PN / description…" emptyHint={onRequestNew ? 'PN tidak ditemukan. Ketik PN lengkap untuk mengajukannya ke Engineering.' : 'PN tidak ditemukan. PN baru didaftarkan Engineering melalui Master Part Number.'}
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
/** `freeForMt`: sembunyikan SQ yang sudah dipakai MT aktif (satu SQ hanya untuk satu MT aktif). */
export function QuotationPicker({ type, value, label, onChange, id, approvedOnly = true, freeForMt = false }: { type: 'RQ' | 'SQ'; value: string | null; label?: string; onChange: (q: Quotation | null) => void; id?: string; approvedOnly?: boolean; freeForMt?: boolean }) {
  const cache = useRef(new Map<string, Quotation>())
  const search = useCallback(async (q: string): Promise<Option[]> => {
    let rows: Quotation[]
    if (freeForMt && type === 'SQ') {
      // disaring di database (0082): hanya SQ yang sama yang sudah dipakai MT aktif yang disembunyikan; cari nomor / subject / customer
      rows = await rpc<Quotation[]>('mt_sq_options', { p_search: q.trim() })
    } else {
      let r = sb().from('quotations').select('*').eq('type', type).order('created_at', { ascending: false }).limit(30)
      if (approvedOnly) r = r.eq('status', 'Approved')
      const s = searchTerm(q); if (s) r = r.or(`no.ilike.*${s}*,subject.ilike.*${s}*`)
      rows = await must<Quotation[]>(r)
    }
    rows.forEach((x) => cache.current.set(x.id, x))
    return rows.map((x) => ({ value: x.id, label: x.no, sub: [x.customer_snapshot.name, x.type === 'SQ' ? x.subject : '', x.status].filter(Boolean).join(' · ') }))
  }, [type, approvedOnly, freeForMt])
  return <AsyncCombobox id={id} value={value} label={label} search={search} onChange={(o) => onChange(o ? cache.current.get(o.value) ?? null : null)} placeholder={`Cari ${type} (Approved)…`}
    emptyHint={freeForMt && type === 'SQ' ? 'Tidak ada SQ Approved yang cocok dan belum dipakai MT lain.' : `Tidak ada ${type} berstatus Approved yang cocok.`} />
}

export const DocNo = ({ children }: { children: string }) => <span className="font-mono text-[12.5px] font-medium text-ink-900">{children}</span>
export const Pending = ({ children }: { children: string }) => <Badge tone="gold">Menunggu konfirmasi: {children}</Badge>
