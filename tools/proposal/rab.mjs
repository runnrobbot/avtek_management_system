// Menyusun RAB (Rencana Anggaran Biaya) Sistem Manajemen Internal AVTEK lalu mencetaknya ke PDF via Chrome headless.
// Semua angka dihitung di sini dari konstanta di bawah agar subtotal dan total selalu konsisten.
// Usage: node tools/proposal/rab.mjs [output.pdf]
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dir, '../..')
const out = path.resolve(root, process.argv[2] || 'RAB Sistem Manajemen Internal AVTEK.pdf')

// ---------------- Asumsi anggaran ----------------
const KURS_REF = { rate: 18252, src: 'JISDOR Bank Indonesia, 18 November 2026' }
const KURS = 18500            // kurs anggaran (dibulatkan ke atas sebagai cadangan selisih kurs & kurs kartu bank)
const BULAN = 12
const JASA = [
  ['Analisis kebutuhan & penyesuaian alur kerja', 'Pemetaan alur kerja tiap divisi dan penyesuaian dengan prosedur, form AT, dan Completion Guide yang berlaku.', 2_000_000],
  ['Perancangan database, hak akses & keamanan data', 'Struktur data terpusat, hak akses per divisi (termasuk pengaturan halaman on/off oleh Maintenance Manager), dan audit trail.', 3_000_000],
  ['Modul Sales & Master Data', 'Request Quotation, Sales Quotation, approval customer, Master Part Number, dan Master Customer.', 3_000_000],
  ['Modul Inventory & Pengadaan', 'Material Ticket, Purchase Order, Repair Order, Receiving Notice, Pick List & Return, Delivery Order, Stock Ledger, data Export/Import, dan rekap PO/RO.', 5_500_000],
  ['Modul US Component & Job Order', 'Monitoring komponen customer dari penerimaan, pengerjaan, hingga pengiriman kembali.', 2_500_000],
  ['Modul Quality System & PDR', 'Product Discrepancy Report (AT-059R1) serta enam register Quality: authorized personnel, mechanic qualification, training, experience, audit, dan AVL/ASL, lengkap dengan monitoring masa berlaku.', 3_000_000],
  ['Cetak dokumen sesuai format form AT', 'Sepuluh form (RQ, SQ, MT, PO, RO, RN, Pick List, DO, JO, PDR) dicetak / disimpan PDF dengan format form resmi dan isian dari data sebenarnya.', 2_500_000],
  ['Pengujian, instalasi & pelatihan pengguna', 'Uji alur kerja menyeluruh, pemasangan di server, serta pelatihan bagi pengguna tiap divisi.', 2_000_000],
  ['Pendampingan awal penggunaan', 'Pendampingan dan perbaikan penyesuaian pada masa awal sistem digunakan.', 1_500_000],
]
const OPS = [
  { name: 'Vercel (paket berbayar)', fn: 'Server tempat aplikasi berjalan dan dapat diakses melalui browser oleh seluruh pengguna.', usd: 35 },
  { name: 'Domain', fn: 'Alamat website resmi aplikasi (contoh: sistem.avtektransutama.com).', usd: 12 },
  { name: 'Supabase (paket Lite)', fn: 'Database terpusat, login pengguna, dan penyimpanan dokumen/lampiran beserta backup.', usd: 50 },
]

// ---------------- Perhitungan ----------------
const totalJasa = JASA.reduce((s, x) => s + x[2], 0)
for (const o of OPS) { o.idrMonth = o.usd * KURS; o.idrYear = o.idrMonth * BULAN; o.usdYear = o.usd * BULAN }
const opsUsdMonth = OPS.reduce((s, o) => s + o.usd, 0)
const opsIdrMonth = OPS.reduce((s, o) => s + o.idrMonth, 0)
const opsIdrYear = OPS.reduce((s, o) => s + o.idrYear, 0)
const opsUsdYear = opsUsdMonth * BULAN
const totalY1 = totalJasa + opsIdrYear
if (totalJasa !== 25_000_000) throw new Error('Total biaya jasa harus Rp25.000.000, sekarang ' + totalJasa)

