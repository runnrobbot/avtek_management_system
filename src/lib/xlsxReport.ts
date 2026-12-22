/**
 * Penulis laporan Excel berformat (kop + logo, tabel bergaya, data bar, filter, pengaturan cetak) tanpa library.
 * Untuk ekspor/template polos pakai writeXlsx di '@/lib/xlsx'.
 */
import { colName, HEAD, NS, REL, xml, zip } from '@/lib/xlsx'

/** Warna laporan: netral abu tua + satu aksen oranye AVTEK; merah hanya untuk keterlambatan. */
export const PALETTE = { INK: '333333', BAND: 'EDEDED', BRAND: 'E0662F', BAR: 'F3B79B', RED: 'C8302C', MUTED: '6B6B6B', WHITE: 'FFFFFF' }

export interface CellStyle {
  bold?: boolean; italic?: boolean; size?: number; color?: string; fill?: string; wrap?: boolean; h?: 'left' | 'center' | 'right'; border?: 'all' | 'bottom' | 'total'
  fmt?: 'date' | 'datetime' | 'pct' | 'int' | 'dec' | 'days'
}
/** v: nilai; f: rumus Excel (v = hasil yang tersimpan, dipakai sampai Excel menghitung ulang). */
interface Cell { v: string | number | null; s: CellStyle; f?: string }
interface Range { r1: number; c1: number; r2: number; c2: number }

const FMT: Record<NonNullable<CellStyle['fmt']>, [number, string]> = {
  date: [164, 'dd\\ mmm\\ yyyy'], datetime: [165, 'dd\\ mmm\\ yyyy\\ hh:mm'], pct: [166, '0.0%'], int: [167, '#,##0'], dec: [168, '#,##0.0'], days: [169, '#,##0;[Red]\\-#,##0;0'],
}
const ref = (r: number, c: number) => `${colName(c)}${r + 1}`
const area = (a: Range) => `${ref(a.r1, a.c1)}:${ref(a.r2, a.c2)}`

/** 'YYYY-MM-DD' → nomor tanggal Excel. */
export const xlDate = (d: string | null | undefined) => (d && /^\d{4}-\d\d-\d\d/.test(d) ? Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5 + 25569 : null)
/** Timestamp ISO → tanggal & jam lokal Excel. */
export const xlDateTime = (d: string | null | undefined) => { const x = d ? new Date(d) : null; return x && !Number.isNaN(+x) ? (+x - x.getTimezoneOffset() * 6e4) / 864e5 + 25569 : null }

export class ReportSheet {
  name: string; cells: Cell[][] = []; widths: number[] = []; heights: Record<number, number> = {}; merges: Range[] = []; bars: { at: Range; color: string }[] = []
  filter?: Range; freeze?: { row: number; col: number }; titleRows?: [number, number]; landscape = false
  /** Lebar cetak (jumlah halaman); kolom beku diulang di tiap halaman bila lebih dari 1. */ pagesWide = 1; /** baris yang memulai halaman cetak baru */ breaks: number[] = []; logo?: { height: number }
  constructor(name: string) { this.name = name }
  set(r: number, c: number, v: string | number | null | undefined, s: CellStyle = {}, f?: string) {
    const row = (this.cells[r] ??= []); row[c] = { v: v ?? null, s, f }; return this
  }
  /** Sel gabungan; gaya (garis/isi) diterapkan ke semua sel di dalamnya. */
  merge(r1: number, c1: number, r2: number, c2: number, v: string | number | null, s: CellStyle = {}) {
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) this.set(r, c, r === r1 && c === c1 ? v : null, s)
    if (r1 !== r2 || c1 !== c2) this.merges.push({ r1, c1, r2, c2 })
    return this
  }
  /** Data bar 0–100% pada kolom persentase. */
  bar(r1: number, c1: number, r2: number, c2: number, color: string) { if (r2 >= r1) this.bars.push({ at: { r1, c1, r2, c2 }, color }); return this }
}

