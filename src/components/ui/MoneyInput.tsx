import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cx } from '@/lib/format'

/* Input nominal (harga, potongan, diskon) dengan pemisah ribuan otomatis saat mengetik.
   Format Indonesia: titik = ribuan, koma = desimal (contoh 26.182.500,50). Nilai yang disimpan tetap angka biasa. */

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** Merapikan teks ketikan menjadi format nominal. Titik dianggap pemisah ribuan; koma pertama = desimal. */
export function formatMoneyText(raw: string, decimals = 2): string {
  // tempelan format Inggris (1,500.75) diubah ke format Indonesia
  if (raw.includes(',') && raw.lastIndexOf('.') > raw.lastIndexOf(',')) raw = raw.replace(/,/g, '').replace(/\.(?=\d*$)/, ',')
  const s = raw.replace(/[^\d,]/g, '')
  const comma = s.indexOf(',')
  let int = (comma >= 0 ? s.slice(0, comma) : s).replace(/,/g, '')
  const dec = comma >= 0 && decimals > 0 ? s.slice(comma + 1).replace(/,/g, '').slice(0, decimals) : null
  int = int.replace(/^0+(?=\d)/, '')
  if (!int && dec !== null) int = '0'
  return group(int) + (dec !== null ? ',' + dec : '')
}
export const parseMoneyText = (s: string) => {
  const n = Number(s.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
export const moneyText = (n: number, decimals = 2) => {
  if (!Number.isFinite(n) || n === 0) return n === 0 ? '0' : ''
  const [i, d] = Math.abs(n).toFixed(decimals).split('.')
  const dd = d?.replace(/0+$/, '')
  return (n < 0 ? '-' : '') + group(i) + (dd ? ',' + dd : '')
}

export function MoneyInput({ value, onChange, decimals = 2, id, disabled, className, placeholder, invalid, blankZero }: {
  value: number; onChange: (n: number) => void; decimals?: number; id?: string; disabled?: boolean; className?: string; placeholder?: string; invalid?: boolean
  /** nilai 0 tampil kosong (placeholder 0) sehingga angka langsung dapat diketik */ blankZero?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const show = (n: number) => (blankZero && n === 0 ? '' : moneyText(n, decimals))
  const [text, setText] = useState(() => show(value))
  // sinkron bila nilai berubah dari luar (mis. data dimuat / baris direset)
  useEffect(() => { if (parseMoneyText(text) !== value) setText(show(value)) }, [value])

  const change = (raw: string, caret: number) => {
    // posisi kursor dihitung dari jumlah angka/koma di kiri kursor agar tidak melompat setelah titik ditambahkan
    const keep = raw.slice(0, caret).replace(/[^\d,]/g, '').replace(/^0+(?=\d)/, '').length
    const next = formatMoneyText(raw, decimals)
    setText(next); onChange(parseMoneyText(next))
    requestAnimationFrame(() => {
      const el = ref.current; if (!el) return
      let pos = 0, seen = 0
      while (pos < next.length && seen < keep) { if (/[\d,]/.test(next[pos])) seen++; pos++ }
      el.setSelectionRange(pos, pos)
    })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Backspace tepat setelah titik ribuan: hapus angka sebelum titik
    const el = e.currentTarget; const p = el.selectionStart ?? 0
    if (e.key === 'Backspace' && p === el.selectionEnd && p > 0 && text[p - 1] === '.') {
      e.preventDefault(); change(text.slice(0, p - 2) + text.slice(p - 1), p - 2)
    }
  }
  return (
    <input ref={ref} id={id} type="text" inputMode="decimal" autoComplete="off" disabled={disabled} placeholder={placeholder ?? '0'}
      aria-invalid={invalid || undefined} className={cx('input tabular text-right', className)} value={text}
      onChange={(e) => change(e.target.value, e.target.selectionStart ?? e.target.value.length)} onKeyDown={onKeyDown}
      onBlur={() => { if (text.endsWith(',')) setText(text.slice(0, -1)); if (!text || (blankZero && parseMoneyText(text) === 0)) { setText(show(0)); onChange(0) } }} />
  )
}