const rp = (n) => 'Rp' + Math.round(n).toLocaleString('id-ID')
const usd = (n) => 'US$' + n.toLocaleString('en-US')
const MON = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const now = new Date()
const tgl = `${now.getDate()} ${MON[now.getMonth()]} ${now.getFullYear()}`
const terbilang = (n) => {
  const s = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']
  const f = (x) => x < 12 ? s[x] : x < 20 ? f(x - 10) + ' belas' : x < 100 ? f(Math.floor(x / 10)) + ' puluh' + (x % 10 ? ' ' + f(x % 10) : '')
    : x < 200 ? 'seratus' + (x - 100 ? ' ' + f(x - 100) : '') : x < 1000 ? f(Math.floor(x / 100)) + ' ratus' + (x % 100 ? ' ' + f(x % 100) : '')
    : x < 2000 ? 'seribu' + (x - 1000 ? ' ' + f(x - 1000) : '') : x < 1e6 ? f(Math.floor(x / 1000)) + ' ribu' + (x % 1000 ? ' ' + f(x % 1000) : '')
    : f(Math.floor(x / 1e6)) + ' juta' + (x % 1e6 ? ' ' + f(x % 1e6) : '')
  const t = f(n).trim(); return t.charAt(0).toUpperCase() + t.slice(1) + ' rupiah'
}
const logo = 'data:image/png;base64,' + readFileSync(path.join(root, 'src/assets/avtek-logo.png')).toString('base64')

const hdr = (t) => `<div class="hdr"><div class="l"><i></i>RENCANA ANGGARAN BIAYA</div><div>${t}</div></div>`
const ftr = `<div class="ftr"><span>PT Avtek Transutama · Sistem Manajemen Internal</span><span>Halaman <span class="pn"></span></span><div class="stripe"></div></div>`

const monthRows = Array.from({ length: BULAN }, (_, i) => `<tr class="tight"><td class="c">Bulan ke-${i + 1}</td>${OPS.map((o) => `<td class="r">${rp(o.idrMonth)}</td>`).join('')}<td class="r"><b>${rp(opsIdrMonth)}</b></td><td class="r">${rp(opsIdrMonth * (i + 1))}</td></tr>`).join('')

