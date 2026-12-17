/* Ekspor 3D (STL) untuk persegi: badan terpadu + tutup terpisah. Glue UI di atas core/stl-box.js. */
import { showToast, downloadBlobLink } from './core/util.js';
import { buildSourceBuffers } from './core/image.js';
import { jalankanPool } from './core/pool.js';
import { pangkasTinggiSeragam } from './core/trim.js';
import { toStl, analisisMesh } from './core/mesh.js';
import { $, num, isiDefault, bacaParameter, merah, kuning } from './core/stl-ui.js';
import { turunkan, susunRuang, rencanaDinding, bangunBadan, bangunTutup, buatLaporan } from './core/stl-box.js';

export function initStl({ getImage }) {
  isiDefault();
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
    const mid = items.filter(it => it.roofMm !== undefined);
    const atapSebelum = Math.max(0, ...mid.map(it => it.roofMm));
    const atap = Math.max(0, ...mid.map(it => it.roofSesudah !== undefined ? it.roofSesudah : it.roofMm));
    const nStrut = mid.reduce((a, it) => a + (it.atapStrut || 0), 0);
    const tinggiDinding = d.Hform - cut * 10 / ppc;

    let h = `<div style="text-align:left;line-height:1.55;">`;
    h += `Z optik (lampu di atas alas): <b>${d.Zopt.toFixed(1)} mm</b> · tinggi dinding: <b>${tinggiDinding.toFixed(1)} mm</b>${pesanPangkas} · ujung tiang: <b>${(body.poleTop - d.zPlateTop).toFixed(1)} mm</b> di atas alas, LED ${P.ledSeat} mm di atas ujung.<br/>`;
    h += `Badan: <b>${aB.tris.toLocaleString('id')}</b> segitiga, ${aB.shells.length} cangkang, <b>${(stlB.length / 1e6).toFixed(2)} MB</b>, ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm, volume ≈ ${(aB.volume / 1000).toFixed(0)} cm³. Uji watertight: <b style="color:${aB.watertight ? 'var(--accent)' : 'var(--red)'}">${aB.watertight ? 'LULUS' : 'GAGAL (' + aB.sisiTerbuka + ' sisi terbuka)'}</b>.<br/>`;
    h += `Tutup: ${aL.tris} segitiga, ${(stlL.length / 1e3).toFixed(0)} KB, watertight: <b>${aL.watertight ? 'LULUS' : 'GAGAL'}</b>.<br/>`;
    h += `Pulau pejal: ${pulau.f} ditemukan, ${pulau.j} dijembatani (lebar 1,2 mm), ${pulau.b} dibuang (< 1 mm²).<br/>`;
    h += `Dinding dibuat <b>${d.slabs} lapis</b> sepanjang tebal ${P.tPanel} mm (lubang searah sinar), tiap lapis dihitung di bidangnya sendiri.<br/>`;
    const usb = lay.openings[0];
    h += `USB-C: lubang ${(usb.x1 - usb.x0).toFixed(1)}×${(usb.z1 - usb.z0).toFixed(1)} mm pada tinggi ${usb.z0.toFixed(1)}–${usb.z1.toFixed(1)} mm dari lantai ruang${usb.kantong ? `, kantong colokan ${(usb.kantong.x1 - usb.kantong.x0).toFixed(0)}×${(usb.kantong.z1 - usb.kantong.z0).toFixed(1)} mm sedalam ${lay.pocketDepth.toFixed(1)} mm` : ''}. Modul bertumpu rel ${P.rail} mm; ruang di atas modul ${(P.hRuang - lay.topModul).toFixed(1)} mm. Bay baterai ${(lay.batInner.x1 - lay.batInner.x0).toFixed(1)}×${(lay.batInner.y1 - lay.batInner.y0).toFixed(1)} mm.<br/>`;
    h += `Bentang atap lubang terpanjang: ${atapSebelum.toFixed(1)} mm${P.atapMaks > 0 ? ` → <b>${atap.toFixed(1)} mm</b> setelah ${nStrut} penopang atap (maks ${P.atapMaks} mm, lebar 1,2 mm)` : ' (penopang atap mati)'} · bentang alas di atas ruang rangkaian: ${lay.bentang.toFixed(0)} mm.<br/>`;
    h += `Cetak: badan berdiri dengan <b>sisi bawah rim di bed</b>; tutup rebah. Orientasi dinding sudah sesuai arah optik. Jalur kabel: ${lay.routes.length} rute dengan ${body.nTakik} takik di rusuk.`;
    h += `</div>`;
    const w = [...d.warn, ...lay.warn];
    if (!muat) w.push(`Badan ${bx.toFixed(0)}×${by.toFixed(0)}×${bz.toFixed(0)} mm tidak muat di bed ${bed.x}×${bed.y}×${bed.z} mm.`);
    if (atap > Math.max(25, P.atapMaks * 1.25)) w.push(`Atap lubang datar sepanjang ${atap.toFixed(0)} mm: risiko melorot saat dicetak tegak. Aktifkan/perkecil “penopang atap” atau ubah gambar.`);
    if (pulau.g > 0) w.push(`${pulau.g} pulau pejal gagal dijembatani — periksa gambar.`);
    if (ppc < 50) w.push(`Resolusi ${ppc} px/cm kasar untuk STL (disarankan ≥ 50).`);
    if (body.mesh.warn.fallback) w.push(`Triangulasi memakai cadangan ${body.mesh.warn.fallback}× — periksa mesh di slicer.`);   // segitiga luas-nol (kolinear) sengaja dipertahankan demi sambungan tanpa celah
    if (!aB.watertight || !aL.watertight) w.push('Mesh tidak lolos uji watertight — jangan dicetak, laporkan.');
    info.innerHTML = h + w.map(kuning).join('');
    const lap = buatLaporan({ P, d, lay, aB, aL, tinggiDinding, poleTop: body.poleTop, pulau, atap, atapSebelum, nStrut, nTakik: body.nTakik, warn: w, ppc, cut, Xcm, Ycm });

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