/** Kumpulan gaya sel workbook (styles.xml); gaya yang sama dipakai bersama. */
class Styles {
  private fonts = new Map<string, number>(); private fills = new Map<string, number>(); private borders = new Map<string, number>(); private xfs = new Map<string, number>()
  constructor() {
    this.id(this.fonts, this.font({})); this.id(this.fills, '<fill><patternFill patternType="none"/></fill>'); this.id(this.fills, '<fill><patternFill patternType="gray125"/></fill>')
    this.id(this.borders, this.border()); this.of({})
  }
  private id(m: Map<string, number>, k: string) { let i = m.get(k); if (i === undefined) { i = m.size; m.set(k, i) } return i }
  private font(s: CellStyle) { return `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}<sz val="${s.size ?? 10}"/><color rgb="FF${s.color ?? '262626'}"/><name val="Calibri"/><family val="2"/></font>` }
  private border(b?: CellStyle['border']) {
    const side = (n: string, st: string, c = 'D0D0D0') => `<${n} style="${st}"><color rgb="FF${c}"/></${n}>`
    if (b === 'all') return `<border>${side('left', 'thin')}${side('right', 'thin')}${side('top', 'thin')}${side('bottom', 'thin')}<diagonal/></border>`
    if (b === 'bottom') return `<border><left/><right/><top/>${side('bottom', 'medium', 'E0662F')}<diagonal/></border>`
    if (b === 'total') return `<border>${side('left', 'thin')}${side('right', 'thin')}${side('top', 'thin', '404040')}${side('bottom', 'double', '404040')}<diagonal/></border>`
    return '<border><left/><right/><top/><bottom/><diagonal/></border>'
  }
  of(s: CellStyle) {
    const fill = s.fill ? this.id(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
    return this.id(this.xfs, `<xf numFmtId="${s.fmt ? FMT[s.fmt][0] : 0}" fontId="${this.id(this.fonts, this.font(s))}" fillId="${fill}" borderId="${this.id(this.borders, this.border(s.border))}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment${s.h ? ` horizontal="${s.h}"${s.border && s.h !== 'center' ? ' indent="1"' : ''}` : ''} vertical="center"${s.wrap ? ' wrapText="1"' : ''}/></xf>`)
  }
  xml() {
    const list = (tag: string, m: Map<string, number>) => `<${tag} count="${m.size}">${[...m.keys()].join('')}</${tag}>`
    return `${HEAD}<styleSheet xmlns="${NS}"><numFmts count="${Object.keys(FMT).length}">${Object.values(FMT).map(([i, c]) => `<numFmt numFmtId="${i}" formatCode="${xml(c)}"/>`).join('')}</numFmts>${list('fonts', this.fonts)}${list('fills', this.fills)}${list('borders', this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  }
}

const X14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'
const XM = 'http://schemas.microsoft.com/office/excel/2006/main'

function sheetXml(s: ReportSheet, st: Styles, no: number, footer: string) {
  const first = no === 1; const width = Math.max(1, s.widths.length, ...Array.from(s.cells, (r) => r?.length ?? 0))
  const rows = Array.from(s.cells, (row, r) => {
    const h = s.heights[r]; if (!row && !h) return ''
    const cells = Array.from(row ?? [], (c: Cell | undefined, ci) => {
      if (!c) return ''
      const a = `<c r="${ref(r, ci)}" s="${st.of(c.s)}"`
      if (typeof c.v === 'number' && Number.isFinite(c.v)) return `${a}>${c.f ? `<f>${xml(c.f)}</f>` : ''}<v>${c.v}</v></c>`
      return typeof c.v !== 'string' || c.v === '' ? `${a}/>` : `${a} t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`
    }).join('')
    return `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${cells}</row>`
  }).join('')
  const fz = s.freeze
  const pane = fz ? `<pane${fz.col ? ` xSplit="${fz.col}"` : ''} ySplit="${fz.row}" topLeftCell="${ref(fz.row, fz.col)}" activePane="${fz.col ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>` : ''
  const guid = (i: number) => `{0A7E1C00-0000-4000-8000-${String(no * 1000 + i).padStart(12, '0')}}`
  return `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL}"><sheetPr><tabColor rgb="FF${first ? 'E0662F' : '7F7F7F'}"/><pageSetUpPr fitToPage="1"/></sheetPr>`
    + `<sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} zoomScale="90" zoomScaleNormal="90" workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols>${Array.from({ length: width }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.widths[i] ?? 12}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>`
    + (s.filter ? `<autoFilter ref="${area(s.filter)}"/>` : '')
    + (s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${area(m)}"/>`).join('')}</mergeCells>` : '')
    + s.bars.map((b, i) => `<conditionalFormatting sqref="${area(b.at)}"><cfRule type="dataBar" priority="${i + 1}"><dataBar><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="FF${b.color}"/></dataBar><extLst><ext xmlns:x14="${X14}" uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}"><x14:id>${guid(i)}</x14:id></ext></extLst></cfRule></conditionalFormatting>`).join('')
    // kertas A4 tegak (ringkasan/keterangan) atau A3 mendatar (tabel lebar), muat pagesWide halaman ke samping
    + `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="${s.landscape ? 8 : 9}" orientation="${s.landscape ? 'landscape' : 'portrait'}" fitToWidth="${s.pagesWide}" fitToHeight="0"/>`
    + `<headerFooter><oddFooter>${xml(`&L&8${footer.replace(/&/g, '&&')}&C&8&A&R&8&P / &N`)}</oddFooter></headerFooter>`
    + (s.breaks.length ? `<rowBreaks count="${s.breaks.length}" manualBreakCount="${s.breaks.length}">${s.breaks.map((b) => `<brk id="${b}" max="16383" man="1"/>`).join('')}</rowBreaks>` : '')
    + (s.logo ? '<drawing r:id="rId1"/>' : '')
    // ekstensi Excel 2010+: data bar polos (tanpa gradasi)
    + (s.bars.length ? `<extLst><ext xmlns:x14="${X14}" uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings>${s.bars.map((b, i) => `<x14:conditionalFormatting xmlns:xm="${XM}"><x14:cfRule type="dataBar" id="${guid(i)}"><x14:dataBar minLength="0" maxLength="100" gradient="0"><x14:cfvo type="num"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="num"><xm:f>1</xm:f></x14:cfvo></x14:dataBar></x14:cfRule><xm:sqref>${area(b.at)}</xm:sqref></x14:conditionalFormatting>`).join('')}</x14:conditionalFormattings></ext></extLst>` : '')
    + '</worksheet>'
}

const EMU = 9525
/** Logo di pojok kiri atas sheet; px = ukuran asli gambar (rasio dipertahankan). */
const drawingXml = (h: number, px: { w: number; h: number }) => `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>${6 * EMU}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${3 * EMU}</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round((h * px.w) / px.h) * EMU}" cy="${h * EMU}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo" descr="AVTEK"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`

export interface ReportMeta { title: string; author: string; footer: string; /** isi file PNG logo */ logo: Uint8Array }

export function writeReport(sheets: ReportSheet[], meta: ReportMeta): Uint8Array {
  const enc = new TextEncoder(); const st = new Styles()
  const dv = new DataView(meta.logo.buffer, meta.logo.byteOffset, meta.logo.byteLength); const px = { w: dv.getUint32(16), h: dv.getUint32(20) }   // header IHDR PNG
  const body = sheets.map((s, i) => sheetXml(s, st, i + 1, meta.footer))
  const names = sheets.map((s) => s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)); const q = (i: number) => `'${names[i].replace(/'/g, "''")}'`
  const defs = sheets.flatMap((s, i) => [
    ...(s.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(`${q(i)}!$${colName(s.filter.c1)}$${s.filter.r1 + 1}:$${colName(s.filter.c2)}$${s.filter.r2 + 1}`)}</definedName>`] : []),
    ...(s.titleRows ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(`${s.pagesWide > 1 && s.freeze?.col ? `${q(i)}!$A:$${colName(s.freeze.col - 1)},` : ''}${q(i)}!$${s.titleRows[0] + 1}:$${s.titleRows[1] + 1}`)}</definedName>`] : []),
  ])
  const PKG = 'http://schemas.openxmlformats.org/package/2006'; const CT = 'application/vnd.openxmlformats-officedocument'
  const rels = (items: string[]) => `${HEAD}<Relationships xmlns="${PKG}/relationships">${items.join('')}</Relationships>`
  const files: { name: string; data: string | Uint8Array }[] = [
    { name: '[Content_Types].xml', data: `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="${CT}.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT}.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.spreadsheetml.worksheet+xml"/>${s.logo ? `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="${CT}.drawing+xml"/>` : ''}`).join('')}</Types>` },
    { name: '_rels/.rels', data: rels([`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`, `<Relationship Id="rId2" Type="${PKG}/relationships/metadata/core-properties" Target="docProps/core.xml"/>`]) },
    { name: 'docProps/core.xml', data: `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(meta.title)}</dc:title><dc:creator>${xml(meta.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>` },
    { name: 'xl/workbook.xml', data: `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defs.length ? `<definedNames>${defs.join('')}</definedNames>` : ''}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: rels([...sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`), `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/>`]) },
    { name: 'xl/styles.xml', data: st.xml() },
    { name: 'xl/media/logo.png', data: meta.logo },
    ...sheets.flatMap((s, i) => [
      { name: `xl/worksheets/sheet${i + 1}.xml`, data: body[i] },
      ...(s.logo ? [
        { name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: rels([`<Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing${i + 1}.xml"/>`]) },
        { name: `xl/drawings/drawing${i + 1}.xml`, data: drawingXml(s.logo.height, px) },
        { name: `xl/drawings/_rels/drawing${i + 1}.xml.rels`, data: rels([`<Relationship Id="rId1" Type="${REL}/image" Target="../media/logo.png"/>`]) },
      ] : []),
    ]),
  ]
  return zip(files.map((f) => ({ name: f.name, data: typeof f.data === 'string' ? enc.encode(f.data) : f.data })))
}
