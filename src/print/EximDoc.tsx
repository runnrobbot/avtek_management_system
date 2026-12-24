import type { CSSProperties } from 'react'
import { logoUrl } from '@/forms/GridForm'
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '@/lib/format'
import { shipmentTotal, type EximDir } from '@/components/EximPanel'
import { EXIM_COLS, EXIM_DIRS, shipKeys, shipsOf, spanOf, type EximView } from '@/lib/eximTable'

/* PDF data Exim: A4 mendatar, satu tabel melebar seperti halaman preview. Bukan form AT, jadi tanpa kode form. */
export const EXIM_W = 1123, EXIM_H = 794, EXIM_PAD = 34   // px (96 dpi) A4 mendatar dan margin
const F = 'Arial, "Liberation Sans", Helvetica, sans-serif'
const SOFT = '#2f2f2f', LINE = '#a8a8a8', MUTED = '#666', LIGHT = '#ededed'
const HEAD: Record<EximDir, CSSProperties> = { export: { background: SOFT, color: '#fff' }, import: { background: LIGHT, color: '#111' } }
const cell: CSSProperties = { border: `1px solid ${LINE}`, padding: '4px 4px', verticalAlign: 'middle', textAlign: 'center' }
const num = (v: string) => v.replace(/^IDR\s*/, '')
const dirName = (v: EximView) => (v.s.direction === 'import' ? 'Import' : 'Export')

export function EximHead({ v }: { v: EximView }) {
  const { s, items } = v; const docs = [...new Set(items.map((r) => r.doc_no))]
  const facts: [string, string][] = [['No. AWB', s.awb || '-'], ['Shipper', s.shipper || '-'], [s.direction === 'import' ? 'Ship Date' : 'Date Shipment', fmtDate(s.ship_date || null)], ['Jumlah item', `${items.length} item dari ${docs.length} PO/RO`]]
  return (
    <div data-part="head" style={{ paddingBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, borderBottom: `2px solid ${SOFT}`, paddingBottom: 10 }}>
        <img src={logoUrl} alt="AVTEK" style={{ height: 58, width: 'auto' }} />
        <div style={{ fontSize: 10.5, lineHeight: 1.45, color: MUTED }}><b style={{ fontSize: 12.5, color: '#111' }}>PT. AVTEK TRANSUTAMA</b><br />Jl. Kemukus No. 32 Blok A-18 Jakarta 11110</div>
        <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 0.4, color: '#111' }}>DATA EXIM</div>
          <div style={{ display: 'inline-block', marginTop: 3, padding: '2px 12px', fontSize: 11, fontWeight: 700, letterSpacing: 1, border: `1px solid ${SOFT}`, ...HEAD[s.direction] }}>{s.direction.toUpperCase()}</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr 1fr 1.2fr', gap: 16, paddingTop: 10 }}>
        {facts.map(([k, x]) => <div key={k}><div style={{ fontSize: 9, color: MUTED, textTransform: 'uppercase', letterSpacing: 0.4 }}>{k}</div><div style={{ fontSize: 12, fontWeight: 700, color: '#111', overflowWrap: 'anywhere' }}>{x}</div></div>)}
      </div>
    </div>
  )
}

/** Tabel untuk item ke-from s.d. sebelum to; sel gabungan dihitung ulang per halaman supaya tiap halaman terbaca sendiri. */
export function EximTable({ v, from = 0, to = v.items.length, zoom = 1 }: { v: EximView; from?: number; to?: number; zoom?: number }) {
  const items = v.items.slice(from, to); const imp = v.s.direction === 'import'
  const docKeys = items.map((r) => r.doc_id); const keys = { export: shipKeys(v, 'export', items), import: shipKeys(v, 'import', items) }
  const th: CSSProperties = { ...cell, fontWeight: 700, lineHeight: 1.2 }; const dark = { borderColor: '#777' }
  return (
    <table data-part="table" style={{ width: '100%', zoom, borderCollapse: 'collapse', fontSize: 9, lineHeight: 1.3, color: '#111' }}>
      <thead>
        <tr>{['PO/RO', 'Item', 'Qty dikirim'].map((h) => <th key={h} rowSpan={2} style={{ ...th, background: '#fff' }}>{h}</th>)}
          {EXIM_DIRS.map((d) => <th key={d} colSpan={EXIM_COLS[d].length} style={{ ...th, ...HEAD[d], fontSize: 10.5, letterSpacing: 1.5, padding: '5px 4px' }}>{d.toUpperCase()}</th>)}</tr>
        <tr>{EXIM_DIRS.flatMap((d) => EXIM_COLS[d].map((c) => <th key={d + c.h} style={{ ...th, ...HEAD[d], ...(d === 'export' ? dark : {}) }}>{c.h}</th>))}</tr>
      </thead>
      <tbody>{items.map((r, i) => {
        const left = Number(imp ? r.imp_left : r.exp_left); const n = spanOf(docKeys, i)
        return (
          <tr key={r.id}>
            {n > 0 && <td rowSpan={n} style={{ ...cell, textAlign: 'left' }}><b style={{ whiteSpace: 'nowrap' }}>{r.doc_no}</b><div style={{ color: MUTED }}>{r.vendor_name}</div></td>}
            <td style={{ ...cell, textAlign: 'left', minWidth: 96 }}><b style={{ overflowWrap: 'anywhere' }}>{r.pn}</b>{r.sn && <> · <span style={{ whiteSpace: 'nowrap' }}>{`S/N ${r.sn}`}</span></>}<div style={{ color: MUTED }}>{`Line ${r.line_no} · ${r.description}`}</div></td>
            <td style={{ ...cell, whiteSpace: 'nowrap' }}><b>{`${fmtQty(r.ship_qty)} ${r.uom}`}</b><div style={{ color: MUTED }}>{`dari ${fmtQty(r.qty)}`}</div>{left > 0 && <div style={{ fontWeight: 700 }}>{`Sisa ${fmtQty(left)}`}</div>}</td>
            {EXIM_DIRS.flatMap((d) => {
              const k = spanOf(keys[d], i); if (!k) return []
              const list = shipsOf(v, r, d)
              return EXIM_COLS[d].map((c) => <td key={d + c.h} rowSpan={k} style={{ ...cell, whiteSpace: c.h === 'Shipper' ? undefined : 'nowrap' }}>{list.length ? list.map((x) => <div key={x.id}>{num(c.v(x))}</div>) : '-'}</td>)
            })}
          </tr>)
      })}</tbody>
    </table>
  )
}

