import { useState } from 'react'
import { Hash } from 'lucide-react'
import { useAction, useAsync } from '@/hooks/useAsync'
import { sb } from '@/lib/supabase'
import { must, rpc } from '@/services/db'
import { fmtDateTime } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Alert, Button, Card, EmptyState, ErrorState, Field, Skeleton } from '@/components/ui/primitives'
import { useToast } from '@/components/ui/overlay'

const DOCS = [
  ['MT', 'Material Ticket', '0001/MM/YY/MT/<UNIT>'], ['PO', 'Purchase Order', 'PO.001.MM.YYYY'], ['RO', 'Repair Order', 'RO.001.MM.YYYY'],
  ['RN-SS', 'Receiving Notice (PO/RO)', '001/MM/YY/RN/SS'], ['RN-US', 'Receiving Notice (US)', '001/MM/YY/RN/US'], ['PL', 'Pick List / Return', 'PL-0001/MM/YY'],
  ['DO', 'Delivery Order', '001/MM/YY/DO'], ['RQ', 'Request Quotation', 'RQ.<n>/YYYY'], ['SQ', 'Sales Quotation', 'SQ.001/YYYY'], ['SO', 'Saldo awal', 'SO-001/MM/YY'],
] as const

export default function Numbering() {
  const toast = useToast(); const act = useAction()
  const { data, error, loading, reload } = useAsync(() => must<{ key: string; last_no: number; updated_at: string }[]>(sb().from('doc_counters').select('*').order('key')), [])
  const [doc, setDoc] = useState('PO'); const [year, setYear] = useState(String(new Date().getFullYear())); const [n, setN] = useState(0)
  const save = () => act.run(async () => {
    try { await rpc('admin_set_counter', { p_key: `${doc}:${year}`, p_last_no: n }); toast('success', `Nomor terakhir ${doc}:${year} = ${n}.`); reload() } catch (e) { toast('error', (e as Error).message) }
  })
  return (
    <>
      <PageHeader title="Penomoran Dokumen" crumbs={[{ label: 'Administrasi' }, { label: 'Penomoran' }]} subtitle="Nomor diberikan atomik oleh database saat dokumen dibuat (tanpa duplikasi). Format diturunkan dari contoh rekap/form; aturan reset per tahun pending confirmation." />
      <PageBody>
        <Alert kind="warn" title="Melanjutkan nomor dari pencatatan manual">Saat go-live, isi nomor terakhir yang sudah dipakai di Excel agar nomor sistem melanjutkannya. Nomor tidak dapat dimundurkan.</Alert>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Tetapkan nomor terakhir">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Dokumen">{(id) => <select id={id} className="input" value={doc} onChange={(e) => setDoc(e.target.value)}>{DOCS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
              <Field label="Tahun">{(id) => <input id={id} className="input" inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} />}</Field>
              <Field label="Nomor terakhir">{(id) => <input id={id} type="number" min={0} className="input" value={n} onChange={(e) => setN(Number(e.target.value))} />}</Field>
            </div>
            <p className="mt-2 text-xs text-ink-500">Format: <code>{DOCS.find((d) => d[0] === doc)?.[2]}</code>. Nomor JO diisi manual oleh PPIC (format pending confirmation).</p>
            <div className="mt-3 flex justify-end"><Button busy={act.busy} disabled={year.length !== 4} onClick={() => void save()}>Simpan</Button></div>
          </Card>
          <Card title="Counter saat ini" pad={false}>
            {error ? <ErrorState error={error} retry={reload} /> : loading && !data ? <Skeleton rows={3} /> : !data?.length ? <EmptyState icon={Hash} title="Belum ada dokumen bernomor" /> : (
              <ul className="divide-y divide-ink-100">{data.map((c) => <li key={c.key} className="flex items-center gap-3 px-4 py-2.5 text-[13px]"><span className="font-mono font-semibold">{c.key}</span><span className="ml-auto tabular">{c.last_no}</span><span className="text-xs text-ink-400">{fmtDateTime(c.updated_at)}</span></li>)}</ul>
            )}
          </Card>
        </div>
      </PageBody>
    </>
  )
}
