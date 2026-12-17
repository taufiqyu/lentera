/* Pembangun STL untuk kotak persegi (satuan mm).
   Kerangka koordinat badan: z = 0 di tepi bawah rim (tempat tutup menempel), pusat kotak di (0,0).
   Ruang rangkaian dibangun dalam bingkai "kanonik" (dinding servis = selatan), lalu diputar ke sisi pilihan. */
import { Mesh, basisRotZ, circlePts, rectPts, agrupaLoops, bersihkanLoop } from './mesh.js';

export const STL_DEFAULT = {
  Z: 100,            // tinggi lampu dari dasar tutup
  tPanel: 2.0, tPlate: 2.4, tLid: 3.0, hRuang: 21, tRim: 2.0,
  poleOD: 8, poleID: 4, ledSeat: 5.5,
  pilot: 2.5, clear: 3.4, bossD: 8, cbD: 6.6, cbDepth: 1.8,   // counterbore kepala sekrup di sisi luar tutup
  kabelW: 6, kabelH: 6,                                       // lebar & tinggi takik jalur kabel di rusuk
  sisi: 'Bawah',
  batt: { d: 18.6, l: 70 }, module: { w: 17, l: 28 }, sw: { w: 13, h: 8 }, usb: { w: 10, h: 4.6 },
  battSlackL: 3, battSlackW: 2, modClear: 0.8,   // kelonggaran bay (mm)
  pcbT: 1.2, connH: 3.3, rail: 2.0,               // PCB modul bertumpu pada rel setinggi 'rail'
  pocket: { w: 14, h: 8.4, sisa: 0.8 },           // kantong luar untuk badan colokan USB-C; 'sisa' = tebal dinding yang disisakan
  ov: 0.4,           // tumpang-tindih dinding dengan alas (peleburan cangkang)
  slabs: 0,          // 0 = otomatis (≈ 0,4 mm per lapis)
  epsMm: 0.08, pad: 5, atapMaks: 30,            // penopang atap otomatis bila bentang lubang > atapMaks (0 = mati)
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
  const batIn = { L: P.batt.l + P.battSlackL, W: P.batt.d + P.battSlackW };
  const batOut = { L: batIn.L + 2 * wallT, W: batIn.W + 2 * wallT };
  const bcy = Di / 2 - 3 - batOut.W / 2;
  const bat = { x0: -batOut.L / 2, x1: batOut.L / 2, y0: bcy - batOut.W / 2, y1: bcy + batOut.W / 2 };
  const batInner = { x0: -batIn.L / 2, x1: batIn.L / 2, y0: bcy - batIn.W / 2, y1: bcy + batIn.W / 2 };
  const modIn = { w: P.module.w + P.modClear, l: P.module.l + P.modClear };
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

  // rel penopang PCB modul (modul tidak menempel/tertekan tutup; ada ruang 'rail' di bawah PCB)
  const rails = [];
  const xin0 = mu - modIn.w / 2, xin1 = mu + modIn.w / 2, ry0 = -Di / 2, ry1 = mod.y1 - modT;
  rails.push([xin0 - 0.3, ry0, xin0 + 2, ry1, P.rail], [xin1 - 2, ry0, xin1 + 0.3, ry1, P.rail]);
  const topModul = P.rail + P.pcbT + P.connH;
  if (hc - topModul < 3) warn.push(`Ruang di atas modul hanya ${(hc - topModul).toFixed(1)} mm — naikkan tinggi ruang rangkaian.`);

  // bukaan di dinding rim servis (selatan). Pusat konektor USB-C = di atas rel + PCB + setengah tinggi konektor.
  const zc = P.rail + P.pcbT + P.connH / 2;
  const pocketDepth = Math.max(0, tR - P.pocket.sisa);
  const openings = [
    { nama: 'USB-C', x0: mu - P.usb.w / 2, x1: mu + P.usb.w / 2, z0: zc - P.usb.h / 2, z1: zc + P.usb.h / 2,
      kantong: pocketDepth >= 0.4 ? { x0: mu - P.pocket.w / 2, x1: mu + P.pocket.w / 2, z0: Math.max(0.6, zc - P.pocket.h / 2), z1: zc + P.pocket.h / 2 } : null },
    { nama: 'saklar', x0: su - P.sw.w / 2, x1: su + P.sw.w / 2, z0: hc / 2 - P.sw.h / 2, z1: hc / 2 + P.sw.h / 2, kantong: null }
  ];
  for (const g of openings) {
    const e = g.kantong || g;
    if (e.x0 < -Wi / 2 + 1 || e.x1 > Wi / 2 - 1) err.push(`Bukaan ${g.nama} keluar dari dinding servis.`);
    if (g.z0 < 0.6 || g.z1 > hc - 1) err.push(`Bukaan ${g.nama} keluar dari tinggi dinding (z ${g.z0.toFixed(1)}–${g.z1.toFixed(1)} mm).`);
  }

  // jalur kabel (rect kanonik): batang utama di utara modul, cabang ke lampu (tengah), saklar, dan celah baterai
  const yp = mod.y1 + 3;
  const bossInner = Math.min(...bossC.map(c => Math.abs(c[0]))) - bossR - 1;
  const xb = Math.min(bat.x1 + 6, bossInner - 3);
  const kw = P.kabelW / 2, kh = P.kabelH;
  const routes = [
    { x0: su - kw, x1: xb + kw, y0: yp - kw, y1: yp + kw, h: kh, nama: 'batang utama' },
    { x0: -kw, x1: kw, y0: yp - kw, y1: cable.y0, h: kh, nama: 'lampu' },
    { x0: su - kw, x1: su + kw, y0: swZone.y1, y1: yp + kw, h: kh, nama: 'saklar' },
    { x0: xb - kw, x1: xb + kw, y0: yp - kw, y1: bcy + kw, h: kh, nama: 'baterai' },
    { x0: bat.x1 - 1, x1: xb + kw, y0: bcy - kw, y1: bcy + kw, h: kh, nama: 'celah baterai' },
    { x0: mu - 4, x1: mu + 4, y0: mod.y1 - modT - 1, y1: mod.y1 + 1, h: 9, nama: 'pad modul' }
  ];
  if (xb - kw <= bat.x1 - 1) warn.push('Kolom kabel baterai terlalu rapat dengan bay baterai.');
  if (yp + kw >= bat.y0 - 1) err.push('Ruang rangkaian terlalu pendek untuk jalur kabel antara modul dan baterai.');

  // analisis bentang alas (jarak terjauh ke penopang terdekat, kisi 1 mm)
  const bentang = hitungBentang(Wi, Di, boxes, bossC, bossR);
  if (bentang > 50) warn.push(`Bentang alas tak tertopang ± ${bentang.toFixed(0)} mm (> 50 mm): risiko melorot saat dicetak.`);
  return { Wi, Di, boxes, nBay, rails, routes, bossC, bossR, openings, pocketDepth, zc, topModul, bat, mod, batInner, bentang, err, warn, hc };
}