const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>RAB Sistem Manajemen Internal AVTEK</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@300;500;700;800&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 0; }
  :root { --t: #3a3a3a; --t6: #555; --t5: #6b6b6b; --line: #f1dccf; --soft: #fdf2ec; --soft2: #fff8f4; --brand: #e0662f; --brand6: #c8531f; --brand7: #a6431a; --brand3: #f0a078; }
  * { box-sizing: border-box; } html, body { margin: 0; padding: 0; }
  body { counter-reset: pg; font-family: Inter, Arial, sans-serif; color: var(--t); font-size: 10pt; line-height: 1.55; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  h1, h2, h3, h4, .disp { font-family: Montserrat, Inter, Arial, sans-serif; }
  .page { width: 210mm; height: 297mm; position: relative; overflow: hidden; page-break-after: always; background: #fff; counter-increment: pg; }
  .page:last-child { page-break-after: auto; }
  .bars { position: absolute; display: flex; gap: 7mm; transform: skewX(-28deg); }
  .bars i { display: block; height: 100%; background: var(--brand); border-radius: 1mm; }
  .bars i:nth-child(2) { background: var(--brand3); opacity: .6; }
  /* cover */
  .cover { background: linear-gradient(150deg, #fff 0%, #fff 45%, var(--soft) 75%, #fbe2d4 100%); }
  .cover .bars { right: 4mm; top: 0; height: 297mm; } .cover .bars i { width: 13mm; } .cover .bars i:nth-child(2) { width: 5mm; }
  .cover .logo { position: absolute; left: 22mm; top: 24mm; display: flex; align-items: center; gap: 4mm; }
  .cover .logo span { width: 22mm; height: 22mm; border-radius: 5mm; background: #fff; display: grid; place-items: center; box-shadow: 0 1.5mm 5mm rgba(224,102,47,.18); }
  .cover .logo img { width: 17mm; } .cover .logo b { font: 800 14pt Montserrat; letter-spacing: .3em; color: var(--brand6); }
  .cover .kicker { position: absolute; left: 22mm; top: 86mm; font: 700 9.5pt Montserrat; letter-spacing: .35em; color: var(--brand); }
  .cover h1 { position: absolute; left: 22mm; top: 96mm; width: 150mm; margin: 0; font-size: 27pt; line-height: 1.12; font-weight: 300; color: var(--brand7); }
  .cover h1 b { font-weight: 800; color: var(--brand); }
  .cover .sub { position: absolute; left: 22mm; top: 150mm; width: 112mm; font-size: 11.5pt; color: var(--t6); }
  .cover .meta { position: absolute; left: 22mm; bottom: 28mm; font-size: 10pt; color: var(--t5); background: rgba(255,255,255,.85); border-left: 1.4mm solid var(--brand); padding: 3mm 5mm; border-radius: 0 3mm 3mm 0; }
  .cover .meta b { color: var(--t); } .cover .meta div + div { margin-top: 1.5mm; }
  .cover .base { position: absolute; left: 0; bottom: 0; width: 100%; height: 5mm; background: linear-gradient(90deg, var(--brand), var(--brand3)); }
  /* content */
  .content { padding: 21mm 18mm 18mm; }
  .hdr { position: absolute; left: 0; top: 0; width: 100%; height: 12mm; display: flex; align-items: center; justify-content: space-between; padding: 0 18mm; font: 600 7.5pt Montserrat; letter-spacing: .25em; color: var(--brand7); border-bottom: 1.2pt solid var(--brand); }
  .hdr .l { display: flex; align-items: center; gap: 3mm; } .hdr .l i { width: 1.4mm; height: 4.5mm; background: var(--brand); border-radius: 1mm; display: inline-block; }
  .ftr { position: absolute; left: 18mm; right: 18mm; bottom: 8mm; display: flex; justify-content: space-between; font-size: 7.5pt; color: var(--t5); }
  .ftr .pn::before { content: counter(pg); }
  .sec { font: 700 8pt Montserrat; letter-spacing: .3em; color: var(--brand); text-transform: uppercase; margin: 0 0 1.5mm; }
  h2 { font-size: 18pt; margin: 0 0 4mm; color: var(--brand7); font-weight: 800; line-height: 1.2; }
  h3 { font-size: 11pt; margin: 6mm 0 2mm; color: var(--brand7); font-weight: 700; }
  p { margin: 0 0 3mm; } .lead { font-size: 11pt; color: var(--t6); }
  ul { margin: 0 0 3mm; padding-left: 5mm; } li { margin-bottom: 1.2mm; }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; margin: 5mm 0; }
  .card { border: 1px solid var(--line); border-radius: 3mm; padding: 4mm; background: #fff; }
  .card small { display: block; font: 600 7.5pt Montserrat; letter-spacing: .12em; text-transform: uppercase; color: var(--t5); }
  .card .v { font: 800 15pt Montserrat; color: var(--brand6); margin: 1.5mm 0 1mm; white-space: nowrap; }
  .card p { margin: 0; font-size: 8.5pt; color: var(--t5); }
  .card.hl { background: var(--brand); border-color: var(--brand); } .card.hl small, .card.hl p { color: #fff3ec; } .card.hl .v { color: #fff; }
  .callout { background: var(--soft); border-left: 1.4mm solid var(--brand); border-radius: 0 3mm 3mm 0; padding: 3mm 5mm; margin: 4mm 0; font-size: 9.5pt; }
  table.t { width: 100%; border-collapse: collapse; font-size: 8.8pt; margin: 2mm 0 3mm; }
  table.t th { background: var(--brand); color: #fff; text-align: left; font: 600 7.8pt Montserrat; letter-spacing: .04em; padding: 2.2mm 2.6mm; }
  table.t td { border-bottom: 1px solid var(--line); padding: 1.9mm 2.6mm; vertical-align: top; }
  table.t tr:nth-child(even) td { background: var(--soft2); }
  table.t .r { text-align: right; white-space: nowrap; } table.t .c { text-align: center; white-space: nowrap; }
  table.t td small { display: block; color: var(--t5); font-size: 8pt; margin-top: .4mm; }
  table.t tr.tight td { padding: 1.25mm 2.6mm; }
  table.t tr.sum td { background: var(--soft) !important; font-weight: 700; color: var(--brand7); border-top: 1.2pt solid var(--brand); }
  table.t tr.grand td { background: var(--brand) !important; color: #fff; font: 700 9.5pt Montserrat; }
  .tb { font-size: 9pt; color: var(--t6); font-style: italic; margin-top: -1mm; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 20mm; margin-top: 8mm; text-align: center; font-size: 9.5pt; }
  .sign .line { height: 26mm; border-bottom: 1px solid var(--t6); margin: 2mm 6mm 2mm; }
  .sign small { color: var(--t5); }
</style></head><body>

<section class="page cover">
  <div class="bars"><i></i><i></i><i></i></div>
  <div class="logo"><span><img src="${logo}" alt=""></span><b>AVTEK</b></div>
  <div class="kicker">PENGAJUAN ANGGARAN</div>
  <h1>Rencana Anggaran Biaya<br><b>Sistem Manajemen<br>Internal AVTEK</b></h1>
  <div class="sub">Rincian biaya jasa pembuatan sistem dan biaya operasional layanan selama satu tahun pertama penggunaan.</div>
  <div class="meta">
    <div>Ditujukan kepada: <b>Bapak Donny</b> · Manajemen PT Avtek Transutama</div>
    <div>Tanggal: <b>${tgl}</b></div>
    <div>Diajukan oleh: <b>..............................</b></div>
  </div>
  <div class="base"></div>
</section>

<section class="page content">
  ${hdr('PENGANTAR & RINGKASAN')}
  <div class="sec">01 · Pengantar</div>
  <h2>Ringkasan Pengajuan</h2>
  <p class="lead">Dokumen ini menyampaikan rencana anggaran untuk penerapan Sistem Manajemen Internal AVTEK, yaitu aplikasi yang menyatukan proses quotation, permintaan material, pengadaan, penerimaan barang, stok, US Component, Quality System, hingga pengiriman dalam satu sistem yang dapat diakses melalui browser.</p>
  <p>Sesuai arahan Bapak Donny, anggaran disusun dalam dua bagian:</p>
  <ul>
    <li><b>Biaya jasa</b> pembuatan dan penerapan sistem, dibayarkan satu kali.</li>
    <li><b>Biaya operasional</b> layanan pendukung (server aplikasi, domain, dan database) yang dibayarkan per bulan kepada penyedia layanan. Pada pengajuan ini dihitung untuk 12 bulan pertama.</li>
  </ul>
  <div class="cards">
    <div class="card"><small>Biaya jasa</small><div class="v">${rp(totalJasa)}</div><p>Dibayarkan satu kali</p></div>
    <div class="card"><small>Operasional 12 bulan</small><div class="v">${rp(opsIdrYear)}</div><p>${rp(opsIdrMonth)} per bulan</p></div>
    <div class="card hl"><small>Total tahun pertama</small><div class="v">${rp(totalY1)}</div><p>Jasa + operasional 12 bulan</p></div>
  </div>
  <h3>Manfaat bagi perusahaan</h3>
  <ul>
    <li>Seluruh dokumen (RQ, SQ, MT, PO, RO, RN, Pick List, DO, JO, PDR) tercatat di satu tempat dan dapat ditelusuri kembali kapan saja.</li>
    <li>Kualifikasi personel, training, temuan audit, dan daftar vendor (AVL/ASL) dipantau masa berlakunya melalui Quality System.</li>
    <li>Dokumen dicetak dengan format yang sama seperti form AT yang berlaku, sehingga tidak ada perubahan kebiasaan kerja di lapangan.</li>
    <li>Stok material dan posisi komponen customer dapat dipantau secara langsung oleh manajemen.</li>
    <li>Setiap pengguna hanya dapat mengakses menu sesuai jabatannya, dan setiap perubahan data tercatat siapa dan kapan melakukannya.</li>
    <li>Data tersimpan di server penyedia layanan dengan backup rutin, tidak bergantung pada satu komputer kantor.</li>
  </ul>
  <div class="callout"><b>Dasar kurs.</b> Biaya layanan dalam dolar Amerika dikonversi dengan kurs anggaran <b>${rp(KURS)} per US$1</b>. Kurs referensi ${KURS_REF.src} tercatat ${rp(KURS_REF.rate)}; selisihnya disiapkan sebagai cadangan pergerakan kurs dan kurs transaksi kartu bank.</div>
  ${ftr}
</section>

<section class="page content">
  ${hdr('RINCIAN BIAYA')}
  <div class="sec">02 · Biaya Jasa</div>
  <h2>Rincian Biaya Jasa Pembuatan Sistem</h2>
  <p>Biaya jasa mencakup seluruh pekerjaan dari tahap analisis sampai sistem siap digunakan, dikerjakan langsung oleh pengaju.</p>
  <table class="t">
    <tr><th style="width:8mm" class="c">No</th><th>Uraian pekerjaan</th><th style="width:32mm" class="r">Biaya</th></tr>
    ${JASA.map(([n, d, v], i) => `<tr><td class="c">${i + 1}</td><td><b>${n}</b><small>${d}</small></td><td class="r">${rp(v)}</td></tr>`).join('')}
    <tr class="sum"><td></td><td>Total biaya jasa (satu kali bayar)</td><td class="r">${rp(totalJasa)}</td></tr>
  </table>
  <p class="tb">Terbilang: ${terbilang(totalJasa)}.</p>
  <div class="callout">Biaya jasa bersifat satu kali dan tidak berulang pada tahun berikutnya. Setelah sistem diserahterimakan, perusahaan hanya menanggung biaya operasional layanan pada bagian berikut.</div>
  ${ftr}
</section>

<section class="page content">
  ${hdr('BIAYA OPERASIONAL')}
  <div class="sec">03 · Biaya Operasional</div>
  <h2>Rincian Biaya Layanan per Bulan</h2>
  <table class="t">
    <tr><th style="width:8mm" class="c">No</th><th>Layanan & kegunaan</th><th class="r">Harga / bulan</th><th class="r">Rupiah / bulan</th><th class="c">Durasi</th><th class="r">Total 12 bulan</th></tr>
    ${OPS.map((o, i) => `<tr><td class="c">${i + 1}</td><td><b>${o.name}</b><small>${o.fn}</small></td><td class="r">${usd(o.usd)}</td><td class="r">${rp(o.idrMonth)}</td><td class="c">${BULAN} bulan</td><td class="r">${rp(o.idrYear)}</td></tr>`).join('')}
    <tr class="sum"><td></td><td>Total biaya operasional</td><td class="r">${usd(opsUsdMonth)}</td><td class="r">${rp(opsIdrMonth)}</td><td class="c">${BULAN} bulan</td><td class="r">${rp(opsIdrYear)}</td></tr>
  </table>
  <p class="tb">Setara ${usd(opsUsdYear)} per tahun. Terbilang: ${terbilang(opsIdrYear)}.</p>
  <div class="sec" style="margin-top:6mm">04 · Rincian Bulanan</div>
  <h2>Jadwal Biaya Operasional 12 Bulan</h2>
  <p>Biaya layanan ditagihkan oleh penyedia setiap bulan. Tabel berikut menunjukkan kebutuhan dana per bulan dan akumulasinya selama tahun pertama.</p>
  <table class="t">
    <tr><th class="c">Periode</th>${OPS.map((o) => `<th class="r">${o.name.replace(/ \(.*\)/, '')}</th>`).join('')}<th class="r">Total / bulan</th><th class="r">Akumulasi</th></tr>
    ${monthRows}
    <tr class="sum"><td class="c">Total</td>${OPS.map((o) => `<td class="r">${rp(o.idrYear)}</td>`).join('')}<td class="r">${rp(opsIdrYear)}</td><td class="r"></td></tr>
  </table>
  ${ftr}
</section>

<section class="page content">
  ${hdr('REKAPITULASI & PERSETUJUAN')}
  <div class="sec">05 · Rekapitulasi</div>
  <h2>Rekapitulasi Anggaran Tahun Pertama</h2>
  <table class="t">
    <tr><th style="width:8mm" class="c">No</th><th>Komponen biaya</th><th class="c">Sifat</th><th class="r">Jumlah</th></tr>
    <tr><td class="c">1</td><td><b>Biaya jasa pembuatan & penerapan sistem</b></td><td class="c">Satu kali</td><td class="r">${rp(totalJasa)}</td></tr>
    ${OPS.map((o, i) => `<tr><td class="c">${i + 2}</td><td><b>${o.name}</b><small>${usd(o.usd)} × ${BULAN} bulan × ${rp(KURS)}</small></td><td class="c">Bulanan</td><td class="r">${rp(o.idrYear)}</td></tr>`).join('')}
    <tr class="grand"><td></td><td>Total anggaran tahun pertama</td><td></td><td class="r">${rp(totalY1)}</td></tr>
  </table>
  <p class="tb">Terbilang: ${terbilang(totalY1)}.</p>
  <h3>Catatan</h3>
  <ul>
    <li>Mulai tahun kedua, perusahaan hanya menanggung biaya operasional sebesar <b>${rp(opsIdrYear)} per tahun</b> (${rp(opsIdrMonth)} per bulan), dengan asumsi harga layanan dan kurs tidak berubah. Biaya jasa tidak berulang.</li>
    <li>Biaya operasional dibayarkan langsung kepada penyedia layanan (Vercel, penyedia domain, dan Supabase) atas nama perusahaan, sehingga akun dan data sepenuhnya dimiliki PT Avtek Transutama.</li>
    <li>Nilai rupiah dapat berbeda mengikuti kurs pada saat pembayaran. Kurs anggaran ${rp(KURS)} sudah memuat cadangan di atas kurs referensi.</li>
    <li>Harga mengikuti paket layanan yang tercantum pada saat pengajuan, belum termasuk pajak atau biaya transaksi bank yang mungkin dikenakan.</li>
  </ul>
  <div class="sign">
    <div>Diajukan oleh,<div class="line"></div><b>..............................</b><br><small>Tanggal: ...................</small></div>
    <div>Disetujui oleh,<div class="line"></div><b>Bapak Donny</b><br><small>Manajemen PT Avtek Transutama</small></div>
  </div>
  ${ftr}
</section>
</body></html>`

const tmp = path.join(dir, 'rab.full.html'); writeFileSync(tmp, html)
const chrome = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--virtual-time-budget=8000', `--print-to-pdf=${out}`, 'file:///' + tmp.replace(/\\/g, '/')], { stdio: 'inherit' })
console.log({ totalJasa, opsIdrMonth, opsIdrYear, totalY1, ops: OPS.map((o) => [o.name, o.idrMonth, o.idrYear]) })
console.log('PDF:', out)
