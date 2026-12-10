/**
 * Semua isian teks di sistem otomatis huruf kapital (permintaan Pak Donny).
 * Dipasang sekali di document (fase capture) sehingga berlaku untuk semua form, termasuk form baru.
 * Dikecualikan: email, password, angka, tanggal, URL, input di dalam [data-keep-case] (mis. halaman login), dan saat IME composing.
 */
const TEXT_TYPES = new Set(['', 'text', 'search', 'tel'])
const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
const setAreaValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!

function eligible(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.closest('[data-keep-case]')
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.getAttribute('type')?.toLowerCase() ?? '') && !el.readOnly && !el.closest('[data-keep-case]')
  return false
}

export function startUppercaseInputs() {
  document.addEventListener('input', (e) => {
    const el = e.target
    if ((e as InputEvent).isComposing || !eligible(el)) return
    const v = el.value; const up = v.toUpperCase()
    if (up === v || up.length !== v.length) return
    const { selectionStart: s, selectionEnd: t } = el
    // Setter prototype (bukan milik instance) agar React tetap mendeteksi perubahan dan memanggil onChange dengan nilai kapital.
    ;(el instanceof HTMLTextAreaElement ? setAreaValue : setInputValue).call(el, up)
    if (s !== null && t !== null) el.setSelectionRange(s, t)
  }, true)
}
