# Konfirmasi AVIMS

Catatan keputusan bisnis untuk AVTEK Integrated Management System. Dokumen ini menggantikan menu "Menunggu Konfirmasi" yang sebelumnya ada di aplikasi.

- **Bagian A** berisi pertanyaan yang sudah diajukan tetapi belum dijawab.
- **Bagian B** berisi topik yang masih menunggu keputusan AVTEK, beserta aturan yang berlaku sementara di sistem.
- **Bagian C** berisi aturan yang sudah dikonfirmasi.

Setiap butir di bagian A dan B sudah punya perilaku sementara di sistem (kolom "Yang berlaku sekarang"). Perilaku itu dapat diubah setelah ada keputusan.

## A. Pertanyaan yang belum dijawab

| # | Pertanyaan | Yang berlaku sekarang |
|---|---|---|
| 1 | Bila Maintenance Manager menerbitkan JO, jalurnya otomatis Workshop. Apakah JO dari MM perlu bisa memilih jalur Workshop atau Hangar? (ditunda oleh Firman) | Jalur JO dari MM = Workshop. JO Hangar dibuat PPIC Hangar. |
| 2 | Apakah Purchasing perlu melihat daftar "DO ke vendor" di halaman RO? | Hanya Maintenance Manager yang melihatnya (akses DO: Store, PPIC, Sales, MM). |
| 4 | PO: isian form Discount, Shipping Cost, Bank Fee, Hazmat Fee, dan Tick Box (sheet PO, file ISIAN) belum ada. Bila ditambahkan, bagaimana rumus Grand Total? | Baru ada Other (potongan) dan Vat: Total = (Sub Total − Other) + Vat. |
| 5 | Expired Date pada RN US (barang customer) hanya catatan. Sudah sesuai? | RN US: catatan saja, tidak memengaruhi apa pun. RN PO: expiry tetap dipakai untuk stok kedaluwarsa. |
| 6 | Posisi PICK LIST NO. pada cetak AT-074 (kanan atas, di bawah judul) sudah sesuai form asli? | Kanan atas, di bawah judul "PICK LIST". |
| 7 | Material Return memakai nomor PL.R.0001/MM/YY (berbagi counter dengan Pick List). Sudah sesuai? | PL.R.0001/MM/YY. |
| 8 | Nomor RQ dan SQ tetap mengikuti nomor Sales (RQ.459/2026, SQ.151/2026), tidak 4 digit. Sudah sesuai? | ~~Tidak diubah.~~ Diubah Desember 2026 (arahan Pak Donny): RQ.0001/MM/YY dan SQ.0001/MM/YY, seragam dengan form lain. |
| 9 | Nomor dokumen memakai tahun 2 digit (/26), termasuk PO dan RO yang sebelumnya 4 digit. Sudah sesuai? | Tahun 2 digit untuk semua dokumen. |
| 11 | Master data (Part Number, Customer, Vendor) ikut dikosongkan saat reset database untuk mulai dari awal? | Skrip reset yang diberikan ikut mengosongkan master data; baris master dapat dihapus dari skrip bila ingin disimpan. |
| 12 | Master PN tidak lagi memuat UOM. Untuk material yang satuannya bukan EA (liter, meter, kg), UOM diisi di mana? | ~~Semua PN tersimpan UOM bawaan EA.~~ (Dijawab Firman 16 Des, lihat A-33) Master PN kembali memuat UOM yang dipilih dari daftar UOM. |
| 13 | Capability pada JO INT (internal, tanpa customer pesawat): diisi otomatis dari Master PN atau selalu manual oleh PPIC? | Mengikuti aturan yang sama: CS/CN memakai Cap Civil, MC memakai Cap Military, selain itu diisi manual. |
| 17 | Form AT-011R2 tidak lagi memuat Priority (Normal/Urgent/AOG). Apakah Priority masih perlu dicatat di sistem? | Priority tetap ada di form input dan detail MT, tetapi tidak dicetak. |
| 18 | (WA 12 Des, no. 1) Tombol "verifikasi dokumen release" (Engineering) dan "otorisasi release" (MM) di US Component: dihapus, atau jadi syarat sebelum DO? | Tetap ada sebagai catatan; DO US Component tidak menunggu release (keputusan C). |
| 19 | (WA 12 Des, no. 2) Komponen hasil U/S / RAI: dikembalikan ke customer dengan DO (keterangan U/S) atau dikerjakan ulang? | Belum ada alur lanjutan (lihat B-11). |
| 20 | (WA 12 Des, no. 3) Penilaian SVC dibatasi hanya Inspector / Certifying Staff yang terdaftar dan masih berlaku? | Engineering, PPIC, dan Production dapat menilai. |
| 21 | (WA 12 Des, no. 21) Kode project masih ada di review US Component dan di Isian tambahan PO (Kode Project). Ikut dihapus? | Tetap ada (opsional, tidak dicetak). |
| 22 | Pengajuan ganti PN oleh Purchasing: langkah Engineering hanya bisa disetujui user Engineering (MM tidak bisa mewakili). Sudah sesuai, atau MM boleh menyetujui kedua langkah? | Engineering dan MM masing-masing wajib menyetujui; MM tidak dapat mengisi langkah Engineering. |
| 23 | MOQ yang sudah disetujui MM berlaku sekali. Bila PO-nya dibatalkan, apakah persetujuan MOQ kembali tersedia? | Tidak kembali; Purchasing mengajukan ulang. |
| 24 | Stok awal: kode TYPE "EXP" di rekap Store dibaca sebagai kategori baru EXPENDABLE (bukan CONSUMABLE). Sudah sesuai? | Kategori EXPENDABLE (kode EXP) ditambahkan ke Master PN. |
| 25 | Rekap INCOMING US: status C/O dianggap selesai (seperti SVC dan U/S) sehingga tidak tampil di monitoring progress. Sudah sesuai? | SVC, C/O, U/S = selesai; status lain = masih dikerjakan. |
| 26 | Quotation: baris jasa seperti "LABOR / Labor Cost" juga dianggap PN baru sehingga harus didaftarkan Engineering sebelum quotation dikirim ke customer. Perlu jenis baris "jasa / non-PN" yang tidak perlu didaftarkan? | Semua baris tanpa PN Master diajukan ke Engineering (sebelumnya juga wajib terdaftar sebelum penerusan ke PPIC). |
| 27 | PO AT-069 (format sheet PO): tidak ada baris Vat. Bagaimana Vat? | (Dijawab Firman 14 Des) Isian Vat tetap; baris "Vat (x%)" dicetak di atas Grand Total hanya bila Vat > 0. Grand Total = Sub Total − Disc + Vat + Shipping Cost + Bank fee + Misc/Hazmat. |
| 28 | Harga satuan PO 4 desimal (contoh USD 0,177)? Tick box dokumen awal seperti contoh? | (Dijawab Firman 14 Des) Ya, 4 desimal. Tick box awal: Certificate of Conformance, FAA Form 8130 / JAR Form 1, Packing Slip; dapat diubah per PO. PO lama tercetak tanpa centang. |
| 29 | Shipping Cost, Bank fee, dan Misc/Hazmat PO ikut masuk Total biaya (IDR) dan harga modal item (dibagi proporsional nilai item). Sudah sesuai? | Masuk total biaya dan harga modal. |
| 30 | Edit PO sekaligus: setelah ada Receiving Notice, vendor, currency, qty, harga, dan tambah/hapus item dikunci (isian lain tetap bisa). Mengurangi/menghapus item mengembalikan qty dipesan MT dan MOQ yang dipakai item itu (berbeda dengan batal PO, A-23). Sudah sesuai? | Dikunci setelah RN; MOQ kembali saat qty dikurangi lewat Edit PO. |
| 31 | Stok untuk beberapa SQ/MT bersamaan: kapan SQ mengikat stok, apa yang terjadi bila stok kurang, apakah stock check MT memakai stok bebas, dan kapan cadangan lepas? | (Dijawab Firman 15 Des) Dicadangkan saat SQ Approved; Kirim ke customer hanya peringatan. Stok kurang → dicadangkan sebagian, kekurangan ditandai perlu PO. Stock check MT memakai stok bebas. Cadangan RQ/SQ yang belum Approved lepas setelah Valid Until lewat. |
| 32 | Pengeluaran (Pick List / DO) baru dicegah bila mengambil stok yang DICADANGKAN untuk RQ/SQ lain (wajib alasan pinjam). Stok yang hanya DIJANJIKAN ke MT tanpa RQ/SQ (stock check sudah, belum dikeluarkan) belum dicegah saat pengeluaran oleh dokumen lain; benturan itu hanya dicegah di stock check MT berikutnya. Perlu dikunci juga saat pengeluaran? | Belum dikunci saat pengeluaran. |
| 33 | UOM (satuan): format, daftar, isian dokumen, stok? | (Dijawab Firman 16 Des) Daftar baku: Each, Kit, Tube, Set, Can, Liter, Pail, Galon, QT, Meter, Feet, Rol, Gram, Kg, Lb, Sheet, OZ, Assy, Unit. Disimpan & dicetak persis seperti daftar (data lama EA → Each, dst.). Master PN memilih dari daftar; Maintenance Manager dapat menambah / menonaktifkan UOM. Di dokumen lain UOM terisi otomatis dan tetap dapat diketik; isian dokumen yang disimpan. 1 PN dapat memiliki stok di beberapa UOM secara terpisah (mis. 23081-018 · Each dan 23081-018 · Galon), tanpa konversi. Import: UOM di luar daftar ditolak. |
| 34 | File contoh import Pak Donny memakai UOM yang tidak ada di daftar: BTL (17 baris), BOX, PACK / PCK, DRUM, BAG, KRG (karung?), MT, MM, Cycle, dan "8" (±30 baris, kini ditolak saat import). Singkatan yang jelas sudah dicocokkan otomatis (KITS → Kit, GLN / GALL → Galon, QRT → QT, KLG → Can). Perlu ditambahkan ke daftar UOM (mis. Bottle, Box, Pack, Drum, Bag), dipetakan ke UOM yang ada, atau dibetulkan di file? Juga: MT berarti Meter atau Metric Ton? | Ditolak saat import sampai ditambahkan MM di Master PN → Daftar UOM atau file dibetulkan. |
| 35 | Stok per UOM tanpa konversi: barang yang dibeli per Can lalu diminta per Gram tidak saling mengisi (stok Can dan Gram terpisah). Harga modal rata-rata Sales (RQ/SQ) masih dihitung per PN tanpa membedakan UOM. Sudah sesuai, atau perlu konversi / harga modal per UOM? | Tanpa konversi; harga modal rata-rata per PN. |
| 36 | Cetak MT: "stok qty balance di inventory baru berkurang setelah stock check". Saat ini stock check hanya menjanjikan stok (stok bebas berkurang, MT/SQ lain tidak bisa mengambilnya), sedangkan stok fisik di Inventory Stock / lot berkurang saat Pick List atau DO. Bila stok fisik dipotong saat stock check, Pick List tidak boleh memotong lagi (stok terpotong dua kali), stok harus dikembalikan bila MM menolak / MT dibatalkan, dan pemilihan lot (FEFO / kedaluwarsa) harus pindah ke stock check. Cukup stok bebas yang berkurang saat stock check, atau stok fisik juga harus dipotong saat stock check? Lalu Qty Balance di cetak: stok sebelum dipotong (saat ini) atau sisa stok sesudah dipotong (stok − Qty Issued)? | (Dijawab Firman 16 Des) Tetap: stock check memotong stok bebas, stok fisik / lot dipotong saat Pick List / DO. Qty Balance = sisa sesudah dipotong (stok saat stock check − Qty Issued), di cetak/preview dan di Detail MT. |

