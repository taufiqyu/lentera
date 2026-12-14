/* Pembangun STL untuk kotak persegi (satuan mm).
   Kerangka koordinat badan: z = 0 di tepi bawah rim (tempat tutup menempel), pusat kotak di (0,0).
   Ruang rangkaian dibangun dalam bingkai "kanonik" (dinding servis = selatan), lalu diputar ke sisi pilihan. */
import { Mesh, basisRotZ, circlePts, rectPts, agrupaLoops, bersihkanLoop } from './mesh.js';

export const STL_DEFAULT = {
  Z: 100,            // tinggi lampu dari dasar tutup
  tPanel: 2.0, tPlate: 2.4, tLid: 2.4, hRuang: 21, tRim: 2.0,
  poleOD: 8, poleID: 4, ledSeat: 5.5,
  pilot: 2.5, clear: 3.4, bossD: 8,
  sisi: 'Bawah',
  batt: { d: 18.6, l: 65 }, module: { w: 17, l: 28 }, sw: { w: 13, h: 8 }, usb: { w: 9.6, h: 4.6 },
  ov: 0.4,           // tumpang-tindih dinding dengan alas (peleburan cangkang)
  slabs: 0,          // 0 = otomatis (≈ 0,4 mm per lapis)
  epsMm: 0.08, pad: 5,
  bed: { x: 220, y: 220, z: 250 }
};

const ROT = { Bawah: 0, Kanan: 90, Atas: 180, Kiri: 270 };
export const SISI_DINDING = ['Atas', 'Bawah', 'Kanan', 'Kiri'];

export function turunkan(P, Xcm, Ycm) {
  const X = Xcm * 10, Y = Ycm * 10;
  const err = [], warn = [];
  const t = P.tPanel;
  const chassisH = P.tLid + P.hRuang + P.tPlate;
  const Zopt = P.Z - chassisH;
  if (!(Zopt >= 20)) err.push(`Z total ${P.Z} mm terlalu kecil: tutup+ruang+alas = ${chassisH.toFixed(1)} mm, sisa tinggi lampu ${Zopt.toFixed(1)} mm (minimal 20 mm).`);
  const R = 4 * Zopt;
  const dIn = { Atas: Y / 2 - t, Bawah: Y / 2 - t, Kanan: X / 2 - t, Kiri: X / 2 - t };
  if (!(Math.min(...Object.values(dIn)) > 5)) err.push('Dimensi kotak terlalu kecil dibanding tebal panel.');
  if (Math.max(...Object.values(dIn)) >= R) err.push(`Radius bayangan (4×${Zopt.toFixed(1)} = ${R.toFixed(0)} mm) tidak menjangkau dinding. Naikkan Z total atau kecilkan kotak.`);
  const lenWall = { Atas: X, Bawah: X, Kanan: Y - 2 * t + 2 * P.ov, Kiri: Y - 2 * t + 2 * P.ov };
  let Hform = 0;
  for (const s of SISI_DINDING) Hform = Math.max(Hform, Zopt * (1 - dIn[s] / R));
  Hform = Math.ceil(Hform * 10) / 10;
  const dMin = Math.min(...Object.values(dIn)), rp = P.poleOD / 2;
  const seatMin = rp * Zopt / dMin;
  const zb = Math.max(0, Zopt - P.ledSeat * dMin / rp);
  if (P.ledSeat < seatMin) warn.push(`Tiang Ø${P.poleOD} mm menghalangi sinar ke dasar dinding (bagian bawah ± ${zb.toFixed(0)} mm gelap). Naikkan LED sampai ≥ ${seatMin.toFixed(1)} mm di atas ujung tiang atau kecilkan diameter tiang.`);
  if (P.ledSeat >= Zopt) err.push('Dudukan LED lebih tinggi dari tinggi lampu.');
  const vertikal = P.sisi === 'Kanan' || P.sisi === 'Kiri';
  const Wc = vertikal ? Y : X, Dc = vertikal ? X : Y;
  const n = P.slabs > 0 ? P.slabs : Math.max(2, Math.round(t / 0.4));
  return { X, Y, chassisH, Zopt, R, dIn, lenWall, Hform, zPlateTop: P.hRuang + P.tPlate, rot: ROT[P.sisi] ?? 0, Wc, Dc, slabs: n, seatMin, zb, err, warn };
}

