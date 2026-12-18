/* Pembangun STL untuk silinder / kotak bulat (satuan mm).
   Dinding = poligon-N beraturan (sisi datar) dengan N cukup besar (sagitta ≤ 0,08 mm); tiap sisi adalah dinding
   datar berlapis yang dihitung dengan optik dinding yang sama dengan persegi. Ruang rangkaian dalam bingkai kanonik
   (dinding servis = selatan, sumbu y negatif). */
import { Mesh, circlePts, agrupaLoops, bersihkanLoop } from './mesh.js';
import { STL_DEFAULT, hitungBentang, hitungTakik } from './stl-box.js';

export const STL_BULAT_DEFAULT = { ...STL_DEFAULT };
const TAU = Math.PI * 2;

export function turunkanBulat(P, Rcm) {
  const Rout = Rcm * 10, err = [], warn = [];
  const t = P.tPanel, chassisH = P.tLid + P.hRuang + P.tPlate, Zopt = P.Z - chassisH, R = 4 * Zopt;
  if (!(Zopt >= 20)) err.push(`Z total ${P.Z} mm terlalu kecil: tutup+ruang+alas = ${chassisH.toFixed(1)} mm, sisa tinggi lampu ${Zopt.toFixed(1)} mm (minimal 20 mm).`);
  let N = 2 * Math.ceil(Math.PI / Math.acos(1 - 0.08 / Math.max(Rout, 1)) / 2);
  N = Math.max(36, Math.min(240, N));
  const aOut = Rout * Math.cos(Math.PI / N), aIn = aOut - t;
  if (!(aIn > 20)) err.push('Diameter terlalu kecil dibanding tebal panel.');
  if (aIn >= R) err.push(`Radius bayangan (4×${Zopt.toFixed(1)} = ${R.toFixed(0)} mm) tidak menjangkau dinding. Naikkan Z total atau kecilkan diameter.`);
  const Hform = Math.ceil(Zopt * (1 - aIn / R) * 10) / 10;
  const rp = P.poleOD / 2, seatMin = rp * Zopt / aIn, zb = Math.max(0, Zopt - P.ledSeat * aIn / rp);
  if (P.ledSeat < seatMin) warn.push(`Tiang Ø${P.poleOD} mm menghalangi sinar ke dasar dinding (bagian bawah ± ${zb.toFixed(0)} mm gelap). Naikkan LED sampai ≥ ${seatMin.toFixed(1)} mm di atas ujung tiang.`);
  if (P.ledSeat >= Zopt) err.push('Dudukan LED lebih tinggi dari tinggi lampu.');
  const slabs = P.slabs > 0 ? P.slabs : Math.max(2, Math.round(t / 0.4));
  return { bentuk: 'bulat', Rout, N, aOut, aIn, wF: 2 * aOut * Math.tan(Math.PI / N), chassisH, Zopt, R, Hform, zPlateTop: P.hRuang + P.tPlate, slabs, seatMin, zb, err, warn, rot: 0 };
}

