import { CheckCircle2, HelpCircle } from 'lucide-react'
import { AUDIT } from '@/forms/audit'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Card, Collapsible, type Tone } from '@/components/ui/primitives'
import type { AuditStatus } from '@/forms/audit'

const STATUS: Record<AuditStatus, { label: string; tone: Tone }> = {
  Matched: { label: 'Sesuai', tone: 'green' },
  'Partially Matched': { label: 'Sebagian besar sesuai', tone: 'amber' },
  'Pending Validation': { label: 'Menunggu pengecekan', tone: 'amber' },
  'Reference Missing': { label: 'Contoh form belum ada', tone: 'red' },
}

/* Aturan terkonfirmasi dipisahkan dari keputusan yang masih menunggu konfirmasi AVTEK.
   Implementasi untuk butir pending bersifat sementara dan mudah diubah (lihat kolom "Perilaku saat ini"). */
const CONFIRMED = [
  'Master PN dibuat & diubah hanya oleh Engineering; tipe RAW MATERIAL / CHEMICAL / TOOLS ditetapkan Engineering di Master PN. PN baru dapat diketik langsung di baris MT: baris berstatus PENDING sampai Engineering mendaftarkannya, dan stock check Store menunggu verifikasi tersebut.',
  'Kategori material: ROTABLE (Type ROT), CONSUMABLE (Type CON), RAW MATERIAL, CHEMICAL, TOOLS.',
  'Civil/Military tidak ada di Quotation (cukup tujuan customer); untuk JO/US jenisnya mengikuti nomor JO.',
  'Nomor form: RN AT-008R1, PDR AT-059R1, JO AT-009, MT AT-011R1, Pick List AT-074, PO AT-069, RO AT-107, DO AT-031. RQ dan SQ form Sales, tanpa nomor AT.',
  'Semua nomor dokumen otomatis, reset ke 0 tiap tahun. Pemohon wajib memilih seri (mis. MT BRK, MT PRP) sebelum nomor dibuat; seri diatur Maintenance Manager di menu Penomoran.',
  'Akses per divisi sesuai form (tidak per orang): Sales (RQ, SQ, history), Store (RN, PDR, MT, Pick List, DO, history & rekap; tanpa harga), PPIC Bizhub (JO, rekap US Component), PPIC Hangar (MT proyek & JO Hangar), Engineering (Master PN & review PN baru), Produksi (MT & Pick List), Purchasing (PO, RO, Exim, rekap stok).',
  'MT diterbitkan PPIC Bizhub/Hangar, Produksi, dan Store. SQ untuk pekerjaan hangar: MT dibuat PPIC Hangar; SQ bukan hangar: MT dibuat Store. Setiap MT wajib approval Maintenance Manager tanpa batas nilai; approval biaya ada di manajemen.',
  'Jenis JO: CS = JO.Civil Caplist, MC = JO.Militer Caplist/No Cap, CN = JO.Civil No Cap, INT = JO.Int. Nomor otomatis JO.<jenis>.nnn/DD/MM/YY, urut per jenis dan reset tiap tahun.',
  'Setiap JO wajib merujuk RN: JO Hangar memakai RN saat pesawat/komponen masuk hangar, JO Workshop memakai RN US saat komponen diterima. Hanya JO Internal (INT) yang boleh tanpa RN.',
  'DO ke vendor merujuk RO: tujuan (vendor), Our Ref (No. RO), dan item diambil dari RO. DO ke customer memakai US Component.',
  'Riwayat harga Sales: 8 penawaran terakhir untuk PN yang sama, dapat langsung dipakai sebagai harga baru.',
  'JO boleh terbit sebelum approval customer. Tidak setiap JO memiliki MT.',
  'RQ/SQ tidak wajib untuk produksi: JO dapat terbit tanpa RQ (customer dari US Component atau Master Customer). Bila ada RQ/SQ, progres produksinya terlihat dari halaman RQ/SQ.',
  'Dari JO Bizhub dan Hangar terlihat apa yang dikerjakan (US Component, MT, Pick List, PO, RO, PDR, DO); ringkasan semua JO ada di Monitoring Produksi.',
  'Setiap PO wajib berasal dari MT.',
  'Hold dilepas oleh Store. Over-delivery ditolak; kekurangan kirim dicatat sebagai Missing Item.',
  'Total PO = (Sub Total − Other) + Vat; Total RO = (Sub Total − Discount) + PPN.',
  'DO tidak mengurangi stok (stok keluar lewat Pick List). Penerimaan RO tidak menambah stok.',
  'Release komponen (8130-3/CRS) di luar lingkup sistem; MM hanya menandatangani MT. DO US Component tidak menunggu dokumen release.',
  'U/S dan RAI wajib disertai catatan. Saldo awal / stock opname diposting Store tanpa approval.',
  'RN (5) Date = tanggal dokumen referensi pada (3)/(4); (7) Date = tanggal RN terbit. Tanggal isi dicetak di bawah tanda tangan RN.',
  'PDR menempel pada RN, dibuat saat penerimaan bermasalah (selisih qty, PN/SN tidak sesuai, cacat). Selama PDR Open, item tidak bisa di-Accept dan tidak masuk stok.',
  'PDR diisi dan ditandatangani Store (termasuk blok 24 yang menutup PDR); Quality hanya melihat.',
  'Data Exim (AWB, Shipper, Freight Cost, Duty Tax) diisi personel Exim di Purchasing per PO/RO, tanpa nomor tersendiri; Dashboard Exim menampilkan seluruh item PO/RO sampai penerimaan RN.',
  'EO (Engineering Order) dicatat sebagai No. EO pada RO, bukan dokumen terpisah. Penerimaan dari RO memakai seri RN/RO; dari PO memakai RN/SS.',
  'Penanda tangan PO/RO: Harjady Halim (Director) sesuai template.',
  'Quality tidak masuk alur transaksi: hanya rekap input/output dan register Quality System (masa berlaku sertifikat). Maintenance Manager mengatur akses halaman tiap divisi (saklar on/off).',
  'RQ.431 hanya contoh format dari Sales.',
]
const PENDING: [string, string][] = [
  ['Format akhir nomor tiap dokumen (Nomor otomatis/bulan/tahun dengan prefix JO., PDR., RN., PO., RO., DO., RQ., SQ., PL., MT.)', 'Format lama tetap dipakai sampai diatur Maintenance Manager; counter sudah reset per tahun.'],
  ['Dokumen mana saja yang memakai seri selain MT', 'Seri bisa disimpan untuk semua dokumen; yang diwajibkan saat membuat dokumen baru MT.'],
  ['Isian internal SQ yang tidak dicetak (harga modal, margin, komisi) dan paket overhaul dengan sub-part (contoh SQ.157)', 'Belum ada di sistem. Menunggu keputusan siapa yang boleh melihat, besaran komisi, dan cara pembagian harga paket.'],
  ['Data register Quality System', 'Menunggu file Excel dari Quality untuk dimigrasikan; field mengikuti usulan awal.'],
  ['Nama PDR: Production Defect Report vs Product Discrepancy Report', 'Menu memakai "PDR (AT-059R1)"; judul cetak mengikuti form asli.'],
  ['Role tersendiri untuk personel Exim', 'Memakai role Purchasing.'],
  ['Harga PO/RO untuk Store', 'Tidak ditampilkan di layar Store, tetapi aksesnya belum dikunci penuh di sistem.'],
  ['Sumber nama Store Keeper pada cetak MT', 'Diambil dari pengguna Store yang melakukan cek stok.'],
  ['PDR AT-059R1: penomoran blok form vs Completion Guide', 'Form memakai (21)–(27); Completion Guide bergeser sampai (29). Aplikasi mengikuti nomor yang tercetak di form.'],
  ['PDR: siapa "Additional Approval" (26)–(27)', 'Mengikuti Completion Guide no. 28–29 (customer); dicatat oleh Store.'],
]