// ---------- tata letak ruang rangkaian (bingkai kanonik) ----------
const inflate = (r, m) => ({ x0: r.x0 - m, y0: r.y0 - m, x1: r.x1 + m, y1: r.y1 + m });

export function susunRuang(P, d) {
  const { Wc, Dc } = d, hc = P.hRuang;
  const tR = P.tRim, Wi = Wc - 2 * tR, Di = Dc - 2 * tR;
  const err = [], warn = [];
  const wallT = 1.6, modT = 1.2, bossR = P.bossD / 2;
  const batIn = { L: P.batt.l + 1.5, W: P.batt.d + 1.0 };
  const batOut = { L: batIn.L + 2 * wallT, W: batIn.W + 2 * wallT };
  const bcy = Di / 2 - 3 - batOut.W / 2;
  const bat = { x0: -batOut.L / 2, x1: batOut.L / 2, y0: bcy - batOut.W / 2, y1: bcy + batOut.W / 2 };
  const batInner = { x0: -batIn.L / 2, x1: batIn.L / 2, y0: bcy - batIn.W / 2, y1: bcy + batIn.W / 2 };
  const modIn = { w: P.module.w + 0.6, l: P.module.l + 0.6 };
  const mu = Wi / 4;
  const mod = { x0: mu - modIn.w / 2 - modT, x1: mu + modIn.w / 2 + modT, y0: -Di / 2, y1: -Di / 2 + 0.4 + modIn.l + modT };
  const su = -Wi / 4;
  const swZone = { x0: su - 10, x1: su + 10, y0: -Di / 2, y1: -Di / 2 + 20 };
  const cable = { x0: -9, x1: 9, y0: -9, y1: 9 };
  const bossC = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([sx, sy]) => [sx * (Wi / 2 - bossR + 0.5), sy * (Di / 2 - bossR + 0.5)]);

  const need = batOut.L + 2 * (P.bossD + 1) + 2;
  if (Wi < need) err.push(`Lebar dalam ruang rangkaian ${Wi.toFixed(0)} mm < ${need.toFixed(0)} mm yang dibutuhkan baterai 18650 + boss sekrup. Pilih sisi servis lain atau perbesar kotak.`);
  if (bat.y0 < cable.y1 + 2) err.push('Kedalaman ruang rangkaian terlalu pendek: baterai menabrak jalur kabel di tengah.');
  if (mod.y1 + 2 > bat.y0) err.push('Kedalaman ruang rangkaian terlalu pendek untuk modul TP4056 dan baterai.');
  if (mod.x0 < cable.x1 + 2) err.push('Lebar ruang terlalu sempit: modul TP4056 menabrak jalur kabel.');
  if (swZone.x1 > cable.x0 - 1 && swZone.y1 > cable.y0 - 1) err.push('Saklar terlalu dekat jalur kabel di tengah.');
  if (P.sw.h > hc - 2) err.push('Tinggi ruang rangkaian terlalu rendah untuk lubang saklar.');
  if (P.batt.d + 1.5 > hc) err.push(`Tinggi ruang rangkaian ${hc} mm < diameter baterai ${P.batt.d} mm.`);

  const boxes = [];     // dinding penopang alas: [x0,y0,x1,y1]
  const B = (x0, y0, x1, y1) => boxes.push([x0, y0, x1, y1]);
  // bay baterai
  B(bat.x0, bat.y0, bat.x1, batInner.y0);
  B(bat.x0, batInner.y1, bat.x1, bat.y1);
  B(bat.x0, batInner.y0, batInner.x0, batInner.y1);
  B(batInner.x1, batInner.y0, bat.x1, bcy - 4);          // dinding timur punya celah kabel 8 mm
  B(batInner.x1, bcy + 4, bat.x1, batInner.y1);
  // bay modul (sisi selatan terbuka ke dinding rim agar konektor USB terjangkau)
  B(mod.x0, mod.y0 - 0.3, mod.x0 + modT, mod.y1);
  B(mod.x1 - modT, mod.y0 - 0.3, mod.x1, mod.y1);
  B(mod.x0, mod.y1 - modT, mod.x1, mod.y1);
  const nBay = boxes.length;

  // rusuk penopang: bentang alas ≤ ~38 mm
  const rt = 1.2, obst = [bat, mod, swZone, cable, ...bossC.map(([cx, cy]) => ({ x0: cx - bossR - 1, x1: cx + bossR + 1, y0: cy - bossR - 1, y1: cy + bossR + 1 }))].map(o => inflate(o, 1.5));
  const potong = (lo, hi, cuts) => {
    let segs = [[lo, hi]];
    for (const [a, b] of cuts) {
      const out = [];
      for (const [s0, s1] of segs) {
        if (b <= s0 || a >= s1) { out.push([s0, s1]); continue; }
        if (a > s0) out.push([s0, a]);
        if (b < s1) out.push([b, s1]);
      }
      segs = out;
    }
    return segs.filter(([a, b]) => b - a > 5);
  };
  const nv = Math.max(0, Math.ceil(Di / 38) - 1), nu = Math.max(0, Math.ceil(Wi / 38) - 1);
  for (let j = 1; j <= nv; j++) {
    const v = -Di / 2 + j * Di / (nv + 1);
    const cuts = obst.filter(o => o.y0 < v + rt / 2 && o.y1 > v - rt / 2).map(o => [o.x0, o.x1]);
    for (const [a, b] of potong(-Wi / 2 - 0.3, Wi / 2 + 0.3, cuts)) B(a, v - rt / 2, b, v + rt / 2);
  }
  for (let j = 1; j <= nu; j++) {
    const u = -Wi / 2 + j * Wi / (nu + 1);
    const cuts = obst.filter(o => o.x0 < u + rt / 2 && o.x1 > u - rt / 2).map(o => [o.y0, o.y1]);
    for (const [a, b] of potong(-Di / 2 - 0.3, Di / 2 + 0.3, cuts)) B(u - rt / 2, a, u + rt / 2, b);
  }

  // bukaan di dinding rim servis (selatan)
  const gaps = [
    { a: mu - P.usb.w / 2, b: mu + P.usb.w / 2, z0: 0.4, z1: 0.4 + P.usb.h, nama: 'USB-C' },
    { a: su - P.sw.w / 2, b: su + P.sw.w / 2, z0: hc / 2 - P.sw.h / 2, z1: hc / 2 + P.sw.h / 2, nama: 'saklar' }
  ].sort((p, q) => p.a - q.a);
  for (const g of gaps) if (g.a < -Wi / 2 + 1 || g.b > Wi / 2 - 1) err.push(`Bukaan ${g.nama} keluar dari dinding servis.`);

  // analisis bentang alas (jarak terjauh ke penopang terdekat, kisi 1 mm)
  const bentang = hitungBentang(Wi, Di, boxes, bossC, bossR);
  if (bentang > 50) warn.push(`Bentang alas tak tertopang ± ${bentang.toFixed(0)} mm (> 50 mm): risiko melorot saat dicetak.`);
  return { Wi, Di, boxes, nBay, bossC, bossR, gaps, bat, mod, batInner, bentang, err, warn, hc };
}