// ---------- tata letak ruang rangkaian dalam cakram ----------
export function susunRuangBulat(P, d) {
  const hc = P.hRuang, tR = P.tRim, ri = d.aOut - tR, err = [], warn = [];
  const wallT = 1.6, modT = 1.2, bossR = P.bossD / 2;
  const batIn = { L: P.batt.l + P.battSlackL, W: P.batt.d + P.battSlackW };
  const batOut = { L: batIn.L + 2 * wallT, W: batIn.W + 2 * wallT };
  const lim = (ri - 2) ** 2 - (batOut.L / 2) ** 2;
  if (lim <= 0) err.push(`Diameter dalam ruang rangkaian ${(2 * ri).toFixed(0)} mm < ${(batOut.L + 4).toFixed(0)} mm yang dibutuhkan baterai 18650. Perbesar diameter.`);
  const bcy = Math.sqrt(Math.max(lim, 0)) - batOut.W / 2 - 2;
  const bat = { x0: -batOut.L / 2, x1: batOut.L / 2, y0: bcy - batOut.W / 2, y1: bcy + batOut.W / 2 };
  const batInner = { x0: -batIn.L / 2, x1: batIn.L / 2, y0: bcy - batIn.W / 2, y1: bcy + batIn.W / 2 };
  const modIn = { w: P.module.w + P.modClear, l: P.module.l + P.modClear };
  const mu = ri * 0.3, su = -mu;
  const yS = (x, m = 0) => -Math.sqrt(Math.max(0, (ri + m) ** 2 - x * x));      // y rim bagian dalam di posisi x (selatan)
  const yf = yS(mu) + 0.4;
  const mod = { x0: mu - modIn.w / 2 - modT, x1: mu + modIn.w / 2 + modT, y0: yf - 0.4, y1: yf + modIn.l + modT };
  const swZone = { x0: su - 10, x1: su + 10, y0: -ri - 5, y1: -ri + 22 };
  const cable = { x0: -9, x1: 9, y0: -9, y1: 9 };
  const bossC = [45, 135, 225, 315].map(a => [(ri - bossR + 0.5) * Math.cos(a * Math.PI / 180), (ri - bossR + 0.5) * Math.sin(a * Math.PI / 180)]);

  if (bat.y0 < cable.y1 + 2) err.push('Diameter terlalu kecil: baterai menabrak jalur kabel di tengah.');
  if (mod.y1 + 2 > bat.y0) err.push('Diameter terlalu kecil untuk modul TP4056 dan baterai.');
  if (mod.x0 < cable.x1 + 2) err.push('Diameter terlalu kecil: modul TP4056 menabrak jalur kabel.');
  for (const [cx, cy] of bossC) {
    const dx = Math.max(bat.x0 - cx, 0, cx - bat.x1), dy = Math.max(bat.y0 - cy, 0, cy - bat.y1);
    if (Math.hypot(dx, dy) < bossR + 1) { err.push('Boss sekrup menabrak bay baterai — perbesar diameter.'); break; }
  }
  if (P.sw.h > hc - 2) err.push('Tinggi ruang rangkaian terlalu rendah untuk lubang saklar.');
  if (P.batt.d + 1.5 > hc) err.push(`Tinggi ruang rangkaian ${hc} mm < diameter baterai ${P.batt.d} mm.`);

  const boxes = [], B = (x0, y0, x1, y1) => boxes.push([x0, y0, x1, y1]);
  B(bat.x0, bat.y0, bat.x1, batInner.y0); B(bat.x0, batInner.y1, bat.x1, bat.y1);
  B(bat.x0, batInner.y0, batInner.x0, batInner.y1);
  B(batInner.x1, batInner.y0, bat.x1, bcy - 4); B(batInner.x1, bcy + 4, bat.x1, batInner.y1);
  // bay modul: sisi barat/timur dimulai di dalam tebal rim (melengkung) agar tidak menembus keluar
  const ysW = Math.max(yS(mod.x0, 0.5), yS(mod.x1, 0.5)) , ys = (xm) => yS(xm, 0.5);
  B(mod.x0, ys(mod.x0), mod.x0 + modT, mod.y1); B(mod.x1 - modT, ys(mod.x1), mod.x1, mod.y1); B(mod.x0, mod.y1 - modT, mod.x1, mod.y1);
  const nBay = boxes.length;

  const rails = [];
  const xin0 = mu - modIn.w / 2, xin1 = mu + modIn.w / 2, ry1 = mod.y1 - modT;
  rails.push([xin0 - 0.3, ys(xin0 - 0.3), xin0 + 2, ry1, P.rail], [xin1 - 2, ys(xin1 + 0.3), xin1 + 0.3, ry1, P.rail]);
  const topModul = P.rail + P.pcbT + P.connH;
  if (hc - topModul < 3) warn.push(`Ruang di atas modul hanya ${(hc - topModul).toFixed(1)} mm.`);

  // rusuk penopang: bentang alas ≤ ~38 mm, dipotong mengikuti lingkaran
  const rt = 1.2, infl = (r, m) => ({ x0: r.x0 - m, y0: r.y0 - m, x1: r.x1 + m, y1: r.y1 + m });
  const obst = [bat, mod, swZone, cable, ...bossC.map(([cx, cy]) => ({ x0: cx - bossR - 1, x1: cx + bossR + 1, y0: cy - bossR - 1, y1: cy + bossR + 1 }))].map(o => infl(o, 1.5));
  const potong = (lo, hi, cuts) => {
    let segs = [[lo, hi]];
    for (const [a, b] of cuts) { const out = []; for (const [s0, s1] of segs) { if (b <= s0 || a >= s1) { out.push([s0, s1]); continue; } if (a > s0) out.push([s0, a]); if (b < s1) out.push([b, s1]); } segs = out; }
    return segs.filter(([a, b]) => b - a > 5);
  };
  const nv = Math.max(0, Math.ceil(2 * ri / 38) - 1);
  for (let j = 1; j <= nv; j++) {
    const v = -ri + j * 2 * ri / (nv + 1), ext = Math.sqrt(Math.max(0, (ri + 0.3) ** 2 - v * v));
    const cuts = obst.filter(o => o.y0 < v + rt / 2 && o.y1 > v - rt / 2).map(o => [o.x0, o.x1]);
    for (const [a, b] of potong(-ext, ext, cuts)) B(a, v - rt / 2, b, v + rt / 2);
    const u = v, ext2 = Math.sqrt(Math.max(0, (ri + 0.3) ** 2 - u * u));
    const cuts2 = obst.filter(o => o.x0 < u + rt / 2 && o.x1 > u - rt / 2).map(o => [o.y0, o.y1]);
    for (const [a, b] of potong(-ext2, ext2, cuts2)) B(u - rt / 2, a, u + rt / 2, b);
  }

  // bukaan di dinding rim: sektor sudut (USB-C bertingkat + saklar)
  const zc = P.rail + P.pcbT + P.connH / 2;
  const pocketDepth = Math.max(0, tR - P.pocket.sisa);
  const rm = d.aOut - tR / 2;
  const sektor = (x, w) => { const c = Math.atan2(yS(x), x), h = Math.asin(Math.min(1, w / 2 / rm)); return { t0: c - h, t1: c + h }; };
  const openings = [
    { nama: 'USB-C', x: mu, w: P.usb.w, z0: zc - P.usb.h / 2, z1: zc + P.usb.h / 2,
      kantong: pocketDepth >= 0.4 ? { w: P.pocket.w, z0: Math.max(0.6, zc - P.pocket.h / 2), z1: zc + P.pocket.h / 2 } : null },
    { nama: 'saklar', x: su, w: P.sw.w, z0: hc / 2 - P.sw.h / 2, z1: hc / 2 + P.sw.h / 2, kantong: null }
  ];
  for (const o of openings) { o.sek = sektor(o.x, o.w); if (o.kantong) o.kantong.sek = sektor(o.x, o.kantong.w); if (o.z0 < 0.6 || o.z1 > hc - 1) err.push(`Bukaan ${o.nama} keluar dari tinggi dinding.`); }

  // jalur kabel
  const yp = mod.y1 + 3, bossInner = ri - 2 * bossR - 2;
  const xb = Math.min(bat.x1 + 6, bossInner * 0.8);
  const kw = P.kabelW / 2, kh = P.kabelH;
  const routes = [
    { x0: su - kw, x1: xb + kw, y0: yp - kw, y1: yp + kw, h: kh, nama: 'batang utama' },
    { x0: -kw, x1: kw, y0: yp - kw, y1: cable.y0, h: kh, nama: 'lampu' },
    { x0: su - kw, x1: su + kw, y0: swZone.y1, y1: yp + kw, h: kh, nama: 'saklar' },
    { x0: xb - kw, x1: xb + kw, y0: yp - kw, y1: bcy + kw, h: kh, nama: 'baterai' },
    { x0: bat.x1 - 1, x1: xb + kw, y0: bcy - kw, y1: bcy + kw, h: kh, nama: 'celah baterai' },
    { x0: mu - 4, x1: mu + 4, y0: mod.y1 - modT - 1, y1: mod.y1 + 1, h: 9, nama: 'pad modul' }
  ];
  if (yp + kw >= bat.y0 - 1) err.push('Diameter terlalu kecil untuk jalur kabel antara modul dan baterai.');

  const bentang = hitungBentang(2 * ri, 2 * ri, boxes.map(b => [b[0] + ri, b[1] + ri, b[2] + ri, b[3] + ri]), bossC.map(c => [c[0] + ri, c[1] + ri]), bossR, (x, y) => Math.hypot(x - ri, y - ri) <= ri);
  if (bentang > 50) warn.push(`Bentang alas tak tertopang ± ${bentang.toFixed(0)} mm (> 50 mm).`);
  return { ri, boxes, nBay, rails, routes, bossC, bossR, openings, pocketDepth, zc, topModul, bat, mod, batInner, bentang, err, warn, hc, mu, su };
}

