/* Triangulasi poligon berlubang (ear clipping + jembatan lubang). Murni, tanpa dependensi.
   Semua titik masukan dipertahankan sebagai simpul (tidak ada penghapusan kolinear), sehingga
   dinding samping ekstrusi dapat memakai simpul yang sama → mesh bebas T-junction. */

export function area2(p) {                    // 2 × luas bertanda (CCW > 0) untuk array datar [x0,y0,...]
  let a = 0;
  const n = p.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += p[2 * j] * p[2 * i + 1] - p[2 * i] * p[2 * j + 1];
  return a;
}

function reversed(p) {
  const n = p.length / 2, o = new Array(p.length);
  for (let i = 0; i < n; i++) { o[2 * i] = p[2 * (n - 1 - i)]; o[2 * i + 1] = p[2 * (n - 1 - i) + 1]; }
  return o;
}

export function triangulate(outerIn, holesIn = []) {
  const outer = area2(outerIn) >= 0 ? Array.from(outerIn) : reversed(outerIn);
  const holes = holesIn.map(h => area2(h) <= 0 ? Array.from(h) : reversed(h));
  const rings = [outer, ...holes];
  const offs = [];
  let tot = 0;
  for (const r of rings) { offs.push(tot); tot += r.length / 2; }
  const X = new Float64Array(tot), Y = new Float64Array(tot);
  rings.forEach((r, k) => { for (let i = 0; i < r.length / 2; i++) { X[offs[k] + i] = r[2 * i]; Y[offs[k] + i] = r[2 * i + 1]; } });

  const orient = (a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  const same = (a, b) => a === b || (X[a] === X[b] && Y[a] === Y[b]);
  const segHit = (p1, p2, p3, p4) => {
    if (same(p1, p3) || same(p1, p4) || same(p2, p3) || same(p2, p4)) return false;
    const o1 = orient(p1, p2, p3), o2 = orient(p1, p2, p4), o3 = orient(p3, p4, p1), o4 = orient(p3, p4, p2);
    if (o1 === 0 && o2 === 0) {            // kolinear: bentrok bila rentang saling menimpa
      const lo = (a, b, t) => Math.min(t === 0 ? X[a] : Y[a], t === 0 ? X[b] : Y[b]);
      const hi = (a, b, t) => Math.max(t === 0 ? X[a] : Y[a], t === 0 ? X[b] : Y[b]);
      return lo(p1, p2, 0) <= hi(p3, p4, 0) && lo(p3, p4, 0) <= hi(p1, p2, 0) && lo(p1, p2, 1) <= hi(p3, p4, 1) && lo(p3, p4, 1) <= hi(p1, p2, 1);
    }
    return o1 * o2 <= 0 && o3 * o4 <= 0;
  };
  const left = (a, b, c) => orient(a, b, c) > 0, leftOn = (a, b, c) => orient(a, b, c) >= 0;
  const inCone = (a, a0, a1, b) => leftOn(a, a1, a0) ? (left(a, b, a0) && left(b, a, a1)) : !(leftOn(a, b, a1) && leftOn(b, a, a0));

  // --- gabungkan lubang ke poligon luar lewat jembatan ---
  const P = [];
  for (let i = 0; i < outer.length / 2; i++) P.push(i);
  const hl = holes.map((h, k) => {
    let mi = 0;
    for (let i = 1; i < h.length / 2; i++) if (h[2 * i] > h[2 * mi] || (h[2 * i] === h[2 * mi] && h[2 * i + 1] < h[2 * mi + 1])) mi = i;
    return { k: k + 1, n: h.length / 2, mi, mx: h[2 * mi] };
  }).sort((a, b) => b.mx - a.mx);
  const pending = new Set(hl.map(h => h.k));
  let fallback = 0;
  for (const h of hl) {
    pending.delete(h.k);
    const M = offs[h.k] + h.mi;
    const order = P.map((_, pos) => pos).sort((a, b) => {
      const da = (X[P[a]] - X[M]) ** 2 + (Y[P[a]] - Y[M]) ** 2, db = (X[P[b]] - X[M]) ** 2 + (Y[P[b]] - Y[M]) ** 2;
      return da - db;
    });
    // tepi penghalang: lubang lain yang belum digabung + lubang ini sendiri
    const blockers = [];
    for (const k2 of [...pending, h.k]) for (let i = 0; i < rings[k2].length / 2; i++) blockers.push([offs[k2] + i, offs[k2] + (i + 1) % (rings[k2].length / 2)]);
    let chosen = -1;
    const n = P.length;
    for (const pos of order) {
      const C = P[pos];
      if (!inCone(C, P[(pos - 1 + n) % n], P[(pos + 1) % n], M)) continue;
      let ok = true;
      for (let i = 0; i < n && ok; i++) if (segHit(M, C, P[i], P[(i + 1) % n])) ok = false;
      for (let i = 0; i < blockers.length && ok; i++) if (segHit(M, C, blockers[i][0], blockers[i][1])) ok = false;
      if (ok) { chosen = pos; break; }
    }
    if (chosen < 0) { chosen = order[0]; fallback++; }
    const C = P[chosen];
    const seq = [];
    for (let i = 0; i < h.n; i++) seq.push(offs[h.k] + (h.mi + i) % h.n);
    P.splice(chosen + 1, 0, ...seq, M, C);
  }

  // --- ear clipping ---
  const tris = [];
  const m = P.length;
  const prev = new Int32Array(m), next = new Int32Array(m);
  for (let i = 0; i < m; i++) { prev[i] = (i - 1 + m) % m; next[i] = (i + 1) % m; }
  let remaining = m, cur = 0, degenerate = 0;
  const pointIn = (a, b, c, p) => orient(a, b, p) >= 0 && orient(b, c, p) >= 0 && orient(c, a, p) >= 0;
  const isEar = (ia, ib, ic) => {
    const a = P[ia], b = P[ib], c = P[ic];
    if (orient(a, b, c) <= 1e-12) return false;
    const minx = Math.min(X[a], X[b], X[c]), maxx = Math.max(X[a], X[b], X[c]);
    const miny = Math.min(Y[a], Y[b], Y[c]), maxy = Math.max(Y[a], Y[b], Y[c]);
    for (let q = next[ic]; q !== ia; q = next[q]) {
      const p = P[q];
      if (X[p] < minx || X[p] > maxx || Y[p] < miny || Y[p] > maxy) continue;
      if (same(p, a) || same(p, b) || same(p, c)) continue;
      if (pointIn(a, b, c, p)) return false;
    }
    return true;
  };
  const clip = (ib, emit = true) => {
    const ia = prev[ib], ic = next[ib];
    if (emit) tris.push(P[ia], P[ib], P[ic]);
    next[ia] = ic; prev[ic] = ia; remaining--;
    return ia;
  };
  let guard = m * m + 100;
  while (remaining > 3 && guard-- > 0) {
    let found = false, c = cur;
    for (let i = 0; i < remaining; i++) {
      if (isEar(prev[c], c, next[c])) { cur = clip(c); found = true; break; }
      c = next[c];
    }
    if (found) continue;
    // cadangan 1: simpul kolinear (luas ~0) dipotong sebagai segitiga degenerat agar simpul tetap terpakai
    c = cur;
    for (let i = 0; i < remaining && !found; i++) {
      if (Math.abs(orient(P[prev[c]], P[c], P[next[c]])) <= 1e-9) { cur = clip(c); degenerate++; found = true; }
      else c = next[c];
    }
    if (found) continue;
    // cadangan 2: telinga cembung terbaik tanpa uji isi (menjamin terminasi)
    let best = -1, bestA = -Infinity;
    c = cur;
    for (let i = 0; i < remaining; i++) { const a = orient(P[prev[c]], P[c], P[next[c]]); if (a > bestA) { bestA = a; best = c; } c = next[c]; }
    cur = clip(best); fallback++;
  }
  if (remaining === 3) { const b = cur; tris.push(P[prev[b]], P[b], P[next[b]]); }

  // orientasi: semua segitiga CCW
  for (let i = 0; i < tris.length; i += 3) {
    if (orient(tris[i], tris[i + 1], tris[i + 2]) < 0) { const t = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = t; }
  }
  return { X, Y, offs, rings, tris, stats: { degenerate, fallback } };
}
