/* Definisi register Quality System (entry & monitoring, tidak terkait produksi).
   Satu konfigurasi per register: kolom tabel database, label form, kolom daftar, filter, dan pencarian.
   Kolom & pilihan harus sama dengan check constraint di migration 20260101001300_quality_system.sql. */
export type QsFieldType = 'text' | 'textarea' | 'date' | 'number' | 'select'
export interface QsField { key: string; label: string; type?: QsFieldType; options?: string[]; required?: boolean; wide?: boolean; hint?: string; mono?: boolean }
export interface QsRegister {
  slug: string; table: string; title: string; nav: string; subtitle: string
  fields: QsField[]; list: string[]; searchCols: string[]; sortCol: string
  filters: { key: string; label: string }[]        // filter select (pilihan diambil dari options field)
  due?: string                                      // label monitoring untuk kolom next_due
  section?: Record<string, string>                  // judul kelompok form sebelum field tertentu
}

export const QS_REGISTERS: QsRegister[] = [
  {
    slug: 'authorization', table: 'qs_authorizations', nav: 'Authorized Personnel (CS & Insp)', title: 'Authorized Personnel — Certifying Staff & Inspector',
    subtitle: 'Kualifikasi personel berwenang: license control, company authorization, dan roster. Monitoring mengikuti masa berlaku terdekat antara license dan authorization.',
    fields: [
      { key: 'emp_no', label: 'No. Pegawai', mono: true }, { key: 'name', label: 'Nama', required: true }, { key: 'position', label: 'Jabatan' },
      { key: 'auth_type', label: 'Kewenangan', type: 'select', options: ['Certifying Staff', 'Inspector', 'Certifying Staff & Inspector'], required: true },
      { key: 'license_no', label: 'No. License (AMEL)', mono: true }, { key: 'license_category', label: 'Kategori / Rating License' }, { key: 'license_expiry', label: 'Masa berlaku License', type: 'date' },
      { key: 'auth_no', label: 'No. Company Authorization / Stamp', mono: true }, { key: 'auth_issued', label: 'Tanggal terbit Authorization', type: 'date' }, { key: 'auth_expiry', label: 'Masa berlaku Authorization', type: 'date' },
      { key: 'auth_scope', label: 'Scope / Limitation', type: 'textarea', wide: true },
      { key: 'roster', label: 'Roster (shift / lokasi / jadwal)', type: 'textarea', wide: true },
      { key: 'status', label: 'Status', type: 'select', options: ['Active', 'Suspended', 'Revoked'], required: true },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    section: { emp_no: 'Personel', license_no: 'License control', auth_no: 'Company authorization', roster: 'Roster', status: 'Status' },
    list: ['emp_no', 'name', 'auth_type', 'license_no', 'license_expiry', 'auth_no', 'auth_expiry', 'status'],
    searchCols: ['emp_no', 'name', 'position', 'license_no', 'auth_no', 'auth_scope', 'roster'], sortCol: 'name',
    filters: [{ key: 'auth_type', label: 'Kewenangan' }, { key: 'status', label: 'Status' }], due: 'License / Authorization',
  },
  {
    slug: 'mechanic', table: 'qs_mechanic_quals', nav: 'Mechanic Qualification', title: 'Non-Certificated Personnel / Mechanic Qualification Record',
    subtitle: 'Catatan kualifikasi mekanik dan personel non-certificated: pekerjaan yang diizinkan, penilai, dan masa berlakunya.',
    fields: [
      { key: 'emp_no', label: 'No. Pegawai', mono: true }, { key: 'name', label: 'Nama', required: true }, { key: 'position', label: 'Jabatan' },
      { key: 'shop', label: 'Shop / Area', type: 'select', options: ['Workshop', 'Hangar'] },
      { key: 'qualification', label: 'Kualifikasi / pekerjaan yang diizinkan', required: true, wide: true },
      { key: 'aircraft_component', label: 'Tipe pesawat / komponen' }, { key: 'assessed_by', label: 'Dinilai oleh' },
      { key: 'qualified_date', label: 'Tanggal kualifikasi', type: 'date' }, { key: 'valid_until', label: 'Berlaku sampai', type: 'date' },
      { key: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive'], required: true },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    list: ['emp_no', 'name', 'shop', 'qualification', 'aircraft_component', 'valid_until', 'status'],
    searchCols: ['emp_no', 'name', 'position', 'qualification', 'aircraft_component', 'assessed_by'], sortCol: 'name',
    filters: [{ key: 'shop', label: 'Shop' }, { key: 'status', label: 'Status' }], due: 'Masa berlaku',
  },
  {
    slug: 'training', table: 'qs_trainings', nav: 'Training Record', title: 'Training Record Control',
    subtitle: 'Riwayat training personel dan jadwal recurrent berikutnya.',
    fields: [
      { key: 'emp_no', label: 'No. Pegawai', mono: true }, { key: 'name', label: 'Nama', required: true },
      { key: 'training_name', label: 'Nama training', required: true, wide: true },
      { key: 'training_type', label: 'Jenis training', type: 'select', options: ['Initial', 'Recurrent', 'Type Training', 'OJT', 'Human Factors', 'Regulation', 'Lainnya'] },
      { key: 'provider', label: 'Penyelenggara' }, { key: 'start_date', label: 'Tanggal mulai', type: 'date' }, { key: 'end_date', label: 'Tanggal selesai', type: 'date' },
      { key: 'certificate_no', label: 'No. Sertifikat', mono: true }, { key: 'result', label: 'Hasil', type: 'select', options: ['Pass', 'Fail', 'Attended'] },
      { key: 'valid_until', label: 'Berlaku sampai / recurrent berikutnya', type: 'date' },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    list: ['emp_no', 'name', 'training_name', 'training_type', 'end_date', 'result', 'valid_until'],
    searchCols: ['emp_no', 'name', 'training_name', 'provider', 'certificate_no'], sortCol: 'end_date',
    filters: [{ key: 'training_type', label: 'Jenis' }, { key: 'result', label: 'Hasil' }], due: 'Recurrent',
  },
  {
    slug: 'experience', table: 'qs_experiences', nav: 'Experience Record', title: 'Personnel Experience Record',
    subtitle: 'Catatan pengalaman kerja personel per pekerjaan sebagai dasar kualifikasi dan perpanjangan authorization.',
    fields: [
      { key: 'emp_no', label: 'No. Pegawai', mono: true }, { key: 'name', label: 'Nama', required: true }, { key: 'work_date', label: 'Tanggal', type: 'date', required: true },
      { key: 'aircraft_component', label: 'Tipe pesawat / komponen' }, { key: 'ata', label: 'ATA chapter' }, { key: 'work_ref', label: 'Ref. JO / WO', mono: true },
      { key: 'task', label: 'Uraian pekerjaan', type: 'textarea', required: true, wide: true },
      { key: 'duration_hours', label: 'Durasi (jam)', type: 'number' }, { key: 'verified_by', label: 'Diverifikasi oleh' },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    list: ['emp_no', 'name', 'work_date', 'aircraft_component', 'ata', 'task', 'duration_hours', 'verified_by'],
    searchCols: ['emp_no', 'name', 'aircraft_component', 'ata', 'task', 'work_ref', 'verified_by'], sortCol: 'work_date',
    filters: [],
  },
  {
    slug: 'audit', table: 'qs_audits', nav: 'Internal & External Audit', title: 'Internal & External Audit',
    subtitle: 'Temuan audit internal dan eksternal beserta tindakan perbaikan. Monitoring batas waktu berlaku untuk temuan yang masih Open.',
    fields: [
      { key: 'audit_type', label: 'Jenis audit', type: 'select', options: ['Internal', 'External'], required: true },
      { key: 'audit_ref', label: 'No. Audit / Laporan', mono: true }, { key: 'auditor', label: 'Auditor / Badan (mis. DGCA, customer)', required: true },
      { key: 'area', label: 'Area / Scope' }, { key: 'audit_date', label: 'Tanggal audit', type: 'date', required: true },
      { key: 'finding_no', label: 'No. Temuan', mono: true }, { key: 'level', label: 'Level temuan', type: 'select', options: ['Level 1', 'Level 2', 'Observation'] },
      { key: 'finding', label: 'Temuan', type: 'textarea', wide: true },
      { key: 'corrective_action', label: 'Corrective action', type: 'textarea', wide: true },
      { key: 'pic', label: 'PIC' }, { key: 'due_date', label: 'Batas waktu', type: 'date' }, { key: 'closed_date', label: 'Tanggal close', type: 'date', hint: 'Wajib bila status Closed.' },
      { key: 'status', label: 'Status', type: 'select', options: ['Open', 'Closed'], required: true },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    list: ['audit_date', 'audit_type', 'auditor', 'audit_ref', 'finding_no', 'level', 'pic', 'due_date', 'status'],
    searchCols: ['audit_ref', 'auditor', 'area', 'finding_no', 'finding', 'corrective_action', 'pic'], sortCol: 'audit_date',
    filters: [{ key: 'audit_type', label: 'Jenis' }, { key: 'level', label: 'Level' }, { key: 'status', label: 'Status' }], due: 'Batas waktu',
  },
  {
    slug: 'vendor', table: 'qs_vendors', nav: 'Maintenance Function / AVL / ASL', title: 'Maintenance Function / AVL / ASL',
    subtitle: 'Daftar vendor (AVL), supplier (ASL), dan maintenance function/subcontractor yang disetujui, beserta sertifikat dan evaluasi berkala.',
    fields: [
      { key: 'list_type', label: 'Daftar', type: 'select', options: ['AVL', 'ASL', 'Maintenance Function'], required: true, hint: 'AVL = Approved Vendor List, ASL = Approved Supplier List.' },
      { key: 'name', label: 'Nama perusahaan', required: true }, { key: 'contact', label: 'Kontak' },
      { key: 'scope', label: 'Scope / capability', type: 'textarea', wide: true },
      { key: 'approval_ref', label: 'Approval / sertifikat (mis. DGCA 145, FAA, EASA, ISO)' }, { key: 'cert_no', label: 'No. Sertifikat', mono: true },
      { key: 'approval_date', label: 'Tanggal disetujui', type: 'date' }, { key: 'valid_until', label: 'Berlaku sampai', type: 'date' },
      { key: 'last_evaluation', label: 'Evaluasi terakhir', type: 'date' }, { key: 'evaluation_result', label: 'Hasil evaluasi', type: 'select', options: ['Satisfactory', 'Conditional', 'Unsatisfactory'] },
      { key: 'status', label: 'Status', type: 'select', options: ['Approved', 'Conditional', 'Suspended', 'Inactive'], required: true },
      { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true },
    ],
    list: ['list_type', 'name', 'scope', 'approval_ref', 'cert_no', 'valid_until', 'evaluation_result', 'status'],
    searchCols: ['name', 'scope', 'approval_ref', 'cert_no', 'contact'], sortCol: 'name',
    filters: [{ key: 'list_type', label: 'Daftar' }, { key: 'status', label: 'Status' }], due: 'Sertifikat',
  },
]
export const qsRegister = (slug: string) => QS_REGISTERS.find((r) => r.slug === slug)
