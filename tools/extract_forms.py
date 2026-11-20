#!/usr/bin/env python3
"""Mengekstrak grid, merge, lebar kolom, tinggi baris, gaya sel, serta posisi logo/textbox dari workbook form AT
(FORM & SAMPLE REKAP.zip) menjadi src/forms/layouts.ts. Hanya stdlib. Usage: extract_forms.py <dir berisi xlsx> <out.ts>"""
import zipfile, re, sys, json, os
import xml.etree.ElementTree as ET
M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
X = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
q = lambda t, ns=M: '{%s}%s' % (ns, t)

def col2n(s):
    n = 0
    for ch in s: n = n * 26 + ord(ch) - 64
    return n
def n2col(n):
    s = ''
    while n: n, r = divmod(n - 1, 26); s = chr(65 + r) + s
    return s
def split_addr(a):
    m = re.match(r'([A-Z]+)(\d+)', a); return col2n(m.group(1)), int(m.group(2))

def load_styles(z):
    x = ET.fromstring(z.read('xl/styles.xml'))
    fonts = []
    for f in x.find(q('fonts')):
        d = {'b': f.find(q('b')) is not None, 'i': f.find(q('i')) is not None, 'u': f.find(q('u')) is not None}
        sz = f.find(q('sz')); d['sz'] = float(sz.get('val')) if sz is not None else 11
        nm = f.find(q('name')); d['fam'] = nm.get('val') if nm is not None else 'Calibri'
        c = f.find(q('color')); d['col'] = ('#' + c.get('rgb')[2:]) if c is not None and c.get('rgb') else None
        fonts.append(d)
    fills = []
    for f in x.find(q('fills')):
        p = f.find(q('patternFill')); col = None
        if p is not None and p.get('patternType') == 'solid':
            fg = p.find(q('fgColor'))
            if fg is not None and fg.get('rgb'): col = '#' + fg.get('rgb')[2:]
            elif fg is not None and fg.get('theme') is not None: col = {'0': '#ffffff', '1': '#000000', '2': '#eeece1', '3': '#1f497d', '4': '#4f81bd', '5': '#c0504d', '6': '#9bbb59', '7': '#8064a2', '8': '#4bacc6', '9': '#f79646'}.get(fg.get('theme'))
            if fg is not None and fg.get('tint') and col: pass
        fills.append(col)
    borders = []
    for b in x.find(q('borders')):
        d = {}
        for side in ('left', 'right', 'top', 'bottom'):
            e = b.find(q(side))
            d[side] = e.get('style') if e is not None and e.get('style') else None
        borders.append(d)
    nf_ = x.find(q('numFmts')); numfmts = {int(n.get('numFmtId')): n.get('formatCode') for n in (nf_ if nf_ is not None else [])}
    xfs = []
    for xf in x.find(q('cellXfs')):
        al = xf.find(q('alignment'))
        xfs.append({'font': int(xf.get('fontId', 0)), 'fill': int(xf.get('fillId', 0)), 'border': int(xf.get('borderId', 0)), 'nf': int(xf.get('numFmtId', 0)),
                    'h': al.get('horizontal') if al is not None else None, 'v': al.get('vertical') if al is not None else None, 'wrap': (al.get('wrapText') == '1') if al is not None else False, 'indent': al.get('indent') if al is not None else None})
    return fonts, fills, borders, numfmts, xfs

def style_of(xf, fonts, fills, borders):
    f = fonts[xf['font']]; b = borders[xf['border']]
    s = {}
    if f['b']: s['b'] = 1
    if f['i']: s['i'] = 1
    if f['u']: s['u'] = 1
    s['sz'] = f['sz']; s['fam'] = f['fam']
    if f['col'] and f['col'] != '#000000': s['col'] = f['col']
    if fills[xf['fill']]: s['fill'] = fills[xf['fill']]
    for k, v in (('bl', 'left'), ('br', 'right'), ('bt', 'top'), ('bb', 'bottom')):
        if b[v]: s[k] = b[v]
    if xf['h']: s['h'] = xf['h']
    if xf['v']: s['v'] = xf['v']
    if xf['wrap']: s['wrap'] = 1
    if xf['indent']: s['ind'] = int(xf['indent'])
    return s

def emu_px(v): return v / 9525.0

