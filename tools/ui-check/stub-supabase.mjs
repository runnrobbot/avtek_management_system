// Server stub HANYA untuk pemeriksaan tampilan/responsive tanpa kredensial Supabase.
// Mengembalikan profil pengguna uji dan daftar KOSONG untuk semua tabel (tidak ada data contoh).
// Tidak dipakai aplikasi; jalankan: node tools/ui-check/stub-supabase.mjs <role>
import http from 'node:http'

const role = process.argv[2] || 'store'
const profile = { id: '00000000-0000-0000-0000-000000000001', email: 'uji@avtek.local', full_name: 'Pengguna Uji Tampilan', title: '', role, active: true, created_at: new Date().toISOString() }
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,HEAD,OPTIONS', 'Access-Control-Expose-Headers': 'Content-Range' }

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const send = (code, body, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...cors, ...extra }); res.end(body === undefined ? '' : JSON.stringify(body)) }
  if (url.pathname.startsWith('/auth/v1/user')) return send(200, { id: profile.id, email: profile.email, aud: 'authenticated', role: 'authenticated' })
  if (url.pathname.startsWith('/auth/v1')) return send(200, {})
  if (url.pathname.startsWith('/rest/v1/rpc/')) return send(200, url.pathname.endsWith('stock_available') ? 0 : null)
  if (url.pathname === '/rest/v1/profiles') {
    const single = (req.headers.accept || '').includes('vnd.pgrst.object')
    return send(200, single ? profile : [profile], { 'Content-Range': '0-0/1' })
  }
  if (url.pathname.startsWith('/rest/v1/')) {
    const single = (req.headers.accept || '').includes('vnd.pgrst.object')
    if (single) return send(406, { code: 'PGRST116', message: 'Data tidak ditemukan (stub)' })
    return send(200, req.method === 'HEAD' ? undefined : [], { 'Content-Range': '*/0' })
  }
  send(404, { message: 'stub' })
}).listen(54321, () => console.log(`stub supabase :54321 role=${role}`))
