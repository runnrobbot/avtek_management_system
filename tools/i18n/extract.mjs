// Mengumpulkan semua teks tampilan (UI) dari kode sumber untuk kamus terjemahan EN.
// Jalankan: node tools/i18n/extract.mjs  → menulis tools/i18n/strings.json
// Hasil dipakai untuk memeriksa teks yang belum punya terjemahan di src/i18n/en.ts (lihat tests/i18n.test.ts).
import ts from 'typescript'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
// Layar login/daftar akun selalu berbahasa Inggris (translate="no"), jadi tidak masuk kamus.
const SKIP_DIRS = ['src/pages/auth/AuthScreens.tsx', 'src/auth/AuthProvider.tsx', 'src/i18n', 'src/forms', 'src/print/build.ts', 'src/print/pages.ts', 'src/print/sample.ts', 'src/print/Docs.tsx', 'src/print/PdrDoc.tsx', 'src/print/EximDoc.tsx', 'src/print/PoDoc.tsx', 'src/lib/types.ts', 'src/lib/supabase.ts', 'src/vite-env.d.ts',
  // isi XML file Excel, bukan teks tampilan (pesan galatnya tetap diterjemahkan lewat en.json)
  'src/lib/xlsx.ts', 'src/lib/xlsxReport.ts']
// argumen fungsi/properti yang berisi nama teknis, bukan teks tampilan
const TECH_CALLS = new Set(['from', 'select', 'eq', 'neq', 'in', 'is', 'not', 'order', 'or', 'ilike', 'like', 'gte', 'lte', 'gt', 'lt', 'rpc', 'mayRead', 'cx', 'import', 'require', 'getItem', 'setItem', 'removeItem', 'get', 'set', 'has', 'startsWith', 'endsWith', 'includes', 'split', 'join', 'replace', 'test', 'match', 'querySelector', 'querySelectorAll', 'addEventListener', 'removeEventListener', 'createElement', 'getAttribute', 'setAttribute', 'useServerTable', 'listAll', 'count', 'many', 'one', 'toLocaleString', 'toFixed', 'padStart', 'slice', 'canRead', 'canDo', 'nav', 'navigate', 'Navigate', 'uploadAttachment', 'listAttachments', 'toString', 'localeCompare', 'Error'])
const TECH_KEYS = new Set(['className', 'key', 'to', 'href', 'id', 'type', 'table', 'col', 'sortKey', 'searchCols', 'select', 'kind', 'icon', 'read', 'role', 'v', 'tone', 'size', 'align', 'mobile', 'mode', 'path', 'element', 'docType', 'by', 'inputMode', 'autoComplete', 'accept', 'target', 'rel', 'method', 'fn', 'variant', 'layoutId', 'ease', 'transition', 'animate', 'initial', 'exit', 'style', 'fill', 'stroke', 'd', 'viewBox', 'xmlns', 'src', 'loading', 'decoding', 'sortCol', 'field', 'column', 'format', 'pattern', 'step', 'min', 'max', 'lang', 'dir', 'htmlFor', 'width', 'height', 'code', 'doc', 'eqKey', 'filterKey', 'storageKey', 'kindKey'])

const looksText = (s, jsx = false) => {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length < 2 || !/[A-Za-z]/.test(t)) return false
  if (!jsx && /^[a-z0-9_.:/,-]+$/.test(t)) return false                     // identifier / route / key / daftar kolom
  if (/^[A-Z0-9_]+$/.test(t) && t.length <= 4) return false          // kode singkat (PO, RO, MT)
  if (/^(https?:|\/|#|@|data:|\.\/)/.test(t)) return false
  if (/^[\w-]+(\s+[\w-:/[\]().%]+)*$/.test(t) && /\b(px|py|mt|mb|ml|mr|bg|text|flex|grid|rounded|border|gap|w|h|items|justify)-/.test(t)) return false   // kelas CSS
  return true
}

function files(dir) {
  const out = []
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f); const rel = path.relative(ROOT, p).replace(/\\/g, '/')
    if (SKIP_DIRS.some((s) => rel === s || rel.startsWith(s + '/'))) continue
    if (statSync(p).isDirectory()) out.push(...files(p))
    else if (/\.(tsx?|mjs)$/.test(f) && !/\.d\.ts$/.test(f)) out.push(p)
  }
  return out
}

