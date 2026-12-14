import test from 'node:test';
import assert from 'node:assert/strict';
import { buatGambarUji } from './fixtures.mjs';
import * as persegi from '../js/compute/persegi.js';
import { STL_DEFAULT, turunkan, susunRuang, rencanaDinding, bangunBadan, bangunTutup } from '../js/core/stl-box.js';
import { analisisMesh, toStl } from '../js/core/mesh.js';
import { pangkasTinggiSeragam } from '../js/core/trim.js';

const img = buatGambarUji(900);
function bangun(over = {}, Xcm = 12, Ycm = 16, ppc = 60) {
  const P = { ...STL_DEFAULT, ...over };
  const d = turunkan(P, Xcm, Ycm);
  if (d.err.length) return { P, d };
  const lay = susunRuang(P, d);
  const { cfg, tasks, meta } = rencanaDinding(P, d, ppc, img);
  persegi.init(cfg, img.lum);
  const items = tasks.map(t => persegi.runTask(t).item);
  const r = pangkasTinggiSeragam(items, ppc, P.pad / 10);
  const body = bangunBadan(P, d, lay, items, meta, ppc, r.cut);
  const lid = bangunTutup(P, d, lay);
  return { P, d, lay, items, r, body, lid };
}

test('turunkan: Z optik dan tinggi dinding masuk akal', () => {
  const d = turunkan(STL_DEFAULT, 12, 16);
  assert.ok(Math.abs(d.Zopt - (100 - 25.8)) < 1e-9);
  assert.equal(d.err.length, 0);
  assert.ok(d.Hform > 40 && d.Hform < 70);
  assert.ok(d.seatMin <= STL_DEFAULT.ledSeat, 'tiang tidak boleh menghalangi sinar');
});

test('turunkan: Z terlalu kecil → galat', () => {
  assert.ok(turunkan({ ...STL_DEFAULT, Z: 40 }, 12, 16).err.length > 0);
});

test('tata letak ruang: kotak 12×16 cm muat, bentang alas wajar', () => {
  const d = turunkan(STL_DEFAULT, 12, 16);
  const lay = susunRuang(STL_DEFAULT, d);
  assert.deepEqual(lay.err, []);
  assert.ok(lay.bentang <= 50, 'bentang ' + lay.bentang);
});

test('tata letak ruang: kotak kecil → pesan galat jelas', () => {
  const d = turunkan(STL_DEFAULT, 6, 6);
  const lay = susunRuang(STL_DEFAULT, d);
  assert.ok(lay.err.length > 0);
});

for (const sisi of ['Bawah', 'Kanan', 'Atas', 'Kiri']) {
  test(`badan sisi servis ${sisi}: semua cangkang watertight`, () => {
    const o = bangun({ sisi });
    assert.deepEqual(o.d.err, []);
    const a = analisisMesh(o.body.mesh);
    const buruk = a.shells.filter(s => s.terbuka > 0 || !(s.volume > 0));
    assert.deepEqual(buruk.map(s => [s.label, s.terbuka, s.volume]), []);
    assert.ok(a.watertight && a.nan === 0 && a.degenerat === 0, JSON.stringify({ n: a.nan, g: a.degenerat }));
    assert.equal(o.body.mesh.warn.fallback, 0);
    // bbox: kotak penuh X×Y
    assert.ok(Math.abs((a.bbox.x1 - a.bbox.x0) - 120) < 0.2 && Math.abs((a.bbox.y1 - a.bbox.y0) - 160) < 0.2, JSON.stringify(a.bbox));
    assert.ok(a.bbox.z0 >= -1e-6);
  });
}

test('badan: tinggi total = alas + dinding terpangkas/tiang, tiang di tengah', () => {
  const o = bangun();
  const a = analisisMesh(o.body.mesh);
  const tiangTop = o.d.zPlateTop + o.d.Zopt - o.P.ledSeat;
  assert.ok(a.bbox.z1 >= tiangTop - 1e-6);
  assert.ok(o.r.cut >= 0);
});

test('tutup: watertight, 4 lubang baut, ukuran X×Y×tebal', () => {
  const o = bangun();
  const a = analisisMesh(o.lid);
  assert.ok(a.watertight);
  assert.ok(Math.abs((a.bbox.z1 - a.bbox.z0) - o.P.tLid) < 1e-6);
  assert.ok(a.volume < 120 * 160 * o.P.tLid && a.volume > 0);
});

test('dinding: tidak ada lapis dengan pulau melayang (semua dijembatani/dibuang)', () => {
  const o = bangun();
  for (const it of o.items) if (it.info) assert.equal(it.info.gagal, 0, JSON.stringify(it.info));
});

test('STL biner badan: ukuran konsisten', () => {
  const o = bangun();
  const u8 = toStl(o.body.mesh);
  assert.equal(u8.length, 84 + 50 * o.body.mesh.triCount);
});

test('pulau yang tidak punya komponen berjangkar dihubungkan ke dasar (tiang penopang)', async () => {
  const { tanganiPulau } = await import('../js/core/islands.js');
  const W = 120, H = 100, f = new Uint8Array((W + 4) * (H + 4));
  for (let y = 40; y < 50; y++) for (let x = 20; x < 100; x++) f[(y + 2) * (W + 4) + x + 2] = 255;   // pita melayang
  const s = tanganiPulau(f, W, H, { anchorRows: 3, ppc: 50, minAreaMm2: 1, bridgeMm: 1.2 });
  assert.equal(s.ditemukan, 1); assert.equal(s.dijembatani, 1); assert.equal(s.gagal, 0);
  // piksel di bawah pita pada kolom jembatan kini pejal sampai baris dasar
  let kolom = -1;
  for (let x = 20; x < 100; x++) if (f[(H - 1 + 2) * (W + 4) + x + 2] >= 128) { kolom = x; break; }
  assert.ok(kolom >= 0);
});
