import type { CSSProperties, ReactNode } from 'react'
import { fdate } from '@/forms/fmt'
import { logoUrl } from '@/forms/GridForm'
import type { Pdr } from '@/lib/types'

/* PRODUCT DISCREPANCY REPORT · Form AT-059R1 (June 05, 2024).
   Grid 21 kolom & tinggi baris diambil dari tabel dokumen Word (twip ÷ 15 = px). Nomor blok mengikuti yang tercetak di form. */
const COLS = [1530, 36, 54, 180, 1170, 1350, 90, 720, 356, 94, 350, 223, 529, 158, 158, 112, 705, 268, 1187, 47, 1350].map((w) => w / 15)
const W = COLS.reduce((a, b) => a + b, 0)
const F = '"Times New Roman", Times, "Liberation Serif", serif'   // font dokumen Word asli
const FS = 10.7            // 8 pt
const LINE = 13            // tinggi baris bergaris (194 twip)
const bd = '1px solid #000'

function C({ span = 1, rowSpan, children, style, h }: { span?: number; rowSpan?: number; children?: ReactNode; style?: CSSProperties; h?: number }) {
  return <td colSpan={span} rowSpan={rowSpan} style={{ border: bd, padding: '1px 4px', fontSize: FS, verticalAlign: 'top', height: h, ...style }}>{children}</td>
}
const Sig = ({ src, name, h = 34 }: { src?: string | null; name?: string; h?: number }) => (
  <div style={{ textAlign: 'center' }}>
    <div style={{ height: h, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{src && <img src={src} alt="" style={{ maxHeight: h, maxWidth: '100%' }} />}</div>
    {name && <div style={{ fontWeight: 700 }}>{name}</div>}
  </div>
)
/** Blok teks bergaris (TEST & INSPECTION RESULT, DISPOSITION, CORRECTIVE ACTION): minimal 3 baris isi, bertambah bila teks panjang. */
function Lined({ label, text }: { label: string; text: string }) {
  return (
    <tr><C span={21} style={{ padding: 0 }}>
      <div style={{ padding: '1px 4px', height: LINE, lineHeight: `${LINE - 1}px`, borderBottom: bd }}>{label}</div>
      <div style={{ minHeight: LINE * 3, padding: '0 4px', lineHeight: `${LINE}px`, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${LINE - 1}px, #000 ${LINE - 1}px ${LINE}px)` }}>{text}</div>
    </C></tr>
  )
}
const tick = (on: boolean, box: boolean) => <div style={{ margin: '1px auto', width: 16, height: 11, border: box ? bd : 0, fontSize: 11, fontWeight: 700, lineHeight: '10px', textAlign: 'center' }}>{on ? '√' : ''}</div>
const dash = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '' : String(v))

export function PDRDoc({ d }: { d: Pdr }) {
  const head: CSSProperties = { textAlign: 'center' }
  const val: CSSProperties = { fontWeight: 700, paddingTop: 6, textAlign: 'center', wordBreak: 'break-word' }
  return (
    <div style={{ width: W, fontFamily: F, color: '#000' }}>
      <table style={{ width: W, borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>{COLS.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
        <tbody>
          <tr>
            <C span={2} h={65} style={{ textAlign: 'center', verticalAlign: 'middle', padding: 2 }}><img src={logoUrl} alt="AVTEK" style={{ width: 71, height: 'auto' }} /></C>
            <C span={19} style={{ textAlign: 'center', verticalAlign: 'middle', fontSize: 18.7, fontWeight: 700 }}>PRODUCT DISCREPANCY REPORT</C>
          </tr>
          {([['Jo', d.jo_no, 'Part Name', d.part_name], ['WO', d.wo_no, 'Part Number', d.pn], ['', '', 'Serial Number', d.sn]] as const).map(([a, av, b, bv], i) => {
            const n: CSSProperties = { border: 0, verticalAlign: 'middle' }
            return (
              <tr key={i}>
                <C span={3} h={22} style={{ ...n, borderLeft: bd }}>{a}</C><C style={n}>{a ? ':' : ''}</C><C span={4} style={{ ...n, fontWeight: 700 }}>{av}</C>
                <C span={6} style={n}>{b}</C><C span={2} style={n}>:</C><C span={5} style={{ ...n, fontWeight: 700, borderRight: bd }}>{bv}</C>
              </tr>
            )
          })}
          <tr>
            {([[1, 'PART REQUISITION NUMBER(6)', d.part_req_no], [4, 'SUPLIER NAME (7)', d.supplier], [2, 'BUYER CODE (8)', d.buyer_code], [3, 'PO NUMBER (9)', d.po_no],
              [3, 'TOTAL RECEIVED (10)', dash(d.total_received)], [4, 'TOTAL REJECTED (11)', dash(d.total_rejected)], [3, 'INSPECTION STAMP (12)', d.inspection_stamp], [1, 'AREA (13)', d.area]] as const).map(([s, l, v], i) => (
              <C key={i} span={s} h={78} style={head}><div>{l}</div><div style={val}>{v}</div></C>
            ))}
          </tr>
          <tr><C span={21} h={64}><div>DESCRIPTION OF DISCREPANCY:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (14)</div><div style={{ whiteSpace: 'pre-wrap', paddingTop: 2 }}>{d.description}</div></C></tr>
          <tr>
            <C span={6} rowSpan={2}><div>QUALITY &amp; SAFETY&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (15)</div><Sig src={d.qs_signature} name={d.qs_name} h={18} /></C>
            <C span={15} h={22} style={{ verticalAlign: 'middle' }}>QUALITY AND SAFETY&nbsp; RECOMMENDATION &amp; ROUTING</C>
          </tr>
          <tr>
            {([[3, 'RETEST', '(17)', d.rec_retest, false], [3, 'RTS', '(18)', d.rec_rts, false], [3, 'SCRAP', '(19)', d.rec_scrap, true], [3, 'CUST.DISP', '(20)', d.rec_cust_disp, true],
              [1, 'COMPLETED', '(21)', d.rec_completed, true], [2, 'ROUTING TO', '(22)', !!d.routing_to, true]] as const).map(([s, l, n, on, box], i, a) => (
              <C key={l} span={s} rowSpan={2} style={{ ...head, fontSize: 9.5, padding: '1px 1px', borderLeft: i === 0 ? bd : 0, borderRight: i === a.length - 1 ? bd : 0 }}>
                <div>{l}</div>{tick(on, box)}<div>{n}</div>
                {l === 'ROUTING TO' && d.routing_to && <div style={{ fontWeight: 700, wordBreak: 'break-word' }}>{d.routing_to}</div>}
              </C>
            ))}
          </tr>
          <tr><C span={6} h={29}><div>LOGISTIC IN CHARGE:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (16)</div><Sig src={d.logistic_signature} name={d.logistic_name} h={14} /></C></tr>
          <Lined label={'TEST AND INSPECTION RESULT:\u2003 (21)'} text={d.test_result} />
          <Lined label={'DISPOSITION:\u2003\u2003 (22)'} text={d.disposition} />
          <Lined label={'CORRECTIVE ACTION:\u2003\u2003 (23)'} text={d.corrective_action} />
          <tr>
            <C span={6} h={90} style={head}><div>QUALITY AND SAFETY</div><div>(24)</div><Sig src={d.qa_signature} name={d.qa_name} h={30} /><div>STAMP, NAME &amp; SIGNATURE</div></C>
            <C span={5} style={head}><div>DATE (25)</div><div style={{ ...val, paddingTop: 22 }}>{d.qa_date ? fdate(d.qa_date, 'dd mmmm yyyy') : ''}</div></C>
            <C span={8} style={head}><div>ADDITIONAL</div><div>APPROVAL (26)</div><Sig src={d.add_signature} name={d.add_name} h={30} /><div>NAME &amp; SIGNATURE</div></C>
            <C span={2} style={head}><div>DATE</div><div>(27)</div><div style={{ ...val, paddingTop: 22 }}>{d.add_date ? fdate(d.add_date, 'dd mmmm yyyy') : ''}</div></C>
          </tr>
        </tbody>
      </table>
      <div style={{ fontSize: FS, paddingTop: 4, paddingLeft: 14 }}>Form No. AT – 059R1 (Juny 05, 2024)</div>
    </div>
  )
}
