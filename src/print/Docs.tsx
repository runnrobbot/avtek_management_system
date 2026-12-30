import type { CSSProperties, ReactNode } from 'react'
import { fdate } from '@/forms/fmt'
import { GridForm, marginsOf, pageZoom, paginateGrow, logoUrl, type Bound, type Spec } from '@/forms/GridForm'
import { PL_CATEGORIES, type MTPrint, type PLPrint } from '@/forms/dto'

export interface DocPage { node: ReactNode; margins: { l: number; r: number; t: number; b: number }; zoom: number; key: string; codeUp?: number
  /** Kode form sejajar garis kiri kotak form (bukan pinggir area cetak). */ codeAtBox?: boolean }
export interface DocBuild { title: string; code: string; fileName: string; pages: DocPage[]; note?: string; draft?: boolean; /** Tanda air pengganti DRAFT (mis. CONTOH di Preview Form). */ mark?: string }

const F = 'Arial, "Liberation Sans", Helvetica, sans-serif'
const bd = '1px solid #000'
const Box = ({ children, style, rowSpan }: { children?: ReactNode; style?: CSSProperties; rowSpan?: number }) => <td rowSpan={rowSpan} style={{ border: bd, padding: '3px 5px', fontSize: 11, ...style }}>{children}</td>

/** Halaman dari form berbasis grid workbook (RN, DO, JO, PO, RO, RQ, SQ). */
export function gridPages(spec: Spec, bound: Bound, pages: number): DocPage[] {
  const key = spec.key; const grow = spec.items?.mode === 'grow'
  const m = marginsOf(key)
  const z = pageZoom(key, !grow)
  const margins = { l: m.left, r: m.right, t: m.top, b: m.bottom }
  const codeUp = (spec.codeUp ?? 0) * z
  if (grow) return paginateGrow(spec, bound, z).map((part) => ({ key, zoom: z, margins, codeUp, node: <GridForm spec={spec} bound={bound} part={part} /> }))
  const cap = spec.items ? spec.items.last - spec.items.first + 1 : 0
  return Array.from({ length: pages }, (_, p) => ({ key, zoom: z, margins, codeUp, node: <GridForm spec={spec} bound={bound} itemsChunk={spec.items?.mode === 'pages' ? bound.items.slice(p * cap, (p + 1) * cap) : undefined} /> }))
}
export const plainPage = (key: string, node: ReactNode): DocPage => ({ key, node, zoom: 1, margins: { l: 0.45, r: 0.45, t: 0.5, b: 0.5 } })

