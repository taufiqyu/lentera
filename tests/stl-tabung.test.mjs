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
