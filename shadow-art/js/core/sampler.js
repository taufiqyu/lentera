/* Sampling gambar sumber (Uint8 0..255, 0 = putih, 255 = hitam pekat). */
export function sampleBilinear(lum, w, h, fx, fy) {
  if (fx < 0 || fx > w - 1 || fy < 0 || fy > h - 1) return 0;
  const x0 = fx | 0, y0 = fy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0;
  const dx = fx - x0, dy = fy - y0;
  const r0 = y0 * w, r1 = y1 * w;
  const top = lum[r0 + x0] * (1 - dx) + lum[r0 + x1] * dx;
  const bot = lum[r1 + x0] * (1 - dx) + lum[r1 + x1] * dx;
  return top * (1 - dy) + bot * dy;
}

export function subCount(f, cap) {
  const n = Math.ceil(f - 0.15);
  return n < 1 ? 1 : (n > cap ? cap : n);
}

const _pa = [0, 0], _pb = [0, 0];
// Jejak satu piksel keluaran di ruang gambar sumber (px sumber per px keluaran)
export function footprint(proj, g, z, ppc) {
  const hh = 0.5 / ppc;
  let fh = 1, fv = 1;
  if (proj(g - hh, z, _pa) && proj(g + hh, z, _pb)) fh = Math.hypot(_pb[0] - _pa[0], _pb[1] - _pa[1]);
  if (proj(g, z + hh, _pa) && proj(g, z - hh, _pb)) fv = Math.hypot(_pb[0] - _pa[0], _pb[1] - _pa[1]);
  return [fh, fv];
}