def extract(path, sheet_idx, area, name, unmerge=()):
    z = zipfile.ZipFile(path)
    fonts, fills, borders, numfmts, xfs = load_styles(z)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall(q('si')):
            ss.append(''.join(t.text or '' for t in si.iter(q('t'))))
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    sheets = list(wb.find(q('sheets')))
    sh = sheets[sheet_idx]
    p = 'xl/' + rels[sh.get('{%s}id' % R)].lstrip('/').replace('xl/', '')
    x = ET.fromstring(z.read(p))
    # print area
    if area is None:
        for d in wb.iter(q('definedName')):
            if d.get('name') == '_xlnm.Print_Area' and d.get('localSheetId') == str(sheet_idx):
                m = re.search(r'\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)', d.text); area = (col2n(m.group(1)), int(m.group(2)), col2n(m.group(3)), int(m.group(4)))
    c1, r1, c2, r2 = area
    fmt = x.find(q('sheetFormatPr'))
    defh = float(fmt.get('defaultRowHeight', 15)) if fmt is not None else 15
    defw = float(fmt.get('defaultColWidth', 0) or 0) or 8.43
    colw = {}
    for c in x.iter(q('col')):
        for k in range(int(c.get('min')), min(int(c.get('max')), 60) + 1): colw[k] = float(c.get('width'))
    rowh = {}
    cellmap = {}   # (r,c) -> dict
    for row in x.iter(q('row')):
        rr = int(row.get('r'))
        if row.get('ht'): rowh[rr] = float(row.get('ht'))
        if rr < r1 or rr > r2: continue
        for c in row.findall(q('c')):
            cc, _ = split_addr(c.get('r'))
            if cc < c1 or cc > c2: continue
            v = c.find(q('v')); t = c.get('t'); val = None
            if t == 's' and v is not None: val = ss[int(v.text)]
            elif t == 'inlineStr': val = ''.join(tt.text or '' for tt in c.iter(q('t')))
            elif v is not None: val = v.text
            xf = xfs[int(c.get('s', 0))]
            cellmap[(rr, cc)] = {'v': val, 'xf': xf, 'st': style_of(xf, fonts, fills, borders)}
    merges = []
    for m in x.iter(q('mergeCell')):
        a, b = m.get('ref').split(':'); ca, ra = split_addr(a); cb, rb = split_addr(b)
        if (ra, ca, rb, cb) in [tuple(u) for u in unmerge]: continue
        if ra >= r1 and rb <= r2 and ca >= c1 and cb <= c2: merges.append((ra, ca, rb, cb))
    pw = lambda cc: (colw.get(cc, defw) * 7 + 5)
    cols = [round(pw(c), 2) for c in range(c1, c2 + 1)]
    rows = [round(rowh.get(r, defh) * 96 / 72, 2) for r in range(r1, r2 + 1)]
    # merged spans and edge-borders
    cover = {}
    cells = []
    mm = {(m[0], m[1]): m for m in merges}
    for m in merges:
        for rr in range(m[0], m[2] + 1):
            for cc in range(m[1], m[3] + 1):
                if (rr, cc) != (m[0], m[1]): cover[(rr, cc)] = 1
    styles = {}; skey = {}
    def sid(st):
        k = json.dumps(st, sort_keys=True)
        if k not in skey: skey[k] = 's%d' % len(skey); styles[skey[k]] = st
        return skey[k]
    for (rr, cc), d in sorted(cellmap.items()):
        if (rr, cc) in cover: continue
        st = dict(d['st'])
        rs = cs = 1
        if (rr, cc) in mm:
            m = mm[(rr, cc)]; rs = m[2] - m[0] + 1; cs = m[3] - m[1] + 1
            # tepi kanan/bawah diambil dari sel di tepi merge
            re_ = cellmap.get((m[0], m[3])); be = cellmap.get((m[2], m[1])); br_ = cellmap.get((m[2], m[3]))
            if re_ and re_['st'].get('br'): st['br'] = re_['st']['br']
            elif 'br' in st: del st['br']
            if be and be['st'].get('bb'): st['bb'] = be['st']['bb']
            elif 'bb' in st: del st['bb']
        val = d['v']
        if val is not None and isinstance(val, str): val = val.replace('\xa0', ' ')
        cells.append({'a': n2col(cc) + str(rr), 'r': rr - r1, 'c': cc - c1, 'rs': rs, 'cs': cs, 't': val if val not in (None, '') else None, 's': sid(st), 'nf': d['xf']['nf']})
    # drawings
    images = []
    rp = p.replace('worksheets/', 'worksheets/_rels/') + '.rels'
    if rp in z.namelist():
        for rel in ET.fromstring(z.read(rp)):
            if not rel.get('Type').endswith('/drawing'): continue
            dp = 'xl/' + rel.get('Target').replace('../', '')
            drel = dp.replace('drawings/', 'drawings/_rels/') + '.rels'
            dm = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read(drel))} if drel in z.namelist() else {}
            dx = ET.fromstring(z.read(dp))
            def colx(cc0, off): return sum(pw(k) for k in range(c1, cc0 + 1)) + emu_px(off)   # cc0 0-based absolute -> index
            def pos(anchor):
                fr = anchor.find(q('from', X)); to = anchor.find(q('to', X)); ext = anchor.find(q('ext', X))
                def pt(e):
                    c = int(e.find(q('col', X)).text) + 1; r = int(e.find(q('row', X)).text) + 1
                    co = emu_px(int(e.find(q('colOff', X)).text)); ro = emu_px(int(e.find(q('rowOff', X)).text))
                    x_ = sum(pw(k) for k in range(c1, c)) + co if c >= c1 else -sum(pw(k) for k in range(c, c1)) + co
                    y_ = sum(rowh.get(k, defh) * 96 / 72 for k in range(r1, r)) + ro if r >= r1 else -sum(rowh.get(k, defh) * 96 / 72 for k in range(r, r1)) + ro
                    return x_, y_
                x0, y0 = pt(fr)
                if to is not None: x1, y1 = pt(to); return x0, y0, x1 - x0, y1 - y0
                if ext is not None: return x0, y0, emu_px(int(ext.get('cx'))), emu_px(int(ext.get('cy')))
                return x0, y0, 0, 0
            for anc in dx:
                nm = anc.find('.//' + q('cNvPr', X)); name_ = nm.get('name') if nm is not None else ''
                x0, y0, w, h = pos(anc)
                blip = anc.find('.//' + q('blip', A)); emb = blip.get('{%s}embed' % R) if blip is not None else None
                texts = []
                for sp in anc.iter(q('sp', X)):
                    for para in sp.iter(q('p', A)):
                        runs = []
                        for rn in para.findall(q('r', A)):
                            rp_ = rn.find(q('rPr', A)); tt = rn.find(q('t', A)).text or ''
                            runs.append({'t': tt, 'sz': int(rp_.get('sz', 1100)) / 100 if rp_ is not None else 11, 'b': 1 if rp_ is not None and rp_.get('b') == '1' else 0, 'i': 1 if rp_ is not None and rp_.get('i') == '1' else 0})
                        ppr = para.find(q('pPr', A)); al = ppr.get('algn') if ppr is not None else None
                        if runs: texts.append({'runs': runs, 'al': al})
                images.append({'name': name_, 'x': round(x0, 1), 'y': round(y0, 1), 'w': round(w, 1), 'h': round(h, 1), 'media': dm.get(emb), 'paras': texts})
    ps = x.find(q('pageSetup')); pm = x.find(q('pageMargins')); sp = x.find(q('sheetPr'))
    fit = sp is not None and sp.find(q('pageSetUpPr')) is not None
    return {'name': name, 'area': {'c1': c1, 'r1': r1, 'c2': c2, 'r2': r2, 'ref': f'{n2col(c1)}{r1}:{n2col(c2)}{r2}'},
            'paper': 'A4' if (ps is None or ps.get('paperSize') in (None, '9')) else ps.get('paperSize'), 'orient': (ps.get('orientation') if ps is not None else 'portrait') or 'portrait',
            'scale': int(ps.get('scale')) if ps is not None and ps.get('scale') else 100, 'fitToPage': bool(fit),
            'margins': {k: float(pm.get(k)) for k in ('left', 'right', 'top', 'bottom')} if pm is not None else {},
            'cols': cols, 'rows': rows, 'cells': cells, 'styles': styles, 'images': images,
            'widthPx': round(sum(cols), 1), 'heightPx': round(sum(rows), 1)}