/* ---------- MT · AT-011R2 (mengikuti form fisik) — 12 baris item per halaman; kolom bernomor 9–17 ---------- */
export const MT_ROWS = 12
/** Label header MT dengan lebar tetap agar titik dua sejajar. */
/** Area tanda tangan digital (kosong bila pemegang akun belum mengatur tanda tangan di Profil). */
const Sig = ({ src, h }: { src?: string | null; h: number }) => <div style={{ height: h, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>{src ? <img src={src} alt="" style={{ maxHeight: h - 2, maxWidth: '90%' }} /> : null}</div>
const lbl = (t: string, w = 98) => <><span style={{ display: 'inline-block', width: w }}>{t}</span>:&nbsp;&nbsp;</>
/** Qty beserta UOM; kosong bila qty belum ada (sebelum stock check). */
const withUom = (n: number | null, uom: string) => (n == null ? '' : `${n} ${uom}`.trim())
export function MTDoc({ d, page, pages }: { d: MTPrint; page: number; pages: number }) {
  const items = d.items.slice(page * MT_ROWS, (page + 1) * MT_ROWS)
  const rows = [...items, ...Array.from({ length: Math.max(0, (pages === 1 ? 3 : MT_ROWS) - items.length) }, () => null)]
  // nomor kolom di atas teks, seperti form fisik: "9" lalu "No."
  const th = (n: number, t: string, w?: string) => <th style={{ border: bd, padding: '3px 2px', fontSize: 10, fontWeight: 400, width: w, lineHeight: 1.15, verticalAlign: 'middle' }}><div>{n}.</div><div>{t}</div></th>
  const last = page === pages - 1
  return (
    <div style={{ width: 700, fontFamily: F, color: '#000' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
        <tr><td style={{ border: bd, width: 110, padding: 4, textAlign: 'center' }} rowSpan={5}><img src={logoUrl} alt="AVTEK" style={{ width: 96, height: 'auto' }} /></td><td colSpan={2} style={{ border: bd, textAlign: 'center', fontWeight: 700, fontSize: 18, padding: 6 }}>MATERIAL TICKET</td></tr>
        <tr><Box style={{ width: 295 }}>{lbl('1. Date')}<b>{fdate(d.date, 'dd mmmm yyyy')}</b></Box><Box>{lbl('5. Customer', 92)}<b>{d.customer}</b></Box></tr>
        <tr><Box>{lbl('2. MT No.')}<b>{d.no}</b></Box><Box>{lbl('6. Description', 92)}<b>{d.description}</b></Box></tr>
        <tr><Box>{lbl('3. Requirement')}<b>{d.requirement}</b></Box><Box>{lbl('7. P/N. / SN.', 92)}<b>{d.pn}</b>{(d.pn || d.sn) ? <> &nbsp;/&nbsp; <b>{d.sn}</b></> : null}</Box></tr>
        {/* 4. JO / WO: nomor JO dan WO customer dalam satu baris, dipisah garis miring (Firman, 22 Des) */}
        <tr><Box style={{ wordBreak: 'break-word' }}>{lbl('4. JO / WO')}<b>{d.jo}</b>{d.wo ? <> &nbsp;/&nbsp; <b>{d.wo}</b></> : null}</Box><Box>{lbl('8. ECD', 92)}<b>{fdate(d.ecd, 'dd mmmm yyyy')}</b></Box></tr>
      </tbody></table>
      <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: 0 }}>
        <thead><tr>{th(9, 'No.', '5%')}{th(10, 'Description', '19%')}{th(11, 'P/N', '15%')}{th(12, 'Alt. Part Number', '15%')}{th(13, 'S/N', '7%')}{th(14, 'Qty Request', '8%')}{th(15, 'Qty Issued', '8%')}{th(16, 'Qty Balance', '8%')}{th(17, 'Remarks', '15%')}</tr></thead>
        <tbody>{rows.map((i, k) => <tr key={k} style={{ height: 24 }}><Box style={{ textAlign: 'center' }}>{i ? page * MT_ROWS + k + 1 : ''}</Box><Box>{i?.desc}</Box><Box style={{ wordBreak: 'break-all' }}>{i?.pn}</Box><Box style={{ wordBreak: 'break-all' }}>{i?.alt}</Box><Box style={{ wordBreak: 'break-all' }}>{i?.sn}</Box><Box style={{ textAlign: 'center' }}>{i && withUom(i.qty, i.uom)}</Box><Box style={{ textAlign: 'center' }}>{i && withUom(i.issued, i.uom)}</Box><Box style={{ textAlign: 'center' }}>{i && withUom(i.bal, i.uom)}</Box><Box>{i?.remarks}</Box></tr>)}</tbody>
      </table>
      {last && <table style={{ width: '100%', borderCollapse: 'collapse' }}><tbody><tr style={{ height: 96 }}>
        <td style={{ border: bd, borderTop: 0, width: '33%', padding: 6, fontSize: 11, textAlign: 'center', verticalAlign: 'top' }}>Requested by,<Sig src={d.requestedSig} h={52} /><div style={{ textAlign: 'center' }}>({d.requestedBy || '……………………'})</div></td>
        <td style={{ border: bd, borderTop: 0, borderLeft: 0, width: '34%', padding: 6, fontSize: 11, textAlign: 'center', verticalAlign: 'top' }}>Provided by,<Sig src={d.storeSig} h={36} /><div style={{ height: 16, fontWeight: 700 }}>{d.storeKeeper}</div><div>(Stock Keeper)</div></td>
        <td style={{ border: bd, borderTop: 0, borderLeft: 0, padding: 6, fontSize: 11, textAlign: 'center', verticalAlign: 'top' }}>Approved by,<Sig src={d.approvedSig} h={52} /><div style={{ textAlign: 'center' }}>({d.approvedBy || '……………………'})</div></td>
      </tr></tbody></table>}
      {pages > 1 && <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: 10, paddingTop: 4 }}>Page {page + 1}/{pages}</div>}
    </div>
  )
}

