import type { CSSProperties, ReactNode } from 'react'
import { fdate, num } from '@/forms/fmt'
import { chunkRows, evenRows, ITEM_ROWS, logoUrl, MASK } from '@/forms/GridForm'
import { plainZoom, textRow } from './Docs'
import { PO_DOCS, type POPrint } from '@/forms/dto'
import { poTotalRows, poTotals } from '@/lib/rules'

/* PURCHASE ORDER · Form AT-069, mengikuti contoh pada sheet PO "ISIAN FIELD SESUAI DENGAN FORM.xlsx".
   Nomor isian (1)–(29) sesuai sheet tersebut. Header dan footer (Comments, total, tick box, tanda tangan) lengkap di tiap halaman, tabel item
   10 baris per halaman (Firman 1 Jan 2027). Kode form (Form AT-069) dan nomor halaman dicetak oleh Paper. */
const F = 'Arial, "Liberation Sans", Helvetica, sans-serif'
const W = 700
const bd = '1px solid #000'
const GRAY = '#bfbfbf'
const COLS = ['5%', '23%', '16%', '6%', '5%', '5%', '9%', '15%', '16%']   // Item No. · Full Description · Part Number · Qty. · UoM · Cond. · Lead Time · Unit Price · Total Price

/** Baris tabel item: item, keterangannya (menempel di bawah item), pemisah kosong, dan Notes item. */
export type PoRow = { kind: 'item'; i: POPrint['items'][number]; n: number } | { kind: 'remark'; text: string } | { kind: 'gap' } | { kind: 'note'; text: string }
const poRows = (d: POPrint): PoRow[] => {
  const notes = (d.itemNotes ?? []).map((s) => s.trim()).filter(Boolean)
  return [...d.items.flatMap((i, k): PoRow[] => [{ kind: 'item', i, n: k + 1 }, ...(i.remarks?.trim() ? [{ kind: 'remark' as const, text: i.remarks.trim() }] : [])]),
    ...(notes.length ? [{ kind: 'gap' as const }, ...notes.map((text) => ({ kind: 'note' as const, text }))] : [])]
}
const rowH = (r: PoRow | undefined) => !r || r.kind === 'gap' ? 16 : r.kind === 'item' ? textRow([[r.i.desc, 20], [r.i.pn, 14], [r.i.lead, 7], [r.i.cond, 4], [r.i.uom, 4]], 20, 15, 5) : textRow([[r.text, r.kind === 'note' ? 58 : 20]], 20, 15, 5)
export interface PoPage { rows: PoRow[]; /** hanya bila lebih dari satu halaman: footer sejajar di semua halaman */ heights?: number[] }
/** Halaman PO: 10 baris per halaman, header dan footer lengkap; zoom mengecil bila teks panjang tidak muat di A4. */
export function poPages(d: POPrint): { pages: PoPage[]; zoom: number } {
  const all = poRows(d); const chunks = chunkRows(all, { head: (r) => r.kind === 'item' && !!r.i.remarks?.trim(), gap: (r) => r.kind === 'gap' })
  const heights = evenRows(chunks.map((c) => Array.from({ length: ITEM_ROWS }, (_, k) => rowH(c[k]))))
  const wrap = (s: string, n: number) => s.split('\n').reduce((k, x) => k + Math.max(1, Math.ceil(x.length / n)), 0)
  const address = Math.max(6, wrap(d.vendorLines.join('\n'), 36), wrap(d.billLines.join('\n'), 22), wrap(d.shipLines.join('\n'), 24) + (d.attn.trim() ? 1 : 0))
  const comments = [d.internalRef, ...d.commentLines].reduce((n, s) => n + wrap(s, 46), 0)
  const ship = Math.max(3, wrap(d.shipVia, 26), wrap(d.method, 25), wrap(d.terms, 17), wrap(d.fob, 13)); const ext = Math.max(2, wrap(d.externalRef, 42))
  const height = POH + heights[0].reduce((a, b) => a + b, 0) + (address - 6) * 17.5 + Math.max(0, comments - 5) * 14 + (ship - 3) * 12 + (ext - 2) * 14
  return { pages: chunks.map((rows, k) => ({ rows, heights: chunks.length > 1 ? heights[k] : undefined })), zoom: plainZoom(height, chunks.length) }
}
/** Tinggi PO tanpa baris item pada isian normal (px; diukur di Chrome, sedikit dilebihkan). */
const POH = 750