// ---------- geometri poligon-N ----------
export function ngonFull(a, N) {
  const r = a / Math.cos(Math.PI / N), p = [];
  for (let k = 0; k < N; k++) { const th = (k + 0.5) * TAU / N; p.push(r * Math.cos(th), r * Math.sin(th)); }
  return p;
}
function ngonR(a, N, th) {
  const step = TAU / N, phi = Math.round(th / step) * step;
  return a / Math.cos(th - phi);
}
// titik batas poligon-N dari sudut th0 ke th1 (CCW, th1 > th0), termasuk kedua ujung
export function ngonArc(a, N, th0, th1) {
  const out = [], r0 = ngonR(a, N, th0), r1 = ngonR(a, N, th1);
  out.push(r0 * Math.cos(th0), r0 * Math.sin(th0));
  const step = TAU / N, rv = a / Math.cos(Math.PI / N);
  for (let k = Math.floor(th0 / step - 0.5) ; ; k++) {
    const th = (k + 0.5) * step;
    if (th <= th0 + 1e-9) continue;
    if (th >= th1 - 1e-9) break;
    out.push(rv * Math.cos(th), rv * Math.sin(th));
  }
  out.push(r1 * Math.cos(th1), r1 * Math.sin(th1));
  return out;
}
function revPts(p) { const o = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; }

