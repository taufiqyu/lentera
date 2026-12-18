/* Ekspor 3D (STL) untuk silinder: badan terpadu (dinding poligon-N) + tutup terpisah. */
import { showToast, downloadBlobLink } from './core/util.js';
import { buildSourceBuffers } from './core/image.js';
import { jalankanPool } from './core/pool.js';
import { pangkasTinggiSeragam } from './core/trim.js';
import { toStl, analisisMesh } from './core/mesh.js';
import { $, isiDefault, bacaParameter, merah, kuning } from './core/stl-ui.js';
import { turunkanBulat, susunRuangBulat, rencanaDindingBulat, rencanaAnalisisGlobal, titikJembatan, bagiJembatan, bangunBadanBulat, bangunTutupBulat, buatLaporanBulat } from './core/stl-tabung.js';

export function initStl({ getImage, getRadiusCm }) {
  isiDefault();
  $('btnStl').addEventListener('click', () => ekspor(getImage(), getRadiusCm()));
}

async function ekspor(img, radiusCm) {
  const info = $('stlInfo'), dl = $('stlDl'), btn = $('btnStl');
  if (!img) { showToast('Muat gambar dulu', true); return; }
  dl.style.display = 'none';
  const P = bacaParameter();
  if (!(radiusCm > 0)) { info.innerHTML = merah('Isi diameter / keliling pipa dulu.'); return; }
  const ppc = parseInt($('renderRes').value, 10);
  const d = turunkanBulat(P, radiusCm);
  const lay = d.err.length ? null : susunRuangBulat(P, d);
  const galat = [...d.err, ...(lay ? lay.err : [])];
  if (galat.length) { info.innerHTML = galat.map(merah).join(''); showToast('Parameter 3D tidak valid', true); return; }

  btn.disabled = true; btn.textContent = '⏳ Menyiapkan...';
  try {
    const src = buildSourceBuffers(img);
    const workerUrl = new URL('./workers/silinder.worker.js', import.meta.url);
    const { cfg, tasks, meta } = rencanaDindingBulat(P, d, ppc, src);
    btn.textContent = '⏳ Analisis keliling penuh...';
    const ga = rencanaAnalisisGlobal(P, d, src);
    const [g0] = await jalankanPool({ workerUrl, cfg: ga.cfg, lum: src.lum, tasks: ga.tasks });
    const jemb = (g0.info && g0.info.jembatan) || [];
    bagiJembatan(tasks, titikJembatan(jemb, ga.rMm), d.N);              // penopang global → tiap sisi yang dilewati
    const items = await jalankanPool({ workerUrl, cfg, lum: src.lum, tasks, onProgress: (n, tot) => { btn.textContent = `⏳ Dinding ${n}/${tot} lapis-sisi...`; } });
    btn.textContent = '⏳ Menyusun mesh...';
    await new Promise(r => setTimeout(r, 0));
    let cut = 0, pesanPangkas = '';
    if ($('pangkasTinggi').checked) {
      const r = pangkasTinggiSeragam(items, ppc, P.pad / 10);
      cut = r.cut;
      if (cut > 0) pesanPangkas = ` (dipangkas dari ${d.Hform.toFixed(1)} mm)`;
    }
    const body = bangunBadanBulat(P, d, lay, items, meta, ppc, cut);
    const lid = bangunTutupBulat(P, d, lay);
    const aB = analisisMesh(body.mesh), aL = analisisMesh(lid);
    const dim = (a) => [a.bbox.x1 - a.bbox.x0, a.bbox.y1 - a.bbox.y0, a.bbox.z1 - a.bbox.z0];
    const [bx, by, bz] = dim(aB), bed = P.bed;
    const stlB = toStl(body.mesh, `SHADOW-ART silinder badan ${bx.toFixed(0)}x${by.toFixed(0)}x${bz.toFixed(0)}mm vol=${(aB.volume / 1000).toFixed(0)}cm3 Zopt=${d.Zopt.toFixed(1)}mm`);
    const stlL = toStl(lid, `SHADOW-ART silinder tutup D${(2 * d.Rout).toFixed(0)}mm vol=${(aL.volume / 1000).toFixed(0)}cm3`);
    const muat = Math.max(bx, by) <= Math.max(bed.x, bed.y) && Math.min(bx, by) <= Math.min(bed.x, bed.y) && bz <= bed.z;
    const pulau = items.reduce((s, it) => { if (it.info) { s.f += it.info.ditemukan; s.j += it.info.dijembatani; s.b += it.info.dibuang; s.g += it.info.gagal; } return s; }, { f: 0, j: 0, b: 0, g: 0 });
    const gi = g0.info || {};
    const global = { f: gi.ditemukan || 0, j: gi.dijembatani || 0, b: gi.dibuang || 0, g: gi.gagal || 0, atap: gi.roofSesudah !== undefined ? gi.roofSesudah : (g0.roofMm || 0), atapSebelum: g0.roofMm || 0, nStrut: gi.atapStrut || 0 };
    const tinggiDinding = d.Hform - cut * 10 / ppc;

    let h = `<div style="text-align:left;line-height:1.55;">`;
    h += `Ø luar <b>${(2 * d.Rout).toFixed(0)} mm</b> (poligon ${d.N} sisi) · Z optik: <b>${d.Zopt.toFixed(1)} mm</b> · tinggi dinding: <b>${tinggiDinding.toFixed(1)} mm</b>${pesanPangkas} · ujung tiang ${(body.poleTop - d.zPlateTop).toFixed(1)} mm di atas alas.<br/>`;
    h += `Badan: <b>${aB.tris.toLocaleString('id')}</b> segitiga, ${aB.shells.length} cangkang, <b>${(stlB.length / 1e6).toFixed(2)} MB</b>, ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm, volume ≈ ${(aB.volume / 1000).toFixed(0)} cm³. Watertight: <b style="color:${aB.watertight ? 'var(--accent)' : 'var(--red)'}">${aB.watertight ? 'LULUS' : 'GAGAL (' + aB.sisiTerbuka + ' sisi terbuka)'}</b>.<br/>`;
    h += `Tutup: ${aL.tris} segitiga, ${(stlL.length / 1e3).toFixed(0)} KB, watertight: <b>${aL.watertight ? 'LULUS' : 'GAGAL'}</b>.<br/>`;
    h += `Pulau pejal per sisi: ${pulau.f} ditemukan, ${pulau.j} dijembatani, ${pulau.b} dibuang · analisis keliling penuh: ${global.f} komponen tak tersambung ke dasar, ${global.j} dijembatani otomatis (penopang 1,2 mm), ${global.b} dibuang (< 1 mm²); atap lubang terpanjang ${global.atapSebelum.toFixed(1)} mm${P.atapMaks > 0 ? ` → <b>${global.atap.toFixed(1)} mm</b> setelah ${global.nStrut} penopang atap melingkar (maks ${P.atapMaks} mm)` : ' (penopang atap mati)'}.<br/>`;
    const u = lay.openings[0];
    h += `USB-C: z ${u.z0.toFixed(1)}–${u.z1.toFixed(1)} mm dari lantai${u.kantong ? `, kantong colokan ${u.kantong.w}×${(u.kantong.z1 - u.kantong.z0).toFixed(1)} mm sedalam ${lay.pocketDepth.toFixed(1)} mm` : ''} · bay baterai ${(lay.batInner.x1 - lay.batInner.x0).toFixed(1)}×${(lay.batInner.y1 - lay.batInner.y0).toFixed(1)} mm · jalur kabel ${lay.routes.length} rute, ${body.nTakik} takik · bentang alas ${lay.bentang.toFixed(0)} mm.<br/>`;
    h += `Cetak: badan dengan <b>sisi bawah rim di bed</b>; tutup rebah (counterbore menghadap bed).</div>`;
    const w = [...d.warn, ...lay.warn];
    if (!muat) w.push(`Badan ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm tidak muat di bed ${bed.x}×${bed.y}×${bed.z} mm.`);
    if (global.atap > Math.max(25, P.atapMaks * 1.25)) w.push(`Atap lubang datar sepanjang ${global.atap.toFixed(0)} mm: risiko melorot saat dicetak tegak. Aktifkan/perkecil “penopang atap” atau ubah gambar.`);
    if (global.g > 0) w.push(`${global.g} komponen pejal di keliling penuh gagal dijembatani — periksa gambar.`);
    if (pulau.g > 0) w.push(`${pulau.g} pulau per sisi gagal dijembatani.`);
    if (ppc < 50) w.push(`Resolusi ${ppc} px/cm kasar untuk STL (disarankan ≥ 50).`);
    if (body.mesh.warn.fallback) w.push(`Triangulasi memakai cadangan ${body.mesh.warn.fallback}× — periksa mesh di slicer.`);   // segitiga luas-nol (kolinear) sengaja dipertahankan demi sambungan tanpa celah
    if (!aB.watertight || !aL.watertight) w.push('Mesh tidak lolos uji watertight — jangan dicetak, laporkan.');
    info.innerHTML = h + w.map(kuning).join('');
    const lap = buatLaporanBulat({ P, d, lay, aB, aL, tinggiDinding, poleTop: body.poleTop, pulau, global, nTakik: body.nTakik, warn: w, ppc, cut });

    const id = `shadow-art-silinder-${Date.now()}`;
    const bB = new Blob([stlB], { type: 'model/stl' }), bL = new Blob([stlL], { type: 'model/stl' }), bT = new Blob([lap], { type: 'text/plain;charset=utf-8' });
    $('btnStlBadan').onclick = () => downloadBlobLink(bB, `${id}-badan.stl`);
    $('btnStlTutup').onclick = () => downloadBlobLink(bL, `${id}-tutup.stl`);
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
