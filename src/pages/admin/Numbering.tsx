import { useState } from 'react'
import { Hash, ListOrdered } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtDateTime } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Skeleton } from '@/components/ui/primitives'
import { Switch } from '@/components/ui/Switch'
import { useToast } from '@/components/ui/overlay'
import { NumberInput } from '@/components/ui/NumberInput'

const DOCS = [
  ['MT', 'Material Ticket (AT-011R2)', 'Repair MT.0001/MM/YY/<SERI> · Support MT.SUP.0001/MM/YY/<SERI> · Inspection …/HGR · Sales …/SQ · RO …/RO'], ['PO', 'Purchase Order (AT-069)', 'PO.0001/MM/YY'], ['RO', 'Repair Order (AT-107)', 'RO.0001/MM/YY'],
  ['RN-SS', 'Receiving Notice dari PO (AT-008-R2)', 'RN.0001/MM/YY/SS'], ['RN-RO', 'Receiving Notice dari RO (AT-008-R2)', 'RN.0001/MM/YY/RO'], ['RN-US', 'Receiving Notice US (AT-008-R2)', 'RN.0001/MM/YY/US'], ['PDR', 'Production Defect Report (AT-059R1)', 'PDR.0001/MM/YY'],
  ['JOW-CS', 'JO Workshop Civil Caplist (AT-009)', 'JO.0001/DD/MM/YY'], ['JOW-MC', 'JO Workshop Militer Caplist/No Cap (AT-009)', 'JO.M0001/DD/MM/YY'],
  ['JOW-CN', 'JO Workshop Civil No Cap (AT-009)', 'JO.N0001/DD/MM/YY'], ['JOW-INT', 'JO Workshop Internal (AT-009)', 'JO.I0001/DD/MM/YY'], ['JO-HR', 'Job Order Hangar (AT-009)', 'JO-HR.0001/<LOKASI>/<REG>/MM/YY'],
  ['PL', 'Pick List / Return (AT-074)', 'PL.0001/MM/YY · return PL.R.0001/MM/YY'], ['DO', 'Delivery Order (AT-031)', 'DO.0001/MM/YY'], ['RQ', 'Repair Quotation', 'RQ.0001/MM/YY'], ['SQ', 'Sales Quotation', 'SQ.0001/MM/YY'], ['SO', 'Saldo awal', 'SO.0001/MM/YY'],
] as const

/** Jenis dokumen yang boleh punya seri (sesuai check constraint number_series.doc_type). */
const SERIES_DOCS = [['mt', 'MT'], ['jo', 'JO'], ['rn', 'RN'], ['pdr', 'PDR'], ['po', 'PO'], ['ro', 'RO'], ['do', 'DO'], ['rq', 'RQ'], ['sq', 'SQ'], ['pl', 'PL']] as const
const ENFORCED = new Set(['mt'])

interface Series { id: string; doc_type: string; code: string; label: string; active: boolean }

