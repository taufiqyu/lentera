/* Mesh segitiga: ekstrusi poligon berlubang → cangkang tertutup, STL biner, dan analisis manifold.
   Satuan bebas (dipakai dalam mm). Setiap benda = satu "cangkang" tertutup; cangkang boleh bersentuhan/bertumpuk
   (slicer menggabungkannya). */
import { triangulate, area2 } from './triangulate.js';

export const BASIS_ID = { o: [0, 0, 0], eu: [1, 0, 0], ev: [0, 1, 0], ew: [0, 0, 1] };

export function basisRotZ(deg, o = [0, 0, 0]) {
  const a = deg * Math.PI / 180, c = Math.round(Math.cos(a) * 1e12) / 1e12, s = Math.round(Math.sin(a) * 1e12) / 1e12;
  return { o, eu: [c, s, 0], ev: [-s, c, 0], ew: [0, 0, 1] };
}

export function circlePts(cx, cy, r, n = 40) {
  const p = [];
  for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  return p;
}
export const rectPts = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

// Hapus simpul kolinear / duplikat (toleransi jarak tegak lurus, satuan mm)
export function bersihkanLoop(p, tol = 1e-4) {
  let pts = [];
  for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    const out = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
      const dx = c[0] - a[0], dy = c[1] - a[1], len = Math.hypot(dx, dy);
      const dup = Math.abs(b[0] - a[0]) < 1e-9 && Math.abs(b[1] - a[1]) < 1e-9;
      const dist = len > 1e-12 ? Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / len : 0;
      if (dup || (dist < tol && (b[0] - a[0]) * (b[0] - c[0]) + (b[1] - a[1]) * (b[1] - c[1]) <= 0)) { changed = true; continue; }
      out.push(b);
    }
    if (out.length === pts.length) break;
    pts = out;
  }
  const flat = [];
  for (const q of pts) flat.push(q[0], q[1]);
  return flat;
}

