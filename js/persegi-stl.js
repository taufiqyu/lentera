/* Ekspor 3D (STL) untuk persegi: badan terpadu + tutup terpisah. Glue UI di atas core/stl-box.js. */
import { showToast, downloadBlobLink } from './core/util.js';
import { buildSourceBuffers } from './core/image.js';
import { jalankanPool } from './core/pool.js';
import { pangkasTinggiSeragam } from './core/trim.js';
import { toStl, analisisMesh } from './core/mesh.js';
import { STL_DEFAULT, turunkan, susunRuang, rencanaDinding, bangunBadan, bangunTutup, buatLaporan } from './core/stl-box.js';

const $ = (id) => document.getElementById(id);
const num = (id, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : def; };

function bacaParameter() {
  const D = STL_DEFAULT;
  return {
    ...D,
    Z: num('stlZ', D.Z), tPanel: num('stlTPanel', D.tPanel), tPlate: num('stlTPlate', D.tPlate), tLid: num('stlTLid', D.tLid),
    hRuang: num('stlRuang', D.hRuang), tRim: num('stlRim', D.tRim), poleOD: num('stlPoleOD', D.poleOD), poleID: num('stlPoleID', D.poleID),
    ledSeat: num('stlSeat', D.ledSeat), pilot: num('stlPilot', D.pilot), clear: num('stlClear', D.clear), bossD: num('stlBoss', D.bossD),
    batt: { l: num('stlBattL', D.batt.l), d: num('stlBattD', D.batt.d) },
    module: { l: num('stlModL', D.module.l), w: num('stlModW', D.module.w) },
    sw: { w: num('stlSwW', D.sw.w), h: num('stlSwH', D.sw.h) },
    sisi: $('stlSisi').value, pad: Math.max(0, num('paddingMm', 5)),
    bed: { x: num('stlBedX', D.bed.x), y: num('stlBedY', D.bed.y), z: num('stlBedZ', D.bed.z) }
  };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const merah = (s) => `<div style="color:var(--red);margin-top:4px;">${esc(s)}</div>`;
const kuning = (s) => `<div style="color:#b7791f;margin-top:4px;">⚠ ${esc(s)}</div>`;

// Sumber tunggal nilai bawaan: isi kolom dari STL_DEFAULT (HTML hanya cadangan)
const ISI = { stlZ: 'Z', stlTPanel: 'tPanel', stlTPlate: 'tPlate', stlTLid: 'tLid', stlRuang: 'hRuang', stlRim: 'tRim', stlPoleOD: 'poleOD', stlPoleID: 'poleID',
  stlSeat: 'ledSeat', stlPilot: 'pilot', stlClear: 'clear', stlBoss: 'bossD', stlBattL: 'batt.l', stlBattD: 'batt.d', stlModL: 'module.l', stlModW: 'module.w',
  stlSwW: 'sw.w', stlSwH: 'sw.h', stlBedX: 'bed.x', stlBedY: 'bed.y', stlBedZ: 'bed.z' };

export function initStl({ getImage }) {
  for (const [id, path] of Object.entries(ISI)) {
    const v = path.split('.').reduce((o, k) => o[k], STL_DEFAULT);
    if ($(id) && v !== undefined) $(id).value = v;
  }
  $('btnStl').addEventListener('click', () => ekspor(getImage()));
}

async function ekspor(img) {
  const info = $('stlInfo'), dl = $('stlDl'), btn = $('btnStl');
  if (!img) { showToast('Muat gambar dulu', true); return; }
  dl.style.display = 'none';
  const P = bacaParameter();
  const Xcm = num('dimX', 12), Ycm = num('dimY', 16);
  const ppc = parseInt($('renderRes').value, 10);
  const d = turunkan(P, Xcm, Ycm);
  const lay = d.err.length ? null : susunRuang(P, d);
  const galat = [...d.err, ...(lay ? lay.err : [])];
  if (galat.length) { info.innerHTML = galat.map(merah).join(''); showToast('Parameter 3D tidak valid', true); return; }

  btn.disabled = true; btn.textContent = '⏳ Menyiapkan...';
  try {
    const src = buildSourceBuffers(img);
    const { cfg, tasks, meta } = rencanaDinding(P, d, ppc, src);
    const items = await jalankanPool({
      workerUrl: new URL('./workers/persegi.worker.js', import.meta.url), cfg, lum: src.lum, tasks,
      onProgress: (n, tot) => { btn.textContent = `⏳ Dinding ${n}/${tot} lapis...`; }
    });
    btn.textContent = '⏳ Menyusun mesh...';
    await new Promise(r => setTimeout(r, 0));
    let cut = 0, pesanPangkas = '';
    if ($('pangkasTinggi').checked) {
      const r = pangkasTinggiSeragam(items, ppc, P.pad / 10);
      cut = r.cut;
      if (cut > 0) pesanPangkas = ` (dipangkas dari ${d.Hform.toFixed(1)} mm)`;
    }
    const body = bangunBadan(P, d, lay, items, meta, ppc, cut);
    const lid = bangunTutup(P, d, lay);
    const aB = analisisMesh(body.mesh), aL = analisisMesh(lid);

    const dim = (a) => [a.bbox.x1 - a.bbox.x0, a.bbox.y1 - a.bbox.y0, a.bbox.z1 - a.bbox.z0];
    const [bx, by, bz] = dim(aB), bed = P.bed;
    const [lx, ly, lz] = dim(aL);
    const stlB = toStl(body.mesh, `SHADOW-ART badan ${bx.toFixed(0)}x${by.toFixed(0)}x${bz.toFixed(0)}mm vol=${(aB.volume / 1000).toFixed(0)}cm3 Zopt=${d.Zopt.toFixed(1)}mm`);
    const stlL = toStl(lid, `SHADOW-ART tutup ${lx.toFixed(0)}x${ly.toFixed(0)}x${lz.toFixed(1)}mm vol=${(aL.volume / 1000).toFixed(0)}cm3`);
    const muat = Math.max(bx, by) <= Math.max(bed.x, bed.y) && Math.min(bx, by) <= Math.min(bed.x, bed.y) && bz <= bed.z;
    const pulau = items.reduce((s, it) => { if (it.info) { s.f += it.info.ditemukan; s.j += it.info.dijembatani; s.b += it.info.dibuang; s.g += it.info.gagal; } return s; }, { f: 0, j: 0, b: 0, g: 0 });
    const atap = Math.max(0, ...items.filter(it => it.roofMm !== undefined).map(it => it.roofMm));
    const tinggiDinding = d.Hform - cut * 10 / ppc;

    let h = `<div style="text-align:left;line-height:1.55;">`;
    h += `Z optik (lampu di atas alas): <b>${d.Zopt.toFixed(1)} mm</b> · tinggi dinding: <b>${tinggiDinding.toFixed(1)} mm</b>${pesanPangkas} · ujung tiang: <b>${(body.poleTop - d.zPlateTop).toFixed(1)} mm</b> di atas alas, LED ${P.ledSeat} mm di atas ujung.<br/>`;
    h += `Badan: <b>${aB.tris.toLocaleString('id')}</b> segitiga, ${aB.shells.length} cangkang, <b>${(stlB.length / 1e6).toFixed(2)} MB</b>, ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm, volume ≈ ${(aB.volume / 1000).toFixed(0)} cm³. Uji watertight: <b style="color:${aB.watertight ? 'var(--accent)' : 'var(--red)'}">${aB.watertight ? 'LULUS' : 'GAGAL (' + aB.sisiTerbuka + ' sisi terbuka)'}</b>.<br/>`;
    h += `Tutup: ${aL.tris} segitiga, ${(stlL.length / 1e3).toFixed(0)} KB, watertight: <b>${aL.watertight ? 'LULUS' : 'GAGAL'}</b>.<br/>`;
    h += `Pulau pejal: ${pulau.f} ditemukan, ${pulau.j} dijembatani (lebar 1,2 mm), ${pulau.b} dibuang (< 1 mm²).<br/>`;
    h += `Dinding dibuat <b>${d.slabs} lapis</b> sepanjang tebal ${P.tPanel} mm (lubang searah sinar), tiap lapis dihitung di bidangnya sendiri.<br/>`;
    const usb = lay.openings[0];
    h += `USB-C: lubang ${(usb.x1 - usb.x0).toFixed(1)}×${(usb.z1 - usb.z0).toFixed(1)} mm pada tinggi ${usb.z0.toFixed(1)}–${usb.z1.toFixed(1)} mm dari lantai ruang${usb.kantong ? `, kantong colokan ${(usb.kantong.x1 - usb.kantong.x0).toFixed(0)}×${(usb.kantong.z1 - usb.kantong.z0).toFixed(1)} mm sedalam ${lay.pocketDepth.toFixed(1)} mm` : ''}. Modul bertumpu rel ${P.rail} mm; ruang di atas modul ${(P.hRuang - lay.topModul).toFixed(1)} mm. Bay baterai ${(lay.batInner.x1 - lay.batInner.x0).toFixed(1)}×${(lay.batInner.y1 - lay.batInner.y0).toFixed(1)} mm.<br/>`;
    h += `Bentang atap lubang terpanjang: ${atap.toFixed(1)} mm · bentang alas di atas ruang rangkaian: ${lay.bentang.toFixed(0)} mm.<br/>`;
    h += `Cetak: badan berdiri dengan <b>sisi bawah rim di bed</b>; tutup rebah. Orientasi dinding sudah sesuai arah optik. Jalur kabel: ${lay.routes.length} rute dengan ${body.nTakik} takik di rusuk.`;
    h += `</div>`;
    const w = [...d.warn, ...lay.warn];
    if (!muat) w.push(`Badan ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm tidak muat di bed ${bed.x}×${bed.y}×${bed.z} mm.`);
    if (atap > 25) w.push(`Atap lubang datar sepanjang ${atap.toFixed(0)} mm: sinyal bridging, risiko melorot. Pakai pendinginan kuat atau ubah gambar.`);
    if (pulau.g > 0) w.push(`${pulau.g} pulau pejal gagal dijembatani — periksa gambar.`);
    if (ppc < 50) w.push(`Resolusi ${ppc} px/cm kasar untuk STL (disarankan ≥ 50).`);
    if (body.mesh.warn.fallback || body.mesh.warn.degenerate) w.push(`Triangulasi memakai cadangan (${body.mesh.warn.fallback}) / segitiga degenerat (${body.mesh.warn.degenerate}).`);
    if (!aB.watertight || !aL.watertight) w.push('Mesh tidak lolos uji watertight — jangan dicetak, laporkan.');
    info.innerHTML = h + w.map(kuning).join('');
    const lap = buatLaporan({ P, d, lay, aB, aL, tinggiDinding, poleTop: body.poleTop, pulau, atap, nTakik: body.nTakik, warn: w, ppc, cut, Xcm, Ycm });

    const id = `shadow-art-${Date.now()}`;
    const bB = new Blob([stlB], { type: 'model/stl' }), bL = new Blob([stlL], { type: 'model/stl' });
    $('btnStlBadan').onclick = () => downloadBlobLink(bB, `${id}-badan.stl`);
    $('btnStlTutup').onclick = () => downloadBlobLink(bL, `${id}-tutup.stl`);
    const bT = new Blob([lap], { type: 'text/plain;charset=utf-8' });
    $('btnStlLaporan').onclick = () => downloadBlobLink(bT, `${id}-laporan.txt`);
    dl.style.display = '';
    showToast(aB.watertight && aL.watertight ? 'STL siap diunduh' : 'STL dibuat, tetapi uji watertight gagal', !(aB.watertight && aL.watertight));
  } catch (err) {
    console.error(err);
    info.innerHTML = merah('Ekspor STL gagal: ' + err.message);
    showToast('Ekspor STL gagal: ' + err.message, true);
  } finally {
    btn.disabled = false; btn.textContent = '🧊 Ekspor STL (badan + tutup)';
  }
}
