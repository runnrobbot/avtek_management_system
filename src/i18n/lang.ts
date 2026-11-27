import { useSyncExternalStore } from 'react'
import { tr } from './translate'

/* Bahasa tampilan (ID / EN). Pilihan disimpan di perangkat (localStorage).
   Saat EN aktif, seluruh teks di halaman diterjemahkan otomatis dari kamus; ID mengembalikan teks asli.
   Elemen dengan atribut translate="no" (cetakan form resmi, nomor dokumen, isian pengguna) tidak diterjemahkan. */

export type Lang = 'id' | 'en'
const KEY = 'avims.lang'
const listeners = new Set<() => void>()
let lang: Lang = (() => { try { return localStorage.getItem(KEY) === 'en' ? 'en' : 'id' } catch { return 'id' } })()

export const getLang = () => lang
export function setLang(next: Lang) {
  if (next === lang) return
  lang = next
  try { localStorage.setItem(KEY, next) } catch { /* mode privat: pilihan tidak disimpan */ }
  apply()
  listeners.forEach((l) => l())
}
export function useLang(): Lang {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, getLang, getLang)
}

// ------------------------------------------------------------------ penerjemah DOM
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt']
interface Seen { orig: string; shown: string }
const textSeen = new WeakMap<Text, Seen>()
const attrSeen = new WeakMap<Element, Map<string, Seen>>()
let observer: MutationObserver | null = null
let titleOrig: string | null = null

const skipped = (el: Element | null) => !!el?.closest('[translate="no"], script, style, textarea, code, [contenteditable="true"]')

function doText(n: Text) {
  if (skipped(n.parentElement)) return
  const cur = n.nodeValue ?? ''
  const s = textSeen.get(n)
  const orig = s && cur === s.shown ? s.orig : cur
  const shown = lang === 'en' ? tr(orig) : orig
  if (shown !== cur) n.nodeValue = shown
  if (shown !== orig || s) textSeen.set(n, { orig, shown })
}
function doAttrs(el: Element) {
  if (skipped(el)) return
  for (const a of ATTRS) {
    const cur = el.getAttribute(a)
    if (cur === null) continue
    let m = attrSeen.get(el); const s = m?.get(a)
    const orig = s && cur === s.shown ? s.orig : cur
    const shown = lang === 'en' ? tr(orig) : orig
    if (shown !== cur) el.setAttribute(a, shown)
    if (shown !== orig || s) { if (!m) { m = new Map(); attrSeen.set(el, m) } m.set(a, { orig, shown }) }
  }
}
function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return doText(root as Text)
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return
  if (root.nodeType === Node.ELEMENT_NODE) { if (skipped(root as Element)) return; doAttrs(root as Element) }
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && skipped(n as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === Node.TEXT_NODE ? doText(n as Text) : doAttrs(n as Element)
}
function doTitle() {
  const t = document.title
  if (titleOrig === null || (t !== tr(titleOrig) && t !== titleOrig)) titleOrig = t
  const want = lang === 'en' ? tr(titleOrig) : titleOrig
  if (document.title !== want) document.title = want
}

function apply() {
  document.documentElement.lang = lang
  walk(document.body)
  doTitle()
}

/** Dipanggil sekali saat aplikasi mulai. Mengamati perubahan DOM dari React agar teks baru ikut diterjemahkan. */
export function startTranslation() {
  if (observer || typeof MutationObserver === 'undefined') return
  observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') doText(r.target as Text)
      else if (r.type === 'attributes') doAttrs(r.target as Element)
      else if (lang === 'en') r.addedNodes.forEach(walk)
    }
    if (lang === 'en') doTitle()
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  apply()
}