/** Mata uang rata kiri, angka rata kanan; harga satuan sampai 4 desimal (min. 2), nol tampil "-". */
const price = (n: number) => { const s = String(Math.round(n * 10000) / 10000); const d = s.includes('.') ? s.split('.')[1].length : 0; return num(n, Math.max(2, Math.min(4, d))) }
/** fit = jumlah karakter yang muat pada ukuran huruf normal; angka panjang (mis. IDR milyaran) dikecilkan agar tidak keluar garis kolom. */
function Amt({ cur, v, unit, bold, fit = 16 }: { cur: string; v: number; unit?: boolean; bold?: boolean; fit?: number }) {
  const t = v === 0 && !unit ? '-' : unit ? price(v) : num(v, 2)
  if (!cur || cur === MASK) return null   // form kosong (Preview Form): kolom harga dibiarkan kosong
  const n = cur.length + 2 + t.length
  return <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4, fontWeight: bold ? 700 : 400, whiteSpace: 'nowrap', overflow: 'hidden', fontSize: n > fit ? `${Math.max(0.6, fit / n)}em` : undefined }}><span>{cur}</span><span>{t}</span></div>
}
const td = (s?: CSSProperties): CSSProperties => ({ border: bd, padding: '2px 4px', fontSize: 10, verticalAlign: 'middle', ...s })
const Label = ({ children }: { children: ReactNode }) => <div style={{ background: GRAY, fontWeight: 700, textDecoration: 'underline', padding: '1px 4px', fontSize: 11, display: 'inline-block', minWidth: '62%' }}>{children}</div>

/** Ship To: baris alamat lalu Attn (sebelum baris email bila ada), sesuai contoh. */
function shipBlock(lines: string[], attn: string): { t: string; b?: boolean }[] {
  const email = lines.length && lines[lines.length - 1].includes('@') ? lines[lines.length - 1] : null
  const body = (email ? lines.slice(0, -1) : lines).map((t, i) => ({ t, b: i === 0 }))
  return [...body, ...(attn.trim() ? [{ t: `Attn :  ${attn.trim()}`, b: true }] : []), ...(email ? [{ t: email, b: true }] : [])]
}
const Lines = ({ rows }: { rows: { t: string; b?: boolean }[] }) => <div style={{ fontSize: 10, lineHeight: 1.75, padding: '6px 4px 0' }}>{rows.map((r, i) => <div key={i} style={{ fontWeight: r.b ? 700 : 400, whiteSpace: 'pre-wrap' }}>{r.t}</div>)}</div>

