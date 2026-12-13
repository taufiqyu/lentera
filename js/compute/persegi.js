/* Komputasi persegi (murni, dipakai worker dan tes Node). */
import { subCount } from '../core/sampler.js';
import { sampleBilinear, footprint } from '../core/sampler.js';
import { MAX_CELLS, countSolid, fieldToLoops } from '../core/tracer.js';

let G = null;     // konfigurasi (dari thread utama)
let LUM = null;   // Uint8Array gambar sumber
export function init(cfg, lum) { G = cfg; LUM = lum; }
const sample = (fx, fy) => sampleBilinear(LUM, G.w, G.h, fx, fy);
const fp = (proj, g, z) => footprint(proj, g, z, G.ppc);


/* ===== Persegi: dinding (inverse projection) + Alas (crop ortografik) ===== */
// Koefisien per sisi: fx = cx0 + (cxg*g + cxc)/k/scale ; fy = cy0 + (cyg*g + cyc)/k/scale
function sideCoef(side) {
  const dX = G.X / 2, dY = G.Y / 2;
  switch (side) {
    case 'Atas':  return { cxg: 1,  cxc: 0,   cyg: 0,  cyc: -dY };
    case 'Bawah': return { cxg: -1, cxc: 0,   cyg: 0,  cyc: dY };
    case 'Kanan': return { cxg: 0,  cxc: dX,  cyg: 1,  cyc: 0 };
    default:      return { cxg: 0,  cxc: -dX, cyg: -1, cyc: 0 };   // Kiri
  }
}

function makeWallProj(side) {
  const c = sideCoef(side);
  return function (g, z, out) {
    const k = 1 - z / G.Z;
    if (k <= 0) return false;
    const s = 1 / (k * G.scale);
    out[0] = G.cx0 + (c.cxg * g + c.cxc) * s;
    out[1] = G.cy0 + (c.cyg * g + c.cyc) * s;
    return true;
  };
}

function fillWall(field, t) {
  const { side, wNom, insetPx, pxW, pxH } = t;
  const gw = pxW + 4, ppc = G.ppc, H = G.panelH;
  const c = sideCoef(side), proj = makeWallProj(side);
  const sc = 1 / G.scale, cx0 = G.cx0, cy0 = G.cy0;
  const invkArr = new Float64Array(8), validArr = new Uint8Array(8);
  for (let q = 0; q < pxH; q++) {
    const zc = H - (q + 0.5) / ppc;
    let fh = 1, fv = 1;
    for (const gC of [-wNom / 2, 0, wNom / 2]) {
      const f = fp(proj, gC, zc);
      if (f[0] > fh) fh = f[0];
      if (f[1] > fv) fv = f[1];
    }
    const nx = subCount(fh, 4), ny = subCount(fv, 8);
    for (let sy = 0; sy < ny; sy++) {
      const z = H - (q + (sy + 0.5) / ny) / ppc;
      const k = 1 - z / G.Z;
      validArr[sy] = k > 0 ? 1 : 0;
      invkArr[sy] = k > 0 ? sc / k : 0;
    }
    const total = nx * ny;
    const base = (q + 2) * gw + 2;
    for (let p = 0; p < pxW; p++) {
      let acc = 0;
      for (let sx = 0; sx < nx; sx++) {
        const g = (p + insetPx + (sx + 0.5) / nx) / ppc - wNom / 2;
        const ax = c.cxg * g + c.cxc, ay = c.cyg * g + c.cyc;
        for (let sy = 0; sy < ny; sy++) {
          if (!validArr[sy]) continue;
          const ik = invkArr[sy];
          acc += sample(cx0 + ax * ik, cy0 + ay * ik);
        }
      }
      field[base + p] = (acc / total + 0.5) | 0;
    }
  }
}

function fillAlas(field, t) {
  const { pxW, pxH } = t;
  const gw = pxW + 4, ppc = G.ppc;
  const n = subCount(1 / (ppc * G.scale), 4);
  const total = n * n, sc = 1 / G.scale;
  for (let q = 0; q < pxH; q++) {
    const base = (q + 2) * gw + 2;
    for (let p = 0; p < pxW; p++) {
      let acc = 0;
      for (let sy = 0; sy < n; sy++) {
        const yCm = G.Y / 2 - (q + (sy + 0.5) / n) / ppc;
        const fy = G.cy0 - yCm * sc;
        for (let sx = 0; sx < n; sx++) {
          const xCm = (p + (sx + 0.5) / n) / ppc - G.X / 2;
          acc += sample(xCm * sc + G.cx0, fy);
        }
      }
      field[base + p] = (acc / total + 0.5) | 0;
    }
  }
}

export function runTask(t) {
  const { pxW, pxH } = t;
  if ((pxW + 4) * (pxH + 4) > MAX_CELLS) throw new Error('Panel ' + t.name + ' terlalu besar (' + pxW + '×' + pxH + ' px). Turunkan resolusi render.');
  const field = new Uint8Array((pxW + 4) * (pxH + 4));
  if (t.kind === 'alas') fillAlas(field, t); else fillWall(field, t);
  const solid = countSolid(field, pxW, pxH);
  const loops = fieldToLoops(field, pxW, pxH, G.ppc);
  return { item: { name: t.name, pxW, pxH, loops, solid }, transfer: loops.map(l => l.buffer) };
}

