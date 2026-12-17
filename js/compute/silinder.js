/* Komputasi silinder (murni, dipakai worker dan tes Node). */
import { subCount } from '../core/sampler.js';
import { sampleBilinear, footprint } from '../core/sampler.js';
import { MAX_CELLS, countSolid, fieldToLoops } from '../core/tracer.js';
import { tanganiPulau, bentangAtapMaks, penopangAtap } from '../core/islands.js';
import * as dinding from './persegi.js';

let G = null;     // konfigurasi (dari thread utama)
let LUM = null;   // Uint8Array gambar sumber
export function init(cfg, lum) { G = cfg; LUM = lum; dinding.init(cfg, lum); }
const sample = (fx, fy) => sampleBilinear(LUM, G.w, G.h, fx, fy);
const fp = (proj, g, z) => footprint(proj, g, z, G.ppc);


/* ===== Silinder: satu tugas = satu segmen (termasuk tab lem) ===== */
function projCyl(g, z, out) {
  const k = 1 - z / G.Z;
  if (k <= 0) return false;
  const th = g / G.radius;
  const f = G.radius / (k * G.scale);
  out[0] = G.cx0 + f * Math.cos(th);
  out[1] = G.cy0 - f * Math.sin(th);
  return true;
}

function fillSeg(field, t) {
  const { segStart, segLen, tabPx, lanjutkan, pxW, pxH } = t;
  const gw = pxW + 4, ppc = G.ppc, H = G.panelH;
  const pitch = G.circ / G.totalPx;                  // cm per px, tepat membungkus keliling
  // jumlah subsampel horizontal tetap per tugas (jejak terbesar ada di baris paling atas)
  const gMid = (segStart + segLen / 2) * pitch;
  const fTop = fp(projCyl, gMid, H - 0.5 / ppc);
  const nx = subCount(fTop[0], 4);
  const cosC = new Float64Array(pxW * nx), sinC = new Float64Array(pxW * nx);
  for (let cx = 0; cx < pxW; cx++) {
    for (let sx = 0; sx < nx; sx++) {
      const th = ((segStart + cx + (sx + 0.5) / nx) * pitch) / G.radius;
      cosC[cx * nx + sx] = Math.cos(th);
      sinC[cx * nx + sx] = Math.sin(th);
    }
  }
  const sc = 1 / G.scale, cx0 = G.cx0, cy0 = G.cy0;
  const fArr = new Float64Array(8), validArr = new Uint8Array(8);
  const lastCol = lanjutkan ? pxW : segLen;          // kolom tab dikosongkan jika pola tidak dilanjutkan
  for (let q = 0; q < pxH; q++) {
    const zc = H - (q + 0.5) / ppc;
    const fv = fp(projCyl, gMid, zc)[1];
    const ny = subCount(fv, 8);
    for (let sy = 0; sy < ny; sy++) {
      const z = H - (q + (sy + 0.5) / ny) / ppc;
      const k = 1 - z / G.Z;
      validArr[sy] = k > 0 ? 1 : 0;
      fArr[sy] = k > 0 ? G.radius * sc / k : 0;
    }
    const total = nx * ny;
    const base = (q + 2) * gw + 2;
    for (let cx = 0; cx < lastCol; cx++) {
      let acc = 0;
      for (let sx = 0; sx < nx; sx++) {
        const co = cosC[cx * nx + sx], si = sinC[cx * nx + sx];
        for (let sy = 0; sy < ny; sy++) {
          if (!validArr[sy]) continue;
          const f = fArr[sy];
          acc += sample(cx0 + f * co, cy0 - f * si);
        }
      }
      field[base + cx] = (acc / total + 0.5) | 0;
    }
  }
}