// annulus antara apothem aI dan aO, dikurangi celah sudut (CCW); mengembalikan poligon
function annulusPolys(aO, aI, N, gaps) {
  if (!gaps.length) return [{ outer: ngonFull(aO, N), holes: [ngonFull(aI, N)] }];
  const g = gaps.slice().sort((p, q) => p.t0 - q.t0), polys = [];
  for (let i = 0; i < g.length; i++) {
    const t0 = g[i].t1, nxt = g[(i + 1) % g.length];
    let t1 = nxt.t0; if (t1 <= t0) t1 += TAU;
    if (t1 - t0 < 1e-4) continue;
    polys.push({ outer: [...ngonArc(aO, N, t0, t1), ...revPts(ngonArc(aI, N, t0, t1))], holes: [] });
  }
  return polys;
}

// ---------- tugas komputasi dinding ----------
export function rencanaDindingBulat(P, d, ppc, src) {
  const cfg = { w: src.w, h: src.h, Z: d.Zopt / 10, X: 0, Y: 0, panelH: d.Hform / 10, ppc, scale: (2 * d.R / 10) / src.w, cx0: (src.w - 1) / 2, cy0: (src.h - 1) / 2,
    radius: d.aIn / 10, circ: TAU * d.aIn / 10, totalPx: Math.round(TAU * d.aIn / 10 * ppc) };
  const tasks = [], meta = [], Ns = d.slabs, t = P.tPanel;
  const pxH = Math.round((d.Hform + P.ov) / 10 * ppc), ovPx = Math.ceil(P.ov / 10 * ppc) + 1;
  // lebar piksel dibulatkan ke atas + tumpang-tindih 0,2 mm per sisi agar tidak ada retakan di sambungan antar-sisi
  const pxW = Math.max(1, Math.ceil((d.wF + 0.4) / 10 * ppc)), wCm = pxW / ppc;
  for (let k = 0; k < d.N; k++) for (let i = 0; i < Ns; i++) {
    tasks.push({ kind: 'facet', name: 'f' + k, slab: i, facet: k, phi: TAU * k / d.N, wNom: wCm, dPlane: (d.aIn + (i + 0.5) * t / Ns) / 10, insetPx: 0, pxW, pxH,
      panelH: d.Hform / 10, ovPx, bridge: true, anchorCols: true, minAreaMm2: 1.0, bridgeMm: 1.2, epsMm: P.epsMm });
    meta.push({ facet: k, slab: i, phi: TAU * k / d.N, w0: d.aIn + i * t / Ns, w1: d.aIn + (i + 1) * t / Ns });
  }
  return { cfg, tasks, meta };
}

