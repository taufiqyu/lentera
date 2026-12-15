import { showToast, downloadBlobLink, fmtNum } from './core/util.js';
import { buildSourceBuffers, tampilkanPratinjauBiner } from './core/image.js';
import { loopsToPathD, traceLoops, canvasUkuranAman, renderItemKeKanvas } from './core/draw.js';
import { pngWithDpi } from './core/png.js';
import { buildZip } from './core/zip.js';
import { pangkasTinggiSeragam } from './core/trim.js';
import { jalankanPool } from './core/pool.js';
import { PdfDoc, PDF_PAGE_W, PDF_PAGE_H, tataLetakPotongan, gambarHalamanPotongan, gambarHalamanPetunjuk } from './core/pdf.js';
import { RASIO_RADIUS } from './core/constants.js';
import { initStl } from './silinder-stl.js';


/* ============================================================
   APLIKASI SILINDER (pola digulung di luar pipa, dibagi segmen)
   ============================================================ */
let loadedImage = null;
let dataRenderGlobal = null;   // alas (opsional): {pxW,pxH,wCmTotal,hCm,loops,disk}; { segments:[{index,pxW,pxH,wCmDesain,wCmTotal,hCm,loops,solid}], nSegmen, radiusCm, circumferenceCm, hCm, tabLemCm, ppc, Z }