## B. Menunggu keputusan AVTEK

| # | Topik | Yang berlaku sementara |
|---|---|---|
| 2 | Dokumen mana saja yang memakai seri selain MT | Seri bisa disimpan untuk semua dokumen. Yang diwajibkan saat membuat dokumen baru hanya MT. |
| 3 | Isian internal SQ yang tidak dicetak (harga modal, margin, komisi) dan paket overhaul dengan sub-part (contoh SQ.157) | Belum ada di sistem. Menunggu keputusan siapa yang boleh melihat, besaran komisi, dan cara pembagian harga paket. |
| 4 | Data register Quality System | Menunggu file Excel dari Quality untuk dimigrasikan. Field mengikuti usulan awal. |
| 5 | Nama PDR: Production Defect Report atau Product Discrepancy Report | Menu memakai "PDR (AT-059R1)". Judul cetak mengikuti form asli. |
| 6 | Role tersendiri untuk personel Exim | Memakai role Purchasing. |
| 7 | Harga PO/RO untuk Store | Tidak ditampilkan di layar Store, tetapi aksesnya belum dikunci penuh di database. |
| 8 | Sumber nama Store Keeper pada cetak MT | Diambil dari pengguna Store yang melakukan stock check. |
| 9 | PDR AT-059R1: penomoran blok form berbeda dengan Completion Guide | Form memakai (21)–(27), sedangkan Completion Guide bergeser sampai (29). Aplikasi mengikuti nomor yang tercetak di form. |
| 10 | PDR: siapa yang mengisi "Additional Approval" (26)–(27) | Mengikuti Completion Guide no. 28–29 (customer), dicatat oleh Store. |
| 11 | Tindak lanjut komponen U/S dan RAI (mis. dikembalikan ke customer) | Hasil U/S/RAI wajib disertai catatan dan tampil sebagai peringatan di detail US Component. Belum ada alur lanjutan. |
| 12 | Import stok awal: barang milik customer (kolom CUSTOMER selain AVTEK) | Dilewati saat import dan tampil di pratinjau sebagai "menunggu keputusan Pak Donny" (Firman memastikan ke Pak Donny). |
| 13 | Kit effectivity (matrix kit per pesawat) | Belum dibuat; Firman menanyakan ke Pak Donny. |

## C. Aturan yang sudah dikonfirmasi

### Master data dan akses

- PO multi vendor: item dari vendor berbeda diterbitkan sebagai PO terpisah, satu PO per vendor dengan nomor sendiri dan hanya item vendor itu. Semua PO terbit dalam satu transaksi. Other (potongan) diisi per PO.
- Master PN dibuat dan diubah oleh Engineering (Maintenance Manager sebagai admin juga dapat). Tipe RAW MATERIAL / CHEMICAL / TOOLS ditetapkan Engineering di Master PN.
- PN baru dapat diketik langsung di baris MT. Baris itu berstatus PENDING sampai Engineering mendaftarkannya, dan stock check Store menunggu verifikasi tersebut.
- Kategori material: ROTABLE (Type ROT), CONSUMABLE (Type CON), RAW MATERIAL, CHEMICAL, TOOLS.
- Master PN tidak memuat Specification. UOM dipilih dari daftar UOM (diubah 16 Des, sebelumnya tidak dimuat dan bawaan EA). Master PN memiliki centang Cap Civil dan Cap Military.
- JO: Capability terisi otomatis dari Master PN sesuai jenis JO (CS/CN → Cap Civil, MC → Cap Military). Bila PN belum ditandai, PPIC mengisi manual (Cap Civil / Cap Military / No Cap).
- Master Customer dan Master Vendor / Supplier dikelola Maintenance Manager (status Active/Deactive) dan terbaca semua divisi. Customer baru dapat ditambahkan Sales (quotation) dan Store (RN US); vendor baru dapat ditambahkan Purchasing dan MM (PO/RO).
- PO dan RO tertaut ke Master Vendor sehingga dapat direkap per vendor (detail vendor menampilkan PO/RO-nya). Nama dan alamat cetak tetap disimpan apa adanya saat dokumen dibuat.
- Akses diatur per divisi sesuai form, tidak per orang:
  - Sales: RQ, SQ, history.
  - Store: RN, PDR, MT, Pick List, DO, history dan rekap, tanpa harga.
  - PPIC Bizhub: JO, rekap US Component.
  - PPIC Hangar: MT proyek dan JO Hangar.
  - Engineering: Master PN dan review PN baru.
  - Produksi: MT dan Pick List.
  - Purchasing: PO, RO, Exim, rekap stok.
- Maintenance Manager mengatur akses halaman tiap divisi (saklar on/off).
- Maintenance Manager berakses penuh (admin): dapat menerbitkan semua dokumen, mengelola master data, dan menambah stok (saldo awal).
- Quality tidak masuk alur transaksi. Quality hanya memakai rekap input/output dan register Quality System (masa berlaku sertifikat).

### Penomoran dan form

- Nomor form: RN AT-008R1, PDR AT-059R1, JO AT-009, MT AT-011R1, Pick List AT-074, PO AT-069, RO AT-107, DO AT-031. RQ dan SQ adalah form Sales, tanpa nomor AT.
- Semua nomor dokumen otomatis dan reset ke 0 tiap tahun. Format: kode dokumen di depan, nomor urut 4 digit, pemisah garis miring.
  - MT memiliki jenis **Stock** dan **Repair**. Repair: `MT.0001/MM/YY/<SERI>`; Stock: `MT.SUP.0001/MM/YY/<SERI>`. Seri (PRP, BRK, AVI, ...) di akhir, satu counter MT.
  - PO `PO.0001/MM/YY`, RO `RO.0001/MM/YY`, DO `DO.0001/MM/YY`, PDR `PDR.0001/MM/YY`, Saldo awal `SO.0001/MM/YY`.
  - Pick List `PL.0001/MM/YY`, Material Return `PL.R.0001/MM/YY`.
  - RN dari PO `RN.0001/MM/YY/SS`, dari RO `RN.0001/MM/YY/RO`, barang customer `RN.0001/MM/YY/US` (kode sumber di akhir).
  - JO `JO.<jenis>.0001/DD/MM/YY`.
  - RQ `RQ.0001/MM/YY`, SQ `SQ.0001/MM/YY` (sejak Desember 2026; nomor lama tidak diubah).