// analisis global (peta terbuka seluruh keliling, resolusi kasar) untuk pulau melingkar & bentang atap
// jembatan global: polilini (θ, z cm) → titik rapat (≤ 0,4 mm) lalu dibagikan ke facet yang dilewati
export function titikJembatan(polilines, rMm, zStepMm = 0.4) {
  const pts = [];
  for (const pl of polilines) {
    for (let i = 0; i + 1 < pl.length; i++) {
      let dth = pl[i + 1][0] - pl[i][0]; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
      const len = Math.hypot(dth * rMm, (pl[i + 1][1] - pl[i][1]) * 10), n = Math.max(1, Math.ceil(len / zStepMm));
      for (let k = 0; k <= n; k++) pts.push([pl[i][0] + dth * k / n, pl[i][1] + (pl[i + 1][1] - pl[i][1]) * k / n]);
    }
  }
  return pts;
}
export function bagiJembatan(tasks, pts, N) {
  const win = Math.PI / N * 1.8;
  for (const t of tasks) {
    const sel = pts.filter(([th]) => { let dl = th - t.phi; dl = Math.atan2(Math.sin(dl), Math.cos(dl)); return Math.abs(dl) <= win; });
    if (sel.length) t.bridgePts = sel;
  }
}

export function rencanaAnalisisGlobal(P, d, src) {
  const ppc = 20, rMid = (d.aIn + P.tPanel / 2) / 10, circ = TAU * rMid, totalPx = Math.round(circ * ppc);
  const cfg = { w: src.w, h: src.h, Z: d.Zopt / 10, radius: rMid, panelH: d.Hform / 10, ppc, scale: (2 * d.R / 10) / src.w, cx0: (src.w - 1) / 2, cy0: (src.h - 1) / 2, circ, totalPx };
  const pxH = Math.max(1, Math.round(d.Hform / 10 * ppc));
  return { cfg, tasks: [{ kind: 'seg', index: 1, segStart: 0, segLen: totalPx, tabPx: 0, lanjutkan: true, pxW: totalPx, pxH, analyzeGlobal: true, buatJembatan: true, atapMaks: P.atapMaks }], rMm: rMid * 10 };
}

