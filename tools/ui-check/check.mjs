// Pemeriksaan responsive via Chrome DevTools Protocol (Chrome headless --remote-debugging-port=9222).
// Prasyarat: stub-supabase.mjs berjalan, dan `vite preview` dari build dengan VITE_SUPABASE_URL=http://localhost:54321.
// Mengukur overflow horizontal halaman, error konsol, dan menyimpan screenshot ke tools/ui-check/out/.
import { mkdirSync, writeFileSync } from 'node:fs'

const BASE = process.argv[2] || 'http://localhost:4173'
const ROUTES = (process.argv[3] || '/,/mt,/mt/new,/receiving/new,/stock,/us,/master/part-numbers,/purchasing/po/new,/notes').split(',')
const VIEWPORTS = [['phone', 390, 844, true], ['tablet', 820, 1180, true], ['laptop', 1366, 768, false], ['desktop', 1920, 1080, false]]
const out = new URL('./out/', import.meta.url); mkdirSync(out, { recursive: true })

const tabs = await (await fetch('http://localhost:9222/json')).json()
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = {}; const errs = []
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id] } else if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description?.slice(0, 200)); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push(m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 200)) }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result.result.value
await send('Runtime.enable'); await send('Page.enable')
// Sesi uji disuntikkan ke localStorage (format supabase-js) agar layar setelah login dapat dirender terhadap stub.
const session = { access_token: 'stub', refresh_token: 'stub', token_type: 'bearer', expires_in: 3600 * 24, expires_at: Math.floor(Date.now() / 1000) + 3600 * 24, user: { id: '00000000-0000-0000-0000-000000000001', email: 'uji@avtek.local', aud: 'authenticated', role: 'authenticated' } }
await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('sb-localhost-auth-token', ${JSON.stringify(JSON.stringify(session))})` })

let fail = 0
for (const [name, w, h, mobile] of VIEWPORTS) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile })
  for (const r of ROUTES) {
    errs.length = 0
    await send('Page.navigate', { url: BASE + r }); await sleep(1600)
    const m = await ev(`({ sw: document.documentElement.scrollWidth, iw: innerWidth, text: (document.querySelector('main')||document.body).innerText.slice(0,80).replace(/\\s+/g,' '), sidebar: !!document.querySelector('aside') && getComputedStyle(document.querySelector('aside')).display !== 'none', bottomNav: !!document.querySelector('nav[aria-label="Navigasi utama"]') && getComputedStyle(document.querySelector('nav[aria-label="Navigasi utama"]')).display !== 'none' })`)
    const overflow = m.sw > m.iw + 1
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(new URL(`${name}${r.replace(/\//g, '_') || '_root'}.png`, out), Buffer.from(shot.result.data, 'base64'))
    const ok = !overflow && errs.length === 0
    if (!ok) fail++
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(7)} ${r.padEnd(24)} scrollW=${m.sw}/${m.iw} sidebar=${m.sidebar} bottomNav=${m.bottomNav} ${errs.length ? 'ERR ' + errs.join(' | ') : ''} :: ${m.text}`)
  }
}
console.log(fail ? `GAGAL: ${fail}` : 'SEMUA OK'); ws.close(); process.exit(fail ? 1 : 0)
