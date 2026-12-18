/* Deteksi pulau pejal (potongan hitam yang tidak tersambung ke dasar) + jembatan, dan ukuran bentang atap lubang.
   Medan berformat sama dengan tracer: Uint8 berukuran (pxW+4)×(pxH+4), isi panel di offset 2. */

const ARAH = [[0, 1], [-1, 0], [1, 0], [0, -1]];

export function tanganiPulau(field, pxW, pxH, { anchorRows = 1, ppc, minAreaMm2 = 1.0, bridgeMm = 1.2, anchorCols = false, wrapX = false, dryRun = false, collectPaths = false }) {
  const gw = pxW + 4, N = pxW * pxH;
  const at = (p, q) => (q + 2) * gw + (p + 2);
  const label = new Int32Array(N).fill(-1);
  const queue = new Int32Array(N);
  const comps = [];
  const pxMm2 = (10 / ppc) * (10 / ppc);
  for (let q = 0; q < pxH; q++) for (let p = 0; p < pxW; p++) {
    const idx = q * pxW + p;
    if (label[idx] >= 0 || field[at(p, q)] < 128) continue;
    const id = comps.length;
    let head = 0, tail = 0, anchored = false;
    queue[tail++] = idx; label[idx] = id;
    while (head < tail) {
      const c = queue[head++], cq = (c / pxW) | 0, cp = c - cq * pxW;
      if (cq >= pxH - anchorRows) anchored = true;
      if (anchorCols && (cp === 0 || cp === pxW - 1)) anchored = true;
      { const pl = cp > 0 ? cp - 1 : (wrapX ? pxW - 1 : -1); if (pl >= 0) { const n = cq * pxW + pl; if (label[n] < 0 && field[at(pl, cq)] >= 128) { label[n] = id; queue[tail++] = n; } } }
      { const pr = cp < pxW - 1 ? cp + 1 : (wrapX ? 0 : -1); if (pr >= 0) { const n = cq * pxW + pr; if (label[n] < 0 && field[at(pr, cq)] >= 128) { label[n] = id; queue[tail++] = n; } } }
      if (cq > 0) { const n = c - pxW; if (label[n] < 0 && field[at(cp, cq - 1)] >= 128) { label[n] = id; queue[tail++] = n; } }
      if (cq < pxH - 1) { const n = c + pxW; if (label[n] < 0 && field[at(cp, cq + 1)] >= 128) { label[n] = id; queue[tail++] = n; } }
    }
    comps.push({ size: tail, anchored, pix: anchored ? null : queue.slice(0, tail) });
  }
  const stat = { ditemukan: 0, dijembatani: 0, dibuang: 0, gagal: 0 };
  if (collectPaths) stat.paths = [];
  const islands = comps.map((c, i) => ({ c, i })).filter(o => !o.c.anchored).sort((a, b) => b.c.size - a.c.size);
  stat.ditemukan = islands.length;
  stat.besar = islands.filter(o => o.c.size >= minAreaMm2 / pxMm2).length;     // komponen yang lebih besar dari ambang luas
  if (!islands.length || dryRun) return stat;
  const vis = new Int32Array(N), par = new Int32Array(N);
  let stamp = 0;
  const r = Math.max(1, Math.round(bridgeMm * ppc / 10 / 2));
  const stampDisc = (cp, cq) => {
    for (let dq = -r; dq <= r; dq++) for (let dp = -r; dp <= r; dp++) {
      if (dp * dp + dq * dq > r * r) continue;
      const p = cp + dp, q = cq + dq;
      if (p < 0 || q < 0 || p >= pxW || q >= pxH) continue;
      field[at(p, q)] = 255;
    }
  };
  const minPx = minAreaMm2 / pxMm2;
  for (const { c } of islands) {
    if (c.size < minPx) {
      for (const idx of c.pix) { const q = (idx / pxW) | 0, p = idx - q * pxW; field[at(p, q)] = 0; label[idx] = -1; }
      stat.dibuang++; continue;
    }
    stamp++;
    let head = 0, tail = 0, hit = -1;
    for (const idx of c.pix) { vis[idx] = stamp; par[idx] = -1; queue[tail++] = idx; }
    while (head < tail && hit < 0) {
      const cur = queue[head++], cq = (cur / pxW) | 0, cp = cur - cq * pxW;
      for (const [dp, dq] of ARAH) {                    // 4-tetangga: jembatan lurus (sumbu), bawah diutamakan
        let p = cp + dp; const q = cq + dq;
        if (q < 0 || q >= pxH) continue;
        if (p < 0 || p >= pxW) { if (!wrapX) continue; p = (p + pxW) % pxW; }
        const n = q * pxW + p;
        if (vis[n] === stamp) continue;
        vis[n] = stamp; par[n] = cur;
        const lb = label[n];
        if ((lb >= 0 && comps[lb].anchored) || q >= pxH - anchorRows) { hit = cur; break; }   // target: pulau terhubung ATAU baris dasar
        queue[tail++] = n;
      }
    }
    if (hit < 0) { stat.gagal++; continue; }
    const chain = [];
    for (let cur = hit; cur >= 0; cur = par[cur]) { const q = (cur / pxW) | 0; stampDisc(cur - q * pxW, q); if (collectPaths) chain.push([cur - q * pxW, q]); }
    if (collectPaths && chain.length) {            // mampatkan menjadi polilini (simpul hanya saat arah berubah)
      const pl = [chain[0]];
      for (let i = 1; i < chain.length - 1; i++) {
        const a = chain[i - 1], b = chain[i], c = chain[i + 1];
        if ((b[0] - a[0]) !== (c[0] - b[0]) || (b[1] - a[1]) !== (c[1] - b[1])) pl.push(b);
      }
      pl.push(chain[chain.length - 1]);
      stat.paths.push(pl);
    }
    c.anchored = true; stat.dijembatani++;
  }
  return stat;
}