if __name__ == '__main__':
    d, out = sys.argv[1], sys.argv[2]
    jobs = [
        ('RN', 'FORM RECEIVING NOTICE (AT-008R1).xlsx', 0, None),
        ('DO', 'FORM DELIVERY DOC (AT-031).xlsx', 0, None),
        ('JO', 'Form JO  (AT-009).xlsx', 0, None),
        ('RO', 'FORM REPIR ORDER (AT-TBA).xlsx', 0, None),
        ('PO', 'FORM  PURCHASE ORDER (AT-069).xlsx', 7, (1, 2, 12, 58)),
        ('RQ', 'RQ.431 - 440.xlsx', 0, (2, 1, 10, 70), [(25, 10, 48, 10)]),
        ('SQ', '2-SQ.151 - 160.xlsx', 0, None),   # template sheet SQ.151 (print area B1:J46)
    ]
    res = {}
    for key, f, idx, area, *um in jobs:
        res[key] = extract(os.path.join(d, f), idx, area, key, um[0] if um else ())
        print(key, res[key]['area']['ref'], 'cols', len(res[key]['cols']), 'rows', len(res[key]['rows']), 'cells', len(res[key]['cells']), 'w', res[key]['widthPx'], 'imgs', [(i['name'], i['media']) for i in res[key]['images']][:6])
    open(out, 'w').write('// GENERATED by tools/extract_forms.py dari FORM & SAMPLE REKAP.zip — jangan diedit manual\n/* eslint-disable */\nexport const LAYOUTS: Record<string, any> = ' + json.dumps(res, ensure_ascii=False) + '\n')
