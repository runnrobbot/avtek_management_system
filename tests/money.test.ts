import { describe, expect, it } from 'vitest'
import { formatMoneyText, moneyText, parseMoneyText } from '@/components/ui/MoneyInput'

describe('Input nominal dengan pemisah ribuan', () => {
  it('menambahkan titik ribuan saat mengetik', () => {
    expect(formatMoneyText('2')).toBe('2')
    expect(formatMoneyText('2618')).toBe('2.618')
    expect(formatMoneyText('26182500')).toBe('26.182.500')
    expect(formatMoneyText('26.182.5001')).toBe('261.825.001')
  })
  it('koma untuk desimal, maksimal 2 angka', () => {
    expect(formatMoneyText('1500,')).toBe('1.500,')
    expect(formatMoneyText('1500,757')).toBe('1.500,75')
    expect(formatMoneyText(',5')).toBe('0,5')
  })
  it('membuang huruf dan nol di depan; tempelan format Inggris dikonversi', () => {
    expect(formatMoneyText('Rp 0012a34')).toBe('1.234')
    expect(formatMoneyText('1,500.75')).toBe('1.500,75')
  })
  it('nilai yang disimpan tetap angka biasa', () => {
    expect(parseMoneyText('26.182.500')).toBe(26182500)
    expect(parseMoneyText('1.500,75')).toBe(1500.75)
    expect(parseMoneyText('')).toBe(0)
    expect(moneyText(26182500)).toBe('26.182.500')
    expect(moneyText(1500.5)).toBe('1.500,5')
    expect(moneyText(0)).toBe('0')
  })
})