/* ---------- Pick List · AT-074 — 12 baris per halaman ---------- */
export const PL_ROWS = 12
export function PLDoc({ d, page, pages }: { d: PLPrint; page: number; pages: number }) {
  const items = d.items.slice(page * PL_ROWS, (page + 1) * PL_ROWS)
  const rows = [...items, ...Array.from({ length: Math.max(0, (pages === 1 ? 6 : PL_ROWS) - items.length) }, () => null)]
  const fld = (l: string, v: string) => <div style={{ display: 'flex', gap: 6, padding: '3px 0', fontSize: 12 }}><span style={{ width: 70 }}>{l}</span><span>:</span><b>{v}</b></div>
  return (
    <div style={{ width: 640, fontFamily: F, color: '#000', border: bd, padding: '18px 26px 22px' }}>
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 16, margin: '4px 0 6px' }}>PICK LIST</div>
      {/* (15) PICK LIST NO. — nomor otomatis sistem, mis. PL.0001/12/26 (material return memakai form yang sama, nomor PL.R.0001/12/26) */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, fontSize: 12, marginBottom: 10 }}><span>PICK LIST NO.</span><span>:</span><b style={{ fontFamily: 'Consolas, monospace' }}>{d.no}</b></div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 30 }}>{fld('NAME', d.name)}{fld('J.O', d.jo)}{fld('DATE', fdate(d.date, 'dd mmmm yyyy'))}{fld('W.O', d.wo)}{fld('TAKE AT', d.takeAt)}{fld('RETURN AT', d.returnAt)}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', margin: '16px 0 12px', fontSize: 11 }}>{PL_CATEGORIES.map((c) => <div key={c} style={{ textAlign: 'center' }}><div style={{ fontSize: 14, height: 18 }}>{d.cats.includes(c) ? '☑' : '☐'}</div>{c}</div>)}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
        <thead><tr>{['NO.', 'DESCRIPTION', 'PART NO./TYPE', 'QUANTITY', 'REMAKS'].map((h, i) => <th key={h} style={{ border: bd, padding: '3px 4px', fontWeight: 400, width: ['8%', '34%', '24%', '14%', '20%'][i] }}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((i, k) => <tr key={k} style={{ height: 22 }}><Box style={{ textAlign: 'center' }}>{i ? page * PL_ROWS + k + 1 : ''}</Box><Box>{i?.desc}</Box><Box>{i?.pn}</Box><Box style={{ textAlign: 'center' }}>{i?.qty}</Box><Box>{i?.remarks}</Box></tr>)}</tbody>
      </table>
      {page === pages - 1 && <div style={{ display: 'flex', justifyContent: 'space-around', marginTop: 26, fontSize: 11, textAlign: 'center' }}>
        <div style={{ width: 200 }}>RECEIVED BY<div style={{ height: 44 }} /><div style={{ borderBottom: '1px solid #000' }} /><div style={{ fontSize: 10, marginTop: 2 }}>{d.receivedBy}</div></div>
        <div style={{ width: 200 }}>PERSON ON DUTY<div style={{ height: 44 }} /><div style={{ borderBottom: '1px solid #000' }} /><div style={{ fontSize: 10, marginTop: 2 }}>{d.onDuty}</div></div>
      </div>}
      {pages > 1 && <div style={{ fontSize: 10, marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>Page {page + 1}/{pages}</div>}
    </div>
  )
}

/* ---------- kertas A4 ---------- */
export function Paper({ page, preview, idx, total, mark, code }: { page: DocPage; preview?: boolean; idx: number; total: number; mark?: string; code?: string }) {
  const m = page.margins
  return (
    <section className="paper" data-form={page.key} style={{ width: '210mm', height: '297mm', padding: `${m.t * 96}px ${m.r * 96}px ${m.b * 96}px ${m.l * 96}px`, boxSizing: 'border-box', background: '#fff', overflow: 'hidden', textTransform: 'uppercase', boxShadow: preview ? '0 1px 6px rgba(0,0,0,.25)' : undefined, position: 'relative' }}>
      {/* isi form di tengah area cetak (lebar sisa dibagi rata kiri-kanan) */}
      <div style={{ zoom: page.zoom, width: 'fit-content', margin: '0 auto' }}>{page.node}
        {code && page.codeAtBox && <div style={{ fontFamily: F, fontSize: `${8 / page.zoom}pt`, color: '#000', marginTop: 4 - (page.codeUp ?? 0) / page.zoom, textAlign: 'left' }}>Form {code}</div>}</div>
      {/* kode form AT di luar kotak form, kiri bawah, seragam untuk semua form */}
      {code && !page.codeAtBox && <div style={{ fontFamily: F, fontSize: '8pt', color: '#000', marginTop: 4 - (page.codeUp ?? 0), textAlign: 'left' }}>Form {code}</div>}
      {mark && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', fontSize: 120, fontWeight: 800, color: 'rgba(200,48,44,0.08)', transform: 'rotate(-30deg)', fontFamily: F }}>{mark}</div>}
      {preview && total > 1 && <div style={{ position: 'absolute', right: 8, bottom: 4, fontSize: 10, color: '#94a3b8' }}>Halaman {idx + 1}/{total}</div>}
    </section>
  )
}
export function Pages({ doc, preview }: { doc: DocBuild; preview?: boolean }) {
  return <>{doc.pages.map((p, i) => <div key={i} style={{ marginBottom: preview ? 16 : 0 }}><Paper page={p} preview={preview} idx={i} total={doc.pages.length} mark={doc.mark ?? (doc.draft ? 'DRAFT' : undefined)} code={/^AT-/.test(doc.code) ? doc.code : undefined} /></div>)}</>
}
