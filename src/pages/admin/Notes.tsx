import { CheckCircle2, HelpCircle } from 'lucide-react'
import { AUDIT } from '@/forms/audit'
import { PageBody, PageHeader } from '@/components/layout/AppShell'
import { Badge, Card, Collapsible } from '@/components/ui/primitives'

/* Aturan terkonfirmasi dipisahkan dari keputusan yang masih menunggu konfirmasi AVTEK.
   Implementasi untuk butir pending bersifat sementara dan mudah diubah (lihat kolom "Perilaku saat ini"). */
const CONFIRMED = [
  'Master PN dibuat & diubah hanya oleh Engineering; role lain memilih PN yang tersedia.',
  'Kategori material: ROTABLE (Type ROT), CONSUMABLE (Type CON), RAW MATERIAL, CHEMICAL, TOOLS.',
  'Master Customer dikelola Maintenance Manager dan menjadi referensi RQ/SQ.',
  'RQ/SQ bukan transaksi produksi; diteruskan ke produksi hanya setelah approval customer. Sales tidak membuat Master PN.',
  'MT dapat berasal dari Sales (SQ/RQ), PPIC Hangar, Production, dan Store (floating stock); Store memeriksa stok; Maintenance Manager menyetujui.',
  'RN berdasarkan PO / referensi sah; tidak boleh melebihi outstanding PO; Hold & Rejected tidak dihitung stok tersedia.',
  'Pick List untuk pengeluaran ke Production; return berlebih wajib merujuk pengeluaran sebelumnya.',
  'RO terpisah dari PO dan memakai form RO sendiri.',
  'Divisi Quality mengisi register Quality System; Maintenance Manager mengatur akses halaman tiap divisi (saklar on/off).',
  'Isian cetak mengikuti Completion Guide tiap form: RN (5) tanggal barang diterima & (7) tanggal RN terbit; DO (4)/(6) tanggal PO/RO customer & JO; nama penanda tangan dari pengguna yang mengisi.',
  'US Component dimonitor tersendiri dan tidak menambah stok; delivery setelah SVC dan persyaratan dokumen release terpenuhi.',
]
const PENDING: [string, string][] = [
  ['Field register Quality System', 'Mengikuti usulan awal (praktik umum record quality organisasi perawatan); dapat disesuaikan bila ada format dari Quality.'],
  ['Kode Type untuk RAW MATERIAL, CHEMICAL, TOOLS', 'Tidak diberi kode; tampil "Belum ditetapkan".'],
  ['Nomor form Delivery Order', 'Referensi menyebut AT-031 (workbook) dan AT-010 (PDF "FORM AT (numbering)"). Aplikasi memakai AT-031 sesuai instruksi.'],
  ['Nomor form RN: AT-008R1 vs AT-008', 'Workbook bernomor AT-008R1, PDF numbering AT-008. Aplikasi memakai AT-008R1.'],
  ['Nomor form MT: AT-011 vs AT-011R1', 'Footer form tertulis "Form AT-011R1"; dicetak seperti sumber.'],
  ['Nomor form Repair Order (AT-TBA) & label "PO #"', 'Dipertahankan apa adanya dari workbook.'],
  ['Aturan reset penomoran (per tahun?) & lebar digit', 'Counter per tahun; 3 digit (PO/RO/RN/DO) dan 4 digit (MT/PL) mengikuti sampel; MM dapat menetapkan nomor awal.'],
  ['Format nomor JO (mis. 1001-05A26)', 'Diisi manual oleh PPIC, wajib unik.'],
  ['Daftar kode unit pada nomor MT (STR, PRD, BRK, PRP, …) dan kode untuk MT dari Sales', 'Diisi saat membuat MT (2–5 huruf); default STR/HGR/PRD hanya saran.'],
  ['Apakah MT yang seluruh itemnya tersedia tetap memerlukan approval MM', 'Semua MT melalui approval MM sebelum Pick List/PO (mengikuti urutan alur pada instruksi).'],
  ['Batas nilai/jenis approval MT', 'Tidak ada batas nilai.'],
  ['JO sebelum approval customer', 'Tidak diizinkan: JO hanya dari RQ yang Approved dan diteruskan Sales (prototype v5 sebelumnya mengizinkan "Approval Pending — WIP").'],
  ['JO wajib untuk MT Production', 'Opsional dengan peringatan.'],
  ['PO tanpa referensi MT', 'Diizinkan untuk PN Master; ditandai "tanpa MT".'],
  ['Pelepas Hold (siapa & dokumen apa)', 'Store memutuskan Hold → Accepted/Rejected satu kali.'],
  ['Toleransi over-delivery / short-ship', 'Over-delivery ditolak; short-ship dicatat sebagai Missing Item.'],
  ['Perlakuan "Other" (PO) dan "Discount" (RO) terhadap total; tarif PPN/Vat', 'Mengikuti rumus sel workbook sampel: tidak dijumlahkan; tarif diisi per dokumen.'],
  ['Kebijakan stok saat Delivery Order material', 'DO material tidak mengurangi stok; material keluar melalui Pick List.'],
  ['Penerimaan RO untuk part milik AVTEK (bukan komponen customer)', 'RN dari RO tidak mengubah stok.'],
  ['Pejabat & dokumen release komponen (8130-3 / CRS)', 'Verifikasi dokumen: Engineering; otorisasi: Maintenance Manager.'],
  ['Tindak lanjut U/S dan RAI', 'Dicatat dengan catatan wajib; tidak dapat dikirim sebagai serviceable.'],
  ['Approval saldo awal / stock opname', 'Diposting Store dengan referensi wajib; tercatat di ledger & audit.'],
  ['Pengelola pengguna & role; satu user banyak role', 'Maintenance Manager; satu role per pengguna.'],
  ['Variasi format RQ.432–440', 'Template RQ.431 dipakai.'],
  ['PDR AT-059R1: penomoran blok form vs Completion Guide', 'Form memakai (21)–(27); Completion Guide bergeser sampai (29). Aplikasi mengikuti nomor yang tercetak di form.'],
  ['PDR: siapa "Additional Approval" (26)–(27)', 'Mengikuti Completion Guide no. 28–29 (customer); dicatat oleh Store/Quality.'],
  ['PDR: nomor dokumen', 'Form tidak memiliki kolom nomor; sistem memberi nomor referensi NNN/MM/YY/PDR (tidak dicetak).'],
  ['PDR: tindak lanjut stok', 'PDR hanya laporan; keputusan stok tetap di inspeksi RN (Rejected/Hold).'],
]

