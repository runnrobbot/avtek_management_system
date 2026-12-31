import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { rpc } from '@/services/db'
import { fmtDateTime } from '@/lib/format'
import { COMPANY_FIELDS, loadCompany } from '@/lib/company'
import type { Issuer } from '@/lib/types'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, ErrorState, Field, Spinner } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'

/** Data perusahaan pada RQ/SQ (0150): hanya Maintenance Manager. */
export default function Company() {
  const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(loadCompany, [], { live: false })
  const [v, setV] = useState<Issuer>({ name: '', address: '', phone: '', email: '' }); const [err, setErr] = useState('')
  useEffect(() => { if (data) setV({ name: data.name, address: data.address, phone: data.phone, email: data.email }) }, [data])
  if (loading && !data) return <Spinner />
  if (error || !data) return <PageBody><ErrorState error={error ?? new Error('Data perusahaan tidak ditemukan.')} retry={reload} /></PageBody>
  const changed = COMPANY_FIELDS.some((f) => v[f.key].trim() !== data[f.key])
  const save = () => act.run(async () => {
    setErr('')
    if (!v.name.trim()) return setErr('Company Name wajib diisi.')
    if (!v.address.trim()) return setErr('Company Address wajib diisi.')
    try { await rpc('company_profile_update', { p: v }); toast('success', 'Data perusahaan disimpan.'); reload() } catch (e) { setErr((e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Company Address" crumbs={[{ label: 'Administrasi' }, { label: 'Company Address' }]} subtitle="Data perusahaan yang tercetak di kiri atas Repair Quotation (RQ) dan Sales Quotation (SQ)." />
      <PageBody>
        <Card title="Data perusahaan" subtitle="Tampil di form RQ dan SQ tanpa dapat diubah di sana.">
          <div className="grid gap-4 sm:grid-cols-2">
            {COMPANY_FIELDS.map((f) => <Field key={f.key} label={f.label} required={f.wide} className={f.wide ? 'sm:col-span-2' : undefined}>{(id) => <input id={id} type={f.key === 'email' ? 'email' : 'text'} className="input" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}</Field>)}
          </div>
          <p className="mt-3 text-xs text-ink-500">Quotation berstatus Draft langsung mengikuti perubahan. Quotation yang sudah dikirim ke customer dan arsip revisi tetap memakai data lama.</p>
          {data.updated_by_name && <p className="mt-1 text-xs text-ink-500">{`Terakhir diubah ${fmtDateTime(data.updated_at)} oleh ${data.updated_by_name}.`}</p>}
          {err && <div className="mt-3"><Alert kind="error">{err}</Alert></div>}
          <div className="mt-4 flex justify-end"><Button icon={Save} busy={act.busy} disabled={!changed} onClick={() => void save()}>Simpan</Button></div>
        </Card>
      </PageBody>
    </>
  )
}
