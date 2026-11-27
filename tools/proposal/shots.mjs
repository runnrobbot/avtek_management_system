// Mengambil screenshot aplikasi untuk proposal via Chrome DevTools Protocol (Chrome --remote-debugging-port=9223).
// Prasyarat: demo-stub.mjs berjalan (:54321) dan `vite preview` build proposal berjalan.
import { mkdirSync, writeFileSync } from 'node:fs'
const BASE = process.argv[2] || 'http://localhost:4174'
const out = new URL('./shots/', import.meta.url); mkdirSync(out, { recursive: true })
const tabs = await (await fetch('http://localhost:9223/json')).json()
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = {}
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id] } }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
await send('Runtime.enable'); await send('Page.enable')
const session = { access_token: 'stub', refresh_token: 'stub', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: '00000000-0000-0000-0000-000000000001', email: 'manager@avtektransutama.com', aud: 'authenticated', role: 'authenticated' } }
const inject = await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('sb-localhost-auth-token', ${JSON.stringify(JSON.stringify(session))})` })
const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(new URL(name + '.png', out), Buffer.from(s.result.data, 'base64')); console.log('shot', name) }
const view = (w, h, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1.5, mobile })
const go = async (path, wait = 1800) => { await send('Page.navigate', { url: BASE + path }); await sleep(wait) }
const click = (text) => ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === ${JSON.stringify(text)}); if (b) b.click(); return !!b })()`)

await view(1440, 900)
const pages = [['dashboard', '/'], ['sq-list', '/sales/sq'], ['rq-list', '/sales/rq'], ['sq-detail', '/sales/q/b0000000-0000-0000-0000-000000000001'],
  ['mt-list', '/mt'], ['mt-detail', '/mt/f0000000-0000-0000-0000-000000000001'], ['stock', '/stock'], ['us', '/us'], ['po-list', '/purchasing/po'],
  ['receiving', '/receiving'], ['ledger', '/ledger'], ['audit', '/audit'], ['part-numbers', '/master/part-numbers'], ['jo', '/jo'], ['ro-new', '/purchasing/ro/new']]
for (const [n, p] of pages) { await go(p); await shot(n) }
await go('/sales/q/b0000000-0000-0000-0000-000000000001'); console.log('print btn', await click('Preview & Cetak')); await sleep(2500); await shot('sq-print')
// halaman tambahan: Quality System, PDR, Exim PO, akses per divisi
const scrollTo = (text) => ev(`(() => { const el = [...document.querySelectorAll('h2,h3,p,span,div')].find((x) => x.children.length === 0 && x.innerText?.trim().toUpperCase() === ${JSON.stringify(text.toUpperCase())}); if (el) { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -90) } return !!el })()`)
await go('/quality/authorization'); await shot('quality-auth')
await go('/pdr/r0000000-0000-0000-0000-000000000001'); await shot('pdr-detail')
console.log('pdr print', await click('Preview & Cetak')); await sleep(2500); await shot('pdr-print')
await go('/purchasing/po/h0000000-0000-0000-0000-000000000001'); console.log('exim', await scrollTo('Export / Import (Exim)')); await sleep(500); await shot('po-exim')
await go('/admin/users', 2500); await ev(`[...document.querySelectorAll('[role=tab]')].find((x) => x.innerText.trim() === 'Production')?.click()`); console.log('akses', await scrollTo('Akses halaman per divisi')); await sleep(600); await shot('access')
await view(390, 844, true)
for (const [n, p] of [['phone-dashboard', '/'], ['phone-mt', '/mt'], ['phone-us', '/us']]) { await go(p); await shot(n) }
await view(1440, 900)
await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: inject.result.identifier })
await ev('localStorage.clear()'); await go('/', 4500); await shot('login')
ws.close(); process.exit(0)
