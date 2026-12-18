import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buatGambarUji, cfgPersegi, tasksPersegi, cfgSilinder, tasksSilinder, metrik } from './fixtures.mjs';
import * as persegi from '../js/compute/persegi.js';
import * as silinder from '../js/compute/silinder.js';

const GOLDEN = new URL('./golden.json', import.meta.url);
const UPDATE = process.argv.includes('--update') || process.env.UPDATE_GOLDEN === '1';
const img = buatGambarUji();

function hitung() {
  const out = {};
  let cfg = cfgPersegi(img); persegi.init(cfg, img.lum);
  for (const t of tasksPersegi(cfg)) out['persegi/' + t.name] = metrik(persegi.runTask(t).item);
  cfg = cfgSilinder(img); silinder.init(cfg, img.lum);
  for (const t of tasksSilinder(cfg)) out['silinder/' + (t.kind === 'alas' ? 'alas' : 'seg' + t.index)] = metrik(silinder.runTask(t).item);
  return out;
}

test('golden: persegi & silinder tidak berubah', () => {
  const now = hitung();
  if (UPDATE || !fs.existsSync(GOLDEN)) { fs.writeFileSync(GOLDEN, JSON.stringify(now, null, 2) + '\n'); return; }
  const gold = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(Object.keys(now), Object.keys(gold));
  for (const k of Object.keys(gold)) {
    const g = gold[k], n = now[k];
    assert.equal(n.pxW, g.pxW, k + ' pxW'); assert.equal(n.pxH, g.pxH, k + ' pxH');
    assert.equal(n.loops, g.loops, k + ' jumlah loop');
    assert.ok(Math.abs(n.solid - g.solid) <= Math.max(2, g.solid * 1e-4), `${k} solid ${n.solid} vs ${g.solid}`);
    assert.ok(Math.abs(n.luas - g.luas) <= Math.max(1, g.luas * 1e-4), `${k} luas ${n.luas} vs ${g.luas}`);
    assert.ok(Math.abs(n.titik - g.titik) <= Math.max(3, g.titik * 0.01), `${k} titik ${n.titik} vs ${g.titik}`);
  }
});

test('tracer: cakram berlubang → area & jumlah loop benar', async () => {
  const { fieldToLoops, padField } = await import('../js/core/tracer.js');
  const W = 200, H = 200, field = new Uint8Array((W + 4) * (H + 4));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.hypot(x + 0.5 - 100, y + 0.5 - 100);
    const v = Math.min(Math.max(0, Math.min(1, 60.5 - d)), 1 - Math.max(0, Math.min(1, 20.5 - d)));
    field[(y + 2) * (W + 4) + x + 2] = Math.round(v * 255);
  }
  const loops = fieldToLoops(field, W, H, 50);
  assert.equal(loops.length, 2);
  const luas = loops.map(l => { let a = 0; const n = l.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) a += l[2*j]*l[2*i+1] - l[2*i]*l[2*j+1]; return Math.abs(a) / 2; }).sort((a, b) => b - a);
  assert.ok(Math.abs(luas[0] / (Math.PI * 3600) - 1) < 0.003);
  assert.ok(Math.abs(luas[1] / (Math.PI * 400) - 1) < 0.01);
});