- Pemohon wajib memilih seri MT sebelum nomor dibuat. Seri diatur Maintenance Manager di menu Penomoran.
- RN (5) Date adalah tanggal dokumen referensi pada (3)/(4). RN (7) Date adalah tanggal RN terbit. Tanggal isi dicetak di bawah tanda tangan RN.
- Penanda tangan PO/RO: Harjady Halim (Director), sesuai template.
- RQ.431 hanya contoh format dari Sales.

### Sales

- Civil/Military tidak ada di Quotation (cukup tujuan customer). Untuk JO/US, jenisnya mengikuti jenis JO.
- Riwayat harga: menampilkan 8 penawaran terakhir untuk PN yang sama, dan harganya dapat langsung dipakai sebagai harga baru.
- RQ/SQ tidak wajib untuk produksi. JO dapat terbit tanpa RQ (customer diambil dari US Component, RN, atau Master Customer). Bila ada RQ/SQ, progres produksinya terlihat dari halaman RQ/SQ.

### Job Order

- Jenis JO:
  - CS = JO.Civil Caplist
  - MC = JO.Militer Caplist/No Cap
  - CN = JO.Civil No Cap
  - INT = JO.Int
- Nomor otomatis `JO.<jenis>.0001/DD/MM/YY`, urut per jenis dan reset tiap tahun.
- Setiap JO wajib merujuk RN:
  - JO Hangar memakai RN saat pesawat/komponen masuk hangar.
  - JO Workshop memakai RN US saat komponen diterima.
  - JO Internal (INT) juga wajib merujuk RN.
- JO hanya dapat diterbitkan setelah item RN US lolos inspeksi Store / Material Inspector (Accepted). RN US lama berstatus N/A tetap dapat dipakai.
- JO boleh terbit sebelum approval customer. Tidak setiap JO memiliki MT.
- Dari JO Bizhub dan Hangar terlihat apa yang dikerjakan (US Component, MT, Pick List, PO, RO, PDR, DO). Ringkasan semua JO ada di Monitoring Produksi.

### Material Ticket, PO, RO

- MT diterbitkan oleh PPIC Bizhub/Hangar, Produksi, dan Store.
  - SQ untuk pekerjaan hangar: MT dibuat PPIC Hangar.
  - SQ bukan hangar: MT dibuat Store.
- Setiap MT wajib approval Maintenance Manager tanpa batas nilai. Approval biaya ada di manajemen.
- Setiap PO wajib berasal dari MT.
- Form MT memakai AT-011R2: (3) Requirement (Procure/Repair/Support/Other, wajib), (5) Customer, (6) Description, (7) P/N. / SN. satu baris, (8) ECD. Kolom Supplier pada item dihapus.
- Jenis MT (Stock atau Repair) wajib dipilih oleh semua role yang menerbitkan MT; tidak ada nilai bawaan. Stock = MT.SUP.0001/MM/YY/<SERI>, Repair = MT.0001/MM/YY/<SERI>.
- MT Stock tidak dibatasi ke role tertentu; akses MT per divisi diatur Maintenance Manager.
- Seri SUP tidak dipakai lagi sebagai kode unit. MT stok ditandai cukup lewat jenis Stock. MT lama ber-seri SUP tidak diubah.
- PO multi vendor terbit sebagai PO terpisah per vendor. Currency, Vat, dan Other dapat berbeda per PO vendor.
- Total PO = (Sub Total − Other) + Vat. Total RO = (Sub Total − Discount) + PPN.
- EO (Engineering Order) dicatat sebagai No. EO pada RO, bukan dokumen terpisah.
- Data Exim (AWB, Shipper, Freight Cost, Duty Tax) diisi personel Exim di Purchasing per PO/RO, tanpa nomor tersendiri. Dashboard Exim menampilkan seluruh item PO/RO sampai penerimaan RN.

### Penerimaan, stok, PDR

- Hold dilepas oleh Store. Over-delivery ditolak. Kekurangan kirim dicatat sebagai Missing Item.
- ~~Penerimaan RO tidak menambah stok.~~ Diubah Desember 2026 (Pak Donny): barang milik AVTEK yang dikirim ke vendor lewat DO masuk stok lagi saat RN RO Accepted. Lihat baris "Barang AVTEK diservis ke vendor" di bagian E.
- Saldo awal / stock opname diposting Store tanpa approval.
- Semua RN (dari PO, RO, dan barang customer US) diinspeksi Store / Material Inspector (Accepted / Hold / Rejected). Inspeksi RN US tidak menambah stok.
- PDR menempel pada RN, dibuat saat penerimaan bermasalah (selisih qty, PN/SN tidak sesuai, cacat). Selama PDR Open, item tidak bisa di-Accept dan tidak masuk stok.
- PDR diisi dan ditandatangani Store, termasuk blok 24 yang menutup PDR. Quality hanya melihat.

### Delivery dan US Component

- ~~DO tidak mengurangi stok. Stok keluar lewat Pick List.~~ Diubah Desember 2026: DO barang stok (tanpa referensi RO / US Component) mengurangi stok; Pick List untuk pemakaian internal (produksi/JO). Lihat baris "DO mengurangi stok" di bawah.
- DO ke vendor merujuk RO: tujuan (vendor), Our Ref (No. RO), dan item diambil dari RO. DO ke customer memakai US Component.
- Release komponen (8130-3/CRS) di luar lingkup sistem. MM hanya menandatangani MT. DO US Component tidak menunggu dokumen release.
- Hasil U/S dan RAI wajib disertai catatan.

## C2. Isian tambahan (ADD. ISIAN FIELD, tidak dicetak)

Sumber: `ISIAN FIELD SESUAI DENGAN FORM.xlsx`. Semua opsional, tidak tampil di PDF/form, dapat dilengkapi kapan saja, dan tercatat di audit trail.

| Dokumen | Isian tambahan |
|---|---|
| RQ / SQ | Reff. (WO/PO) Customer (kolom Reference), Date Approved (saat approval customer) |
| RN | Others (catatan), Manufacture, Reason Customer, Location, Location Rack, Condition, Expired Date, Project Name |
| JO | Jalur (Workshop/Hangar), Kode lokasi (Hangar), Caplist / No Caplist, Manual, Shop, Scope, Mhrs Plan, Mhrs Actual; isian form A/C Reg., MSN, A/C Hours. Progress dipindah ke US Component Monitoring |
| MT | SQ Number |
| PDR | Number Pick List |
| PO | SQ No., Project Name, Kode Project, PIB / CN, Biaya PH & Storage |
| RO | RQ No., PIB / CN, Biaya PH & Storage |

RQ menampilkan RO yang merujuknya; SQ menampilkan PO dan MT yang merujuknya (nomor dan status, tanpa harga).

## D. Kesesuaian form cetak

Tampilan cetak mengikuti form resmi AVTEK. Hasilnya belum dibandingkan langsung dengan cetakan Excel asli, jadi bisa ada selisih kecil pada ukuran kolom atau huruf.

| Form | Nama | Status | Sumber |
|---|---|---|---|
| AT-008R1 | Receiving Notice & Preliminary Inspection | Sebagian besar sesuai | FORM RECEIVING NOTICE (AT-008R1).xlsx |
| AT-011R1 | Material Ticket | Menunggu pengecekan | FORM MATERIAL TIKET (AT-011).pdf |
| AT-074 | Pick List | Sebagian besar sesuai | FORM PICK LIST (AT-074).pdf |
| AT-031 | Delivery Order | Sebagian besar sesuai | FORM DELIVERY DOC (AT-031).xlsx |
| AT-009 | Job Order | Sebagian besar sesuai | Form JO (AT-009).xlsx |
| AT-069 | Purchase Order | Sebagian besar sesuai (format baru Des 2026) | Sheet PO, ISIAN FIELD SESUAI DENGAN FORM.xlsx |
| AT-107 | Repair Order | Sebagian besar sesuai | FORM REPIR ORDER (AT-TBA).xlsx |
| RQ | Repair Quotation | Sebagian besar sesuai | RQ.431 - 440.xlsx |
| SQ | Sales Quotation | Sebagian besar sesuai | 2-SQ.151 - 160.xlsx |
| AT-059R1 | Product Discrepancy Report (PDR) | Sebagian besar sesuai | Form AT-059R1 PDR Completion Guide Accomplishment.docx |

## E. Revisi Pak Donny (Desember 2026)