export default function Numbering() {
  const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => must<{ key: string; last_no: number; updated_at: string }[]>(sb().from('doc_counters').select('*').order('key')), [])
  const series = useAsync(() => must<Series[]>(sb().from('number_series').select('id,doc_type,code,label,active').order('doc_type').order('code')), [])
  const [doc, setDoc] = useState('PO'); const [year, setYear] = useState(String(new Date().getFullYear())); const [n, setN] = useState(0)
  const [sDoc, setSDoc] = useState('mt'); const [sCode, setSCode] = useState(''); const [sLabel, setSLabel] = useState('')
  const codeOk = (sDoc === 'mt' ? /^[A-Z]{2,5}$/ : /^[A-Z0-9]{2,8}$/).test(sCode)

  const save = () => act.run(async () => {
    try { await rpc('admin_set_counter', { p_key: `${doc}:${year}`, p_last_no: n }); toast('success', `Nomor terakhir ${doc}:${year} = ${n}.`); reload() } catch (e) { toast('error', (e as Error).message) }
  })
  const addSeries = () => act.run(async () => {
    try {
      await must(sb().from('number_series').insert({ doc_type: sDoc, code: sCode, label: sLabel }))
      toast('success', `Seri ${sDoc.toUpperCase()} ${sCode} ditambahkan.`); setSCode(''); setSLabel(''); series.reload()
    } catch (e) { toast('error', (e as Error).message) }
  })
  const toggle = (s: Series, active: boolean) => act.run(async () => {
    try { await must(sb().from('number_series').update({ active }).eq('id', s.id)); series.reload() } catch (e) { toast('error', (e as Error).message) }
  })

  const rows = series.data?.filter((s) => s.doc_type === sDoc) ?? []
  return (
    <>
      <PageHeader title="Penomoran Dokumen" crumbs={[{ label: 'Administrasi' }, { label: 'Penomoran' }]} subtitle="Nomor diberikan otomatis oleh sistem saat dokumen dibuat (tanpa duplikasi) dan mulai dari 1 lagi setiap tahun." />
      <PageBody>
        <Alert kind="warn" title="Melanjutkan nomor dari pencatatan manual">Saat go-live, isi nomor terakhir yang sudah dipakai di Excel agar nomor sistem melanjutkannya. Nomor tidak dapat dimundurkan. Format: kode dokumen di depan, nomor urut 4 digit, lalu bulan/tahun (mis. PO.0001/12/26). Kode seri di akhir: MT.0001/12/26/PRP (MT Stock: MT.SUP.0001/12/26/PRP), RN.0001/12/26/SS.</Alert>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Tetapkan nomor terakhir">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Dokumen">{(id) => <select id={id} className="input" value={doc} onChange={(e) => setDoc(e.target.value)}>{DOCS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
              <Field label="Tahun">{(id) => <input id={id} className="input" inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} />}</Field>
              <Field label="Nomor terakhir">{(id) => <NumberInput id={id} value={n} onChange={(n) => setN(n)} />}</Field>
            </div>
            <p className="mt-2 text-xs text-ink-500">Format saat ini: <code>{DOCS.find((d) => d[0] === doc)?.[2]}</code>.</p>
            <div className="mt-3 flex justify-end"><Button busy={act.busy} disabled={year.length !== 4} onClick={() => void save()}>Simpan</Button></div>
          </Card>
          <Card title="Counter saat ini" pad={false}>
            {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={3} /> : !data?.length ? <EmptyState icon={Hash} title="Belum ada dokumen bernomor" /> : (
              <ul className="divide-y divide-ink-100">{data.map((c) => <li key={c.key} className="flex items-center gap-3 px-4 py-2.5 text-[13px]"><span className="font-mono font-semibold">{c.key}</span><span className="ml-auto tabular">{c.last_no}</span><span className="text-xs text-ink-400">{fmtDateTime(c.updated_at)}</span></li>)}</ul>
            )}
          </Card>
        </div>
        <Card title="Seri dokumen" subtitle="Pemohon wajib memilih seri sebelum nomor dibuat (mis. MT BRK, MT PRP). Seri yang dinonaktifkan tidak bisa dipilih lagi, nomor lama tetap.">
          <div className="grid gap-3 sm:grid-cols-[10rem_10rem_1fr_auto] sm:items-end">
            <Field label="Dokumen">{(id) => <select id={id} className="input" value={sDoc} onChange={(e) => setSDoc(e.target.value)}>{SERIES_DOCS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
            <Field label="Kode seri" hint={sDoc === 'mt' ? '2–5 huruf' : '2–8 huruf/angka'}>{(id) => <input id={id} className="input font-mono" maxLength={8} value={sCode} onChange={(e) => setSCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="BRK" />}</Field>
            <Field label="Keterangan">{(id) => <input id={id} className="input" value={sLabel} onChange={(e) => setSLabel(e.target.value)} placeholder="mis. Brake shop" />}</Field>
            <Button icon={ListOrdered} busy={act.busy} disabled={!codeOk} onClick={() => void addSeries()}>Tambah</Button>
          </div>
          {!ENFORCED.has(sDoc) && <p className="mt-2 text-xs text-ink-500">Seri {sDoc.toUpperCase()} disimpan dulu; pemilihan seri saat membuat dokumen ini diaktifkan setelah format nomornya ditetapkan.</p>}
          {sDoc === 'mt' && series.data && !rows.length && <p className="mt-2 text-xs text-amber-700">Daftar seri MT masih kosong: pemohon mengetik kode unit manual (2–5 huruf). Setelah seri pertama ditambahkan, pemohon wajib memilih dari daftar.</p>}
          {sDoc === 'mt' && rows.length > 0 && !rows.some((r) => r.active) && <p className="mt-2 text-xs text-red-700">Semua seri MT nonaktif: MT baru tidak dapat dibuat sampai ada seri yang diaktifkan.</p>}
          <div className="mt-3">
            {series.error ? <ErrorState error={series.error} retry={series.reload} /> : series.loading && !series.data ? <Skeleton rows={2} /> : !rows.length ? <EmptyState icon={ListOrdered} title={`Belum ada seri ${sDoc.toUpperCase()}`} /> : (
              <ul className="divide-y divide-ink-100 rounded-lg border border-ink-100">{rows.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                  <span className="font-mono font-semibold">{s.doc_type.toUpperCase()} {s.code}</span>
                  <span className="text-ink-500">{s.label}</span>
                  <span className="ml-auto">{s.active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</span>
                  <Switch checked={s.active} disabled={act.busy} label={`Aktifkan seri ${s.code}`} onChange={(v) => void toggle(s, v)} />
                </li>
              ))}</ul>
            )}
          </div>
        </Card>
      </PageBody>
    </>
  )
}
