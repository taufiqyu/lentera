import test from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, circlePts, rectPts, basisRotZ, agrupaLoops, bersihkanLoop, toStl, bacaStl, analisisMesh } from '../js/core/mesh.js';

const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('kotak: watertight, volume dan bbox benar', () => {
  const m = new Mesh(); m.begin('kotak'); m.addBox(0, 0, 0, 10, 20, 30); m.end();
  const a = analisisMesh(m);
  assert.ok(a.watertight); assert.ok(near(a.volume, 6000)); assert.equal(a.tris, 12);
  assert.deepEqual([a.bbox.x1, a.bbox.y1, a.bbox.z1], [10, 20, 30]);
});

test('tabung & pelat berlubang: watertight, volume = luas × tinggi', () => {
  const m = new Mesh();
  m.begin('tabung'); m.addTube(5, 5, 4, 2, 0, 10); m.end();
  m.begin('pelat'); m.addPolys([{ outer: rectPts(0, 0, 50, 40), holes: [circlePts(25, 20, 6, 48), circlePts(10, 10, 3, 24)] }], 0, 2.4); m.end();
  const a = analisisMesh(m);
  assert.ok(a.watertight, JSON.stringify(a.shells));
  const poly = (n, r) => 0.5 * n * r * r * Math.sin(2 * Math.PI / n);
  assert.ok(near(a.shells[0].volume, (poly(40, 4) - poly(40, 2)) * 10, 1e-6));
  assert.ok(near(a.shells[1].volume, (2000 - poly(48, 6) - poly(24, 3)) * 2.4, 1e-6));
});

test('basis tangan-kiri (dinding) tetap berorientasi keluar (volume positif)', () => {
  const m = new Mesh(); m.begin('dinding');
  const basis = { o: [0, 0, 0], eu: [1, 0, 0], ev: [0, 0, 1], ew: [0, 1, 0] };   // det < 0
  m.addPolys([{ outer: rectPts(-30, 0, 30, 50), holes: [circlePts(0, 25, 8, 32)] }], 78, 80, basis); m.end();
  const a = analisisMesh(m);
  assert.ok(a.watertight); assert.ok(a.volume > 0);
});

test('rotasi 90°: bbox tertukar', () => {
  const m = new Mesh(); m.begin('r'); m.addBox(-10, -20, 0, 10, 20, 5, basisRotZ(90)); m.end();
  const a = analisisMesh(m);
  assert.ok(near(a.bbox.x1, 20) && near(a.bbox.y1, 10));
});

test('agrupaLoops: pulau di dalam lubang jadi poligon sendiri', () => {
  const polys = agrupaLoops([rectPts(0, 0, 100, 100), circlePts(50, 50, 30, 32), circlePts(50, 50, 10, 24), rectPts(200, 0, 220, 20)]);
  assert.equal(polys.length, 3);
  const besar = polys.find(p => p.holes.length === 1);
  assert.ok(besar);
});

test('bersihkanLoop: simpul kolinear hilang', () => {
  const p = bersihkanLoop([0, 0, 5, 0, 10, 0, 10, 10, 0, 10]);
  assert.equal(p.length / 2, 4);
});

test('STL biner: tulis → baca, ukuran & koordinat sama', () => {
  const m = new Mesh(); m.begin('x'); m.addTube(0, 0, 5, 2, 0, 3); m.end();
  const u8 = toStl(m, 'uji');
  assert.equal(u8.length, 84 + 50 * m.triCount);
  const t = bacaStl(u8);
  assert.equal(t.length, m.t.length);
  for (let i = 0; i < t.length; i++) assert.ok(Math.abs(t[i] - m.t[i]) < 1e-5);
});
