import { useEffect, useState } from 'react'
import { sb } from '@/lib/supabase'

/** Daftar UOM baku (urutan tampil). Sumber kebenaran: tabel uoms (Maintenance Manager dapat menambah / menonaktifkan). */
export const UOM_DEFAULTS = ['Each', 'Kit', 'Tube', 'Set', 'Can', 'Liter', 'Pail', 'Galon', 'QT', 'Meter', 'Feet', 'Rol', 'Gram', 'Kg', 'Lb', 'Sheet', 'OZ', 'Assy', 'Unit'] as const
export interface Uom { name: string; sort: number; active: boolean }

/** Singkatan umum → nama daftar (sama dengan public._uom_norm). */
const ALIAS: Record<string, string> = {
  EA: 'Each', KT: 'Kit', KITS: 'Kit', GLN: 'Galon', GALL: 'Galon', QRT: 'QT', KLG: 'Can', KALENG: 'Can', TB: 'Tube', TUBES: 'Tube', SETS: 'Set', CN: 'Can', CANS: 'Can',
  L: 'Liter', LT: 'Liter', LTR: 'Liter', LITRE: 'Liter', PAILS: 'Pail',
  GAL: 'Galon', GALLON: 'Galon', GALLONS: 'Galon', GL: 'Galon', QUART: 'QT', QUARTS: 'QT', QTS: 'QT',
  M: 'Meter', MTR: 'Meter', METRE: 'Meter', METERS: 'Meter', FT: 'Feet', FOOT: 'Feet', ROLL: 'Rol', ROLLS: 'Rol', RL: 'Rol',
  G: 'Gram', GR: 'Gram', GRM: 'Gram', GRAMS: 'Gram', KGS: 'Kg', KILOGRAM: 'Kg', LBS: 'Lb', POUND: 'Lb', POUNDS: 'Lb',
  SHT: 'Sheet', SHEETS: 'Sheet', OUNCE: 'OZ', OUNCES: 'OZ', ASSEMBLY: 'Assy', UNITS: 'Unit', UNT: 'Unit',
}

/** Nama UOM pada daftar untuk teks bebas / singkatan, atau null bila tidak dikenal. */
export function matchUom(names: readonly string[], s: string | null | undefined): string | null {
  const v = (s ?? '').trim().toUpperCase(); if (!v) return null
  const hit = names.find((n) => n.toUpperCase() === v); if (hit) return hit
  const a = ALIAS[v]; return a && names.includes(a) ? a : null
}
/** Isian dokumen: nama daftar bila dikenali, selain itu teks apa adanya (dokumen boleh mengetik bebas). */
export const normUom = (names: readonly string[], s: string) => matchUom(names, s) ?? s.trim()

let cache: Promise<Uom[]> | null = null
let known: string[] = [...UOM_DEFAULTS]
/** Nama UOM aktif terakhir yang dimuat (untuk validasi sinkron, mis. parse Excel). */
export const knownUoms = () => (known.length ? known : [...UOM_DEFAULTS])   // daftar belum termuat / kosong → daftar baku
const subs = new Set<() => void>()
export async function loadUoms(force = false): Promise<Uom[]> {
  if (!cache || force) {
    cache = (async () => {
      const { data, error } = await sb().from('uoms').select('name, sort, active').order('sort').order('name')
      if (error) { cache = null; throw error }
      known = (data as Uom[]).filter((u) => u.active).map((u) => u.name)
      return data as Uom[]
    })()
    if (force) { const p = cache; void p.then(() => subs.forEach((f) => f())).catch(() => undefined) }
  }
  return cache
}
/** Daftar UOM (aktif & semua); diperbarui otomatis setelah MM mengubah daftar. */
export function useUoms() {
  const [all, setAll] = useState<Uom[]>([])
  useEffect(() => {
    let live = true
    const pull = () => { loadUoms().then((r) => { if (live) setAll(r) }).catch(() => { if (live) setAll(UOM_DEFAULTS.map((name, i) => ({ name, sort: i, active: true }))) }) }
    pull(); subs.add(pull)
    return () => { live = false; subs.delete(pull) }
  }, [])
  // daftar belum termuat / kosong → pakai daftar baku agar pilihan UOM tetap muncul
  const act = all.filter((u) => u.active).map((u) => u.name)
  return { all, active: act.length ? act : [...UOM_DEFAULTS], names: all.length ? all.map((u) => u.name) : [...UOM_DEFAULTS] }
}
