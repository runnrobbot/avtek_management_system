"""Pisahkan logo AVIMS (PNG di dalam SVG, latar putih) menjadi 2 mask alpha: huruf (biru) & swoosh (oranye).
Coverage piksel = 1 - min(r,g,b)/255 (latar putih -> 0). Kelas: biru bila b > r, selain itu oranye.
Hasil di-crop ke bounding box isi lalu diperkecil 1/SCALE (rata-rata kotak)."""
import sys
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # jalankan: python tools/logo/split_logo.py
from png_util import decode, encode_ga, png_from_svg

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "src", "assets", "Desain logo_Avims.svg")
OUT = os.path.join(ROOT, "src", "assets")
SCALE = 3
w, h, ct, px = decode(png_from_svg(SRC)); assert ct == 2
L = bytearray(w * h); S = bytearray(w * h)
for i in range(w * h):
    r, g, b = px[i * 3], px[i * 3 + 1], px[i * 3 + 2]
    a = 255 - min(r, g, b)
    a = 0 if a < 20 else min(255, (a - 20) * 255 // 215)
    if not a: continue
    if b > r: L[i] = a
    else: S[i] = a

def bbox(*ms):
    xs, ys = [], []
    for y in range(h):
        row = y * w
        for m in ms:
            seg = m[row:row + w]
            if any(v > 40 for v in seg):
                ys.append(y); xs.append(next(x for x in range(w) if seg[x] > 40)); xs.append(max(x for x in range(w) if seg[x] > 40))
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1

x0, y0, x1, y1 = bbox(L, S)
pad = 6; x0, y0, x1, y1 = max(0, x0 - pad), max(0, y0 - pad), min(w, x1 + pad), min(h, y1 + pad)
cw, chh = (x1 - x0) // SCALE, (y1 - y0) // SCALE
print("bbox", x0, y0, x1, y1, "->", cw, chh)

def shrink(m):
    out = bytearray(cw * chh * 2)
    for y in range(chh):
        for x in range(cw):
            s = 0
            for dy in range(SCALE):
                base = (y0 + y * SCALE + dy) * w + x0 + x * SCALE
                s += sum(m[base:base + SCALE])
            j = (y * cw + x) * 2; out[j] = 255; out[j + 1] = s // (SCALE * SCALE)
    return bytes(out)

for name, m in (("avims-letters.png", L), ("avims-swoosh.png", S)):
    data = encode_ga(cw, chh, shrink(m))
    open(os.path.join(OUT, name), "wb").write(data); print(name, len(data), "bytes")

# kolom kosong pertama setelah huruf A (untuk varian "mark"): cari celah vertikal huruf di 40% lebar pertama
cols = [any(L[(y) * w + x] > 40 for y in range(y0, y1)) for x in range(x0, x1)]
gaps = [i for i in range(1, len(cols)) if cols[i - 1] and not cols[i]]
print("letter gaps (scaled x):", [g // SCALE for g in gaps][:8], "of width", cw)