export function PODoc({ d, page }: { d: POPrint; page: PoPage }) {
  /** Sel nominal: hitam tanpa angka bila harga disembunyikan (Store, 0155). */
  const amt = (s: CSSProperties) => td(d.cur === MASK ? { ...s, background: '#000' } : s)
  const t = poTotals(d.items.map((i) => ({ qty: i.qty, unit_price: i.price })), d.vatRate, d.disc, { shipping: d.shipping, bank: d.bank, misc: d.misc, discPct: d.discPct })
  // urutan (Firman 18 Des): Sub Total → Disc → Vat → Shipping Cost → Bank fee → Misc Charge → Grand Total; Vat tetap hanya dicetak bila > 0
  const totalRows = poTotalRows(t, d.vatRate, d.discPct, { misc: 'Misc Charges/ Hazmat Fee' })
  return (
    <div style={{ width: W, fontFamily: F, color: '#000', border: bd, padding: '10px 12px 14px', boxSizing: 'border-box' }}>
      {/* kop: logo & alamat Avtek (kiri), judul & kotak (1) PO # (2) Date (3) Reference (kanan) */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.35 }}>
          <img src={logoUrl} alt="AVTEK" style={{ width: 92, height: 'auto', display: 'block', marginBottom: 4 }} />
          <div>PT. Avtek Transutama</div><div>Jl. Kemukus No. 32 Blok A-18 Jakarta 11110</div><div>Telp: +6221 6930088; 6900088</div><div>Email : purchasing@avtektransutama.com</div>
        </div>
        <div style={{ width: 236 }}>
          <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 15 }}>PURCHASE ORDER</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}><tbody>
            {[['PO #', d.no], ['Date', fdate(d.date, 'd-mmm-yy')], ['Reference', d.ref]].map(([k, v], i) => (
              <tr key={i} style={{ height: 15 }}><td style={td({ width: 96 })}>{k}</td><td style={td({ fontWeight: i === 0 ? 700 : 400, wordBreak: 'break-word' })}>{v}</td></tr>))}
          </tbody></table>
        </div>
      </div>

      <>
        {/* (4) Vendor · (5) Bill To · (6) Ship To */}
        <div style={{ display: 'grid', gridTemplateColumns: '46% 26% 28%', marginTop: 14, minHeight: 150 }}>
          <div style={{ paddingLeft: 36 }}><Label>Vendor&nbsp;&nbsp;:</Label><Lines rows={d.vendorLines.map((t, i) => ({ t, b: i === 0 }))} /></div>
          <div><Label>Bill To :</Label><Lines rows={d.billLines.map((t, i) => ({ t, b: i === 0 || /^Tax/i.test(t) }))} /></div>
          <div><Label>SHIP To :</Label><Lines rows={shipBlock(d.shipLines, d.attn)} /></div>
        </div>
        {/* (7) Buyer · (8) Ship Via · (9) Shipping Method · (10) Terms · (11) FOB */}
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10, tableLayout: 'fixed' }}><tbody>
          <tr style={{ background: GRAY }}>{([['Buyer', '7%'], ['SHIP VIA', '29%'], ['SHIPPING METHOD', '28%'], ['TERMS', '20%'], ['FOB', '16%']] as const).map(([h, w]) => <td key={h} style={td({ width: w, textAlign: 'center', fontWeight: 700, fontSize: 10 })}>{h}</td>)}</tr>
          <tr style={{ background: GRAY, height: 46 }}>{[d.buyer, d.shipVia, d.method, d.terms, d.fob].map((v, i) => <td key={i} style={td({ textAlign: 'center', fontWeight: 700, whiteSpace: 'pre-wrap', wordBreak: 'break-word' })}>{v}</td>)}</tr>
        </tbody></table>
      </>

      {/* (12)–(20) item */}
      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 14, tableLayout: 'fixed' }}>
        <colgroup>{COLS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
        <thead><tr>{['Item No.', 'Full Description', 'Part Number', 'Qty.', 'UoM', 'Cond.', 'Lead Time', 'Unit Price', 'Total Price'].map((h) => <th key={h} style={td({ fontWeight: 700, textAlign: 'center', fontSize: 9, lineHeight: 1.1 })}>{h}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: ITEM_ROWS }, (_, k) => {
            const r = page.rows[k]; const h = { height: page.heights?.[k] ?? 16 }
            if (r?.kind === 'item') { const { i, n } = r; return <tr key={k} style={h}>
              <td style={td({ textAlign: 'center' })}>{n}</td><td style={td({ wordBreak: 'break-word' })}>{i.desc}</td><td style={td({ wordBreak: 'break-all' })}>{i.pn}</td>
              <td style={td({ textAlign: 'center' })}>{Number.isInteger(i.qty) ? num(i.qty, 0) : num(i.qty, 3).replace(/0+$/, '')}</td><td style={td({ textAlign: 'center' })}>{i.uom}</td><td style={td({ textAlign: 'center' })}>{i.cond}</td>
              <td style={td({ textAlign: 'center' })}>{i.lead}</td><td style={amt({ padding: '2px 3px' })}><Amt cur={d.cur} v={i.price} unit fit={16} /></td><td style={amt({ padding: '2px 3px' })}><Amt cur={d.cur} v={Math.round(i.qty * i.price * 100) / 100} fit={17} /></td>
            </tr> }
            if (r?.kind === 'remark') return <tr key={k} style={h}><td style={td()} /><td style={td({ whiteSpace: 'pre-wrap', wordBreak: 'break-word' })}>{r.text}</td>{[0, 1, 2, 3, 4, 5, 6].map((x) => <td key={x} style={td()} />)}</tr>
            // Notes item (Firman 22 Des, skema sama dengan RO): satu baris kosong, lalu tiap notes satu baris tebal, Full Description s.d. Lead Time
            if (r?.kind === 'note') return <tr key={k} style={h}><td style={td()} /><td colSpan={6} style={td({ fontWeight: 700, whiteSpace: 'pre-wrap', wordBreak: 'break-word' })}>{r.text}</td><td style={td()} /><td style={td()} /></tr>
            return <tr key={k} style={h}>{COLS.map((_x, x) => <td key={x} style={td()} />)}</tr>
          })}
        </tbody>
      </table>

      <>
        {/* (21) Comments or Special Instruction · (22)–(27) total */}
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: 4 }}>
          <colgroup><col style={{ width: '54%' }} /><col style={{ width: '24%' }} /><col /></colgroup>
          <tbody>
            {totalRows.map(([k, v], i) => (
              <tr key={k} style={{ height: 14 }}>
                {i === 0 && <td rowSpan={totalRows.length} style={td({ verticalAlign: 'top', padding: 0 })}>
                  <div style={{ background: GRAY, fontWeight: 700, textDecoration: 'underline', padding: '1px 4px', fontSize: 10.5, borderBottom: bd }}>Comments or Special Instruction :</div>
                  <div style={{ padding: '2px 4px', fontSize: 10.5, lineHeight: 1.3 }}>
                    <div style={{ fontWeight: 700 }}>Internal REF :</div>
                    {[d.internalRef, ...d.commentLines].filter((x, j) => j > 0 || x.trim()).map((x, j) => <div key={j} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{x || ' '}</div>)}
                  </div>
                </td>}
                <td style={td({ fontSize: 10.5, padding: '0 4px' })}>{k}</td><td style={amt({ fontSize: 10.5, padding: '0 6px' })}><Amt cur={d.cur} v={v} fit={22} /></td>
              </tr>))}
            <tr style={{ height: 34 }}>
              <td style={td({ fontSize: 10.5, lineHeight: 1.3 })}>{d.externalRef.trim() ? <><b>External Ref :</b> {d.externalRef.trim()}</> : null}</td>
              <td style={td({ fontWeight: 700, fontSize: 11 })}>Grand Total</td><td style={amt({ fontSize: 11, padding: '0 6px' })}><Amt cur={d.cur} v={t.total} bold fit={20} /></td>
            </tr>
          </tbody>
        </table>

        {/* (28) tick box · catatan AWB */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 18 }}>
          <div style={{ paddingLeft: 18 }}>{PO_DOCS.map((x) => (
            <div key={x} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 8.5, fontWeight: 700, height: 18 }}>
              <span style={{ width: 12, height: 12, border: bd, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, lineHeight: 1 }}>{d.docs.includes(x) ? '√' : ''}</span>{x}
            </div>))}</div>
          <div style={{ border: '1.5px solid #000', padding: '8px 14px', fontSize: 11, fontWeight: 700, marginTop: 6 }}>** Note : Please add exim@avtektransutama.com on generating AWB</div>
        </div>

        {/* (29) Authorized Signature */}
        <div style={{ width: 230, textAlign: 'center', marginTop: 22, marginLeft: 70, fontSize: 11 }}>
          <div style={{ fontWeight: 700 }}>Authorized Signature :</div>
          <div style={{ height: 62 }} />
          <div style={{ textDecoration: 'underline', fontSize: 9.5 }}>{d.signerName}</div>
          <div style={{ fontWeight: 700, fontSize: 10 }}>{d.signerTitle}</div>
        </div>
      </>
    </div>
  )
}