// ---------- badan ----------
export function bangunBadanBulat(P, d, lay, items, meta, ppc, cut = 0) {
  const m = new Mesh(), hc = P.hRuang, tb = P.tPlate, zp = d.zPlateTop, tR = P.tRim, N = d.N, h2 = hc + 0.4;
  m.begin('alas'); m.addPolys([{ outer: ngonFull(d.aOut, N), holes: [circlePts(0, 0, P.poleID / 2, 48)] }], hc, hc + tb);

  // rim: lapis radial (kantong luar + tembus) × lapis z menurut batas bukaan
  const dep = lay.pocketDepth >= 0.4 ? lay.pocketDepth : 0;
  const layers = dep > 0 ? [{ aO: d.aOut, aI: d.aOut - dep, nama: 'luar', pocket: true }, { aO: d.aOut - dep, aI: d.aOut - tR, nama: 'dalam', pocket: false }] : [{ aO: d.aOut, aI: d.aOut - tR, nama: 'rim', pocket: false }];
  for (const L of layers) {
    const gaps = lay.openings.map(o => {
      const e = (L.pocket && o.kantong) ? o.kantong : o;
      return { t0: e.sek.t0, t1: e.sek.t1, z0: e.z0, z1: e.z1 };
    });
    const zs = new Set([0, h2]);
    for (const g of gaps) { zs.add(g.z0); zs.add(g.z1); }
    const zl = [...zs].sort((a, b) => a - b);
    for (let i = 0; i + 1 < zl.length; i++) {
      const za = zl[i], zb = zl[i + 1];
      const aktif = gaps.filter(g => g.z0 <= za + 1e-9 && g.z1 >= zb - 1e-9);
      m.begin(`rim-${L.nama}-${i}`); m.addPolys(annulusPolys(L.aO, L.aI, N, aktif), za, zb);
    }
  }

  lay.bossC.forEach(([cx, cy], i) => {
    m.begin(`boss-${i}`); m.addTube(cx, cy, lay.bossR, P.pilot / 2, 0, hc - 3, undefined, 32);
    m.begin(`bosskap-${i}`); m.addTube(cx, cy, lay.bossR, 0, hc - 3, h2, undefined, 32);
  });

  let nTakik = 0;
  lay.boxes.forEach((b, i) => {
    m.begin(i < lay.nBay ? `bay-${i}` : `rusuk-${i}`);
    const tk = hitungTakik(b, lay.routes);
    if (!tk.notches.length) { m.addBox(b[0], b[1], 0, b[2], b[3], h2); return; }
    nTakik += tk.notches.length;
    const pts = [tk.s0, 0];
    for (const [a, c, h] of tk.notches) pts.push(a, 0, a, h, c, h, c, 0);
    pts.push(tk.s1, 0, tk.s1, h2, tk.s0, h2);
    const bs = tk.axis === 'x' ? { o: [0, 0, 0], eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0] } : { o: [0, 0, 0], eu: [0, 1, 0], ev: [0, 0, 1], ew: [1, 0, 0] };
    m.addPolys([{ outer: pts, holes: [] }], tk.axis === 'x' ? b[1] : b[0], tk.axis === 'x' ? b[3] : b[2], bs);
  });
  lay.rails.forEach((r, i) => { m.begin(`rel-${i}`); m.addBox(r[0], r[1], 0, r[2], r[3], r[4]); });

  const poleTop = zp + d.Zopt - P.ledSeat;
  m.begin('tiang'); m.addTube(0, 0, P.poleOD / 2, P.poleID / 2, zp - 1, poleTop, undefined, 48);

  const zTopWall = zp + d.Hform - cut * 10 / ppc;
  items.forEach((it, k) => {
    const mt = meta[k], Ns = d.slabs, c = Math.cos(mt.phi), s = Math.sin(mt.phi);
    const loops = [];
    for (const l of it.loops) {
      const p = new Array(l.length);
      for (let i = 0; i < l.length; i += 2) { p[i] = l[i] * 10 / ppc - it.pxW * 5 / ppc; p[i + 1] = zTopWall - l[i + 1] * 10 / ppc; }
      const cl = bersihkanLoop(p, 0.01);
      if (cl.length >= 6) loops.push(cl);
    }
    m.begin(`dinding-${mt.facet}-${mt.slab}`);
    m.addPolys(agrupaLoops(loops), mt.w0 - (mt.slab > 0 ? 0.03 : 0), mt.w1 + (mt.slab < Ns - 1 ? 0.03 : 0), { o: [0, 0, 0], eu: [-s, c, 0], ev: [0, 0, 1], ew: [c, s, 0] });
  });
  m.end();
  return { mesh: m, poleTop, zTopWall, nTakik };
}

export function bangunTutupBulat(P, d, lay) {
  const m = new Mesh(), outer = ngonFull(d.aOut, d.N), pos = lay.bossC;
  const cbDepth = Math.min(P.cbDepth, P.tLid - 0.8);
  if (cbDepth >= 0.6 && P.cbD > P.clear + 0.4) {
    m.begin('tutup-counterbore'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.cbD / 2, 32)) }], 0, cbDepth);
    m.begin('tutup-badan'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.clear / 2, 32)) }], cbDepth, P.tLid);
  } else { m.begin('tutup'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.clear / 2, 32)) }], 0, P.tLid); }
  m.end();
  return m;
}

