import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import EN from '@/i18n/en.json'
import { tr } from '@/i18n/translate'

describe('Terjemahan EN', () => {
  it('teks utuh, spasi tepi dipertahankan, teks tak dikenal dibiarkan', () => {
    expect(tr('Simpan')).toBe('Save')
    expect(tr('  Simpan ')).toBe('  Save ')
    expect(tr('Monitoring Produksi')).toBe('Production Monitoring')
    expect(tr('PT. AIRFAST INDONESIA')).toBe('PT. AIRFAST INDONESIA')
    expect(tr('MT.BRK.0001/05/26')).toBe('MT.BRK.0001/05/26')
  })
  it('pola dengan nilai dinamis (pesan dari server dan toast)', () => {
    expect(tr('Nomor JO 1001-05A26 sudah dipakai.')).toBe(EN['Nomor JO {0} sudah dipakai.' as keyof typeof EN].replace('{0}', '1001-05A26'))
  })
  it('nama bulan pada tanggal', () => {
    expect(tr('17 Mei 2026')).toBe('17 May 2026')
    expect(tr('3 Des 2026 14:05')).toBe('3 Dec 2026 14:05')
  })
  it('placeholder {n} sama antara teks asli dan terjemahan', () => {
    const ph = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join()
    const bad = Object.entries(EN as Record<string, string>).filter(([k, v]) => ph(k) !== ph(v) || !v.trim())
    expect(bad).toEqual([])
  })
  it('semua teks tampilan di kode sudah punya terjemahan (jalankan tools/i18n/extract.mjs --check bila gagal)', () => {
    const script = path.resolve(import.meta.dirname, '../tools/i18n/extract.mjs')
    let out = ''
    try { out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' }) } catch (e) { out = String((e as { stdout?: string }).stdout ?? e) }
    expect(out.trim().split('\n').pop()).toBe('0 teks belum diterjemahkan.')
  })
})
