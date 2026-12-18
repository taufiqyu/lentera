/* Komputasi persegi (murni, dipakai worker dan tes Node). */
import { subCount } from '../core/sampler.js';
import { sampleBilinear, footprint } from '../core/sampler.js';
import { MAX_CELLS, countSolid, fieldToLoops } from '../core/tracer.js';
import { tanganiPulau, bentangAtapMaks, penopangAtap } from '../core/islands.js';

let G = null;     // konfigurasi (dari thread utama)
let LUM = null;   // Uint8Array gambar sumber
export function init(cfg, lum) { G = cfg; LUM = lum; }
const sample = (fx, fy) => sampleBilinear(LUM, G.w, G.h, fx, fy);
const fp = (proj, g, z) => footprint(proj, g, z, G.ppc);


/* ===== Persegi: dinding (inverse projection) + Alas (crop ortografik) ===== */
// Koefisien per sisi: fx = cx0 + (cxg*g + cxc)/k/scale ; fy = cy0 + (cyg*g + cyc)/k/scale
function sideCoef(side, dOv) {
  const dX = dOv !== undefined ? dOv : G.X / 2, dY = dOv !== undefined ? dOv : G.Y / 2;
  switch (side) {
    case 'Atas':  return { cxg: 1,  cxc: 0,   cyg: 0,  cyc: -dY };
    case 'Bawah': return { cxg: -1, cxc: 0,   cyg: 0,  cyc: dY };
    case 'Kanan': return { cxg: 0,  cxc: dX,  cyg: 1,  cyc: 0 };
    default:      return { cxg: 0,  cxc: -dX, cyg: -1, cyc: 0 };   // Kiri
  }
}

// Dinding datar menghadap sudut phi (normal ke luar), titik = d·n + u·t, t = tangen CCW
function angleCoef(phi, d) {
  const c = Math.cos(phi), s = Math.sin(phi);
  return { cxg: -s, cxc: d * c, cyg: -c, cyc: -d * s };
}

function makeProjFromCoef(c) {
  return function (g, z, out) {
    const k = 1 - z / G.Z;
    if (k <= 0) return false;
    const s = 1 / (k * G.scale);
    out[0] = G.cx0 + (c.cxg * g + c.cxc) * s;
    out[1] = G.cy0 + (c.cyg * g + c.cyc) * s;
    return true;
  };
}

function makeWallProj(side, dOv) {
  const c = sideCoef(side, dOv);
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
  const gw = pxW + 4, ppc = G.ppc, H = t.panelH !== undefined ? t.panelH : G.panelH;
  const c = t.phi !== undefined ? angleCoef(t.phi, t.dPlane) : sideCoef(side, t.dPlane);
  const proj = t.phi !== undefined ? makeProjFromCoef(c) : makeWallProj(side, t.dPlane);
  const sc = 1 / G.scale, cx0 = G.cx0, cy0 = G.cy0;
  const invkArr = new Float64Array(8), validArr = new Uint8Array(8);
  for (let q = 0; q < pxH; q++) {
    const zc = Math.max(0, H - (q + 0.5) / ppc);
    let fh = 1, fv = 1;
    for (const gC of [-wNom / 2, 0, wNom / 2]) {
      const f = fp(proj, gC, zc);
      if (f[0] > fh) fh = f[0];
      if (f[1] > fv) fv = f[1];
    }
    const nx = subCount(fh, 4), ny = subCount(fv, 8);
    for (let sy = 0; sy < ny; sy++) {
      const z = Math.max(0, H - (q + (sy + 0.5) / ny) / ppc);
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


// Gambar penopang global (titik (sudut, z)) ke medan sisi datar: u = d·tan(θ−φ)
function capJembatan(field, t) {
  const { pxW, pxH, phi, dPlane } = t, gw = pxW + 4, ppc = G.ppc, H = t.panelH !== undefined ? t.panelH : G.panelH;
  const r = Math.max(1, Math.round((t.bridgeMm || 1.2) * ppc / 10 / 2));
  for (const [th, z] of t.bridgePts) {
    let dl = th - phi; dl = Math.atan2(Math.sin(dl), Math.cos(dl));
    if (Math.abs(dl) > 1.4) continue;
    const u = dPlane * Math.tan(dl);
    const cp = Math.round((u + t.wNom / 2) * ppc - 0.5), cq = Math.round((H - z) * ppc - 0.5);
    if (cp < -r || cp > pxW + r || cq < -r || cq > pxH + r) continue;
    for (let dq = -r; dq <= r; dq++) for (let dp = -r; dp <= r; dp++) {
      if (dp * dp + dq * dq > r * r) continue;
      const p = cp + dp, q = cq + dq;
      if (p < 0 || q < 0 || p >= pxW || q >= pxH) continue;
      field[(q + 2) * gw + p + 2] = 255;
    }
  }
}

export function runTask(t) {
  const { pxW, pxH } = t;
  if ((pxW + 4) * (pxH + 4) > MAX_CELLS) throw new Error('Panel ' + t.name + ' terlalu besar (' + pxW + '×' + pxH + ' px). Turunkan resolusi render.');
  const field = new Uint8Array((pxW + 4) * (pxH + 4));
  if (t.kind === 'alas') fillAlas(field, t); else fillWall(field, t);
  if (t.bridgePts && t.bridgePts.length && t.phi !== undefined) capJembatan(field, t);
  let info;
  if (t.kind !== 'alas' && t.bridge) info = tanganiPulau(field, pxW, pxH, { anchorRows: t.ovPx || 1, ppc: G.ppc, minAreaMm2: t.minAreaMm2, bridgeMm: t.bridgeMm, anchorCols: !!t.anchorCols });
  const roofMm = (t.kind !== 'alas' && t.analyze) ? bentangAtapMaks(field, pxW, pxH, G.ppc) : undefined;
  let roofSesudah, atapStrut = 0;
  if (t.kind !== 'alas' && t.atapMaks > 0) {
    atapStrut = penopangAtap(field, pxW, pxH, { ppc: G.ppc, maxSpanMm: t.atapMaks, widthMm: t.bridgeMm || 1.2 }).penopang;
    if (t.analyze) roofSesudah = bentangAtapMaks(field, pxW, pxH, G.ppc);
  }
  const solid = countSolid(field, pxW, pxH);
  const loops = fieldToLoops(field, pxW, pxH, G.ppc, t.epsMm !== undefined ? t.epsMm * G.ppc / 10 : undefined);
  return { item: { name: t.name, slab: t.slab, pxW, pxH, loops, solid, info, roofMm, roofSesudah, atapStrut }, transfer: loops.map(l => l.buffer) };
}