function pip(x, y, p) {
  let inside = false;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[2 * i], yi = p[2 * i + 1], xj = p[2 * j], yj = p[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Kelompokkan loop (tanpa orientasi tertentu) menjadi poligon {outer, holes} lewat kedalaman bersarang
export function agrupaLoops(loops) {
  const L = loops.filter(p => p.length >= 6).map(p => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
    return { p, a: Math.abs(area2(p)) / 2, x0, y0, x1, y1, depth: 0, parent: -1 };
  }).sort((a, b) => b.a - a.a);
  for (let i = 0; i < L.length; i++) {
    const q = L[i];
    for (let j = i - 1; j >= 0; j--) {
      const o = L[j];
      if (q.x0 < o.x0 - 1e-9 || q.x1 > o.x1 + 1e-9 || q.y0 < o.y0 - 1e-9 || q.y1 > o.y1 + 1e-9) continue;
      // titik uji: simpul pertama yang tidak persis di tepi (loop tidak saling memotong)
      if (pip(q.p[0], q.p[1], o.p)) { q.parent = j; q.depth = o.depth + 1; break; }
    }
  }
  const polys = [], idx = new Map();
  L.forEach((q, i) => { if (q.depth % 2 === 0) { const poly = { outer: q.p, holes: [] }; polys.push(poly); idx.set(i, poly); } });
  L.forEach((q, i) => { if (q.depth % 2 === 1) { const par = idx.get(q.parent); if (par) par.holes.push(q.p); } });
  return polys;
}

export class Mesh {
  constructor() { this.t = []; this.shells = []; this._open = null; this.warn = { degenerate: 0, fallback: 0, gagal: 0 }; }
  get triCount() { return this.t.length / 9; }
  begin(label) { this.end(); this._open = { label, start: this.triCount }; }
  end() { if (this._open) { this._open.end = this.triCount; this.shells.push(this._open); this._open = null; } }

  // polys: [{outer, holes:[...]}] dalam koordinat (u,v); diekstrusi dari w0 ke w1 sepanjang ew
  addPolys(polys, w0, w1, basis = BASIS_ID) {
    const { o, eu, ev, ew } = basis;
    const det = eu[0] * (ev[1] * ew[2] - ev[2] * ew[1]) - eu[1] * (ev[0] * ew[2] - ev[2] * ew[0]) + eu[2] * (ev[0] * ew[1] - ev[1] * ew[0]);
    const flip = det < 0;
    const push = (a, b, c) => {
      if (flip) { const t = b; b = c; c = t; }
      this.t.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    };
    for (const poly of polys) {
      const tr = triangulate(poly.outer, poly.holes || []);
      this.warn.degenerate += tr.stats.degenerate; this.warn.fallback += tr.stats.fallback;
      const { X, Y, offs, rings, tris } = tr;
      const P3 = (i, w) => [o[0] + X[i] * eu[0] + Y[i] * ev[0] + w * ew[0], o[1] + X[i] * eu[1] + Y[i] * ev[1] + w * ew[1], o[2] + X[i] * eu[2] + Y[i] * ev[2] + w * ew[2]];
      for (let k = 0; k < tris.length; k += 3) {
        const a = tris[k], b = tris[k + 1], c = tris[k + 2];
        push(P3(a, w1), P3(b, w1), P3(c, w1));       // tutup atas (normal +w)
        push(P3(a, w0), P3(c, w0), P3(b, w0));       // tutup bawah (normal -w)
      }
      rings.forEach((r, k) => {
        const n = r.length / 2;
        for (let i = 0; i < n; i++) {
          const a = offs[k] + i, b = offs[k] + (i + 1) % n;
          const A0 = P3(a, w0), B0 = P3(b, w0), B1 = P3(b, w1), A1 = P3(a, w1);
          push(A0, B0, B1); push(A0, B1, A1);
        }
      });
    }
  }
  addBox(x0, y0, z0, x1, y1, z1, basis = BASIS_ID) { this.addPolys([{ outer: rectPts(x0, y0, x1, y1), holes: [] }], z0, z1, basis); }
  addTube(cx, cy, r, rHole, z0, z1, basis = BASIS_ID, n = 40) {
    this.addPolys([{ outer: circlePts(cx, cy, r, n), holes: rHole > 0 ? [circlePts(cx, cy, rHole, n)] : [] }], z0, z1, basis);
  }
}

// ---------- STL biner ----------
export function toStl(mesh, nama = 'shadow-art') {
  const n = mesh.triCount, t = mesh.t;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  const head = new TextEncoder().encode(String(nama).replace(/[^\x20-\x7e]/g, '?').slice(0, 79));
  new Uint8Array(buf, 0, 80).set(head);
  dv.setUint32(80, n, true);
  let off = 84;
  for (let i = 0; i < n; i++) {
    const k = i * 9;
    const ux = t[k + 3] - t[k], uy = t[k + 4] - t[k + 1], uz = t[k + 5] - t[k + 2];
    const vx = t[k + 6] - t[k], vy = t[k + 7] - t[k + 1], vz = t[k + 8] - t[k + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
    for (let j = 0; j < 9; j++) dv.setFloat32(off + 12 + 4 * j, t[k + j], true);
    off += 50;
  }
  return new Uint8Array(buf);
}

export function bacaStl(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(80, true);
  if (84 + 50 * n !== u8.byteLength) throw new Error('STL biner tidak valid');
  const t = new Float64Array(n * 9);
  for (let i = 0; i < n; i++) for (let j = 0; j < 9; j++) t[i * 9 + j] = dv.getFloat32(84 + 50 * i + 12 + 4 * j, true);
  return t;
}

// ---------- analisis ----------
// Setiap cangkang harus tertutup: tiap sisi berarah a→b muncul sekali dan b→a sekali (simpul dibulatkan 1 µm).
export function analisisMesh(mesh) {
  mesh.end();
  const t = mesh.t, q = 1000;
  const key = (x, y, z) => Math.round(x * q) + ',' + Math.round(y * q) + ',' + Math.round(z * q);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    x0 = Math.min(x0, t[i]); x1 = Math.max(x1, t[i]); y0 = Math.min(y0, t[i + 1]); y1 = Math.max(y1, t[i + 1]); z0 = Math.min(z0, t[i + 2]); z1 = Math.max(z1, t[i + 2]);
  }
  let volume = 0, sisiTerbuka = 0, nan = 0, degenerat = 0;
  const shells = [];
  const bagian = mesh.shells.length ? mesh.shells : [{ label: 'semua', start: 0, end: mesh.triCount }];
  for (const sh of bagian) {
    const ids = new Map(); let nid = 0;
    const idOf = (x, y, z) => { const k = key(x, y, z); let v = ids.get(k); if (v === undefined) { v = nid++; ids.set(k, v); } return v; };
    const edges = new Map();
    let vol = 0;
    for (let i = sh.start; i < sh.end; i++) {
      const k = i * 9;
      for (let j = 0; j < 9; j++) if (!Number.isFinite(t[k + j])) nan++;
      const a = idOf(t[k], t[k + 1], t[k + 2]), b = idOf(t[k + 3], t[k + 4], t[k + 5]), c = idOf(t[k + 6], t[k + 7], t[k + 8]);
      vol += (t[k] * (t[k + 4] * t[k + 8] - t[k + 5] * t[k + 7]) - t[k + 1] * (t[k + 3] * t[k + 8] - t[k + 5] * t[k + 6]) + t[k + 2] * (t[k + 3] * t[k + 7] - t[k + 4] * t[k + 6])) / 6;
      if (a === b || b === c || a === c) { degenerat++; continue; }
      for (const [u, v] of [[a, b], [b, c], [c, a]]) edges.set(u + '|' + v, (edges.get(u + '|' + v) || 0) + 1);
    }
    let terbuka = 0;
    for (const [e, cnt] of edges) {
      const [u, v] = e.split('|');
      if (cnt !== 1 || edges.get(v + '|' + u) !== 1) terbuka++;
    }
    shells.push({ label: sh.label, tris: sh.end - sh.start, volume: vol, terbuka });
    volume += vol; sisiTerbuka += terbuka;
  }
  return { tris: mesh.triCount, shells, volume, sisiTerbuka, nan, degenerat, bbox: { x0, y0, z0, x1, y1, z1 }, watertight: sisiTerbuka === 0 && nan === 0 };
}
