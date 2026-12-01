# AVTEK Internal Management System

Aplikasi web internal AVTEK yang mencakup Master Data, Sales (RQ/SQ), Material Ticket, PO, RO, Receiving Notice, Pick List & Return, Delivery Order, Stock Ledger, US Component, dan Job Order. Aplikasi ini dikembangkan dari prototype Figma v5. Mesin cetak form AT (`src/forms`) dipertahankan, sedangkan data mock prototype sudah dihapus.

Stack: React 19, TypeScript (strict), Vite, Tailwind CSS v4, React Router, Lucide, Motion, Anime.js, dan Supabase (PostgreSQL, Auth, Storage, RLS).

## Menjalankan

```bash
npm install
cp .env.example .env            # isi VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY
npm run dev
```

Tanpa `.env`, aplikasi hanya menampilkan layar konfigurasi. Tidak ada data lokal yang dipakai sebagai pengganti.

| Perintah | Fungsi |
|---|---|
| `npm run build` | Type check, lalu build produksi ke `dist/` |
| `npm run typecheck` | Type check saja |
| `npm test` | Unit test dan uji database (migration dijalankan di PGlite, yaitu PostgreSQL WASM) |

Hosting: `dist/` adalah SPA, jadi server harus mengarahkan semua path ke `index.html`.

## Konfigurasi Supabase

1. Buat project Supabase, lalu jalankan file di `supabase/migrations/` secara berurutan. Gunakan `supabase db push` atau SQL Editor. Bucket Storage privat `documents` dibuat oleh migration.
2. Auth: aktifkan Email provider. Pengguna mendaftar dari halaman login. Akun baru belum aktif dan belum memiliki role.
3. Aktifkan Maintenance Manager pertama satu kali lewat SQL Editor, setelah orang tersebut mendaftar:
   ```sql
   update public.profiles set role = 'maintenance_manager', active = true where email = 'nama@avtek.co.id';
   ```
   Setelah itu, pengguna lain diaktifkan dari menu **Pengguna & Role**.
4. Saat go-live, lanjutkan nomor dokumen dari pencatatan Excel lewat menu **Penomoran Dokumen**.
5. Data awal dimasukkan lewat fitur yang tersedia:
   - Master PN: input atau import CSV oleh Engineering.
   - Customer: input oleh Maintenance Manager.
   - Stok awal: menu **Saldo Awal / Stock Opname** (input atau CSV, referensi wajib).

Gunakan **publishable key** (`sb_publishable_…`). Legacy anon key masih didukung lewat `VITE_SUPABASE_ANON_KEY`. Jangan pernah menaruh secret key (`sb_secret_…`) atau `service_role` key di frontend; aplikasi menolak berjalan bila kunci seperti itu terdeteksi. Seluruh keamanan ditegakkan di database:
- RLS untuk hak baca.
- Fungsi RPC `SECURITY DEFINER` untuk setiap transaksi (role, status, kunci baris, audit).
- Policy Storage yang mengikuti matriks yang sama.

## Struktur

```
supabase/migrations/   skema, RPC alur bisnis, RLS & Storage
src/lib/               tipe data, matriks role (cermin RLS), aturan murni, format
src/services/db.ts     akses Supabase (query, RPC, lampiran)
src/components/        UI, layout, picker master data, lampiran, audit
src/pages/             halaman per modul
src/forms/, src/print/ layout form AT dari workbook, DTO cetak, preview/print
tests/                 unit test & uji alur database (PGlite)
tools/ui-check/        pemeriksaan responsive (Chrome headless + stub kosong)
tools/extract_forms.py generator src/forms/layouts.ts dari workbook form
```

Keputusan bisnis (yang sudah dikonfirmasi maupun yang masih menunggu) dicatat di [KONFIRMASI.md](KONFIRMASI.md).