export function hitungBentang(Wi, Di, boxes, bossC, bossR, inside = null) {
  const nx = Math.ceil(Wi), ny = Math.ceil(Di);
  const occ = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = -Wi / 2 + i + 0.5, y = -Di / 2 + j + 0.5;
    let o = 0;
    if (inside && !inside(x, y)) o = 1;           // di luar lingkaran = rim (penopang)
    if (!o) for (const b of boxes) if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) { o = 1; break; }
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


// Takik jalur kabel di dasar dinding/rusuk: rect rute harus memotong penuh ketebalan kotak
export function hitungTakik(b, routes) {
  const dx = b[2] - b[0], dy = b[3] - b[1], axis = dx >= dy ? 'x' : 'y';
  const s0 = axis === 'x' ? b[0] : b[1], s1 = axis === 'x' ? b[2] : b[3];
  const out = [];
  for (const r of routes) {
    const cover = axis === 'x' ? (r.y0 <= b[1] + 1e-6 && r.y1 >= b[3] - 1e-6) : (r.x0 <= b[0] + 1e-6 && r.x1 >= b[2] - 1e-6);
    if (!cover) continue;
    let a = Math.max(axis === 'x' ? r.x0 : r.y0, s0 + 0.5), c = Math.min(axis === 'x' ? r.x1 : r.y1, s1 - 0.5);
    if (c - a >= 1) out.push([a, c, r.h]);
  }
  out.sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const n of out) {
    const last = merged[merged.length - 1];
    if (last && n[0] <= last[1]) { last[1] = Math.max(last[1], n[1]); last[2] = Math.max(last[2], n[2]); } else merged.push(n.slice());
  }
  return { axis, notches: merged, s0, s1 };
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
        bridge: true, analyze: i === mid, atapMaks: P.atapMaks, minAreaMm2: 1.0, bridgeMm: 1.2, epsMm: P.epsMm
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

  // rim: dinding barat/timur/utara = kotak; dinding selatan = dua lapis (kantong luar + lubang tembus) agar bukaan bisa bertingkat
  const tR = P.tRim, h2 = hc + 0.4, x0 = -Wc / 2, x1 = Wc / 2, y0 = -Dc / 2;
  m.begin('rim-barat'); m.addBox(x0, y0, 0, x0 + tR, Dc / 2, h2, B);
  m.begin('rim-timur'); m.addBox(x1 - tR, y0, 0, x1, Dc / 2, h2, B);
  m.begin('rim-utara'); m.addBox(x0 + tR - 0.3, Dc / 2 - tR, 0, x1 - tR + 0.3, Dc / 2, h2, B);
  const rv = (v) => { const a = d.rot * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a); return [Math.round((v[0] * c - v[1] * sn) * 1e12) / 1e12, Math.round((v[0] * sn + v[1] * c) * 1e12) / 1e12, v[2]]; };
  const BS = { o: [0, 0, 0], eu: rv([1, 0, 0]), ev: rv([0, 0, 1]), ew: rv([0, 1, 0]) };    // (u,v,w) = (x,z,y) kanonik
  const rz = (e) => rectPts(e.x0, e.z0, e.x1, e.z1);
  const dep = lay.pocketDepth >= 0.4 ? lay.pocketDepth : 0;
  const luar = lay.openings.map(o => rz(o.kantong || o));
  const dalam = lay.openings.map(o => rz(o));
  const dinding = rectPts(x0, 0, x1, h2);
  if (dep > 0) {
    m.begin('rim-selatan-luar'); m.addPolys([{ outer: dinding, holes: luar }], y0, y0 + dep, BS);
    m.begin('rim-selatan-dalam'); m.addPolys([{ outer: dinding, holes: dalam }], y0 + dep, y0 + tR, BS);
  } else {
    m.begin('rim-selatan'); m.addPolys([{ outer: dinding, holes: dalam }], y0, y0 + tR, BS);
  }

  // boss sekrup: tabung berlubang pilot (buta) + tutup pejal yang melebur ke alas
  lay.bossC.forEach(([cx, cy], i) => {
    m.begin(`boss-${i}`); m.addTube(cx, cy, lay.bossR, P.pilot / 2, 0, hc - 3, B, 32);
    m.begin(`bosskap-${i}`); m.addTube(cx, cy, lay.bossR, 0, hc - 3, hc + 0.4, B, 32);
  });

  // dinding penopang & rusuk
  let nTakik = 0;
  lay.boxes.forEach((b, i) => {
    m.begin(i < lay.nBay ? `bay-${i}` : `rusuk-${i}`);
    const tk = hitungTakik(b, lay.routes);
    if (!tk.notches.length) { m.addBox(b[0], b[1], 0, b[2], b[3], hc + 0.4, B); return; }
    nTakik += tk.notches.length;
    const pts = [tk.s0, 0];
    for (const [a, c, h] of tk.notches) pts.push(a, 0, a, h, c, h, c, 0);
    pts.push(tk.s1, 0, tk.s1, hc + 0.4, tk.s0, hc + 0.4);
    const bs = tk.axis === 'x' ? { o: [0, 0, 0], eu: rv([1, 0, 0]), ev: rv([0, 0, 1]), ew: rv([0, 1, 0]) } : { o: [0, 0, 0], eu: rv([0, 1, 0]), ev: rv([0, 0, 1]), ew: rv([1, 0, 0]) };
    const w0 = tk.axis === 'x' ? b[1] : b[0], w1 = tk.axis === 'x' ? b[3] : b[2];
    m.addPolys([{ outer: pts, holes: [] }], w0, w1, bs);
  });

  lay.rails.forEach((r, i) => { m.begin(`rel-${i}`); m.addBox(r[0], r[1], 0, r[2], r[3], r[4], B); });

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
  return { mesh: m, poleTop, zTopWall, nTakik };
}