const found = new Map()   // text -> { pattern, files:Set }
const add = (text, file, pattern = false, jsx = false) => {
  const t = text.replace(/\s+/g, ' ').trim(); if (!looksText(t, jsx)) return
  const e = found.get(t) ?? { pattern, files: new Set() }; e.files.add(file); found.set(t, e)
}

function callName(n) {
  const e = n.expression
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return ''
}
function technical(node) {
  // naik ke parent: abaikan bila string adalah argumen pemanggilan teknis, nilai properti teknis, atau kelas CSS
  let n = node, p = node.parent
  while (p && (ts.isConditionalExpression(p) || ts.isBinaryExpression(p) || ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isAsExpression(p))) { n = p; p = p.parent }
  if (!p) return false
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isExternalModuleReference(p)) return true
  if (ts.isCallExpression(p) && p.arguments.includes(n) && TECH_CALLS.has(callName(p))) return true
  if (ts.isPropertyAssignment(p) && p.initializer === n) { const k = p.name.getText().replace(/['"]/g, ''); if (TECH_KEYS.has(k)) return true }
  if (ts.isJsxAttribute(p)) { const k = p.name.getText(); if (TECH_KEYS.has(k) || k.startsWith('data-')) return true }
  if (ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent)) { const k = p.parent.name.getText(); if (TECH_KEYS.has(k) || k.startsWith('data-')) return true }
  if (ts.isElementAccessExpression(p)) return true
  if (ts.isCaseClause(p) || (ts.isBinaryExpression(node.parent) && /^(===|!==|==|!=)$/.test(node.parent.operatorToken.getText()))) return true
  if (ts.isPropertyAssignment(p) && p.name === n) return true
  return false
}

for (const file of files(path.join(ROOT, 'src'))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/')
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = (n) => {
    if (ts.isJsxText(n)) add(n.text, rel, false, true)
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (!technical(n)) add(n.text, rel) }
    else if (ts.isTemplateExpression(n)) {
      if (!technical(n)) {
        const parts = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)]
        const tpl = parts.map((p, i) => (i === 0 ? p : `{${i - 1}}${p}`)).join('')
        if (parts.some((p) => /[A-Za-z]{3}/.test(p))) add(tpl, rel, true)
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}

// Pesan aturan bisnis dari server (_fail / format) — versi fungsi terakhir di migration.
for (const f of readdirSync(path.join(ROOT, 'supabase/migrations')).sort()) {
  const sql = readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')
  for (const m of sql.matchAll(/(?:_fail\(|format\(|raise exception )\s*'((?:[^']|'')+)'/g)) {
    const raw = m[1].replace(/''/g, "'")
    let i = 0; const tpl = raw.replace(/%s/g, () => `{${i++}}`)
    add(tpl, 'supabase/' + f, i > 0)
  }
}

const list = [...found.entries()].map(([text, e]) => ({ text, pattern: e.pattern, files: [...e.files].sort() })).sort((a, b) => a.text.localeCompare(b.text))

if (process.argv.includes('--check')) {
  // Teks yang belum ada di kamus EN (src/i18n/en.json) dan belum ditandai "sudah bahasa Inggris / kode" (tools/i18n/same.json).
  const en = JSON.parse(readFileSync(path.join(ROOT, 'src/i18n/en.json'), 'utf8'))
  const same = new Set(JSON.parse(readFileSync(path.join(ROOT, 'tools/i18n/same.json'), 'utf8')))
  const missing = list.filter((x) => !(x.text in en) && !same.has(x.text) && !/^(create|alter|grant|revoke|drop) /.test(x.text))
  for (const m of missing) console.log(`${m.text}\t${m.files.join(', ')}`)
  console.log(`${missing.length} teks belum diterjemahkan.`)
  process.exit(missing.length ? 1 : 0)
}
writeFileSync(path.join(ROOT, 'tools/i18n/strings.json'), JSON.stringify(list, null, 1))
console.log(`${list.length} teks (${list.filter((x) => x.pattern).length} pola).`)
