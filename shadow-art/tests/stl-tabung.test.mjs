import test from 'node:test';
import assert from 'node:assert/strict';
import { buatGambarUji } from './fixtures.mjs';
import * as silinder from '../js/compute/silinder.js';
import { STL_DEFAULT } from '../js/core/stl-box.js';
import { turunkanBulat, susunRuangBulat, rencanaDindingBulat, rencanaAnalisisGlobal, bangunBadanBulat, bangunTutupBulat, ngonFull, ngonArc } from '../js/core/stl-tabung.js';
import { analisisMesh } from '../js/core/mesh.js';
import { pangkasTinggiSeragam } from '../js/core/trim.js';

const img = buatGambarUji(900);
function bangun(Rcm = 10, over = {}, ppc = 50) {
  const P = { ...STL_DEFAULT, ...over };
  const d = turunkanBulat(P, Rcm);
  if (d.err.length) return { P, d };
  const lay = susunRuangBulat(P, d);
  if (lay.err.length) return { P, d, lay };
  const { cfg, tasks, meta } = rencanaDindingBulat(P, d, ppc, img);
  silinder.init(cfg, img.lum);
  const items = tasks.map(t => silinder.runTask(t).item);
  const r = pangkasTinggiSeragam(items, ppc, P.pad / 10);
  const body = bangunBadanBulat(P, d, lay, items, meta, ppc, r.cut);
  const lid = bangunTutupBulat(P, d, lay);
  return { P, d, lay, items, r, body, lid, tasks };
}

test('ngonArc: titik di batas poligon-N pada apothem yang benar', () => {
  const N = 36, a = 50, pts = ngonArc(a, N, 0.1, 1.3);
  for (let i = 0; i < pts.length; i += 2) {
    const th = Math.atan2(pts[i + 1], pts[i]), step = 2 * Math.PI / N, phi = Math.round(th / step) * step;
    const proj = pts[i] * Math.cos(phi) + pts[i + 1] * Math.sin(phi);
    assert.ok(Math.abs(proj - a) < 1e-9, `proj ${proj}`);
  }
});

test('turunkanBulat: N cukup besar, Zopt dan tinggi dinding wajar', () => {
  const d = turunkanBulat(STL_DEFAULT, 10);
  assert.deepEqual(d.err, []);
  assert.ok(d.N >= 72 && d.N % 2 === 0);
  assert.ok(Math.abs(d.Zopt - (100 - (STL_DEFAULT.tLid + STL_DEFAULT.hRuang + STL_DEFAULT.tPlate))) < 1e-9);
  assert.ok(d.Hform > 30 && d.Hform < 80);
});

test('tata letak bulat Ø200: muat, USB-C ≥ 2 mm di atas lantai, bentang wajar', () => {
  const d = turunkanBulat(STL_DEFAULT, 10), lay = susunRuangBulat(STL_DEFAULT, d);
  assert.deepEqual(lay.err, []);
  assert.ok(lay.openings[0].z0 >= 2.0);
  assert.ok(lay.bentang <= 50, 'bentang ' + lay.bentang);
});

test('diameter kecil → galat jelas', () => {
  const d = turunkanBulat(STL_DEFAULT, 5), lay = d.err.length ? { err: d.err } : susunRuangBulat(STL_DEFAULT, d);
  assert.ok(lay.err.length > 0);
});

test('badan Ø200: semua cangkang watertight, bbox bulat', () => {
  const o = bangun();
  assert.deepEqual([...o.d.err, ...o.lay.err], []);
  const a = analisisMesh(o.body.mesh);
  const buruk = a.shells.filter(s => s.terbuka > 0 || !(s.volume > 0));
  assert.deepEqual(buruk.map(s => [s.label, s.terbuka, s.volume]).slice(0, 5), []);
  assert.ok(a.watertight && a.nan === 0);
  assert.ok(Math.abs((a.bbox.x1 - a.bbox.x0) - 200) < 1.5 && Math.abs((a.bbox.y1 - a.bbox.y0) - 200) < 1.5, JSON.stringify(a.bbox));
  assert.equal(o.body.mesh.warn.fallback, 0);
});

test('tutup bulat: watertight, tebal sesuai', () => {
  const o = bangun();
  const a = analisisMesh(o.lid);
  assert.ok(a.watertight && a.shells.length === 2);
  assert.ok(Math.abs((a.bbox.z1 - a.bbox.z0) - o.P.tLid) < 1e-6);
});

test('analisis global: peta terbuka seluruh keliling dapat dihitung', () => {
  const P = STL_DEFAULT, d = turunkanBulat(P, 10);
  const { cfg, tasks } = rencanaAnalisisGlobal(P, d, img);
  silinder.init(cfg, img.lum);
  const r = silinder.runTask(tasks[0]).item;
  assert.ok(r.info && typeof r.info.ditemukan === 'number');
  assert.ok(typeof r.roofMm === 'number');
});

