/* Kontur subpiksel: marching squares + RDP + clipping. Murni (tanpa DOM, tanpa state global). */
export const THRESH = 127.5;
export const MAX_CELLS = 120e6;       // batas aman memori per panel (1 byte/sel)

// Medan (Uint8) berukuran (pxW+4)x(pxH+4): isi panel di offset 2.
// Lingkar 1 = replikasi tepi, lingkar 0 = nol paksa (menjamin semua kontur tertutup).
export function padField(field, pxW, pxH) {
  const gw = pxW + 4, gh = pxH + 4;
  for (let q = 0; q < pxH; q++) {
    const base = (q + 2) * gw;
    field[base + 1] = field[base + 2];
    field[base + pxW + 2] = field[base + pxW + 1];
  }
  for (let x = 1; x < gw - 1; x++) {
    field[gw + x] = field[2 * gw + x];
    field[(gh - 2) * gw + x] = field[(gh - 3) * gw + x];
  }
}

export function countSolid(field, pxW, pxH) {
  const gw = pxW + 4;
  let n = 0;
  for (let q = 0; q < pxH; q++) {
    const base = (q + 2) * gw + 2;
    for (let p = 0; p < pxW; p++) if (field[base + p] >= 128) n++;
  }
  return n;
}

// Marching squares: iso-kontur 127.5 dengan interpolasi linear. Mengembalikan loop tertutup
// (array datar [x0,y0,x1,y1,...]) dalam koordinat tepi-piksel panel (0..pxW, 0..pxH).
export function traceIso(field, gw, gh) {
  const nV = gw * gh;
  const idMap = new Map();
  const xs = [], ys = [], na = [], nb = [];
  function node(id, x, y) {
    let i = idMap.get(id);
    if (i === undefined) { i = xs.length; idMap.set(id, i); xs.push(x); ys.push(y); na.push(-1); nb.push(-1); }
    return i;
  }
  function link(p, q) {
    if (na[p] < 0) na[p] = q; else nb[p] = q;
    if (na[q] < 0) na[q] = p; else nb[q] = p;
  }
  for (let j = 0; j < gh - 1; j++) {
    let o = j * gw;
    for (let i = 0; i < gw - 1; i++, o++) {
      const a = field[o], b = field[o + 1], c = field[o + gw + 1], d = field[o + gw];
      const cs = (a >= 128 ? 1 : 0) | (b >= 128 ? 2 : 0) | (c >= 128 ? 4 : 0) | (d >= 128 ? 8 : 0);
      if (cs === 0 || cs === 15) continue;
      const oo = o;
      const T = () => node(oo, i + (THRESH - a) / (b - a), j);
      const B = () => node(oo + gw, i + (THRESH - d) / (c - d), j + 1);
      const L = () => node(nV + oo, i, j + (THRESH - a) / (d - a));
      const R = () => node(nV + oo + 1, i + 1, j + (THRESH - b) / (c - b));
      switch (cs) {
        case 1: case 14: link(L(), T()); break;
        case 2: case 13: link(T(), R()); break;
        case 3: case 12: link(L(), R()); break;
        case 4: case 11: link(R(), B()); break;
        case 6: case 9: link(T(), B()); break;
        case 7: case 8: link(L(), B()); break;
        case 5:
          if ((a + b + c + d) / 4 >= THRESH) { link(T(), R()); link(B(), L()); }
          else { link(L(), T()); link(R(), B()); }
          break;
        case 10:
          if ((a + b + c + d) / 4 >= THRESH) { link(L(), T()); link(R(), B()); }
          else { link(T(), R()); link(B(), L()); }
          break;
      }
    }
  }
  const n = xs.length;
  const visited = new Uint8Array(n);
  const loops = [];
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    const pts = [];
    let prev = -1, cur = s;
    for (;;) {
      visited[cur] = 1;
      pts.push(xs[cur] - 1.5, ys[cur] - 1.5);
      let nx = na[cur];
      if (prev !== -1 && nx === prev) nx = nb[cur];
      if (nx < 0 || nx === s) break;
      if (visited[nx]) break;
      prev = cur; cur = nx;
    }
    if (pts.length >= 6) loops.push(pts);
  }
  return loops;
}