// ---------- tutup ----------
export function bangunTutup(P, d, lay) {
  const m = new Mesh();
  const pos = lay.bossC.map(([cx, cy]) => rotPt(d.rot, cx, cy));
  const outer = rectPts(-d.X / 2, -d.Y / 2, d.X / 2, d.Y / 2);
  const cbDepth = Math.min(P.cbDepth, P.tLid - 0.8);
  if (cbDepth >= 0.6 && P.cbD > P.clear + 0.4) {
    m.begin('tutup-counterbore'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.cbD / 2, 32)) }], 0, cbDepth);
    m.begin('tutup-badan'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.clear / 2, 32)) }], cbDepth, P.tLid);
  } else {
    m.begin('tutup'); m.addPolys([{ outer, holes: pos.map(([x, y]) => circlePts(x, y, P.clear / 2, 32)) }], 0, P.tLid);
  }
  m.end();
  return m;
}

// ---------- laporan teks ----------
export function buatLaporan({ P, d, lay, aB, aL, tinggiDinding, poleTop, pulau, atap, atapSebelum, nStrut, nTakik, warn, ppc, cut, Xcm, Ycm }) {
  const rho = 1.24;   // PLA, g/cm3
  const vB = aB.volume / 1000, vL = aL.volume / 1000;
  const f = (x, n = 1) => Number(x).toFixed(n);
  const L = [];
  L.push('SHADOW ART — LAPORAN CETAK 3D (persegi)');
  L.push(`Dibuat: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`);
  L.push('');
  L.push('[Dimensi]');
  L.push(`Kotak luar: ${f(d.X, 0)} × ${f(d.Y, 0)} mm | Z total dari dasar tutup: ${f(P.Z, 1)} mm | Z optik (lampu di atas alas): ${f(d.Zopt, 1)} mm`);
  L.push(`Tutup ${P.tLid} + ruang ${P.hRuang} + alas ${P.tPlate} = ${f(d.chassisH, 1)} mm | tebal panel ${P.tPanel} mm (${d.slabs} lapis) | rim ${P.tRim} mm`);
  L.push(`Tinggi dinding ${f(tinggiDinding, 1)} mm (batas rumus ${f(d.Hform, 1)} mm${cut > 0 ? ', dipangkas' : ''}) | ujung tiang ${f(poleTop - d.zPlateTop, 1)} mm di atas alas, LED ${P.ledSeat} mm di atasnya`);
  L.push('');
  L.push('[Berkas]');
  L.push(`Badan: ${aB.tris} segitiga, ${aB.shells.length} cangkang, ${f(aB.bbox.x1 - aB.bbox.x0, 1)} × ${f(aB.bbox.y1 - aB.bbox.y0, 1)} × ${f(aB.bbox.z1 - aB.bbox.z0, 1)} mm, volume ${f(vB, 1)} cm3, watertight: ${aB.watertight ? 'ya' : 'TIDAK'}`);
  L.push(`Tutup: ${aL.tris} segitiga, ${f(aL.bbox.x1 - aL.bbox.x0, 1)} × ${f(aL.bbox.y1 - aL.bbox.y0, 1)} × ${f(aL.bbox.z1 - aL.bbox.z0, 1)} mm, volume ${f(vL, 1)} cm3, watertight: ${aL.watertight ? 'ya' : 'TIDAK'}`);
  L.push(`Massa jika padat penuh (PLA ${rho} g/cm3): badan ${f(vB * rho, 0)} g + tutup ${f(vL * rho, 0)} g = ${f((vB + vL) * rho, 0)} g.`);
  L.push('Dinding tipis (1,2–3 mm) hampir seluruhnya terisi perimeter, jadi massa cetak kira-kira 80–100% dari angka di atas (tergantung slicer; ini perkiraan kasar).');
  L.push('Volume dihitung dari jumlah cangkang yang bersentuhan/bertumpuk, sehingga sedikit melebihi volume gabungan sebenarnya.');
  L.push('');
  L.push('[Komponen]');
  L.push(`Baterai 18650 ${P.batt.l} × Ø${P.batt.d} mm: bay dalam ${f(lay.batInner.x1 - lay.batInner.x0, 1)} × ${f(lay.batInner.y1 - lay.batInner.y0, 1)} mm (longgar +${P.battSlackL} / +${P.battSlackW} mm), celah kabel 8 mm di dinding timur bay.`);
  L.push(`Modul ${P.module.l} × ${P.module.w} mm bertumpu pada rel ${P.rail} mm; ruang di atas modul ${f(P.hRuang - lay.topModul, 1)} mm; kelonggaran ${P.modClear} mm.`);
  const usb = lay.openings[0], sw = lay.openings[1];
  L.push(`USB-C: lubang ${f(usb.x1 - usb.x0, 1)} × ${f(usb.z1 - usb.z0, 1)} mm, z ${f(usb.z0, 1)}–${f(usb.z1, 1)} mm dari lantai ruang${usb.kantong ? `; kantong colokan ${f(usb.kantong.x1 - usb.kantong.x0, 0)} × ${f(usb.kantong.z1 - usb.kantong.z0, 1)} mm sedalam ${f(lay.pocketDepth, 1)} mm` : ''}.`);
  L.push(`Saklar: lubang ${f(sw.x1 - sw.x0, 1)} × ${f(sw.z1 - sw.z0, 1)} mm.`);
  L.push(`Sekrup: lubang pilot Ø${P.pilot} mm di boss (buta, tanpa ulir), lubang Ø${P.clear} mm di tutup, counterbore Ø${P.cbD} × ${f(Math.min(P.cbDepth, P.tLid - 0.8), 1)} mm.`);
  L.push(`Jalur kabel: ${lay.routes.length} rute (lebar ${P.kabelW} mm, takik setinggi ${P.kabelH} mm di dasar rusuk, ${nTakik} takik): lampu (lubang tiang) – batang utama – saklar – modul – celah baterai.`);
  L.push('');
  L.push('[Analisis]');
  L.push(`Pulau pejal: ${pulau.f} ditemukan, ${pulau.j} dijembatani (1,2 mm), ${pulau.b} dibuang, ${pulau.g} gagal.`);
  L.push(`Bentang atap lubang terpanjang: ${f(atapSebelum, 1)} mm${P.atapMaks > 0 ? ` → ${f(atap, 1)} mm setelah ${nStrut} penopang atap otomatis (maks ${P.atapMaks} mm, lebar 1,2 mm)` : ' (penopang atap mati)'} | bentang alas di atas ruang rangkaian: ${f(lay.bentang, 0)} mm | resolusi dinding: ${ppc} px/cm.`);
  L.push('Orientasi cetak badan: sisi bawah rim di bed. Tutup: sisi counterbore di bed.');
  if (warn.length) { L.push(''); L.push('[Peringatan]'); warn.forEach(w => L.push('- ' + w)); }
  return L.join('\n') + '\n';
}
