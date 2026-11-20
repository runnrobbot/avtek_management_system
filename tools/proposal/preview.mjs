// Render tiap halaman proposal.full.html menjadi PNG untuk pengecekan visual (Chrome --remote-debugging-port=9223).
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const dir = path.dirname(fileURLToPath(import.meta.url)); const outd = path.join(dir, 'preview'); mkdirSync(outd, { recursive: true })
const tabs = await (await fetch('http://localhost:9223/json')).json()
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = {}; ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id] } }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })) })
await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 794, height: 1123, deviceScaleFactor: 1, mobile: false })
await send('Page.navigate', { url: 'file:///' + path.join(dir, 'proposal.full.html').replace(/\\/g, '/') }); await new Promise((r) => setTimeout(r, 3000))
const n = (await send('Runtime.evaluate', { expression: 'document.querySelectorAll(".page").length', returnByValue: true })).result.result.value
for (let i = 0; i < n; i++) {
  const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: i * 1122.52, width: 793.7, height: 1122.5, scale: 1 } })
  writeFileSync(path.join(outd, `p${i + 1}.png`), Buffer.from(s.result.data, 'base64'))
}
console.log('pages', n); ws.close(); process.exit(0)