// ---------- jembatan pita melingkar ----------
import { tanganiPulau } from '../js/core/islands.js';
import { titikJembatan, bagiJembatan } from '../js/core/stl-tabung.js';

test('islands wrapX: pita melingkar melayang dijembatani dengan jalur lurus ke dasar', () => {
  const W = 200, H = 60, f = new Uint8Array((W + 4) * (H + 4));
  for (let y = 20; y < 26; y++) for (let x = 0; x < W; x++) f[(y + 2) * (W + 4) + x + 2] = 255;     // pita penuh keliling
  const s = tanganiPulau(f, W, H, { anchorRows: 1, ppc: 20, wrapX: true, collectPaths: true, minAreaMm2: 1, bridgeMm: 1.2 });
  assert.equal(s.ditemukan, 1); assert.equal(s.dijembatani, 1); assert.equal(s.gagal, 0);
  assert.equal(s.paths.length, 1);
  const pl = s.paths[0];
  assert.ok(pl.length >= 2 && pl[pl.length - 1][1] >= 25 || pl[0][1] >= H - 2, JSON.stringify(pl));
});

// citra: pita hitam melingkar (cincin radius ≈ 30..36 px dari pusat) = melayang pada dinding
function gambarPita(n = 900) {
  const lum = new Uint8Array(n * n), c = (n - 1) / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - c, y - c); lum[y * n + x] = (r > 200 && r < 215) ? 255 : 0; }
  return { lum, w: n, h: n };
}

// rasterkan gabungan lapis-tengah semua sisi ke peta terbuka (θ, z) kasar, lalu hitung komponen yang tak tersambung ke dasar
function petaTerbuka(P, d, items, tasks, meta, ppc) {
  const ppc2 = 20, rMid = (d.aIn + P.tPanel / 2) / 10, totalPx = Math.round(2 * Math.PI * rMid * ppc2), pxH = Math.round(d.Hform / 10 * ppc2);
  const gw = totalPx + 4, field = new Uint8Array(gw * (pxH + 4));
  const midSlab = Math.floor(d.slabs / 2), byFacet = new Map();
  items.forEach((it, k) => { if (meta[k].slab === midSlab) byFacet.set(meta[k].facet, { it, t: tasks[k] }); });
  const pip = (x, y, p) => { let ins = false; const n = p.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = p[2 * i], yi = p[2 * i + 1], xj = p[2 * j], yj = p[2 * j + 1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; };
  for (let q = 0; q < pxH; q++) for (let p = 0; p < totalPx; p++) {
    const th = (p + 0.5) / totalPx * 2 * Math.PI, z = d.Hform / 10 - (q + 0.5) / ppc2;
    const k = Math.round(th / (2 * Math.PI / d.N)) % d.N, { it, t } = byFacet.get(k);
    const dl = th - t.phi, u = t.dPlane * Math.tan(Math.atan2(Math.sin(dl), Math.cos(dl)));
    const px = (u + t.wNom / 2) * ppc - 0.5 + 0.5, py = (t.panelH - z) * ppc;      // ruang tepi-piksel
    let ins = false;
    for (const l of it.loops) if (pip(px, py, l)) ins = !ins;
    field[(q + 2) * gw + p + 2] = ins ? 255 : 0;
  }
  return tanganiPulau(field, totalPx, pxH, { anchorRows: 1, ppc: ppc2, wrapX: true, dryRun: true, minAreaMm2: 1 });
}

test('ujung ke ujung: pita melingkar melayang → tersambung ke dasar setelah jembatan global', () => {
  const ppc = 40, P = { ...STL_DEFAULT }, d = turunkanBulat(P, 10), pita = gambarPita();
  const jalan = (pakaiJembatan) => {
    const { cfg, tasks, meta } = rencanaDindingBulat(P, d, ppc, pita);
    if (pakaiJembatan) {
      const ga = rencanaAnalisisGlobal(P, d, pita);
      silinder.init(ga.cfg, pita.lum);
      const g0 = silinder.runTask(ga.tasks[0]).item;
      assert.ok(g0.info.ditemukan >= 1 && g0.info.jembatan.length >= 1, JSON.stringify(g0.info.ditemukan));
      bagiJembatan(tasks, titikJembatan(g0.info.jembatan, ga.rMm), d.N);
    }
    silinder.init(cfg, pita.lum);
    const items = tasks.map(t => silinder.runTask(t).item);
    return petaTerbuka(P, d, items, tasks, meta, ppc);
  };
  const tanpa = jalan(false), dengan = jalan(true);
  assert.ok(tanpa.besar >= 1, 'tanpa jembatan harus ada pita melayang: ' + JSON.stringify(tanpa));
  assert.equal(dengan.besar, 0, 'setelah jembatan tidak boleh ada yang melayang: ' + JSON.stringify(dengan));
});