function hitungBentang(Wi, Di, boxes, bossC, bossR) {
  const nx = Math.ceil(Wi), ny = Math.ceil(Di);
  const occ = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = -Wi / 2 + i + 0.5, y = -Di / 2 + j + 0.5;
    let o = 0;
    for (const b of boxes) if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) { o = 1; break; }
    if (!o) for (const c of bossC) if (Math.hypot(x - c[0], y - c[1]) <= bossR) { o = 1; break; }
    occ[j * nx + i] = o;
  }
  const INF = 1e9, d = new Float32Array(nx * ny);
  for (let k = 0; k < d.length; k++) d[k] = occ[k] ? 0 : INF;
  const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny) ? 0 : d[j * nx + i];   // tepi = rim (penopang)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; if (!d[k]) continue;
    d[k] = Math.min(d[k], at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + 1.414, at(i + 1, j - 1) + 1.414);
  }
  let mx = 0;
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i; if (!d[k]) continue;
    d[k] = Math.min(d[k], at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + 1.414, at(i - 1, j + 1) + 1.414);
    if (d[k] > mx) mx = d[k];
  }
  return 2 * mx;
}

// ---------- cincin rim dengan celah di dinding selatan ----------
function cincinPolys(Wc, Dc, tR, gaps) {
  const x0 = -Wc / 2, x1 = Wc / 2, y0 = -Dc / 2, y1 = Dc / 2, xi0 = x0 + tR, xi1 = x1 - tR, yi0 = y0 + tR, yi1 = y1 - tR;
  if (!gaps.length) return [{ outer: rectPts(x0, y0, x1, y1), holes: [rectPts(xi0, yi0, xi1, yi1)] }];
  const g = gaps.slice().sort((p, q) => p.a - q.a);
  const a1 = g[0].a, bN = g[g.length - 1].b;
  const polys = [{ outer: [bN, y0, x1, y0, x1, y1, x0, y1, x0, y0, a1, y0, a1, yi0, xi0, yi0, xi0, yi1, xi1, yi1, xi1, yi0, bN, yi0], holes: [] }];
  for (let i = 0; i + 1 < g.length; i++) polys.push({ outer: rectPts(g[i].b, y0, g[i + 1].a, yi0), holes: [] });
  return polys;
}