// RDP untuk poligon tertutup (iteratif)
export function simplifyClosed(pts, eps) {
  const n = pts.length / 2;
  if (n < 4 || eps <= 0) return pts;
  let far = 1, best = -1;
  for (let i = 1; i < n; i++) {
    const dx = pts[2 * i] - pts[0], dy = pts[2 * i + 1] - pts[1];
    const d = dx * dx + dy * dy;
    if (d > best) { best = d; far = i; }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[far] = 1;
  const stack = [0, far, far, n];
  while (stack.length) {
    const hi = stack.pop(), lo = stack.pop();
    if (hi - lo < 2) continue;
    const ax = pts[2 * (lo % n)], ay = pts[2 * (lo % n) + 1];
    const bx = pts[2 * (hi % n)], by = pts[2 * (hi % n) + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const px = pts[2 * (i % n)], py = pts[2 * (i % n) + 1];
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const ex = px - (ax + t * dx), ey = py - (ay + t * dy);
      const d = ex * ex + ey * ey;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps * eps) {
      keep[idx % n] = 1;
      stack.push(lo, idx, idx, hi);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

export function clipAxis(p, axis, val, keepGE) {
  const n = p.length / 2;
  const out = [];
  if (!n) return out;
  const inside = (v) => keepGE ? v >= val : v <= val;
  let px = p[2 * (n - 1)], py = p[2 * (n - 1) + 1];
  let pin = inside(axis === 0 ? px : py);
  for (let i = 0; i < n; i++) {
    const cx = p[2 * i], cy = p[2 * i + 1];
    const cin = inside(axis === 0 ? cx : cy);
    if (cin !== pin) {
      if (axis === 0) { const t = (val - px) / (cx - px); out.push(val, py + t * (cy - py)); }
      else { const t = (val - py) / (cy - py); out.push(px + t * (cx - px), val); }
    }
    if (cin) out.push(cx, cy);
    px = cx; py = cy; pin = cin;
  }
  return out;
}

export function clipToRect(pts, W, H) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    if (pts[i] < minX) minX = pts[i]; if (pts[i] > maxX) maxX = pts[i];
    if (pts[i + 1] < minY) minY = pts[i + 1]; if (pts[i + 1] > maxY) maxY = pts[i + 1];
  }
  if (minX >= 0 && minY >= 0 && maxX <= W && maxY <= H) return pts;
  if (maxX < 0 || maxY < 0 || minX > W || minY > H) return [];
  let p = clipAxis(pts, 0, 0, true);
  p = clipAxis(p, 0, W, false);
  p = clipAxis(p, 1, 0, true);
  p = clipAxis(p, 1, H, false);
  return p;
}

export function polyArea(p) {
  const n = p.length / 2;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += p[2 * j] * p[2 * i + 1] - p[2 * i] * p[2 * j + 1];
  return Math.abs(a) / 2;
}

export function dedupe(p) {
  const out = [];
  for (let i = 0; i < p.length; i += 2) {
    const l = out.length;
    if (l && Math.abs(out[l - 2] - p[i]) < 1e-6 && Math.abs(out[l - 1] - p[i + 1]) < 1e-6) continue;
    out.push(p[i], p[i + 1]);
  }
  while (out.length > 2 && Math.abs(out[0] - out[out.length - 2]) < 1e-6 && Math.abs(out[1] - out[out.length - 1]) < 1e-6) { out.pop(); out.pop(); }
  return out;
}

export function fieldToLoops(field, pxW, pxH, ppc, epsPx) {
  padField(field, pxW, pxH);
  const raw = traceIso(field, pxW + 4, pxH + 4);
  const eps = epsPx !== undefined ? epsPx : Math.max(0.1, 0.003 * ppc);   // bawaan ~0,03 mm
  const result = [];
  for (const loop of raw) {
    let p = simplifyClosed(loop, eps);
    p = clipToRect(p, pxW, pxH);
    p = dedupe(p);
    if (p.length < 6) continue;
    if (polyArea(p) < 0.5) continue;
    result.push(Float32Array.from(p));
  }
  return result;
}