// Bentang horizontal terpanjang piksel putih yang di atasnya pejal (atap lubang saat dinding dicetak tegak), dalam mm
export function bentangAtapMaks(field, pxW, pxH, ppc) {
  const gw = pxW + 4, at = (p, q) => (q + 2) * gw + (p + 2);
  let best = 0;
  for (let q = 1; q < pxH; q++) {
    let run = 0;
    for (let p = 0; p < pxW; p++) {
      if (field[at(p, q)] < 128 && field[at(p, q - 1)] >= 128) { run++; if (run > best) best = run; } else run = 0;
    }
  }
  return best * 10 / ppc;
}

// Penopang atap: baris atap lubang (piksel putih dengan pejal di atasnya) yang lebih panjang dari maxSpanMm diberi penopang
// vertikal setiap ≤ maxSpanMm; tiap penopang turun ke pejal di bawahnya (atau ke baris dasar).
export function penopangAtap(field, pxW, pxH, { ppc, maxSpanMm = 30, widthMm = 1.2, wrapX = false, collect = false }) {
  const gw = pxW + 4, at = (p, q) => (q + 2) * gw + (p + 2);
  const maxPx = Math.max(2, Math.round(maxSpanMm * ppc / 10)), r = Math.max(1, Math.round(widthMm * ppc / 10 / 2));
  const stat = { penopang: 0, segs: [] };
  const roof = new Uint8Array(pxW);
  for (let q = 1; q < pxH; q++) {
    let ada = false;
    for (let p = 0; p < pxW; p++) { const v = (field[at(p, q)] < 128 && field[at(p, q - 1)] >= 128) ? 1 : 0; roof[p] = v; if (v) ada = true; }
    if (!ada) continue;
    const runs = [];
    let start = 0;
    if (wrapX) { start = roof.indexOf(0); if (start < 0) { runs.push([0, pxW]); start = -1; } }
    if (start >= 0) {
      let p0 = -1, len = 0;
      for (let i = 0; i < pxW; i++) {
        const p = (start + i) % pxW;
        if (roof[p]) { if (p0 < 0) p0 = p; len++; } else { if (len) runs.push([p0, len]); p0 = -1; len = 0; }
      }
      if (len) runs.push([p0, len]);
    }
    for (const [p0, len] of runs) {
      if (len <= maxPx) continue;
      const k = Math.ceil(len / maxPx) - 1;
      for (let i = 1; i <= k; i++) {
        let c = p0 + Math.round(len * i / (k + 1));
        if (wrapX) c = ((c % pxW) + pxW) % pxW; else if (c >= pxW) continue;
        let qEnd = q;
        for (let qq = q; qq < pxH; qq++) {
          if (qq > q && field[at(c, qq)] >= 128) break;
          for (let dp = -r; dp <= r; dp++) {
            let pp = c + dp;
            if (pp < 0 || pp >= pxW) { if (!wrapX) continue; pp = (pp + pxW) % pxW; }
            field[at(pp, qq)] = 255;
          }
          qEnd = qq;
        }
        stat.penopang++;
        if (collect) stat.segs.push([c, q, qEnd]);
      }
    }
  }
  return stat;
}