const rotPt = (rot, x, y) => { const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };

// ---------- tugas komputasi dinding (dipakai pool worker) ----------
export function rencanaDinding(P, d, ppc, src) {
  const R = d.R;
  const cfg = { w: src.w, h: src.h, Z: d.Zopt / 10, X: d.X / 10, Y: d.Y / 10, panelH: d.Hform / 10, ppc, scale: (2 * R / 10) / src.w, cx0: (src.w - 1) / 2, cy0: (src.h - 1) / 2 };
  const tasks = [], meta = [];
  const N = d.slabs, t = P.tPanel;
  const pxH = Math.round((d.Hform + P.ov) / 10 * ppc), ovPx = Math.ceil(P.ov / 10 * ppc) + 1;
  const mid = Math.floor(N / 2);
  for (const side of SISI_DINDING) {
    for (let i = 0; i < N; i++) {
      const dPlane = d.dIn[side] + (i + 0.5) * t / N;
      tasks.push({
        kind: 'wall', side, name: side, slab: i, wNom: d.lenWall[side] / 10, dPlane: dPlane / 10, insetPx: 0,
        pxW: Math.max(1, Math.round(d.lenWall[side] / 10 * ppc)), pxH, panelH: d.Hform / 10, ovPx,
        bridge: true, analyze: i === mid, minAreaMm2: 1.0, bridgeMm: 1.2, epsMm: P.epsMm
      });
      meta.push({ side, slab: i, w0: d.dIn[side] + i * t / N, w1: d.dIn[side] + (i + 1) * t / N });
    }
  }
  return { cfg, tasks, meta };
}

const BASIS_WALL = {
  Atas: { eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0] },
  Bawah: { eu: [-1, 0, 0], ev: [0, 0, 1], ew: [0, -1, 0] },
  Kanan: { eu: [0, -1, 0], ev: [0, 0, 1], ew: [1, 0, 0] },
  Kiri: { eu: [0, 1, 0], ev: [0, 0, 1], ew: [-1, 0, 0] }
};

