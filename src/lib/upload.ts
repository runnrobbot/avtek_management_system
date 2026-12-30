/* Percepatan unggah lampiran (Firman, 30 Des): foto kamera diperkecil di browser, dan beberapa file dikirim bersamaan. */
const PHOTO = /^image\/(jpeg|png|webp)$/
/** Foto di bawah ukuran ini dikirim apa adanya. */
export const SMALL = 700 * 1024
/** Sisi terpanjang foto (px): tulisan pada tag / sertifikat yang difoto tetap terbaca saat diperbesar. */
const SIDE = 2560

/** Pembatas: paling banyak `max` pekerjaan berjalan bersamaan, sisanya mengantre sesuai urutan. */
export function limiter(max: number) {
  let on = 0; const wait: (() => void)[] = []
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (on >= max) await new Promise<void>((ok) => wait.push(ok))
    else on++
    try { return await fn() } finally { const next = wait.shift(); if (next) next(); else on-- }
  }
}

async function shrink(file: File): Promise<File> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const k = Math.min(1, SIDE / Math.max(img.width, img.height))
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height)
    const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85)); c.width = c.height = 0
    return b && b.size < file.size * 0.8 ? new File([b], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified }) : file
  } finally { img.close() }
}

const slot = limiter(2); const done = new WeakMap<File, Promise<File>>()   // dua foto sekaligus supaya memori HP tidak penuh
/** File siap kirim: foto besar menjadi versi kecil, selain itu tetap file aslinya. Hasil dipakai ulang, jadi dapat disiapkan sejak foto dipilih. */
export function prepareFile(file: File): Promise<File> {
  if (!PHOTO.test(file.type) || file.size <= SMALL) return Promise.resolve(file)
  let p = done.get(file)
  if (!p) { p = slot(() => shrink(file)).catch(() => file); done.set(file, p) }   // gagal dibaca: kirim aslinya
  return p
}