// Alas: potongan ortografik tengah gambar (dilihat dari atas), cakram berjari-jari = radius acuan (diameter luar).
// Tepi cakram di-antialias lewat cakupan piksel sehingga kontur 127,5 jatuh tepat di lingkaran (subpiksel).
function fillAlas(field, t) {
  const { pxW, pxH } = t;
  const gw = pxW + 4, ppc = G.ppc;
  const n = subCount(1 / (ppc * G.scale), 4);
  const total = n * n, sc = 1 / G.scale;
  const rpx = pxW / 2;
  for (let q = 0; q < pxH; q++) {
    const base = (q + 2) * gw + 2;
    const dy = (q + 0.5) - pxH / 2;
    for (let p = 0; p < pxW; p++) {
      const dx = (p + 0.5) - pxW / 2;
      let cov = rpx - Math.sqrt(dx * dx + dy * dy) + 0.5;
      if (cov <= 0) continue;
      if (cov > 1) cov = 1;
      let acc = 0;
      for (let sy = 0; sy < n; sy++) {
        const yCm = (pxH / 2 - (q + (sy + 0.5) / n)) / ppc;
        const fy = G.cy0 - yCm * sc;
        for (let sx = 0; sx < n; sx++) {
          const xCm = ((p + (sx + 0.5) / n) - pxW / 2) / ppc;
          acc += sample(G.cx0 + xCm * sc, fy);
        }
      }
      field[base + p] = ((acc / total) * cov + 0.5) | 0;
    }
  }
}

export function runTask(t) {
  if (t.kind === 'facet') return dinding.runTask({ ...t, kind: 'wall' });   // sisi datar poligon: optik dinding yang sama dengan persegi
  const { pxW, pxH } = t;
  if ((pxW + 4) * (pxH + 4) > MAX_CELLS) throw new Error((t.kind === 'alas' ? 'Alas' : 'Segmen ' + t.index) + ' terlalu besar (' + pxW + '×' + pxH + ' px). Tambah jumlah segmen atau turunkan resolusi.');
  const field = new Uint8Array((pxW + 4) * (pxH + 4));
  if (t.kind === 'alas') fillAlas(field, t); else fillSeg(field, t);
  let info, roofMm;
  if (t.analyzeGlobal) {
    roofMm = bentangAtapMaks(field, pxW, pxH, G.ppc);                          // sebelum penopang ditambahkan
    info = tanganiPulau(field, pxW, pxH, { anchorRows: 1, ppc: G.ppc, wrapX: true, dryRun: !t.buatJembatan, collectPaths: !!t.buatJembatan, minAreaMm2: 1.0, bridgeMm: 1.2 });
    if (info.paths) {                                                           // piksel kasar → (sudut rad, z cm)
      info.jembatan = info.paths.map(pl => pl.map(([p, q]) => [(p + 0.5) / pxW * 2 * Math.PI, G.panelH - (q + 0.5) / G.ppc]));
      delete info.paths;
    }
    if (t.buatJembatan && t.atapMaks > 0) {                                      // penopang atap melingkar (peta terbuka, bungkus sudut)
      const ap = penopangAtap(field, pxW, pxH, { ppc: G.ppc, maxSpanMm: t.atapMaks, widthMm: 1.2, wrapX: true, collect: true });
      info.jembatan = (info.jembatan || []).concat(ap.segs.map(([c, q0, q1]) => {
        const th = (c + 0.5) / pxW * 2 * Math.PI;
        return [[th, G.panelH - (q0 + 0.5) / G.ppc], [th, G.panelH - (q1 + 0.5) / G.ppc]];
      }));
      info.atapStrut = ap.penopang; info.roofSesudah = bentangAtapMaks(field, pxW, pxH, G.ppc);
    }
  }
  const solid = countSolid(field, pxW, pxH);
  const loops = t.analyzeGlobal ? [] : fieldToLoops(field, pxW, pxH, G.ppc);
  return { item: { index: t.index, kind: t.kind || 'seg', pxW, pxH, loops, solid, info, roofMm }, transfer: loops.map(l => l.buffer) };
}