export default function Notes() {
  return (
    <>
      <PageHeader title="Pending Confirmation" crumbs={[{ label: 'Administrasi' }, { label: 'Pending Confirmation' }]} subtitle="Aturan yang sudah terkonfirmasi dipisahkan dari keputusan yang masih menunggu konfirmasi AVTEK. Tidak ada aturan pending yang dikunci permanen." />
      <PageBody>
        <Collapsible title={<span className="inline-flex items-center gap-2"><CheckCircle2 size={15} className="text-emerald-600" />Aturan terkonfirmasi</span>}>
          <ul className="list-disc space-y-1.5 pl-5 text-[13px] text-ink-700">{CONFIRMED.map((c) => <li key={c}>{c}</li>)}</ul>
        </Collapsible>
        <Card title={<span className="inline-flex items-center gap-2"><HelpCircle size={15} className="text-gold-600" />Menunggu konfirmasi ({PENDING.length})</span>} pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-[13px]"><thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wide text-ink-500"><tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Topik</th><th className="px-4 py-2">Perilaku saat ini (sementara)</th></tr></thead>
            <tbody className="divide-y divide-ink-100">{PENDING.map(([k, v], i) => <tr key={k}><td className="px-4 py-2 text-ink-400">{i + 1}</td><td className="px-4 py-2 font-medium">{k}</td><td className="px-4 py-2 text-ink-600">{v}</td></tr>)}</tbody></table></div>
        </Card>
        <Card title="Status kesesuaian form cetak" subtitle="Hasil audit layout dari prototype v5. Form XLSX belum dibandingkan langsung dengan cetakan Excel asli, sehingga tidak diklaim identik 100%." pad={false}>
          <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[13px]"><thead className="bg-ink-50 text-left text-[11px] uppercase tracking-wide text-ink-500"><tr><th className="px-4 py-2">Form</th><th className="px-4 py-2">Sumber</th><th className="px-4 py-2">Catatan</th><th className="px-4 py-2">Status</th></tr></thead>
            <tbody className="divide-y divide-ink-100">{AUDIT.map((a) => <tr key={a.code} className="align-top"><td className="px-4 py-2"><b>{a.code}</b><span className="block text-xs text-ink-500">{a.name}</span></td><td className="px-4 py-2 text-xs text-ink-600">{a.reference}</td><td className="px-4 py-2 text-xs text-ink-600">{a.missing}</td><td className="px-4 py-2"><Badge tone={a.status === 'Matched' ? 'green' : a.status === 'Reference Missing' ? 'red' : 'amber'}>{a.status}</Badge></td></tr>)}</tbody></table></div>
        </Card>
      </PageBody>
    </>
  )
}
