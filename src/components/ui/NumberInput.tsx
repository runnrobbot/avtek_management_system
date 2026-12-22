import { useEffect, useState } from 'react'
import { cx } from '@/lib/format'

/* Input angka (qty, persen, jam, nomor) yang menyimpan teks ketikan sendiri.
   Input type="number" yang dikendalikan langsung dengan Number(value) membuat isian kosong selalu kembali menjadi 0,
   sehingga angka 0 tidak dapat dihapus dan ketikan menjadi "05". Di sini isian boleh kosong saat mengetik
   (nilai yang dikirim 0), nol di depan dibuang, dan koma diterima sebagai tanda desimal. */

const parse = (s: string) => {
  const n = Number(s.replace(',', '.'))
  return s === '' || s === '-' || s === '.' || s === ',' || !Number.isFinite(n) ? 0 : n
}
const show = (n: number | '' | null | undefined) => (typeof n !== 'number' || !Number.isFinite(n) ? '' : String(n))

export function NumberInput({ value, onChange, onClear, id, disabled, readOnly, className, placeholder = '0', invalid, negative, integer, label }: {
  value: number | '' | null | undefined; onChange: (n: number) => void; id?: string; disabled?: boolean; readOnly?: boolean; className?: string; placeholder?: string; invalid?: boolean
  /** dipanggil (menggantikan onChange(0)) saat isian dikosongkan, untuk isian opsional */ onClear?: () => void
  /** boleh bernilai negatif (mis. markup) */ negative?: boolean
  /** hanya bilangan bulat (mis. nomor urut) */ integer?: boolean
  /** aria-label bila tanpa <label> */ label?: string
}) {
  const [text, setText] = useState(() => show(value))
  // sinkron bila nilai berubah dari luar (data dimuat, baris direset, nilai dihitung ulang)
  useEffect(() => { if (parse(text) !== (typeof value === 'number' ? value : 0) || (text !== '' && typeof value !== 'number')) setText(show(value)) }, [value])   // eslint-disable-line react-hooks/exhaustive-deps

  const change = (raw: string) => {
    let s = raw.replace(integer ? /[^\d-]/g : /[^\d.,-]/g, '')
    const neg = negative && s.startsWith('-'); s = s.replace(/-/g, '')
    const sep = s.search(/[.,]/)
    if (sep >= 0) s = s.slice(0, sep + 1) + s.slice(sep + 1).replace(/[.,]/g, '')
    s = s.replace(/^0+(?=\d)/, '')
    s = (neg ? '-' : '') + s
    setText(s); if (onClear && (s === '' || s === '-')) onClear(); else onChange(parse(s))
  }
  return (
    <input id={id} type="text" inputMode={integer ? 'numeric' : 'decimal'} autoComplete="off" disabled={disabled} readOnly={readOnly} placeholder={placeholder} aria-label={label}
      aria-invalid={invalid || undefined} className={cx('input tabular', className)} value={text}
      onChange={(e) => change(e.target.value)} onBlur={() => { if (/[.,-]$/.test(text)) setText(text.replace(/[.,-]+$/, '')) }} />
  )
}