| Bagian | Perubahan |
|---|---|
| RN | Manufacture otomatis dari Master PN (dapat diubah). Received by = user login, tanda tangan digital (diatur di Profil) ikut tercetak. Others hanya di sistem, tidak dicetak. |
| PDR | Sumber hanya RN (temuan di store) atau JO (temuan saat produksi). Part Name, PN, SN, Supplier, Buyer Code, PO No., Total Received terisi otomatis dan dapat diubah. Nomor RN masuk ke (1) JO. |
| JO Workshop | Nomor JO.0001/MM/YY (satu counter untuk semua jenis). ECD opsional, dapat diubah, dan diisi tanggal close aktual saat JO ditutup. Progress dipindah ke US Component Monitoring (laporan dapat diunduh). |
| JO Hangar | Jalur Hangar dengan jenis JO Hangar Cap Civil / JO Hangar Cap Military. Nomor JO-HR.0001/<LOKASI 3 karakter>/<REG sampai 20 karakter>/MM/YY. Pada cetakan, No. JO dan Customer yang panjang turun baris / dikecilkan; tanda tangan penerbit tercetak otomatis. |
| Semua form | Isian teks otomatis huruf kapital (kecuali email, password, dan halaman login). |
| MT | Pembuat MT hanya Store, Production, dan PPIC Hangar. Jenis Stock diganti Support (nomor tetap MT.SUP.…). Priority isian bebas. Kolom Notes dihapus. Header: Customer, Description, Part Number ; SN, ECD (terisi dari JO). Kolom S/N item dihapus; kolom P/N & Alt. P/N diperlebar. Tanda tangan digital tercetak di blok tanda tangan. |
| Sidebar | Judul kategori Inventory & Material mengikuti role (Production, Store, Purchasing, PPIC). |
| MT (lanjutan) | Priority dihapus dari form, diganti Requirement: Procure / Repair / Support / Others (Others diketik manual dan ikut tercetak). Daftar MT punya tombol "Detail item" (pop-up) untuk diperiksa dan di-approve MM; dialog Approve di halaman MT juga menampilkan item. |
| PO | Tanpa vendor utama: setiap item wajib memilih vendor, satu PO per vendor dengan nomor sendiri. Daftar MT pending dapat dicentang untuk menggabung beberapa MT ke satu PO. Comments otomatis ringkas: "MT <nomor> item 1, 2" per PO. |
| Dashboard | Judul grup disamakan dengan nama menu sidebar; teks AVTEK Integrated Management System di header tidak lagi huruf kapital semua. |
| MT (jenis & sumber) | Request Source: Production (Repair / Support / RO), Store floating stock (Support), Project dari SQ (Sales), Project dari RQ (Inspection). Pembuat MT = role yang halaman MT-nya aktif di User & Roles (kecuali Engineering). Requirement mengikuti pilihan jenis MT + Others (diketik manual, tercetak). Referensi Job Order di atas header. |
| PO MOQ | Qty PO boleh melebihi kebutuhan MT (MOQ vendor) dengan alasan wajib; data MT tidak berubah, hanya kebutuhan MT yang tercatat dipesan. Alasan MOQ tercetak di Comments PO di bawah "MT … item 1, 2". Batal PO mengembalikan qty MT saja. |
| MT interchange PN | Purchasing mengajukan edit → MM "Buka akses edit" (MT kembali Pending Approval, tidak bisa di-PO) → Purchasing "Ganti PN" dengan PN yang sudah didaftarkan Engineering di Master → MM "Approve & kunci kembali". Nomor MT tetap; PN awal tercatat. MT yang sudah punya PO aktif terkunci (batalkan PO dulu). |
| Exim | Biaya Exim hanya IDR. Form Ekspor (RO saja): Shipper, Date of Shipment, AWB, Freight Cost. Form Impor (PO & RO): PIB/CN, Shipper, Date of Shipment, AWB, Freight Cost, Duty Tax (manual). PIB/CN pindah dari Isian tambahan ke form Impor. Rekap Exim memuat Freight Ekspor/Impor dan PIB/CN. |
| RO | Item RO ditarik dari Material Ticket jenis RO yang disetujui MM (bukan dari US Component). Qty RO dibatasi sisa MT yang belum dibuatkan RO; satu RO dapat menggabung beberapa MT jenis RO. US Component tertaut otomatis bila JO pada MT berasal dari US Component (status At Vendor). MT jenis RO tidak dapat dibuatkan PO. |
| MT (form AT-011R1) | Kode form kembali ke Form AT-011R1 sesuai form fisik. Kolom item bernomor 9–17: No., Description, P/N, Alt. Part Number, S/N (dikembalikan, opsional diisi saat membuat MT), Qty Request, Qty Issued, Qty Balance, Remarks. Baris Distribution tidak dicetak. Isi Qty Issued / Qty Balance diubah 16 Des (0077), lihat "Qty cetak MT". |
| Edit MT | Setiap role dapat mengedit MT miliknya sendiri setelah terbit: Ajukan edit → MM "Buka akses edit" → pengaju "Edit MT" (header & item; nomor tetap) → MM approve untuk mengunci kembali. MT milik orang lain tidak dapat diajukan. Purchasing tetap dapat mengajukan edit untuk interchange PN. Maintenance Manager dapat mengedit semua MT kapan saja tanpa pengajuan. Item yang sudah dikeluarkan/dipesan tidak dapat dihapus atau diganti PN; MT yang sudah punya PO aktif tidak dapat diajukan edit (kecuali oleh MM). |
| MT jenis RO | Tanpa stock check Store (barang transit untuk diservis vendor): setelah dibuat langsung menunggu approval MM, lalu muncul di form Buat RO. MT RO lama yang masih menunggu stock check otomatis diteruskan ke approval MM. |
| RO (isian form) | Field Scope dihapus dari form Buat RO, daftar RO, dan pencarian (sesuai isian form RO). Scope pada RO lama tetap tampil di detail sebagai data lama. Item yang ditarik dari MT jenis RO terisi otomatis: PN, Description, UoM, Qty, Remarks, dan S/N (dari S/N item MT; bila kosong, dari S/N header MT untuk PN yang sama). |
| MT RO (otomatis) | MT jenis RO tanpa stock check dan tanpa approval MM: setelah terbit langsung dapat ditarik ke Repair Order (bila ada PN baru, setelah Engineering mendaftarkannya). Tombol Pick List tidak ada untuk MT RO; alur di detail MT: Diajukan → Repair Order → Closed. ~~MT RO otomatis Closed setelah seluruh item dibuatkan RO.~~ Diubah 13 Des: Closed setelah barang kembali lewat RN RO (lihat item 7). Pemohon dapat membatalkan MT RO selama belum dibuatkan RO. |
| Cetak MT | Nomor kolom 9–17 di atas teks judul kolom; teks Requested by dan Approved by rata tengah. |
| DO | Jenis Material dan US Component digabung menjadi satu form. Referensi opsional: Repair Order (tujuan vendor, Reff Internal, tanggal, item dari RO) atau US Component (customer & alamat, Ref Customer, JO, item komponen) — terisi otomatis. Label isian mengikuti isian form AT-031: 2. Address Destination, 3. Ref Customer, 4. Date Ref Customer, 5. Reff. Internal RO/PO, 6. Date Issued, 7–12 item, 13. Put Tick On Appropriate Box, 14. Customer Comment, 16. Sign of Receiver. Diubah 16 Des (0078): referensi wajib RQ, SQ, atau RO; pilihan US Component dihapus (lihat "DO referensi RQ / SQ / RO"). |
| DO (Note & Shipped by) | Isian Note (tercetak di baris "Note :" pada form AT-031) ditambahkan di form dan detail DO. 15. Sign of Shipper (Shipped by) dapat diisi manual; bawaan nama user pembuat DO, dan bila dikosongkan tetap nama pembuat. |
| Cetak DO (preview) | Tata letak dirapikan mengikuti contoh ISIAN AT-031: blok perusahaan rata kiri dan ringkas (tidak lagi menabrak judul), garis pemisah header, garis di atas judul "DELIVERY ORDER" (rata tengah), kotak No.; Deliver To dibungkus di dalam kotaknya (alamat sampai 3 baris); Note satu area penuh di samping label "Note :" (bisa beberapa baris). |
| RQ (Perihal/Subject) | Isian Perihal dihapus dari form RQ karena tidak dipakai di mana pun; kolom Perihal juga tidak lagi tampil di daftar/detail RQ. SQ tetap memakai Perihal (wajib). Migrasi 20260101005500. |
| RQ (Jalur pekerjaan) | Isian Jalur pekerjaan (Workshop/Hangar) dihapus dari form RQ karena RQ ditujukan untuk customer; kolom Jalur juga tidak tampil di daftar/detail RQ. Jalur Workshop/Hangar tetap ditentukan PPIC saat membuat JO. Migrasi 20260101005600. |
| Master PN / Customer / Vendor (Import & Export Excel) | Tombol Export Excel (semua yang dapat membuka halaman; mengikuti filter & pencarian) dan Import Excel (pengelola master). Template mengikuti file MASTER PART NUMBER / MASTER CUSTOMER / MASTER VENDOR-SUPPLIER: judul baris 1, judul kolom baris 2 mulai kolom B, data mulai baris 4; sheet Petunjuk menjelaskan tiap kolom. Import menerima .xlsx dan .csv dengan preview per baris (Baru / Diperbarui / Tidak berubah / Dilewati / Error beserta alasannya); data terdaftar (PN atau nama perusahaan sama) dilewati kecuali opsi "Perbarui data yang sudah terdaftar" dicentang; saat memperbarui, sel kosong tidak mengubah data lama. File hasil export dapat diubah lalu diimpor kembali. Import CSV lama di Master PN digantikan. |
| Master Customer & Vendor (Kota, Provinsi/State) | Field Kota dan Provinsi / State ditambahkan sesuai kolom CITY dan PROVINCE / STATE di template Excel; tercetak di blok alamat RQ/SQ, PO/RO (satu baris "Kota, Provinsi, Negara") dan Deliver To DO dari US Component. Migrasi 20260101005700. |
| Sidebar Master Vendor/Supplier | Nama menu dan judul halaman menjadi "Master Vendor/Supplier" (juga di bahasa Inggris). |
| Import Master PN (Cap Civil / Cap Military) | Isian centang di Excel dikenali bila diisi Y, Ya, V, X, ✓, √, 1, TRUE, atau checkbox Excel; N, Tidak, 0, FALSE, atau - berarti tidak dicentang. Isian lain ditandai Error di preview (tidak lagi diam-diam dianggap tidak dicentang). |
| DO mengurangi stok | DO tanpa referensi (barang stok AVTEK) mengurangi stok saat diterbitkan: PN wajib terdaftar di Master PN (PN yang diketik dicocokkan otomatis), stok Available belum kedaluwarsa harus cukup, dikurangi FEFO dengan lot ber-S/N sama didahulukan; tercatat di Stock Ledger sebagai DELIVERY dengan dokumen DO. ~~DO dengan referensi Repair Order atau US Component tidak mengubah stok karena barangnya memang tidak pernah masuk stok.~~ Diubah 13 Des: DO ke vendor untuk barang milik AVTEK mengurangi stok; DO US Component tetap tidak (lihat item 5). DO yang sudah terbit sebelum perubahan ini tidak diubah. Migrasi 20260101005800. Diubah 16 Des (0078): DO tanpa referensi tidak ada lagi; yang memotong stok hanya DO ke vendor (RO) untuk barang AVTEK. DO SQ tidak memotong stok (sudah di Pick List). |
| Cetak DO (tanda tangan & footer) | Blok Shipped by / Received by (label, nama, garis, "Name, Signature") rata tengah di kotaknya masing-masing (kiri dan kanan). Teks "Form AT-031" dinaikkan tepat di bawah kotak form. |
| Nomor RQ / SQ | Nomor otomatis menjadi RQ.0001/MM/YY dan SQ.0001/MM/YY (4 digit, bulan/tahun terbit; urut per tahun melanjutkan nomor tahun berjalan). Nomor lama tidak diubah; nomor manual tetap bisa diisi. Migrasi 20260101005900. |
| RQ / SQ (Subject / Narasi) | Isian teks bebas di atas tabel item untuk RQ dan SQ (pengantar penawaran, data pesawat, uraian overhaul, dll.), menggantikan kalimat bawaan "In response to your Request For Quote (RFQ)…" di cetakan; bila kosong kalimat bawaan tetap tercetak. Urutan form dan cetak: Subject/Narasi → Item & Harga → Standard Conditions. Perihal SQ tetap ada. |
| RQ / SQ (WO Customer) | Saat mencatat approval customer, No. WO Customer / Kontrak dan tanggalnya wajib diisi. Setelah Approved, Sales dapat mengisi/mengoreksinya dari halaman detail (tercatat di histori). Tercetak di bawah "Approved by Customer" (WO No. dan Date). |
| Laporan Biaya per Proyek (Finance) | Menu Laporan → Biaya per Proyek (RQ/SQ): setiap RQ/SQ Approved dengan No. WO Customer, nilai jual, dan total PO/RO per mata uang, rincian per baris, Export Excel. PO/RO tertaut otomatis lewat MT yang merujuk RQ/SQ (sumber MT, SQ No. pada MT, atau JO dari RQ/SQ), atau lewat isian SQ No. (PO) / RQ No. (RO). Nilai = Qty × Unit Price sebelum Vat/PPN, Other/Discount, dan biaya Exim. Bawaan hanya Maintenance Manager; divisi lain dapat dibuka di Pengguna & Role. |
| Tautan PO/RO ke proyek (per baris) | Biaya proyek dihitung per baris PO/RO: baris yang berasal dari MT/JO/US Component selalu mengikuti RQ/SQ milik dokumen asalnya; isian SQ No. (PO) / RQ No. (RO) hanya dipakai untuk baris yang tidak punya tautan tersebut. PO gabungan beberapa proyek tidak lagi masuk ke satu SQ saja. Migrasi 20260101006000. |
| SQ No. / RQ No. hanya ke yang Approved | Isian SQ No. (MT, PO) dan RQ No. (RO) hanya boleh merujuk RQ/SQ yang sudah disetujui customer; pemilihnya hanya menampilkan yang Approved (bisa dicari juga dengan No. WO Customer). Rujukan lama yang sudah tersimpan tidak diubah. |
| Dokumen lanjutan di detail RQ/SQ | Daftar PO/RO/MT di halaman detail quotation sekarang memakai tautan yang sama dengan Laporan Biaya per Proyek (termasuk PO/RO dari MT), dan nomornya bisa diklik bila punya akses. |
| Nomor RQ / SQ (tanggal & bentrok) | Bulan/tahun pada nomor otomatis mengikuti Tanggal quotation (bukan tanggal input); nomor yang sudah dipakai, mis. nomor manual, dilewati otomatis sehingga tidak muncul error saat simpan. Nomor tidak berubah bila tanggal diedit setelah quotation dibuat. |
| RN US Component: Reason customer & Kode project | Dihapus dari form RN (arahan Pak Donny). RN baru tidak lagi mengisi keduanya; data lama tetap tersimpan. Kode project masih bisa diisi saat review di US Component bila diperlukan. |
| Nama Customer / Vendor tidak boleh dobel | Nama perusahaan dianggap sama bila hanya beda huruf besar/kecil, tanda baca, atau spasi ("PT. ABC" = "PT ABC" = "pt.  abc" = "PT.ABC"); ditolak di form, tambah cepat, maupun Import Excel (di preview tampil "Sudah terdaftar sebagai ..."). Spasi ganda di tengah nama dirapikan otomatis. Part Number tetap dicocokkan persis karena PN dengan/tanpa strip bisa barang berbeda. Data lama yang sudah dobel tidak diubah. Migrasi 20260101006100. |
| ~~Kondisi lot U/S tidak bisa keluar~~ | ~~Lot dengan Condition U/S, Unserviceable, AR / As Removed, BER, atau Scrap tidak dihitung stok tersedia dan tidak dapat dikeluarkan.~~ Dicabut 13 Desember 2026 (Pak Donny), lihat baris "Kondisi lot" di bawah. Migrasi 20260101006200 → 20260101006300. |
| RN dari RO ditolak | Komponen customer yang kembali dari vendor tetapi Rejected saat inspeksi RN kembali berstatus WIP dengan catatan alasan (sebelumnya tertahan "At Vendor"). Bila dikirim ulang ke vendor dengan DO yang merujuk RO yang sama, status menjadi At Vendor lagi. |
| Kondisi lot (Pak Donny, item 8) | New, OH (overhaul), AR (as removed), Rep (repair), dst. adalah status barang yang berkaitan dengan harga. Semua kondisi menambah stok saat RN Accepted dan boleh dikeluarkan lewat Pick List / DO. BER, Scrap, dan RAI hanya catatan produksi (US Component), tidak memengaruhi stok. Kolom U/S di halaman Stok dihapus. Migrasi 20260101006300. |
| Pick List vs DO (item 4) | Pick List hanya untuk pemakaian internal produksi (MT). Barang yang keluar Bizhub memakai DO dan langsung mengurangi stok; syaratnya barang sudah tercatat di stok. Diubah 16 Des (0078): barang SQ keluar stok lewat Pick List (MT dari SQ), lalu dikirim dengan DO SQ yang tidak memotong stok lagi. |
| Barang AVTEK diservis ke vendor (item 5) | Alur: Saldo Awal (stok sementara, referensi MT) → MT RO → RO → DO ke vendor merujuk RO (stok berkurang) → RN RO Accepted (stok kembali, maks. sebanyak yang keluar lewat DO untuk RO itu) → Pick List ke produksi. Berlaku juga untuk tools kalibrasi (stok tetap 1 setelah kembali). DO ke vendor ditolak bila stok belum ada, dengan arahan memakai Saldo Awal. Komponen customer (RO dari US Component) tetap di luar stok. Migrasi 20260101006300. |
| MT RO tidak Closed sebelum barang kembali (item 7) | MT jenis RO tetap Approved setelah RO terbit dan baru Closed otomatis setelah seluruh item diterima kembali lewat RN RO (Accepted). Tutup manual MT juga ditolak selama item PO belum diterima atau item RO belum kembali. MT RO lama yang sudah Closed padahal RO-nya belum kembali dibuka lagi (Approved). Detail MT RO: Diajukan → Repair Order → Barang kembali (RN RO) → Closed. |
| RN: hasil inspeksi saat RN dibuat (item 13) | Setiap item RN wajib dipilih Accept / Hold / Reject saat RN dibuat (catatan wajib untuk Hold / Reject); RN dan hasil inspeksinya tersimpan dalam satu transaksi. Hold barang (RN PO/RO) = lot Hold dan wajib PDR; RN tetap Hold selama PDR Open. Hold komponen customer (RN US) tanpa PDR, menunggu customer melengkapi kekurangannya. Reject = barang dikembalikan, tidak masuk stok. RN RO dapat diisi Kondisi dan Lokasi lot. |
| PO tanpa approval (item 11) | Tidak ada approval PO tambahan: PO terbit berdasarkan perbandingan harga, tanda tangan PO/RO digital. Pertanyaan harga/proyek ditangani langsung oleh Pak Donny di luar sistem. |
| Approved Vendor List (item 12) | Vendor PO/RO tidak dibatasi AVL (purchasing tetap jalan). Pembatasan dapat disiapkan kemudian bila diminta. |
| RQ/SQ revisi R1, R2 (item 14 & 20) | Revisi memakai nomor yang sama dengan akhiran R1, R2, ... (tercetak di Quote #). Revisi dapat dibuat dari status Submitted atau Rejected (alasan wajib); isi sebelum revisi diarsipkan dan dapat dilihat serta dicetak dari "Riwayat revisi" di detail RQ/SQ. |
| RQ/SQ Batal & Selesai (item 14) | RQ/SQ Approved dapat dibatalkan (customer batal, alasan wajib) atau ditandai Selesai sehingga tidak di-follow up lagi; Selesai dapat dibuka lagi dengan alasan. Status tetap Approved saat Selesai, sehingga laporan biaya proyek tetap memuatnya. |
| RQ/SQ narasi penutup (item 20) | Selain Subject/Narasi di atas tabel, tersedia Narasi penutup yang tercetak di bawah Standard Conditions. Standard Conditions tetap dipilih dari template. |
| DO ke RQ/SQ (item 15) | DO dapat dikaitkan (opsional) ke RQ/SQ yang Approved; DO US Component otomatis memakai RQ/SQ dari komponen. DO pertama menandai RQ/SQ tersebut Selesai ("Terkirim dengan DO …"); DO berikutnya tetap boleh (pengiriman bertahap). DO ke vendor (RO) tidak dikaitkan ke RQ/SQ. DO tampil di "Dokumen lanjutan" RQ/SQ. Diubah 16 Des (0078): RQ/SQ/RO wajib dipilih salah satu; DO SQ hanya setelah Pick List. |
| Total biaya PO/RO dalam IDR (item 16) | Kartu "Total biaya (IDR)" di detail PO dan RO: (nilai barang setelah Other/Discount + Vat/PPN) × kurs + Freight (impor & ekspor) + Duty Tax + PH & Storage + biaya lain-lain. Purchasing/Exim mengisi kurs biaya (Rp per 1 mata uang dokumen; kosong = kurs cetak untuk USD) dan biaya lain-lain (nama + nominal IDR). Laporan Biaya per Proyek menampilkan Total Biaya (IDR) per RQ/SQ dan per baris PO/RO (data untuk Finance, item 18); "kurs belum diisi" bila dokumen asing belum punya kurs. |
| Harga modal stok & markup (item 17) | Setiap lot punya harga modal IDR/unit: lot dari PO otomatis = harga PO × kurs termasuk porsi Other/Vat/biaya Exim; lot saldo awal diisi manual oleh Purchasing/MM di detail stok (dapat dikembalikan mengikuti PO). Harga modal rata-rata (tertimbang qty) dipakai Sales di form RQ/SQ: Harga modal × (1 + Markup %) = Unit price (USD dibagi kurs cetak). Harga modal & markup tersimpan per item, internal, tidak dicetak. Store tidak melihat harga modal. Lot barang AVTEK yang kembali dari RO belum punya harga modal otomatis. |
| Koreksi stok berkurang (item 10) | Menu Inventory → Koreksi Stok: Store mengajukan pengurangan per lot dengan alasan (Selisih stock opname, Rusak, Hilang, Kedaluwarsa, Lainnya) dan keterangan; stok baru berkurang setelah disetujui Maintenance Manager (pergerakan ADJUST di Stock Ledger). Ditolak = stok tetap. Qty yang sedang diajukan tidak dapat diajukan dobel. Barang lebih tetap lewat Saldo Awal / Stock Opname. |
| Cadangan barang project (item 6) | Barang PO untuk RQ/SQ (lewat MT atau SQ No. pada PO) otomatis dicadangkan untuk RQ/SQ tersebut saat RN Accepted. Pick List / DO untuk project lain yang mengambil stok cadangan ditolak kecuali dicentang pinjam darurat dengan alasan; pinjaman tercatat dan otomatis terganti saat pembelian project peminjam datang. Pemakaian project sendiri mengurangi cadangannya. Store/Purchasing dapat mengatur cadangan manual (0 = lepas). Cadangan RQ/SQ yang Rejected/Cancelled/Selesai tidak berlaku lagi. Stock check MT memakai stok bebas (diubah 15 Des, lihat "Komitmen stok SQ & stok bebas"; sebelumnya seluruh stok Available). |
| Koreksi dokumen, bukan batal (item 9) | Tombol "Koreksi" di RO, RN, DO, Pick List, dan JO hanya untuk pembuat dokumen (MM tetap bisa sebagai administrator); alasan wajib dan isi sebelum/sesudah tercatat di audit trail. Yang dapat dikoreksi hanya isian teks/tanggal/harga (RO: header, harga, discount, PPN; RN: referensi, catatan, identitas barang yang ikut dikoreksi di lot stok; DO: tujuan, referensi, catatan; Pick List: nama, WO, jam, catatan; JO: isian pekerjaan). Qty dan stok tidak dikoreksi di sini: pakai Material Return atau Koreksi Stok. |
| Hak akses saat issue/accept (bug "_mt_ro_auto") | Trigger penutup MT/RO yang berjalan saat COMMIT kini berjalan dengan hak sistem, sehingga RN accept, issue, dan transaksi lain tidak lagi gagal "Akses ditolak" untuk semua role (termasuk MM). MM juga dapat melampirkan file di semua dokumen yang dapat dibukanya. Pesan "Akses ditolak" kini menyertakan penyebab teknis agar mudah dilaporkan. |
| Stok minimum & warna stok | Engineering dan MM mengisi "Stok minimum" di Master Part Number (form atau kolom MIN STOCK di import Excel; kolom kosong saat import = nilai lama tidak diubah). Inventory Stock: angka Available kuning bila tersedia ≤ minimum, merah bila habis (minimum diisi atau pernah ada lot, tersedia 0). Tab "Menipis (≤ min)" dan "Habis". Minimum 0 = tanpa batas minimum, PN tanpa minimum yang belum pernah punya stok tidak diberi warna merah. |
| Tanda tangan RQ/SQ | Tanda tangan digital tidak lagi digambar di form quotation; diambil dari Profil akun yang menyimpan (sama seperti dokumen lain). Nama dan jabatan terisi dari Profil dan dapat diubah. |
| Cetak RN dan JO | Isi form dicetak di tengah kertas (margin kiri-kanan seimbang), tidak terpotong ke kiri. |
| Kategori material | Kategori baru EXPENDABLE (kode EXP). Type code otomatis: ROTABLE=ROT, CONSUMABLE=CON, EXPENDABLE=EXP, TOOLS=TOOLS. Import Master PN menerima nama kategori atau kodenya. |
| Import stok awal (Saldo Awal) | Menu Saldo Awal → "Import Excel stok awal". Sheet dan baris judul dicari otomatis (fleksibel, tidak harus format rekap Store); wajib PART NUMBER dan QTY. PN ALT = PN alternatif: qty ALT menjadi lot pada PN alternatif. STATUS = kondisi, TYPE = kategori. Dilewati dan ditampilkan di pratinjau: PN tidak valid (-, NPN, UNK), barang customer, qty 0, baris yang sama persis. PN yang belum terdaftar didaftarkan Engineering/MM dari layar import atau lewat Import Master PN. |
| Qty PN alternatif di Inventory Stock | Kolom "Alt PN · qty" menampilkan Alt PN beserta total stok tersedia PN alternatifnya pada baris yang sama. |
| Progress produksi | PPIC mengisi 0–100% untuk tiap 9 tahap produksi (tahap sistem, bukan kolom Excel) dan Remarks PPIC (rapat produksi) di US Component. Progress komponen = rata-rata 9 tahap. Monitoring Produksi → tab "Progress komponen" menampilkan progress keseluruhan dan per komponen. |
| Pekerjaan lama (rekap INCOMING US) | Monitoring Produksi → tab "Pekerjaan lama": PPIC/MM mengimpor rekap; hanya untuk monitoring (nomor RN/MT/Job berupa teks, tidak membuat dokumen/stok). Import ulang memperbarui baris yang sama (RN + PN + SN) tanpa menimpa progress dan remarks PPIC. MM dapat menghapus baris salah import. |
| Perubahan item MT oleh Purchasing | Purchasing tidak lagi mengedit MT atau interchange langsung. Tombol "Ajukan perubahan item" di MT: ganti PN wajib disetujui Engineering dan MM; qty PO melebihi kebutuhan MT (MOQ) wajib disetujui MM. Setelah disetujui, perubahan langsung diterapkan (MOQ berlaku sekali) dan PO baru dapat dibuat sesuai persetujuan. Edit MT tetap untuk pemilik MT dengan izin MM. |
| Kerapian kode | Daftar kategori material, kategori Pick List, badge Aktif/Nonaktif, dan rumus total PO/RO kini satu sumber (tidak ada salinan ganda). |
| PN baru di RQ/SQ (seperti MT) | Di kotak pencarian PN, ketik PN lalu pilih "Ajukan PN baru … ke Engineering" (seperti tambah customer baru), atau klik "PN baru" di baris; isi PN, Description, UOM, serta usulan kategori, manufacturer, dan catatan (opsional). Pilihan yang sama ada di kotak PN Material Ticket. saat Draft disimpan, PN otomatis diajukan ke Engineering (menu Pengajuan PN), baris berstatus "Menunggu Engineering". Tombol "Kirim ke customer" (dan approval) baru bisa setelah Engineering mendaftarkan semua PN baru; baris otomatis tertaut ke Master. Bila ditolak, Sales mengubah baris di Draft. PN yang ternyata sudah ada di Master langsung tertaut. Pengajuan untuk PN yang sama dipakai bersama (MT/quotation). Sebelumnya pengajuan baru dibuat setelah customer approve. |
| Format PO AT-069 | Cetak PO mengikuti sheet PO pada ISIAN FIELD: kop + kotak PO #/Date/REF, Vendor/Bill To/Ship To (Tax Nbr, Attn, email exim), baris Buyer–FOB, tabel item dengan keterangan di bawah description, Comments (Internal REF + External Ref), Sub Total, Disc, Shipping Cost, Bank fee, Misc Charges/Hazmat Fee, Grand Total, tick box dokumen, catatan AWB, Authorized Signature. Form Buat PO dan Detail PO (Isian cetak) mendapat isian yang sama; harga satuan hingga 4 desimal. Other di PO lama sekarang bernama Disc. |
| Edit PO sekaligus | Tombol "Edit PO" di detail PO membuka satu halaman untuk semua isian: vendor & alamat, REF/Buyer/Ship Via/Method/Terms/FOB, currency & cetak dalam, Vat, Disc, Shipping Cost, Bank fee, Hazmat, item (qty, harga, cond, lead time, keterangan, alasan MOQ, hapus, tambah dari MT Approved), Comments/Internal REF/catatan internal, isian cetak (Bill/Ship To, Attn, External Ref, tick box, penanda tangan), isian tambahan (SQ No., project, PH & Storage), Exim Impor, kurs & biaya lain IDR. Disimpan sekaligus; tombol ubah per kotak di detail PO dihapus. Print PO: angka panjang di kolom Unit/Total Price dikecilkan otomatis agar tidak keluar garis. |
| Preview file sebelum upload | Dokumen pendukung (semua dokumen): file yang dipilih tidak langsung terunggah; tampil daftar dengan tombol Preview dan Keluarkan, lalu klik "Unggah N file". Form RN: lampiran yang dipilih juga dapat di-preview/dikeluarkan sebelum RN disimpan. Import Master (PN/Customer/Vendor), Import stok awal, Import pekerjaan lama, dan Import CSV Saldo Awal: tombol Preview file asli di samping nama file (selain tabel preview hasil baca yang sudah ada). Preview: PDF dan gambar tampil langsung, Excel (.xlsx)/CSV sebagai tabel per sheet; Word dan .xls lama dibuka lewat "Buka di tab baru". |
| Cetak RN (AT-008R1) | Label "7. Date" menjadi "7. Date RN" (tanggal RN diterbitkan; semula "7. Date Issue", diubah Firman 16 Des). Tanggal di samping tanda tangan Received by dihapus (Firman, 15 Des). |
| Kolom Qty di cetak RN (AT-008R1) | Pada tabel "8. Received Aircraft / Components", kolom Qty disisipkan di sebelah kanan Serial No., berisi qty item dari form RN beserta satuannya (mis. "10 EA"); skema lebar disetujui Firman. Lebar diambil dari area Serial No. yang lama (Serial No. kini kolom K–L, Qty kolom M–N). Kolom No., Description, Part Number, dan Conform tidak berubah. Serial number panjang dibungkus 2 baris dan hurufnya dikecilkan agar tinggi baris tetap (Firman, 15 Des). |
| Komitmen stok SQ & stok bebas (0073) | SQ Approved otomatis mencadangkan stok sebatas stok bebas; kekurangannya ditandai "perlu PO" (audit Cadangan Stok) dan barang PO untuk SQ tsb otomatis menambah cadangannya. Detail SQ menampilkan panel Ketersediaan stok (Qty SQ, Available, Stok bebas, Dicadangkan, Kekurangan); saat Draft/Submitted hanya peringatan. Stok bebas = Available − cadangan RQ/SQ lain − qty yang sudah dijanjikan ke MT lain (sudah stock check, belum dikeluarkan); per project dihitung max(cadangan, janji MT) agar tidak ganda. Stock check MT memakai stok bebas (cadangan project MT itu sendiri boleh dipakai). Cadangan RQ/SQ yang belum Approved lepas setelah Valid Until lewat. Approval SQ dan stock check MT mengunci PN terkait sehingga 3–5 pengguna bersamaan berjalan antre per PN dan tidak menjanjikan stok yang sama dua kali; Pick List/DO tetap mengunci lot sehingga stok tidak pernah minus (Firman, 15 Des). |
| Master UOM & stok per PN + UOM (0074) | Master PN: field UOM (pilih dari daftar UOM; tombol "Daftar UOM" untuk Maintenance Manager menambah / menonaktifkan). Data lama dinormalkan (EA → Each, LTR → Liter, KG → Kg, ...). UOM terisi otomatis saat PN dipilih dan tetap dapat diketik (dengan saran daftar) di RQ/SQ, MT (buat & edit), PO (buat & edit; terkunci setelah RN), RO, RN, DO (PN terdaftar mengisi Description & UOM), saldo awal stok, cadangan stok, dan pengajuan PN; isian dokumen yang disimpan, Master PN tidak berubah. Stok, Inventory Stock (satu baris per PN + UOM), lot, Stock Ledger, cadangan RQ/SQ, pinjaman, stock check MT, Pick List, dan DO dihitung per PN + UOM tanpa konversi. Import Master PN & import stok: UOM di luar daftar ditolak; singkatan umum dicocokkan otomatis (Firman, 16 Des). |
| Pilihan mata uang dokumen (0075) | Isian mata uang harga pada RQ/SQ, PO (buat & edit), dan RO (buat & panel detail) berupa dropdown USD, EUR, GBP, IDR, SGD, AUD (Firman, 16 Des; "SQD" ditafsirkan SGD). Sebelumnya RQ/SQ hanya IDR/USD dan PO/RO IDR/USD/EUR/SGD. Biaya Exim tetap IDR. "Cetak dalam" & kurs: lihat baris 0076. |
| Cetak dalam semua mata uang (0076) | Pilihan "Cetak dalam" sama dengan pilihan mata uang (USD, EUR, GBP, IDR, SGD, AUD) di RQ/SQ, PO, RO (Firman, 16 Des). Kurs diisi sebagai Rupiah (dipilih Firman): "Kurs (Rp per 1 <mata uang harga>)" dan "Kurs (Rp per 1 <mata uang cetak>)"; bila salah satunya IDR cukup satu kurs. Konversi = harga × kurs harga ÷ kurs cetak; baris "Exchange rate: 1 USD = IDR …; 1 EUR = IDR …" ikut tercetak. Data lama (harga IDR dicetak USD) dipindah otomatis. Kurs mata uang harga juga dipakai untuk harga jual dari harga modal di RQ/SQ (semua mata uang, isian opsional di Header) dan untuk harga modal PO/RO bila kurs biaya kosong. Ganti mata uang harga = kurs lama dikosongkan. |
| Perbaikan ganti mata uang (0080) | Bug 0076 (dilaporkan Firman 16 Des: "Isian belum sesuai aturan" di RQ): RQ/SQ/PO/RO yang dicetak dalam mata uang lain lalu mata uang harganya diganti saat Edit ditolak constraint print_rate_chk, karena kurs mata uang lama otomatis dikosongkan. Kini pilihan cetak ikut dikosongkan sementara dan langsung disimpan ulang oleh form bersama kurs baru. Pesan "Isian belum sesuai aturan" kini menyebut nama aturan (constraint) yang dilanggar. |
| Aturan Jalur RQ dihapus ulang (0081) | Di database produksi aturan lama "RQ wajib Jalur pekerjaan" (quotations_check) ternyata masih ada walau seharusnya dihapus 0056; simpan RQ ditolak "Isian belum sesuai aturan (quotations_check)" (dilaporkan Firman 16 Des). 0081 menghapusnya lagi (aman diulang). Keputusan tetap: RQ tanpa Jalur pekerjaan; jalur ditentukan PPIC di JO. |
| Cetak RQ: Date tanda tangan | Firman (16 Des): label "Date :" di atas Authorized Signature dan tanggalnya saling menimpa (label di kolom No. yang sempit). Kini dicetak satu teks "Date : d-mmm-yy" selebar B62:D62. |
| Cetak SQ: header Lead Time / Remarks | Firman (16 Des): header kolom terakhir "Lead Time / Remarks" (muncul bila ada item ber-catatan) menembus batas kanan tabel. Kini dikecilkan / dibungkus agar muat di selnya; bagian lain cetak SQ tidak berubah. |
| Dropdown UOM | Firman (16 Des): saran UOM (datalist browser) tidak muncul bila UOM sudah terisi. Isian UOM di semua dokumen kini combobox: klik / fokus / tombol panah menampilkan seluruh daftar UOM aktif, ketik untuk menyaring, dan tetap boleh diketik bebas (singkatan dikenal tetap dinormalkan, mis. EA → Each). Daftar tidak terpotong tabel / dialog. Bila daftar UOM belum termuat, dipakai daftar baku. Master PN tetap pilihan dari daftar. |
| Import item dari Excel | Permintaan Pak Donny via Firman (16 Des): selain Tambah baris, item dapat diimpor dari Excel/CSV (tombol "Import Excel", ada template) di RQ/SQ, Buat MT, Edit MT, DO, RN US Component, dan Saldo Awal manual (menggantikan import CSV lama; nama kolom lama tetap dikenali). Judul kolom dicari otomatis (PART NUMBER & QTY wajib). Setiap PN dicocokkan ke Master: terdaftar → Description dari Master, UOM Master bila kosong; belum terdaftar → RQ/SQ & Buat MT: PN baru (Description wajib, diajukan ke Engineering saat disimpan, sama seperti ketik manual); DO: teks bebas (stok tetap mewajibkan PN terdaftar saat DO disimpan); Edit MT, RN US, Saldo Awal: ditolak. PN Inactive ditolak. Preview per baris sebelum ditambahkan; baris kosong diganti, isian tetap dapat diubah. Tidak ada di PO/RO dan RN PO/RO karena itemnya ditarik dari MT / outstanding PO/RO. |
| Qty cetak MT (0077) | Permintaan Firman (16 Des). Cetak MT AT-011R1: Qty Request = qty permintaan; Qty Issued = qty tersedia hasil stock check = min(stok, request), mis. stok 2 & request 3 → 2; Qty Balance = sisa stok sesudah dipotong = stok tersedia (stok bebas PN + UOM) saat stock check − Qty Issued, mis. stok 2 & request 3 → 0 (jumlah stok saat stock check disimpan per baris). Sebelumnya Qty Issued = qty yang sudah keluar lewat Pick List dan Qty Balance = request − issued. Sebelum stock check (dan MT RO, yang tanpa stock check) kedua kolom kosong; MT yang di-stock check sebelum 0077 tidak punya data stok sehingga Qty Balance kosong. Detail MT: kolom baru "Qty balance (check)" (dialog stock check juga menampilkan Qty balance setelah check); kolom Pick List diganti nama menjadi "Keluar (Pick List)" dan "Sisa belum keluar" agar tidak tertukar dengan kolom cetak. Pengurangan stok tidak diubah: setelah stock check stok bebas berkurang (dijanjikan ke MT), stok fisik / Inventory Stock berkurang saat Pick List / DO (lihat pertanyaan A-36). |
| DO referensi RQ / SQ / RO (0078) | Permintaan Firman (16 Des). Form DO: Referensi wajib salah satu RQ, SQ, atau RO; pilihan US Component dihapus; DO tanpa referensi ditolak. RQ: pilihan hanya RQ Approved yang punya komponen US Component (langsung / lewat JO) Completed & SVC; item = komponen tersebut (PN, S/N, qty 1 tetap), tujuan & Ref Customer dari customer dan WO RQ; tidak mengubah stok; komponen otomatis Delivered. Komponen tanpa RQ tidak dapat di-DO: PPIC menghubungkan RQ lewat kartu "Hubungkan RQ" di detail JO (RQ Approved, customer sama). Tombol "Buat Delivery Order" di US Component membuka DO RQ komponen itu. SQ: pilihan hanya SQ Approved yang barangnya sudah keluar lewat Pick List (MT dari SQ) dan belum seluruhnya di-DO; item terisi dari sisa Pick List per PN + UOM (issue − return − sudah di-DO); qty tidak boleh melebihi sisa itu; DO SQ tidak memotong stok lagi. RO: tidak berubah (barang AVTEK ke vendor memotong stok). DO pertama tetap menandai RQ/SQ Selesai. Import Excel & Tambah baris hanya untuk DO RO. DO lama tidak diubah. |
| SQ hanya untuk satu MT aktif (0078) | Permintaan Firman (16 Des). SQ yang sudah dipakai MT (sumber SQ atau isian SQ Number di detail MT) tidak dapat dipakai MT lain selama MT tersebut aktif; bila MT itu Cancelled / Rejected, SQ dapat dipakai lagi. Pilihan SQ di Buat MT menyembunyikan SQ yang sudah dipakai; server menolak saat MT dibuat atau SQ Number diisi. MT lama yang sudah berbagi SQ tidak diubah. RQ tidak dibatasi. |
| RN tanpa Project Name | Permintaan Firman (16 Des): isian Project Name dihapus dari form RN (item PO) dan dari detail RN (tampilan & dialog Ubah). Kolom database tetap ada (data lama tidak dihapus, tidak ditampilkan). Project Name di PO tidak berubah. |
| Koreksi DO satu dialog (0079) | Permintaan Firman (16 Des): tombol Koreksi di detail DO memuat seluruh isian AT-031 dalam satu dialog: 2. Address Destination, 3. Ref Customer, 4. Date Ref Customer, 5. Reff. Internal RO/PO, 6. Date Issued, Note, 13. Put Tick On Appropriate Box (centang), 14. Customer Comment, 15. Sign of Shipper, 16. Sign of Receiver, serta per item 8. Description, 10. Serial Number, 12. Remarks. Panel "Isian cetak" terpisah dihapus; tanggal 4 & 6 kini tampil di kartu Header. Qty, PN, UOM, dan referensi tidak dapat dikoreksi (terkait stok / Pick List / komponen). Koreksi tetap hanya oleh pembuat DO (MM sebagai administrator), dengan alasan dan tercatat di audit trail; sebelumnya isian cetak dapat diubah semua user Store. Shipped by dikosongkan = tetap nama sebelumnya. |
| Tanggal terima customer di DO (0079) | Permintaan Firman (16 Des): "Date :" di atas Received by pada cetak AT-031 adalah tanggal barang diterima customer. Isian baru "Date (diterima customer)" di Buat DO (sebelah 16. Sign of Receiver), di dialog Koreksi, dan tampil di kartu Header detail DO. Tercetak "Date : dd mmmm yyyy"; kosong bila belum diisi. Date di atas Shipped by tetap tanggal DO. |
| Pencarian Stock Ledger | Kotak cari di Stock Ledger kini juga mencari Part Number, Alt. PN, dan deskripsi PN (selain nomor dokumen dan catatan); tetap dapat digabung dengan filter Pergerakan dan tanggal. |
