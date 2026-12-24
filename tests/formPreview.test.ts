import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Pages } from '@/print/Docs'
import { FORM_LIST, sampleDoc, type FormFill } from '@/print/sample'

const html = (key: (typeof FORM_LIST)[number]['key'], fill: FormFill) => renderToStaticMarkup(createElement(Pages, { doc: sampleDoc(key, fill) }))
const text = (h: string) => h.replace(/<[^>]+>/g, ' ')

describe('Preview Form (Administrasi)', () => {
  it('memuat semua form cetak', () => expect(FORM_LIST.map((f) => f.key).sort()).toEqual(['do', 'jo', 'mt', 'pdr', 'pl', 'po', 'ret', 'rn', 'ro', 'rq', 'sq']))
  it.each(FORM_LIST.map((f) => [f.key, f.code] as const))('%s: contoh bertanda CONTOH, kosong tanpa isian; satu halaman', (key, code) => {
    const a = text(html(key, 'contoh')), b = text(html(key, 'kosong'))
    expect(sampleDoc(key, 'contoh').pages).toHaveLength(1); expect(sampleDoc(key, 'kosong').pages).toHaveLength(1)
    expect(a).toContain('CONTOH'); expect(a).toMatch(/SMP-\d000/)
    expect(b).not.toMatch(/CONTOH|SMP-|0000\/12|Nama |NIL|√|☑|NaN|undefined|null|IDR|USD/)
    if (code.startsWith('AT-')) { expect(a).toContain(`Form ${code}`); expect(b).toContain(`Form ${code}`) }
  })
})
