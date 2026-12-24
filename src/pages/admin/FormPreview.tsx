import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import { Printer } from 'lucide-react'
import { cx } from '@/lib/format'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Button, Card, Tabs } from '@/components/ui/primitives'
import { Pages, type DocBuild } from '@/print/Docs'
import { printDoc } from '@/print/PrintPreview'
import { FORM_LIST, sampleDoc, type FormFill } from '@/print/sample'

const SHEET = 794   // lebar A4 (px)

/** Preview semua form cetak, berisi contoh atau kosong (Maintenance Manager). Tidak membaca atau menyimpan data. */
export default function FormPreview() {
  const [q, setQ] = useSearchParams()
  const form = FORM_LIST.find((f) => f.key === q.get('form')) ?? FORM_LIST[0]; const fill: FormFill = q.get('isi') === 'kosong' ? 'kosong' : 'contoh'
  const go = (key: string, isi: FormFill) => setQ({ form: key, isi }, { replace: true })
  const doc = useMemo(() => sampleDoc(form.key, fill), [form.key, fill])
  const [printing, setPrinting] = useState<DocBuild | null>(null)
  useEffect(() => { if (printing) printDoc(printing, () => setPrinting(null)) }, [printing])
  // lembar mengikuti lebar layar
  const [box, setBox] = useState<HTMLDivElement | null>(null); const [zoom, setZoom] = useState(1)
  useEffect(() => {
    if (!box) return
    const ro = new ResizeObserver(() => setZoom(Math.min(1, Math.floor(((box.clientWidth - 32) / SHEET) * 100) / 100))); ro.observe(box)
    return () => ro.disconnect()
  }, [box])
  return (
    <>
      <PageHeader title="Preview Form" crumbs={[{ label: 'Administrasi' }, { label: 'Preview Form' }]}
        subtitle="Tampilan cetak semua form, dengan isian contoh atau kosong. Tidak ada data yang disimpan."
        actions={<Button icon={Printer} onClick={() => setPrinting(doc)}>Cetak / Simpan PDF</Button>} />
      <PageBody>
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <select aria-label="Pilih form" className="input lg:hidden" value={form.key} onChange={(e) => go(e.target.value, fill)}>{FORM_LIST.map((f) => <option key={f.key} value={f.key}>{`${f.title} (${f.code.split(' ')[0]})`}</option>)}</select>
          <Card pad={false} className="hidden lg:block">
            <ul className="p-2">{FORM_LIST.map((f) => (
              <li key={f.key}><button type="button" aria-current={f.key === form.key} onClick={() => go(f.key, fill)}
                className={cx('flex w-full items-baseline justify-between gap-3 rounded-lg px-3 py-2 text-left text-[13px] transition-colors', f.key === form.key ? 'bg-ink-800 font-semibold text-white' : 'text-ink-700 hover:bg-ink-100')}>
                <span>{f.title}</span><span className="shrink-0 text-[11.5px] opacity-70">{f.code.split(' ')[0]}</span></button></li>))}</ul>
          </Card>
          <Card pad={false}>
            <div className="border-b border-ink-100 p-3"><Tabs value={fill} onChange={(v) => go(form.key, v)} tabs={[{ value: 'contoh', label: 'Isian contoh' }, { value: 'kosong', label: 'Kosong' }]} /></div>
            <div ref={setBox} translate="no" className="overflow-hidden rounded-b-xl bg-ink-200/70 p-4"><div className="mx-auto" style={{ width: '210mm', zoom }}><Pages doc={doc} preview /></div></div>
          </Card>
        </div>
      </PageBody>
      {printing && createPortal(<div className="print-root" translate="no"><Pages doc={printing} /></div>, document.body)}
    </>
  )
}
