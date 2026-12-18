/* Pangkas tinggi seragam: titik hitam tertinggi + padding. */
// items: panel dinding ({pxH, loops}); semua dipangkas dari ATAS dengan jumlah piksel sama (tepi bawah tetap di lantai).
export function pangkasTinggiSeragam(items, ppc, padCm) {
  const pxH0 = items[0].pxH;
  let ymin = Infinity;
  for (const it of items) for (const l of it.loops) for (let i = 1; i < l.length; i += 2) if (l[i] < ymin) ymin = l[i];
  if (!isFinite(ymin)) return { cut: 0, pxH: pxH0, hCm: pxH0 / ppc, ymin };
  const hCmRaw = (pxH0 - ymin) / ppc + padCm;
  const hCm = Math.max(1, Math.ceil(hCmRaw * 10 - 1e-9) / 10);          // naik ke 1 mm terdekat
  const newPx = Math.min(pxH0, Math.ceil(hCm * ppc - 1e-6));
  const cut = pxH0 - newPx;
  if (cut > 0) {
    for (const it of items) { for (const l of it.loops) for (let i = 1; i < l.length; i += 2) l[i] -= cut; it.pxH = newPx; }
  }
  return { cut, pxH: newPx, hCm: newPx / ppc, ymin };
}

