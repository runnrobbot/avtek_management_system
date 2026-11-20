// Menyusun proposal: menyisipkan screenshot (tools/proposal/shots) ke proposal.html lalu mencetaknya ke PDF via Chrome headless.
// Usage: node tools/proposal/build.mjs [output.pdf]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../..')
const out = path.resolve(root, process.argv[2] || 'Proposal Sistem Manajemen Internal AVTEK.pdf')
const MON = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const now = new Date()
let html = readFileSync(path.join(dir, 'proposal.html'), 'utf8').replace('{{date}}', `${now.getDate()} ${MON[now.getMonth()]} ${now.getFullYear()}`)
html = html.replace(/\{\{img:([\w-]+)\}\}/g, (_, n) => {
  const f = n === 'logo' ? path.join(root, 'src/assets/avtek-logo.png') : path.join(dir, 'shots', n + '.png')
  if (!existsSync(f)) throw new Error('screenshot tidak ada: ' + f)
  return 'data:image/png;base64,' + readFileSync(f).toString('base64')
})
const tmp = path.join(dir, 'proposal.full.html'); writeFileSync(tmp, html)
const chrome = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--virtual-time-budget=8000', `--print-to-pdf=${out}`, 'file:///' + tmp.replace(/\\/g, '/')], { stdio: 'inherit' })
console.log('PDF:', out)
