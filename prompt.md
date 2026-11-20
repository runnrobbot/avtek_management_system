File prototype nya yang bernama project.zip, kalau avtek compro.pdf itu warna theme, kalau form AT(numbering dan FORM & SAMPLE REKAP.zip itu form yang formatnya harus/wajib sama

AVTEK INTERNAL MANAGEMENT SYSTEM — FUNCTIONAL DEVELOPMENT

Peran dan tujuan

Bertindak sebagai Senior Full-Stack Engineer, Software Architect, UI/UX Engineer, dan Database Engineer.

Saya ingin mengembangkan project AVTEK Internal Management System yang sudah ada menjadi aplikasi web yang benar-benar fungsional dan siap memasuki tahap penggunaan internal.

Project saat ini merupakan hasil pengembangan prototype Figma versi 5. Gunakan project yang tersedia di workspace sebagai dasar pengembangan.

Jangan langsung membuat project baru atau mengganti seluruh struktur tanpa alasan teknis yang kuat. Audit terlebih dahulu struktur project, komponen, halaman, business logic, form, tipe data, dan fitur yang sudah tersedia. Pertahankan bagian yang masih relevan dan perbaiki bagian yang belum benar.

Tujuan akhirnya adalah aplikasi operasional yang:

Menggunakan database sungguhan.

Memiliki autentikasi dan otorisasi pengguna.

Memiliki proses transaksi yang benar-benar berjalan.

Memiliki penyimpanan dokumen dan file.

Memiliki validasi berdasarkan prosedur operasional AVTEK.

Tidak menggunakan mock data, dummy transaction, atau simulasi sebagai pengganti proses sebenarnya.

Jangan hanya menghasilkan UI yang terlihat berfungsi. Setiap tombol, form, filter, pencarian, tabel, status, dan aksi harus terhubung dengan fungsi yang benar.

Teknologi yang wajib digunakan

Gunakan teknologi berikut:

Frontend

React

TypeScript / TSX

Vite jika sesuai dengan struktur project yang ada

Tailwind CSS

Lucide React untuk seluruh icon

React Router untuk routing jika dibutuhkan

Backend dan database

Supabase

Supabase PostgreSQL sebagai database utama

Supabase Auth untuk autentikasi

Supabase Storage untuk dokumen dan lampiran

Supabase Row Level Security (RLS) untuk keamanan akses data

Animation dan visual interaction

Motion (motion/react) untuk animasi antarmuka dan transisi.

Anime.js untuk animasi kompleks yang memang membutuhkannya.

Three.js hanya jika ada kebutuhan visual 3D yang benar-benar relevan.

Jangan memaksakan penggunaan semua library pada setiap halaman. Prioritaskan performa, kompatibilitas, kemudahan pemeliharaan, dan pengalaman pengguna.

Pastikan seluruh library kompatibel dengan versi React dan TypeScript yang digunakan.

Integrasi Supabase

Semua konfigurasi Supabase harus menggunakan environment variable.

Gunakan:

VITE_SUPABASE_URL=

VITE_SUPABASE_ANON_KEY=

Sediakan .env.example tanpa memasukkan credential sungguhan.

Ketentuan:

Tidak boleh hardcode URL atau API key.

Jangan menaruh Supabase service role key di frontend.

Seluruh operasi CRUD harus menggunakan Supabase.

Gunakan database schema dan migration SQL yang jelas.

Terapkan RLS untuk setiap tabel yang menyimpan data operasional.

File lampiran disimpan di Supabase Storage.

Terapkan validasi akses file berdasarkan hak pengguna.

Gunakan relasi foreign key dan constraint yang sesuai.

Gunakan transaksi database atau RPC apabila satu proses memerlukan beberapa perubahan data yang harus konsisten.

Jangan membuat fallback yang diam-diam menggunakan localStorage atau data statis ketika Supabase gagal.

Jika konfigurasi Supabase belum tersedia, tampilkan pesan konfigurasi yang jelas. Jangan menampilkan data palsu seolah-olah berasal dari database.

Buat mekanisme loading, empty state, error state, dan success feedback yang benar.

Aturan penting: tidak boleh ada mock data

Saya tidak menginginkan aplikasi yang masih menggunakan mock data.

Ketentuannya:

Hapus mock data yang digunakan sebagai sumber data aplikasi.

Jangan membuat transaksi contoh otomatis.

Jangan mengisi tabel dengan data fiktif.

Jangan membuat dashboard dengan angka statistik palsu.

Jangan membuat aktivitas atau riwayat transaksi palsu.

Jangan membuat akun pengguna dummy.

Jangan membuat status transaksi palsu.

Jika database masih kosong, tampilkan empty state yang informatif dan sediakan tindakan untuk menambahkan data.

Data awal hanya boleh berasal dari input pengguna atau proses import yang memang disediakan.

Untuk Master Part Number, Master Customer, dan data referensi lainnya, siapkan mekanisme input dan pengelolaan data secara nyata.

Acuan bisnis dan dokumen AVTEK

Gunakan dokumen yang sudah tersedia dalam workspace sebagai sumber utama.

Periksa kembali:

ZIP berisi form dan sample rekap AVTEK.

Form RN AT-008R1.

Form MT AT-011.

Form Pick List AT-074.

Form DO AT-031.

Form JO AT-009.

Form PO AT-069.

Form RO AT-TBA.

Workbook dan sample rekap Inventory Material.

Rekap Incoming US Component.

Rekap PO dan RO.

Struktur dan business logic dari prototype versi 5.

Jangan mengganti prosedur AVTEK dengan asumsi ERP standar.

Jika terdapat informasi yang belum jelas, jangan mengarang aturan bisnis. Tandai sebagai pending confirmation dan pisahkan dari aturan yang sudah terkonfirmasi.

Pertahankan nomor form, nama field, istilah, dan format dokumen sesuai sumber referensi.

Jangan mengklaim hasil cetak 100% identik dengan Excel apabila belum dilakukan perbandingan langsung.

Struktur modul aplikasi

Bangun aplikasi dengan modul berikut.

A. Dashboard

Dashboard harus mengambil data langsung dari Supabase.

Tampilkan informasi sesuai hak akses pengguna, misalnya:

Ringkasan inventory.

Material masuk dan keluar.

Material Ticket.

Receiving Notice.

Purchase Order.

Repair Order.

Pick List.

US Component monitoring.

Aktivitas terbaru.

Jangan menampilkan statistik yang belum mempunyai sumber data nyata.

Gunakan filter periode dan status jika relevan.

B. Master Data

Master Part Number

Data PN menjadi referensi utama untuk transaksi material.

Engineering memiliki kewenangan membuat dan mengubah Master PN.

Pengguna lain hanya dapat memilih PN yang tersedia sesuai hak akses.

Kategori: ROTABLE, CONSUMABLE, RAW MATERIAL, CHEMICAL, dan TOOLS.

ROTABLE menggunakan Type ROT.

CONSUMABLE menggunakan Type CON.

Jangan mengarang Type untuk kategori lain yang belum dikonfirmasi.

Hindari duplikasi PN.

Perubahan master data tidak boleh mengubah histori dokumen transaksi yang sudah diterbitkan.

Master Customer

Master Customer dikelola oleh Maintenance Manager.

Customer digunakan sebagai referensi pada RQ dan SQ.

Terapkan validasi dan pencegahan duplikasi.

C. Sales — RQ dan SQ

Ini merupakan ketentuan bisnis penting dari Pak Donny.

RQ dan SQ bukan transaksi produksi pada tahap quotation.

Fungsinya adalah:

Membuat quotation untuk customer.

Mempermudah pencetakan dokumen.

Mempermudah rekapitulasi quotation.

Menampung berbagai kemungkinan PN untuk kebutuhan penawaran.

Ketentuan:

Sales dapat membuat dan mengelola RQ dan SQ.

Customer dipilih dari Master Customer.

PN dipilih dari Master Part Number apabila sudah tersedia.

RQ dan SQ dapat memuat beberapa PN.

Data quotation tidak otomatis masuk ke inventory atau sistem produksi.

Quotation yang belum mendapatkan approval customer hanya berada dalam proses Sales.

Catat status quotation dan histori perubahan statusnya.

Setelah customer memberikan approval:

Data dapat diteruskan ke proses sistem produksi.

PN yang belum tersedia di Master Part Number harus diajukan untuk ditindaklanjuti Engineering.

Sales tidak boleh membuat Master PN sendiri.

Simpan referensi dokumen quotation asal pada transaksi lanjutan.

Pisahkan data quotation dengan data transaksi operasional. Jangan membuat keduanya sebagai satu transaksi yang sama.

Mekanisme penerusan quotation ke produksi harus dibuat dengan struktur yang memungkinkan konfirmasi atau input ulang apabila memang diperlukan prosedur AVTEK.

Jangan menganggap semua quotation yang dibuat otomatis menjadi pekerjaan produksi.

D. Inventory / Material Management

Modul ini merupakan prioritas utama.

Material Ticket (MT) — AT-011

MT bukan hanya permintaan pembelian. MT juga mengontrol permintaan, pengeluaran, dan saldo kebutuhan material.

MT dapat berasal dari:

Sales untuk kebutuhan SQ.

Sales untuk kebutuhan RQ.

PPIC Hangar.

Production.

Store untuk kebutuhan floating stock.

Alur utama:

Permintaan dibuat oleh unit yang berwenang.

Store melakukan pemeriksaan ketersediaan stok.

MT mencatat Qty Request, Qty Issued, dan Qty Balance.

MT diteruskan untuk persetujuan Maintenance Manager sesuai prosedur.

Jika material tersedia, proses pengeluaran dapat menggunakan Pick List.

Jika material tidak tersedia atau perlu pembelian, MT dapat diteruskan ke Purchasing setelah persyaratan dan approval terpenuhi.

Pastikan histori permintaan, pemeriksaan stok, persetujuan, pengeluaran, dan saldo dapat ditelusuri.

Receiving Notice (RN) — AT-008R1

Receiving berdasarkan Purchase Order atau referensi penerimaan yang sah.

PN dan Description mengambil data dari Master PN.

Satu RN dapat berisi beberapa item.

Validasi jumlah penerimaan terhadap outstanding PO.

Perhitungkan penerimaan sebelumnya.

Jangan mengizinkan jumlah penerimaan melebihi sisa kuantitas PO.

Sediakan upload dokumen pendukung.

Catat Your Ref Date, Our Ref Date, Conform Yes/No, dan Missing Item sesuai referensi form.

Status inspeksi: Hold, Accepted, dan Rejected.

Barang Hold tidak boleh dihitung sebagai available stock.

Barang Rejected tidak boleh masuk stok tersedia.

Barang Accepted dapat menambah stok sesuai proses yang berlaku.

Hindari inspeksi atau pemrosesan penerimaan ganda.

Data internal seperti Shelf Life, Expiry, kondisi, eligibility, dan status inspeksi tidak boleh otomatis dicetak jika memang tidak terdapat pada form resmi.

Pick List — AT-074

Digunakan untuk pengeluaran material kepada Production.

Memiliki referensi MT dan Job Order apabila relevan.

Catat pihak yang meminta dan pihak yang mengeluarkan.

Validasi ketersediaan stok.

Catat jumlah material yang dikeluarkan.

Mendukung pengembalian material berlebih dari Production ke Store.

Pengembalian harus mempunyai referensi transaksi pengeluaran sebelumnya.

Saldo stok harus diperbarui secara konsisten.

Histori material keluar dan kembali harus dapat ditelusuri.

Purchase Order — AT-069

Dibuat oleh Purchasing.

Dapat mempunyai referensi MT.

Setiap item PO harus mempunyai referensi MT dan baris MT terkait apabila berasal dari MT.

Komentar atau Special Instruction dapat mengambil informasi dari MT.

Memiliki internal reference.

Mendukung perhitungan sesuai formula sumber dokumen.

Outstanding PO harus diperbarui berdasarkan penerimaan yang valid.

Jangan mengubah histori PO yang sudah diterbitkan.

Repair Order — AT-TBA

Pisahkan RO dari PO.

Gunakan form referensi RO yang tersedia.

Jangan menggunakan layout PO sebagai pengganti RO.

Pertahankan struktur item dan referensinya.

Terapkan perhitungan berdasarkan workbook sumber.

Nomor form final masih menunggu konfirmasi.

Delivery Order — AT-031

Digunakan untuk proses pengiriman material atau komponen.

Memiliki referensi transaksi yang jelas.

Catat penerima, tanggal, item, jumlah, dan pihak yang menyerahkan sesuai form.

Simpan histori dan bukti dokumen.

Job Order — AT-009

Memiliki nomor JO sebagai referensi pekerjaan.

Mendukung klasifikasi Civil dan Military.

Memiliki keterkaitan dengan transaksi material yang relevan.

Material yang digunakan harus dapat ditelusuri kembali ke JO.

Stock Ledger

Jangan hanya menyimpan angka stok akhir.

Buat histori pergerakan stok yang dapat ditelusuri:

Receiving Accepted.

Material Issue.

Material Return.

Delivery atau transaksi lain yang memang memengaruhi stok.

Hindari perubahan saldo langsung tanpa transaksi yang mempunyai referensi.

Pastikan saldo stok dapat direkonsiliasi dengan histori pergerakannya.

E. US Component Monitoring

US Component merupakan proses monitoring tersendiri dan bukan bagian dari stok Inventory Material biasa.

Ketentuan:

US Component tidak otomatis menambah stok Inventory Material.

Penerimaan US Component dicatat dalam monitoring tersendiri.

Dapat memiliki referensi RQ, PO, RO, dan Job Order sesuai proses.

Pantau proses dari penerimaan, pengerjaan, hingga Serviceable.

Catat material yang digunakan berdasarkan Job Order.

Mendukung klasifikasi Civil dan Military untuk kebutuhan audit.

Delivery dilakukan setelah status Serviceable dan persyaratan dokumen release terpenuhi.

Jangan menyederhanakan proses US Component menjadi sekadar perubahan status SVC lalu langsung Delivery. Pertahankan tahapan dan pemeriksaan yang tersedia dalam referensi AVTEK.

F. User, Role, dan Permission

Buat sistem autentikasi dengan Supabase Auth.

Siapkan role dan permission berdasarkan pembagian tugas AVTEK.

Role yang perlu diperhatikan:

Sales

Store / Material Inspector

PPIC Workshop

PPIC Hangar

Engineering

Production

Purchasing

Maintenance Manager

Ketentuan:

Setiap role hanya dapat mengakses fitur sesuai kewenangannya.

Validasi permission harus diterapkan di frontend dan database melalui RLS.

Jangan mengandalkan penyembunyian tombol sebagai satu-satunya sistem keamanan.

Catat user yang membuat, mengubah, menyetujui, dan memproses transaksi.

Terapkan approval berdasarkan kewenangan yang benar.

Jangan membuat role tambahan tanpa kebutuhan yang jelas.

Desain UI/UX dan visual identity

Gunakan PDF company profile AVTEK yang saya lampirkan sebagai referensi visual utama.

Karakter visual:

Professional aviation / MRO.

Modern, clean, precise, dan corporate.

Dominasi charcoal atau dark gray.

Orange dan merah sebagai aksen identitas.

Putih dan abu-abu untuk permukaan dan konten.

Gold/yellow sebagai aksen sekunder.

Kontras teks harus jelas dan mudah dibaca.

Jangan menyalin desain company profile secara mentah. Adaptasikan identitas visualnya menjadi aplikasi enterprise yang nyaman digunakan setiap hari.

Buat:

Sidebar navigasi yang dapat collapse.

Header dengan identitas aplikasi dan profil pengguna.

Dashboard yang informatif.

Tabel data yang rapi.

Form yang terstruktur.

Detail transaksi yang mudah dibaca.

Status badge yang konsisten.

Modal dan drawer sesuai kebutuhan.

Breadcrumb pada halaman bertingkat.

Search, filter, sorting, dan pagination yang benar-benar berfungsi.

Gunakan Lucide React untuk seluruh icon. Icon harus konsisten dengan ukuran, warna, dan theme. Jangan menggunakan emoji sebagai pengganti icon UI.

Pastikan tampilan tidak terlihat seperti template dashboard generik.

Responsive design — WAJIB

Aplikasi harus benar-benar responsive, bukan hanya mengecilkan ukuran desktop.

Wajib diuji pada:

Desktop.

Laptop.

Tablet.

Smartphone.

Ketentuan:

Sidebar menyesuaikan ukuran layar.

Mobile menggunakan navigasi yang sesuai.

Tabel kompleks memiliki solusi tampilan mobile yang nyaman, misalnya horizontal scrolling yang terkontrol atau card layout.

Form tidak terpotong.

Modal dan drawer menyesuaikan viewport.

Tombol dan input nyaman digunakan dengan sentuhan.

Tidak ada horizontal overflow pada halaman secara keseluruhan.

Ukuran font, spacing, dan layout menyesuaikan breakpoint.

Semua halaman, bukan hanya dashboard, wajib responsive.

Animasi dan interaksi

Saya tidak menginginkan animasi yang hanya berupa fade-in dan fade-out.

Gunakan Motion dan Anime.js untuk menciptakan interaksi yang terasa halus dan profesional, seperti:

Sidebar collapse dan expand.

Navigasi antarhalaman.

Dropdown dan popover.

Modal dan drawer.

Table row interaction.

Loading state.

Progress indicator.

Feedback ketika menyimpan data.

Expand dan collapse section.

Micro-interaction pada tombol dan elemen interaktif.

Transisi perubahan status.

Animasi harus mempunyai tujuan dan tidak mengganggu pekerjaan operasional.

Ketentuan:

Jangan membuat animasi berlebihan.

Perhatikan performa.

Gunakan GPU-friendly animation jika memungkinkan.

Dukung prefers-reduced-motion.

Hindari konflik antara Motion dan Anime.js.

Three.js hanya digunakan jika memberikan nilai visual atau fungsional yang nyata. Jangan menambahkan 3D hanya untuk memenuhi penggunaan library.

Arsitektur dan kualitas kode

Buat struktur project yang sederhana, konsisten, dan mudah dikembangkan.

Ketentuan:

TypeScript strict.

Hindari penggunaan any tanpa alasan kuat.

Pisahkan UI, business logic, data access, dan tipe data.

Buat reusable component jika memang dibutuhkan.

Gunakan service atau repository sederhana untuk akses Supabase.

Hindari duplikasi kode.

Jangan membuat abstraksi berlapis yang tidak diperlukan.

Jangan membuat terlalu banyak file dokumentasi.

Jangan memasang library hanya untuk satu fungsi sederhana yang bisa dilakukan secara native.

Jangan melakukan over-engineering.

Prioritaskan kode yang mudah dipahami, aman, dan mudah dirawat.

Dokumen dan PDF

Form resmi merupakan bagian penting dari aplikasi AVTEK.

Pertahankan format form berdasarkan file referensi yang tersedia:

Logo.

Nomor form.

Nama form.

Susunan kolom.

Field.

Tabel.

Area tanda tangan.

Informasi dokumen.

Fitur:

Preview sebelum cetak.

Print PDF.

Download PDF.

Pagination untuk dokumen panjang.

Header tabel berulang jika dokumen lebih dari satu halaman.

Total dan tanda tangan berada pada posisi yang benar.

Data PDF harus berasal dari transaksi database sebenarnya.

Jangan membuat dokumen seolah-olah resmi jika format sumbernya belum tersedia atau belum disetujui. Tandai dokumen yang masih berupa draft.

Audit trail dan konsistensi transaksi

Setiap perubahan data operasional penting harus dapat ditelusuri.

Minimal catat:

User.

Waktu.

Jenis tindakan.

Data atau transaksi terkait.

Perubahan status.

Referensi transaksi.

Jangan mengizinkan transaksi yang sudah final diubah secara bebas tanpa prosedur koreksi yang sesuai.

Pastikan:

Tidak ada stok negatif akibat race condition.

Tidak ada pengeluaran melebihi saldo.

Tidak ada penerimaan ganda.

Tidak ada approval ganda yang menyebabkan transaksi berulang.

Tidak ada relasi transaksi yang terputus.

Semua perubahan stok mempunyai sumber transaksi.

Testing dan verifikasi

Jangan hanya mengandalkan TypeScript build.

Lakukan pengujian terhadap:

Autentikasi.

Role dan permission.

RLS Supabase.

CRUD Master Data.

RQ dan SQ.

Approval customer.

Penerusan data quotation.

MT.

RN.

PO.

RO.

Pick List.

Material Return.

Stock Ledger.

DO.

JO.

US Component.

PDF.

Responsive layout.

Error handling.

Data kosong.

Pastikan setiap fitur menggunakan database nyata, bukan mock.

Jika Supabase credentials belum tersedia, tetap lakukan pemeriksaan build, type checking, dan unit test yang dapat dijalankan. Jangan mengklaim integrasi database telah berhasil diuji apabila belum ada koneksi Supabase sungguhan.

Cara pengerjaan

Kerjakan secara bertahap dan jangan langsung mengubah semuanya sekaligus.

Tahap 1 — Audit project

Periksa struktur project yang ada.

Periksa dependency.

Periksa business logic.

Periksa seluruh halaman.

Identifikasi mock data.

Identifikasi fitur yang masih simulasi.

Identifikasi masalah arsitektur.

Pertahankan fitur yang sudah benar.

Tahap 2 — Database dan Supabase

Rancang schema database sesuai kebutuhan nyata.

Buat migration SQL.

Buat relasi dan constraint.

Buat RLS.

Buat integrasi Auth.

Buat Storage.

Siapkan environment configuration.

Tahap 3 — Implementasi fungsional

Hubungkan seluruh halaman ke Supabase.

Implementasikan CRUD.

Implementasikan workflow transaksi.

Implementasikan approval.

Implementasikan audit trail.

Implementasikan validasi.

Hilangkan mock data.

Tahap 4 — UI/UX dan responsive

Terapkan visual identity AVTEK.

Rapikan seluruh halaman.

Implementasikan responsive design.

Implementasikan animasi yang relevan.

Pastikan interaksi konsisten.

Tahap 5 — Testing

Jalankan build.

Jalankan type checking.

Jalankan test.

Uji workflow utama.

Uji role dan permission.

Uji tampilan mobile dan desktop.

Uji koneksi Supabase apabila credentials tersedia.

Jangan membuat dokumentasi panjang yang tidak diperlukan. Cukup sediakan:

README singkat untuk instalasi dan menjalankan project.

.env.example.

SQL migrations.

Catatan singkat untuk konfigurasi Supabase jika diperlukan.

Ketentuan akhir

Saya ingin kamu benar-benar mengerjakan implementasinya, bukan hanya memberikan rekomendasi, rancangan, atau dokumentasi.

Jangan berhenti setelah membuat audit atau daftar pekerjaan. Setelah audit, lanjutkan implementasi secara bertahap di workspace.

Jangan:

Mengganti seluruh project tanpa alasan.

Menghapus fitur yang sudah benar.

Menggunakan mock data.

Membuat tombol yang tidak berfungsi.

Mengarang business rules.

Mengarang data master.

Mengarang hasil transaksi.

Membuat sistem approval yang tidak sesuai kewenangan.

Menggunakan localStorage sebagai pengganti database.

Menambahkan dependency yang tidak diperlukan.

Melakukan over-engineering.

Mengorbankan responsive design.

Mengorbankan keamanan database demi kemudahan implementasi.

Jika ada keputusan bisnis yang belum jelas, jangan membuat asumsi permanen. Implementasikan bagian yang sudah pasti dan catat pertanyaan yang perlu dikonfirmasi.

Prioritas utama: aplikasi harus benar-benar fungsional, aman, responsive, terhubung ke Supabase, dan mengikuti prosedur operasional AVTEK.

Mulai dengan audit project yang tersedia, kemudian langsung lanjutkan implementasi.