export function EximFoot({ v }: { v: EximView }) {
  const { s } = v; const money = (n: number) => fmtMoney(Number(n) || 0, 'IDR')
  const costs: [string, number][] = s.direction === 'import'
    ? [['Freight Cost', s.freight_cost], ['BM', s.bm], ['PPN', s.ppn], ['PPH', s.pph], ['Duty Tax', s.duty_tax], ['Biaya PH & Storage', s.ph_storage_cost]] : [['Freight Cost', s.freight_cost]]
  return (
    <div data-part="foot" style={{ display: 'flex', justifyContent: 'space-between', gap: 30, paddingTop: 14, fontSize: 10.5, color: '#111' }}>
      <div style={{ flex: 1, lineHeight: 1.5 }}>
        <div style={{ color: MUTED }}>Biaya dalam IDR dan berlaku untuk seluruh item dalam pengiriman yang sama.</div>
        {s.note && <div style={{ marginTop: 6, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}><b>Catatan Exim:</b> {s.note}</div>}
      </div>
      <table style={{ width: 300, borderCollapse: 'collapse', alignSelf: 'flex-start' }}><tbody>
        {costs.map(([k, n]) => <tr key={k}><td style={{ padding: '3px 8px', borderBottom: '1px solid #ddd', color: MUTED }}>{k}</td><td style={{ padding: '3px 8px', borderBottom: '1px solid #ddd', textAlign: 'right' }}>{money(n)}</td></tr>)}
        <tr style={{ background: SOFT, color: '#fff', fontWeight: 700, fontSize: 11.5 }}><td style={{ padding: '6px 8px' }}>{`Total biaya ${dirName(v)}`}</td><td style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>{money(shipmentTotal(s, s.direction))}</td></tr>
      </tbody></table>
    </div>
  )
}

/** Satu lembar: kop di halaman pertama, total di halaman terakhir. */
export interface EximSheet { from: number; to: number; foot: boolean }
export function EximPaper({ v, sheet, page, pages, zoom, printed }: { v: EximView; sheet: EximSheet; page: number; pages: number; zoom: number; printed: string }) {
  return (
    <div className="paper paper-landscape" style={{ position: 'relative', boxSizing: 'border-box', width: '297mm', height: '209.8mm', padding: EXIM_PAD, background: '#fff', fontFamily: F, overflow: 'hidden' }}>
      {page === 0 && <EximHead v={v} />}
      {sheet.to > sheet.from && <EximTable v={v} from={sheet.from} to={sheet.to} zoom={zoom} />}
      {sheet.foot && <EximFoot v={v} />}
      <div style={{ position: 'absolute', left: EXIM_PAD, right: EXIM_PAD, bottom: 16, display: 'flex', justifyContent: 'space-between', fontSize: 9, color: MUTED }}><span>{printed}</span><span>{`Halaman ${page + 1} / ${pages}`}</span></div>
    </div>
  )
}
export const eximFileName = (v: EximView) => `Data Exim ${dirName(v)} ${v.s.awb || v.items[0]?.doc_no || ''}`.trim().replace(/[\\/:*?"<>|]+/g, '-')
export const printedText = (name?: string) => `Dicetak ${fmtDateTime(new Date().toISOString())}${name ? ` oleh ${name}` : ''}`