export default function Notes() {
  return (
    <>
      <PageHeader title="Menunggu Konfirmasi" crumbs={[{ label: 'Administrasi' }, { label: 'Menunggu Konfirmasi' }]} subtitle="Aturan yang sudah disetujui dipisahkan dari keputusan yang masih menunggu konfirmasi manajemen. Aturan yang masih menunggu dapat diubah kapan saja." />
      <PageBody>
        <Collapsible title={<span className="inline-flex items-center gap-2"><CheckCircle2 size={15} className="text-emerald-600" />Aturan terkonfirmasi</span>}>
          <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-ink-700">{CONFIRMED.map((c) => <li key={c}>{c}</li>)}</ul>
        </Collapsible>
        <Card title={<span className="inline-flex items-center gap-2"><HelpCircle size={15} className="text-gold-600" />Menunggu konfirmasi ({PENDING.length})</span>} pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-[13px]"><thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wide text-ink-500"><tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Topik</th><th className="px-4 py-2">Yang berlaku sementara</th></tr></thead>
            <tbody className="divide-y divide-ink-100">{PENDING.map(([k, v], i) => <tr key={k}><td className="px-4 py-2 text-ink-400">{i + 1}</td><td className="px-4 py-2 font-medium">{k}</td><td className="px-4 py-2 text-ink-600">{v}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Kesesuaian form cetak" subtitle="Tampilan cetak mengikuti form resmi AVTEK. Hasilnya belum dibandingkan langsung dengan cetakan Excel asli, jadi bisa ada selisih kecil pada ukuran kolom atau huruf." pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-[13px]"><thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wide text-ink-500"><tr><th className="px-4 py-2">Form</th><th className="px-4 py-2">Nama</th><th className="px-4 py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-ink-100">{AUDIT.map((a) => <tr key={a.code}><td className="px-4 py-2 font-semibold">{a.code}</td><td className="px-4 py-2 text-ink-700">{a.name}</td><td className="px-4 py-2"><Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge></td></tr>)}</tbody></table></div>
        </Card>
      </PageBody>
    </>
  )
}