const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
fileInput.addEventListener('change', e => { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
document.getElementById('btnChange').addEventListener('click', () => fileInput.click());
document.getElementById('btnProses').addEventListener('click', jalankanRender);
document.getElementById('btnPng').addEventListener('click', () => exportPaketZIP('png'));
document.getElementById('btnSvg').addEventListener('click', () => exportPaketZIP('svg'));
document.getElementById('btnPdf').addEventListener('click', exportPdfA4);

dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
dropzone.addEventListener('drop', e => {
  e.preventDefault(); dropzone.classList.remove('drag');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
});
document.getElementById('renderRes').addEventListener('input', e => document.getElementById('resVal').textContent = e.target.value);

// Sinkronkan diameter <-> keliling saat metode diganti, supaya tidak ada nilai basi
document.getElementById('metodeUkur').addEventListener('change', e => {
  const r = ambilRadiusCm();
  const isDiameter = e.target.value === 'diameter';
  document.getElementById('fieldDiameter').style.display = isDiameter ? '' : 'none';
  document.getElementById('fieldKeliling').style.display = isDiameter ? 'none' : '';
  if (!isNaN(r) && r > 0) {
    if (isDiameter) document.getElementById('diameterCm').value = (r * 2).toFixed(2);
    else document.getElementById('kelilingCm').value = (2 * Math.PI * r).toFixed(2);
  }
  perbaruiPratinjauTinggiPanel();
});

function loadFile(file) {
  if (!file.type.startsWith('image/')) { showToast('File harus berupa gambar', true); return; }
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      loadedImage = img;
      document.getElementById('btnProses').disabled = false;
      document.getElementById('btnStl').disabled = false;
      document.getElementById('thumbImg').src = e.target.result;
      document.getElementById('fname').textContent = file.name;
      document.getElementById('fmeta').textContent = `${img.naturalWidth}×${img.naturalHeight}px`;
      document.getElementById('dropzone').style.display = 'none';
      document.getElementById('fileCard').classList.add('show');
      if (img.naturalWidth !== img.naturalHeight) showToast('Peringatan: gambar tidak 1:1, idealnya persegi', true);
      else showToast('Gambar dimuat — atur dimensi lalu tekan Render');
    };
    img.onerror = () => showToast('Gagal membaca gambar', true);
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

function ambilRadiusCm() {
  const metode = document.getElementById('metodeUkur').value;
  if (metode === 'diameter') {
    const d = parseFloat(document.getElementById('diameterCm').value);
    return isNaN(d) ? NaN : d / 2;
  }
  const k = parseFloat(document.getElementById('kelilingCm').value);
  return isNaN(k) ? NaN : k / (2 * Math.PI);
}

function hitungTinggiPanelSilinder(Z, radiusCm) {
  const R = RASIO_RADIUS * Z;
  if (!(R > 0) || radiusCm >= R) return { tinggiMentah: 0, seragam: 0, R };
  const tinggiMentah = Z * (1 - radiusCm / R);
  return { tinggiMentah, seragam: Math.ceil(tinggiMentah), R };
}

function perbaruiPratinjauTinggiPanel() {
  const Z = parseFloat(document.getElementById('dimZ').value);
  const radiusCm = ambilRadiusCm();
  const info = document.getElementById('tinggiPanelInfo');
  if ([Z, radiusCm].some(v => isNaN(v)) || Z <= 0 || radiusCm <= 0) {
    info.innerHTML = 'Isi semua dimensi dengan angka positif untuk melihat estimasi.';
    return null;
  }
  const keliling = 2 * Math.PI * radiusCm, diameter = radiusCm * 2;
  const hasil = hitungTinggiPanelSilinder(Z, radiusCm);
  if (hasil.seragam <= 0) {
    info.innerHTML = `<b style="color:var(--red)">Radius bayangan (R=${hasil.R.toFixed(1)}cm) lebih kecil dari radius pipa — bayangan tidak menjangkau dinding. Perbesar Z atau pakai pipa lebih kecil.</b>`;
    return null;
  }
  info.innerHTML = `Diameter: <b>${diameter.toFixed(1)}cm</b> · Keliling: <b>${keliling.toFixed(1)}cm</b> · Radius bayangan maks (R = ${RASIO_RADIUS}×Z): <b>${hasil.R.toFixed(1)}cm</b>.<br/>Batas tinggi panel (rumus): <b style="color:var(--accent)">${hasil.seragam} cm</b> — dipangkas otomatis setelah render bila opsi pangkas aktif.`;
  return { ...hasil, radiusCm, keliling, diameter };
}
['dimZ', 'diameterCm', 'kelilingCm'].forEach(id => document.getElementById(id).addEventListener('input', perbaruiPratinjauTinggiPanel));
perbaruiPratinjauTinggiPanel();

async function jalankanRender() {
  if (!loadedImage) return;
  const Z = parseFloat(document.getElementById('dimZ').value);
  const radiusCm = ambilRadiusCm();
  const ppc = parseInt(document.getElementById('renderRes').value, 10);
  const tabLemCm = Math.max(0, parseFloat(document.getElementById('tabLemCm').value) || 0);
  const lanjutkan = document.getElementById('lanjutkanPola').checked;
  const aktifkanAlas = document.getElementById('aktifkanAlas').checked;
  let nSegmen = Math.max(1, Math.round(parseFloat(document.getElementById('jumlahSegmen').value) || 1));

  if ([Z, radiusCm].some(v => isNaN(v)) || Z <= 0 || radiusCm <= 0) { showToast('Periksa kembali Z dan ukuran pipa', true); return; }
  const hasilTinggi = perbaruiPratinjauTinggiPanel();
  if (!hasilTinggi || hasilTinggi.seragam <= 0) { showToast('Tinggi panel tidak valid — periksa dimensi & ukuran pipa', true); return; }
  const panelH = hasilTinggi.seragam;
  const circ = 2 * Math.PI * radiusCm;
  const totalPx = Math.round(circ * ppc);
  const tabPx = Math.round(tabLemCm * ppc);
  const maxSeg = Math.max(1, Math.floor(circ / 2));       // minimal ±2 cm per segmen
  if (nSegmen > maxSeg) { nSegmen = maxSeg; document.getElementById('jumlahSegmen').value = nSegmen; showToast(`Jumlah segmen dibatasi ${maxSeg} (min. 2 cm per segmen)`, true); }

  const btn = document.getElementById('btnProses');
  btn.disabled = true; btn.textContent = '⏳ Menyiapkan...';
  ['btnPng', 'btnSvg', 'btnPdf'].forEach(id => document.getElementById(id).disabled = true);

  try {
    const src = buildSourceBuffers(loadedImage);
    tampilkanPratinjauBiner(src.w, src.h, src.lum, src.imgData);

    const R = RASIO_RADIUS * Z;
    const cfg = { w: src.w, h: src.h, Z, radius: radiusCm, panelH, ppc, scale: (2 * R) / src.w, cx0: (src.w - 1) / 2, cy0: (src.h - 1) / 2, circ, totalPx };
    const pxH = Math.round(panelH * ppc);
    const batas = [];
    for (let i = 0; i <= nSegmen; i++) batas.push(Math.round(i * totalPx / nSegmen));
    const tasks = [];
    for (let i = 0; i < nSegmen; i++) {
      const segLen = batas[i + 1] - batas[i];
      tasks.push({ index: i + 1, segStart: batas[i], segLen, tabPx, lanjutkan, pxW: segLen + tabPx, pxH });
    }

    if (aktifkanAlas) {
      const dPx = Math.round(2 * radiusCm * ppc);
      tasks.push({ kind: 'alas', index: 0, pxW: dPx, pxH: dPx });
    }

    const hasil = await jalankanPool({
      workerUrl: new URL('./workers/silinder.worker.js', import.meta.url), cfg, lum: src.lum, tasks,
      onProgress: (d, n) => { btn.textContent = `⏳ Memproses ${d}/${n} segmen...`; }
    });

    const padMm = Math.max(0, parseFloat(document.getElementById('paddingMm').value) || 0);
    const pangkasAktif = document.getElementById('pangkasTinggi').checked;
    let tinggiAkhir = panelH, infoPangkas = '';
    if (pangkasAktif) {
      const r = pangkasTinggiSeragam(hasil.filter(it => it.kind !== 'alas'), ppc, padMm / 10);
      tinggiAkhir = r.pxH / ppc;
      if (r.cut > 0) infoPangkas = `Tinggi dipangkas ${panelH} → <b>${tinggiAkhir.toFixed(1)} cm</b> (titik hitam tertinggi + padding ${padMm} mm).<br/>`;
      else infoPangkas = 'Tinggi tidak bisa dipangkas (hitam menyentuh tepi atas panel).<br/>';
    }
    let totalSolid = 0;
    const itemAlas = hasil.find(it => it.kind === 'alas');
    const alas = itemAlas ? { index: 0, pxW: itemAlas.pxW, pxH: itemAlas.pxH, wCmDesain: itemAlas.pxW / ppc, wCmTotal: itemAlas.pxW / ppc, hCm: itemAlas.pxH / ppc, loops: itemAlas.loops, disk: true } : null;
    const segments = hasil.filter(it => it.kind !== 'alas').map(it => {
      totalSolid += it.solid;
      return { index: it.index, pxW: it.pxW, pxH: it.pxH, wCmDesain: (it.pxW - tabPx) / ppc, wCmTotal: it.pxW / ppc, hCm: tinggiAkhir, loops: it.loops };
    });
    dataRenderGlobal = { alas, segments, nSegmen, radiusCm, circumferenceCm: circ, hCm: tinggiAkhir, hRumus: panelH, pangkas: pangkasAktif, padMm, tabLemCm: tabPx / ppc, ppc, Z };

    document.getElementById('emptyPreview').style.display = 'none';
    let html = '';
    segments.forEach(s => {
      html += `<div class="stage-card"><div class="stage-head"><div class="stage-name">SEGMEN ${s.index}/${nSegmen}</div><div class="stage-meta">${s.wCmTotal.toFixed(1)} × ${s.hCm.toFixed(1)} cm</div></div><div class="canvas-stage" id="pv-${s.index}"></div></div>`;
    });
    if (alas) html += `<div class="stage-card"><div class="stage-head"><div class="stage-name">ALAS (CAKRAM)</div><div class="stage-meta">Ø ${alas.wCmTotal.toFixed(1)} cm</div></div><div class="canvas-stage" id="pv-alas"></div></div>`;
    document.getElementById('polaPreviewArea').innerHTML = html;
    segments.forEach(s => document.getElementById('pv-' + s.index).appendChild(renderItemKeKanvas(s, '#14171c', 1400)));
    if (alas) document.getElementById('pv-alas').appendChild(renderItemKeKanvas(alas, '#14171c', 700));

    const infoTab = tabPx > 0 ? `Tab lem tiap sambungan: ${(tabPx / ppc).toFixed(1)}cm.<br/>` : '';
    const infoAlas = alas ? `Panel Alas aktif (cakram Ø ${alas.wCmTotal.toFixed(1)}cm, mengikuti diameter luar).<br/>` : '';
    const infoSegmen = nSegmen > 1 ? `Dipecah jadi <b>${nSegmen} segmen</b>.<br/>` : '';
    document.getElementById('metaInfo').innerHTML = `Render selesai pada <b>${ppc} px/cm</b> (kontur subpiksel).<br/>Diameter: <b>${(radiusCm * 2).toFixed(1)}cm</b> — Keliling: <b>${circ.toFixed(1)}cm</b> — Tinggi panel: <b>${tinggiAkhir.toFixed(1)}cm</b>.<br/>${infoPangkas}${infoSegmen}${infoTab}${infoAlas}Total area pejal: <b>~${(totalSolid / (ppc * ppc)).toFixed(2)} cm²</b>`;
    ['btnPng', 'btnSvg', 'btnPdf'].forEach(id => document.getElementById(id).disabled = false);
    showToast('Pola silinder berhasil diproses!');
  } catch (err) {
    console.error(err);
    showToast('Render gagal: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚙ Deteksi & Render Pola Silinder';
  }
}

function generateSvgString(item) {
  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${item.pxW} ${item.pxH}" width="${item.wCmTotal.toFixed(3)}cm" height="${item.hCm.toFixed(3)}cm" preserveAspectRatio="none">
  <path d="${loopsToPathD(item.loops)}" fill="#14171c" stroke="none" fill-rule="evenodd"/>${item.disk ? `
  <circle cx="${item.pxW / 2}" cy="${item.pxH / 2}" r="${item.pxW / 2}" fill="none" stroke="#14171c" stroke-width="1"/>` : ''}
</svg>`;
}

async function exportPaketZIP(tipe) {
  if (!dataRenderGlobal) return;
  const { alas, segments, nSegmen, radiusCm, circumferenceCm, hCm, tabLemCm, ppc } = dataRenderGlobal;
  showToast(`Mempersiapkan ${tipe.toUpperCase()}...`);
  const uniqueId = `shadow-art-silinder-${Date.now()}`;
  const files = [];
  try {
    if (tipe === 'png') {
      for (const s of segments) {
        if (!canvasUkuranAman(s.pxW, s.pxH)) { showToast(`Segmen ${s.index} terlalu besar untuk PNG — tambah segmen, pakai SVG/PDF, atau turunkan resolusi`, true); continue; }
        files.push({ name: `${uniqueId}/segmen-${s.index}.png`, data: await pngWithDpi(renderItemKeKanvas(s, '#14171c'), s.pxW / s.wCmTotal) });
      }
    } else {
      for (const s of segments) files.push({ name: `${uniqueId}/segmen-${s.index}.svg`, data: generateSvgString(s) });
    }
    if (alas) {
      if (tipe === 'png') {
        if (canvasUkuranAman(alas.pxW, alas.pxH)) files.push({ name: `${uniqueId}/alas.png`, data: await pngWithDpi(renderItemKeKanvas(alas, '#14171c'), alas.pxW / alas.wCmTotal) });
      } else files.push({ name: `${uniqueId}/alas.svg`, data: generateSvgString(alas) });
    }
    files.push({
      name: `${uniqueId}/info.txt`,
      data: `Shadow Art Silinder\nJumlah segmen: ${nSegmen}\nDiameter pipa: ${(radiusCm * 2).toFixed(2)} cm\nKeliling: ${circumferenceCm.toFixed(2)} cm\nTab lem tiap sambungan: ${tabLemCm.toFixed(2)} cm\nTinggi panel: ${hCm} cm\nResolusi: ${ppc} px/cm\nOrientasi: pola menghadap KE LUAR pipa, tepi bawah pola = dasar pipa (lantai).\n${alas ? `Alas: cakram Ø ${alas.wCmTotal.toFixed(2)} cm (diameter luar, tanpa potongan tebal dinding).\n` : ''}`
    });
    downloadBlobLink(buildZip(files), `${uniqueId}-${tipe}.zip`);
    showToast(`${tipe.toUpperCase()} (ZIP) berhasil diunduh!`);
  } catch (err) {
    console.error(err);
    showToast('Gagal membuat ' + tipe.toUpperCase() + ': ' + err.message, true);
  }
}

async function exportPdfA4() {
  if (!dataRenderGlobal) return;
  showToast('Menyusun PDF A4 vektor...');
  try {
    const { alas, segments, nSegmen, radiusCm, circumferenceCm, hCm, tabLemCm, hRumus, pangkas, padMm } = dataRenderGlobal;
    const doc = new PdfDoc(PDF_PAGE_W, PDF_PAGE_H);
    const panels = segments.map(s => ({
      label: `SEGMEN ${s.index}/${nSegmen}`, wCm: s.wCmTotal, hCm: s.hCm,
      tabXcm: tabLemCm > 0 ? s.wCmDesain : 0,
      formId: doc.addForm(s.loops, s.pxW, s.pxH, s.wCmTotal, s.hCm)
    }));
    if (alas) panels.push({ label: 'ALAS', wCm: alas.wCmTotal, hCm: alas.hCm, disk: true, formId: doc.addForm(alas.loops, alas.pxW, alas.pxH, alas.wCmTotal, alas.hCm) });
    const pages = tataLetakPotongan(panels);
    const instruksi = [
      '1. Cetak dengan Skala "100%" / "Ukuran Sebenarnya", orientasi Landscape.',
      '2. JANGAN pilih "Fit to Page" — itu mengubah ukuran cetak.',
      '3. Ukur kotak kalibrasi 5×5 cm di bawah dengan penggaris sebelum digulung ke pipa.',
      '4. Panel besar dipecah jadi potongan; sambungkan dengan mencocokkan angka penanda ukur (cm) di tepi potongan.',
      tabLemCm > 0
        ? `5. Pola dibagi ${nSegmen} segmen. Rekatkan tab lem (${tabLemCm.toFixed(1)} cm, di kanan garis putus-putus) menimpa awal segmen berikutnya,`
        : (nSegmen > 1 ? `5. Pola dibagi ${nSegmen} segmen. Sambung ujung ke ujung berurutan mengelilingi pipa (tanpa tab lem).` : '5. Satu lembar melingkar penuh; kedua ujungnya bertemu (tanpa tab lem).'),
      ...(tabLemCm > 0 ? ['   berurutan mengelilingi pipa. Garis putus-putus = batas desain / tab lem.'] : []),
      '6. ORIENTASI: gulung dengan pola menghadap KE LUAR pipa; tepi bawah pola = dasar pipa (lantai). Pola terbaca kiri ke kanan.',
      '7. SANGAT DISARANKAN: ukur ulang keliling pipa dengan tali/pita sebelum memotong — diameter nominal PVC sering berbeda.'
    ];
    const nomor = () => instruksi.filter(l => /^\d+\./.test(l)).length + 1;
    if (pangkas) instruksi.push(`${nomor()}. Tinggi panel seragam = titik hitam tertinggi + padding ${padMm} mm (batas rumus ${hRumus} cm). Bagian atas yang dipangkas hanya berisi lubang.`);
    if (alas) {
      instruksi.push(`${nomor()}. Panel ALAS = cakram Ø ${alas.wCmTotal.toFixed(1)} cm (diameter luar pipa, tanpa potongan tebal dinding). Bukan hasil proyeksi:`);
      instruksi.push('   potongan langsung bagian tengah gambar, dilihat dari atas. Potong mengikuti garis lingkaran.');
    }
    gambarHalamanPetunjuk(doc, 'PANDUAN CETAK A4 LANDSCAPE — POLA SILINDER (SKALA 1:1)', instruksi,
      `Diameter pipa: ${(radiusCm * 2).toFixed(2)}cm  |  Keliling: ${circumferenceCm.toFixed(2)}cm  |  Segmen: ${nSegmen}  |  Tinggi panel: ${hCm}cm`, pages.length + 1);
    gambarHalamanPotongan(doc, panels, pages, (p, t) => (t.nCols > 1 || t.nRows > 1)
      ? `${p.label} [k${t.c + 1}/${t.nCols} b${t.r + 1}/${t.nRows}] ${t.tileW.toFixed(1)}×${t.tileH.toFixed(1)}cm`
      : `${p.label}  ${p.wCm.toFixed(1)}×${p.hCm.toFixed(1)}cm`);
    downloadBlobLink(await doc.toBlob(), `shadow-art-silinder-${Date.now()}-a4.pdf`);
    showToast('PDF A4 vektor berhasil diunduh!');
  } catch (err) {
    console.error(err);
    showToast('Gagal membuat PDF: ' + err.message, true);
  }
}

initStl({ getImage: () => loadedImage, getRadiusCm: () => ambilRadiusCm() });
