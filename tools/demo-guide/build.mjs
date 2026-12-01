// Membuat "Panduan Demo AVIMS.pdf" dari tools/demo-guide/guide.html lewat Chrome headless (DevTools Protocol).
// Jalankan: node tools/demo-guide/build.mjs   (Chrome harus terpasang; gambar di tools/demo-guide/img/)
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SRC = path.join(import.meta.dirname, 'guide.html')
const OUT = path.join(ROOT, 'Panduan Demo AVIMS.pdf')
const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p))
if (!CHROME) throw new Error('Chrome tidak ditemukan. Set variabel CHROME ke lokasi chrome.exe.')

const port = 9300 + Math.floor(Math.random() * 400)
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'avims-guide-'))}`, 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let tabs
for (let i = 0; i < 80 && !tabs; i++) { await sleep(250); tabs = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null) }
if (!tabs) throw new Error('Chrome tidak merespons.')
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r))
let id = 0; const pend = {}
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id] } }
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })) })
await send('Page.enable')
await send('Page.navigate', { url: pathToFileURL(SRC).href }); await sleep(2500)
const footer = `<div style="width:100%;font-family:Segoe UI,Arial;font-size:7.5px;color:#8a8a8a;padding:0 14mm;display:flex;justify-content:space-between">
  <span>AVIMS · Panduan Demo Simulasi Alur Lintas Divisi</span><span>Halaman <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
const r = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<div></div>', footerTemplate: footer })
if (!r.result) throw new Error(JSON.stringify(r.error))
writeFileSync(OUT, Buffer.from(r.result.data, 'base64'))
console.log('PDF:', OUT)
ws.close(); chrome.kill(); process.exit(0)