// ---------- badan ----------
export function bangunBadan(P, d, lay, items, meta, ppc, cut = 0) {
  const m = new Mesh();
  const B = basisRotZ(d.rot);
  const hc = P.hRuang, tb = P.tPlate, zp = d.zPlateTop;
  const { Wc, Dc } = d;

  // alas
  m.begin('alas');
  m.addPolys([{ outer: rectPts(-Wc / 2, -Dc / 2, Wc / 2, Dc / 2), holes: [circlePts(0, 0, P.poleID / 2, 48)] }], hc, hc + tb, B);

  // rim: lapis z mengikuti batas bukaan
  const zs = new Set([0, hc + 0.4]);
  for (const g of lay.gaps) { zs.add(g.z0); zs.add(g.z1); }
  const zl = [...zs].sort((a, b) => a - b);
  for (let i = 0; i + 1 < zl.length; i++) {
    const za = zl[i], zb = zl[i + 1];
    const aktif = lay.gaps.filter(g => g.z0 <= za + 1e-9 && g.z1 >= zb - 1e-9);
    m.begin(`rim-${i}`);
    m.addPolys(cincinPolys(Wc, Dc, P.tRim, aktif), za, zb, B);
  }

  // boss sekrup: tabung berlubang pilot (buta) + tutup pejal yang melebur ke alas
  lay.bossC.forEach(([cx, cy], i) => {
    m.begin(`boss-${i}`); m.addTube(cx, cy, lay.bossR, P.pilot / 2, 0, hc - 3, B, 32);
    m.begin(`bosskap-${i}`); m.addTube(cx, cy, lay.bossR, 0, hc - 3, hc + 0.4, B, 32);
  });

  // dinding penopang & rusuk
  lay.boxes.forEach((b, i) => { m.begin(i < lay.nBay ? `bay-${i}` : `rusuk-${i}`); m.addBox(b[0], b[1], 0, b[2], b[3], hc + 0.4, B); });

  // tiang lampu berlubang kabel
  const poleTop = zp + d.Zopt - P.ledSeat;
  m.begin('tiang'); m.addTube(0, 0, P.poleOD / 2, P.poleID / 2, zp - 1, poleTop, B, 48);

  // dinding berlapis
  const zTopWall = zp + d.Hform - cut * 10 / ppc;
  items.forEach((it, k) => {
    const mt = meta[k], N = d.slabs;
    const Lmm = d.lenWall[mt.side];
    const loops = [];
    for (const l of it.loops) {
      const p = new Array(l.length);
      for (let i = 0; i < l.length; i += 2) { p[i] = l[i] * 10 / ppc - Lmm / 2; p[i + 1] = zTopWall - l[i + 1] * 10 / ppc; }
      const c = bersihkanLoop(p, 0.01);
      if (c.length >= 6) loops.push(c);
    }
    const polys = agrupaLoops(loops);
    const bs = BASIS_WALL[mt.side];
    m.begin(`dinding-${mt.side}-${mt.slab}`);
    m.addPolys(polys, mt.w0 - (mt.slab > 0 ? 0.03 : 0), mt.w1 + (mt.slab < N - 1 ? 0.03 : 0), { o: [0, 0, 0], ...bs });
  });
  m.end();
  return { mesh: m, poleTop, zTopWall };
}

// ---------- tutup ----------
export function bangunTutup(P, d, lay) {
  const m = new Mesh();
  const holes = lay.bossC.map(([cx, cy]) => { const [x, y] = rotPt(d.rot, cx, cy); return circlePts(x, y, P.clear / 2, 32); });
  m.begin('tutup');
  m.addPolys([{ outer: rectPts(-d.X / 2, -d.Y / 2, d.X / 2, d.Y / 2), holes }], 0, P.tLid);
  m.end();
  return m;
}