// ---------- laporan teks ----------
export function buatLaporanBulat({ P, d, lay, aB, aL, tinggiDinding, poleTop, pulau, global, nTakik, warn, ppc, cut }) {
  const rho = 1.24, f = (x, n = 1) => Number(x).toFixed(n);
  const vB = aB.volume / 1000, vL = aL.volume / 1000;
  const L = [];
  L.push('SHADOW ART — LAPORAN CETAK 3D (silinder)');
  L.push(`Dibuat: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`);
  L.push('');
  L.push('[Dimensi]');
  L.push(`Diameter luar: ${f(2 * d.Rout, 1)} mm (poligon ${d.N} sisi, sagitta ≤ 0,08 mm) | Z total dari dasar tutup: ${f(P.Z, 1)} mm | Z optik: ${f(d.Zopt, 1)} mm`);
  L.push(`Tutup ${P.tLid} + ruang ${P.hRuang} + alas ${P.tPlate} = ${f(d.chassisH, 1)} mm | tebal panel ${P.tPanel} mm (${d.slabs} lapis) | rim ${P.tRim} mm`);
  L.push(`Tinggi dinding ${f(tinggiDinding, 1)} mm (batas rumus ${f(d.Hform, 1)} mm${cut > 0 ? ', dipangkas' : ''}) | ujung tiang ${f(poleTop - d.zPlateTop, 1)} mm di atas alas, LED ${P.ledSeat} mm di atasnya`);
  L.push('');
  L.push('[Berkas]');
  L.push(`Badan: ${aB.tris} segitiga, ${aB.shells.length} cangkang, ${f(aB.bbox.x1 - aB.bbox.x0, 1)} × ${f(aB.bbox.y1 - aB.bbox.y0, 1)} × ${f(aB.bbox.z1 - aB.bbox.z0, 1)} mm, volume ${f(vB, 1)} cm3, watertight: ${aB.watertight ? 'ya' : 'TIDAK'}`);
  L.push(`Tutup: ${aL.tris} segitiga, tebal ${f(aL.bbox.z1 - aL.bbox.z0, 1)} mm, volume ${f(vL, 1)} cm3, watertight: ${aL.watertight ? 'ya' : 'TIDAK'}`);
  L.push(`Massa jika padat penuh (PLA ${rho} g/cm3): badan ${f(vB * rho, 0)} g + tutup ${f(vL * rho, 0)} g = ${f((vB + vL) * rho, 0)} g. Dinding tipis hampir seluruhnya perimeter, jadi massa cetak kira-kira 80–100% (perkiraan kasar).`);
  L.push('Volume dijumlahkan dari cangkang yang bersentuhan/bertumpuk, sehingga sedikit melebihi volume gabungan sebenarnya.');
  L.push('');
  L.push('[Komponen]');
  L.push(`Baterai 18650 ${P.batt.l} × Ø${P.batt.d} mm: bay dalam ${f(lay.batInner.x1 - lay.batInner.x0, 1)} × ${f(lay.batInner.y1 - lay.batInner.y0, 1)} mm (longgar), celah kabel 8 mm.`);
  L.push(`Modul ${P.module.l} × ${P.module.w} mm di atas rel ${P.rail} mm; ruang di atas modul ${f(P.hRuang - lay.topModul, 1)} mm.`);
  const u = lay.openings[0];
  L.push(`USB-C: lubang ${P.usb.w} × ${f(u.z1 - u.z0, 1)} mm, z ${f(u.z0, 1)}–${f(u.z1, 1)} mm${u.kantong ? `; kantong colokan ${u.kantong.w} × ${f(u.kantong.z1 - u.kantong.z0, 1)} mm sedalam ${f(lay.pocketDepth, 1)} mm` : ''}; saklar ${P.sw.w} × ${P.sw.h} mm.`);
  L.push(`Sekrup: pilot Ø${P.pilot} mm (buta), lubang Ø${P.clear} mm di tutup, counterbore Ø${P.cbD} × ${f(Math.min(P.cbDepth, P.tLid - 0.8), 1)} mm.`);
  L.push(`Jalur kabel: ${lay.routes.length} rute (lebar ${P.kabelW} mm, takik ${P.kabelH} mm, ${nTakik} takik).`);
  L.push('');
  L.push('[Analisis]');
  L.push(`Pulau pejal (per sisi, kolom tepi dianggap tersambung): ${pulau.f} ditemukan, ${pulau.j} dijembatani, ${pulau.b} dibuang, ${pulau.g} gagal.`);
  L.push(`Analisis keliling penuh (resolusi kasar): ${global.f} komponen pejal tak tersambung ke dasar, ${global.j} dijembatani otomatis dengan penopang 1,2 mm (termasuk pita melingkar), ${global.b} dibuang, ${global.g} gagal; bentang atap lubang terpanjang ${f(global.atapSebelum, 1)} mm${P.atapMaks > 0 ? ` → ${f(global.atap, 1)} mm setelah ${global.nStrut} penopang atap (maks ${P.atapMaks} mm)` : ' (penopang atap mati)'}.`);
  L.push(`Bentang alas di atas ruang rangkaian: ${f(lay.bentang, 0)} mm | resolusi dinding: ${ppc} px/cm.`);
  L.push('Orientasi cetak badan: sisi bawah rim di bed. Tutup: sisi counterbore di bed.');
  if (warn.length) { L.push(''); L.push('[Peringatan]'); warn.forEach(w => L.push('- ' + w)); }
  return L.join('\n') + '\n';
}
