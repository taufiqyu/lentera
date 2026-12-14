import { showToast, downloadBlobLink, fmtNum } from './core/util.js';
import { buildSourceBuffers, tampilkanPratinjauBiner } from './core/image.js';
import { loopsToPathD, traceLoops, canvasUkuranAman, renderItemKeKanvas } from './core/draw.js';
import { pngWithDpi } from './core/png.js';
import { buildZip } from './core/zip.js';
import { pangkasTinggiSeragam } from './core/trim.js';
import { jalankanPool } from './core/pool.js';
import { PdfDoc, PDF_PAGE_W, PDF_PAGE_H, tataLetakPotongan, gambarHalamanPotongan, gambarHalamanPetunjuk } from './core/pdf.js';
import { RASIO_RADIUS } from './core/constants.js';
import { initStl } from './persegi-stl.js';


/* ============================================================
   APLIKASI PERSEGI (boks 4 dinding + Alas opsional)
   ============================================================ */
const sisiList = ['Atas', 'Bawah', 'Kanan', 'Kiri'];
const sisiColor = { Atas: '#5ec8ff', Bawah: '#ff7a7a', Kanan: '#7ee787', Kiri: '#c792ea', Alas: '#f5a623' };
let loadedImage = null;
let dataRenderGlobal = null;   // { Atas: {pxW,pxH,wCm,hCm,loops,solid}, ... }
let renderMeta = null;         // { Z, X, Y, ppc, panelH }

function daftarSisiEkspor() {
  return (dataRenderGlobal && dataRenderGlobal['Alas']) ? [...sisiList, 'Alas'] : sisiList;
}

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

function hitungTinggiPanelOtomatis(Z, X, Y) {
  const R = RASIO_RADIUS * Z;
  const dX = X / 2, dY = Y / 2;
  function tinggiUntuk(baseOffset) {
    if (!(R > 0) || baseOffset >= R) return 0;
    return Z * (1 - baseOffset / R);
  }
  const hAtasBawah = tinggiUntuk(dY);
  const hKiriKanan = tinggiUntuk(dX);
  return { hAtasBawah, hKiriKanan, seragam: Math.ceil(Math.max(hAtasBawah, hKiriKanan)) };
}

function perbaruiPratinjauTinggiPanel() {
  const Z = parseFloat(document.getElementById('dimZ').value);
  const X = parseFloat(document.getElementById('dimX').value);
  const Y = parseFloat(document.getElementById('dimY').value);
  const info = document.getElementById('tinggiPanelInfo');
  if ([Z, X, Y].some(v => isNaN(v)) || Z <= 0 || X <= 0 || Y <= 0) {
    info.innerHTML = 'Isi semua dimensi dengan angka positif untuk melihat estimasi tinggi panel.';
    return null;
  }
  const hasil = hitungTinggiPanelOtomatis(Z, X, Y);
  const R = RASIO_RADIUS * Z;
  if (hasil.seragam <= 0) {
    info.innerHTML = `<b style="color:var(--red)">Radius bayangan (R=${R.toFixed(1)}cm) lebih kecil dari setengah dimensi bingkai — bayangan tidak menjangkau panel. Perbesar Z atau perkecil X/Y.</b>`;
    return null;
  }
  info.innerHTML = `Radius bayangan maks (R = ${RASIO_RADIUS}×Z): <b>${R.toFixed(1)} cm</b>. Tinggi dibutuhkan — Atas/Bawah: <b>${hasil.hAtasBawah.toFixed(1)}cm</b>, Kiri/Kanan: <b>${hasil.hKiriKanan.toFixed(1)}cm</b>. Batas tinggi panel (rumus, dibulatkan ke atas): <b style="color:var(--accent)">${hasil.seragam} cm</b> — dipangkas otomatis setelah render bila opsi pangkas aktif.`;
  return hasil;
}
['dimZ', 'dimX', 'dimY'].forEach(id => document.getElementById(id).addEventListener('input', perbaruiPratinjauTinggiPanel));
perbaruiPratinjauTinggiPanel();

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

function kartuHtml(nama, warna, meta, idCanvas, kelas) {
  return `<div class="${kelas}">
    <div class="${kelas === 'side-card' ? 'side-head' : 'stage-head'}">
      <div class="${kelas === 'side-card' ? 'side-name' : 'stage-name'}"><span class="swatch" style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${warna};margin-right:6px;"></span>${nama}</div>
      <div class="${kelas === 'side-card' ? 'side-meta' : 'stage-meta'}">${meta}</div>
    </div>
    <div class="canvas-stage" id="${idCanvas}"></div>
  </div>`;
}

async function jalankanRender() {
  if (!loadedImage) return;
  const Z = parseFloat(document.getElementById('dimZ').value);
  const X = parseFloat(document.getElementById('dimX').value);
  const Y = parseFloat(document.getElementById('dimY').value);
  const ppc = parseInt(document.getElementById('renderRes').value, 10);
  const ketebalanCm = Math.max(0, (parseFloat(document.getElementById('ketebalanMm').value) || 0) / 10);
  const aktifkanAlas = document.getElementById('aktifkanAlas').checked;

  if ([Z, X, Y].some(v => isNaN(v)) || Z <= 0 || X <= 0 || Y <= 0) { showToast('Periksa kembali dimensi Z, X, Y', true); return; }
  if (Y - 2 * ketebalanCm < 1) { showToast('Ketebalan papan terlalu besar dibanding panjang Y', true); return; }
  const hasilTinggi = perbaruiPratinjauTinggiPanel();
  if (!hasilTinggi || hasilTinggi.seragam <= 0) { showToast('Tinggi panel tidak valid — periksa dimensi bingkai', true); return; }
  const panelH = hasilTinggi.seragam;

  const btn = document.getElementById('btnProses');
  btn.disabled = true; btn.textContent = '⏳ Menyiapkan...';
  ['btnPng', 'btnSvg', 'btnPdf'].forEach(id => document.getElementById(id).disabled = true);

  try {
    const src = buildSourceBuffers(loadedImage);
    tampilkanPratinjauBiner(src.w, src.h, src.lum, src.imgData);

    const R = RASIO_RADIUS * Z;
    const cfg = { w: src.w, h: src.h, Z, X, Y, panelH, ppc, scale: (2 * R) / src.w, cx0: (src.w - 1) / 2, cy0: (src.h - 1) / 2 };
    const pxH = Math.round(panelH * ppc);
    const insetPx = Math.round(ketebalanCm * ppc);
    const tasks = sisiList.map(side => {
      const nominal = (side === 'Atas' || side === 'Bawah') ? X : Y;
      const inset = (side === 'Kiri' || side === 'Kanan') ? insetPx : 0;
      const pxWFull = Math.round(nominal * ppc);
      return { kind: 'wall', side, name: side, wNom: nominal, insetPx: inset, pxW: Math.max(1, pxWFull - 2 * inset), pxH };
    });
    if (aktifkanAlas) tasks.push({ kind: 'alas', name: 'Alas', pxW: Math.round(X * ppc), pxH: Math.round(Y * ppc) });
    const urut = tasks.slice().sort((a, b) => b.pxW * b.pxH - a.pxW * a.pxH);

    const hasil = await jalankanPool({
      workerUrl: new URL('./workers/persegi.worker.js', import.meta.url), cfg, lum: src.lum, tasks: urut,
      onProgress: (d, n) => { btn.textContent = `⏳ Memproses ${d}/${n} panel...`; }
    });

    let tinggiAkhir = panelH, infoPangkas = '';
    const padMm = Math.max(0, parseFloat(document.getElementById('paddingMm').value) || 0);
    const pangkasAktif = document.getElementById('pangkasTinggi').checked;
    if (pangkasAktif) {
      const r = pangkasTinggiSeragam(hasil.filter(it => it.name !== 'Alas'), ppc, padMm / 10);
      tinggiAkhir = r.pxH / ppc;
      if (r.cut > 0) infoPangkas = `Tinggi dipangkas ${panelH} → <b>${tinggiAkhir.toFixed(1)} cm</b> (titik hitam tertinggi + padding ${padMm} mm).<br/>`;
      else infoPangkas = 'Tinggi tidak bisa dipangkas (hitam menyentuh tepi atas panel).<br/>';
    }
    const hasilSisi = {};
    let totalSolid = 0;
    hasil.forEach(item => {
      const nm = item.name;
      let wCm, hCm;
      if (nm === 'Alas') { wCm = X; hCm = Y; }
      else if (nm === 'Kiri' || nm === 'Kanan') { wCm = insetPx > 0 ? Y - 2 * ketebalanCm : Y; hCm = tinggiAkhir; }
      else { wCm = X; hCm = tinggiAkhir; }
      hasilSisi[nm] = { pxW: item.pxW, pxH: item.pxH, wCm, hCm, loops: item.loops, solid: item.solid };
      totalSolid += item.solid;
    });
    dataRenderGlobal = hasilSisi;
    renderMeta = { Z, X, Y, ppc, panelH: tinggiAkhir, hRumus: panelH, pangkas: pangkasAktif, padMm };

    let html = '<div class="preview-grid">';
    sisiList.forEach(s => {
      const it = hasilSisi[s];
      html += kartuHtml(s.toUpperCase(), sisiColor[s], `${it.wCm.toFixed(1)} × ${it.hCm.toFixed(1)} cm`, 'pv-' + s, 'side-card');
    });
    html += '</div>';
    if (hasilSisi.Alas) {
      const it = hasilSisi.Alas;
      html += kartuHtml('ALAS (DASAR BOKS)', sisiColor.Alas, `${it.wCm.toFixed(1)} × ${it.hCm.toFixed(1)} cm`, 'pv-Alas', 'stage-card');
    }
    document.getElementById('polaPreviewArea').innerHTML = html;
    daftarSisiEkspor().forEach(s => document.getElementById('pv-' + s).appendChild(renderItemKeKanvas(hasilSisi[s], '#000000', 700)));

    const infoSambungan = ketebalanCm > 0 ? `Kiri/Kanan dikompensasi tebal papan ${(ketebalanCm * 10).toFixed(1)}mm (sambungan polos).<br/>` : '';
    const infoAlas = hasilSisi.Alas ? `Panel Alas aktif (${X.toFixed(1)}×${Y.toFixed(1)}cm, mengisi blind spot tengah).<br/>` : '';
    document.getElementById('metaInfo').innerHTML = `Render selesai pada <b>${ppc} px/cm</b> (${Math.min(4, navigator.hardwareConcurrency || 2)} worker paralel, kontur subpiksel).<br/>Tinggi lampu (Z): <b>${Z}cm</b> — Tinggi panel seragam: <b>${tinggiAkhir.toFixed(1)}cm</b>.<br/>${infoPangkas}${infoSambungan}${infoAlas}Total area pejal: <b>~${(totalSolid / (ppc * ppc)).toFixed(2)} cm²</b>`;
    ['btnPng', 'btnSvg', 'btnPdf'].forEach(id => document.getElementById(id).disabled = false);
    showToast('Siluet berhasil diproses!');
  } catch (err) {
    console.error(err);
    showToast('Render gagal: ' + err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚙ Deteksi & Render Siluet';
  }
}

/* ---------- SVG ---------- */
function generateSvgString(item) {
  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${item.pxW} ${item.pxH}" width="${item.wCm.toFixed(3)}cm" height="${item.hCm.toFixed(3)}cm" preserveAspectRatio="none">
  <path d="${loopsToPathD(item.loops)}" fill="#14171c" stroke="none" fill-rule="evenodd"/>
</svg>`;
}

const MANUAL_LINES = [
  'Petunjuk Penting Perakitan Panel:',
  '1. Struktur ini berbasis Inverse Projection (proyeksi balik dari sebuah titik lampu).',
  '2. Z adalah TINGGI LAMPU dari lantai boks, BUKAN tinggi panel dinding.',
  '3. Tinggi panel seragam: batas rumus radius bayangan (R = 4 × Z), dipangkas ke titik hitam tertinggi + padding bila opsi aktif.',
  '4. Panel ATAS & BAWAH sejajar lebar rangka (X), panel KIRI & KANAN sejajar panjang rangka (Y).',
  '5. ORIENTASI: pola tiap panel harus terbaca benar (tidak cermin) bila dilihat dari DALAM boks (sisi menghadap lampu).',
  '   Tepi bawah panel menempel di lantai boks.',
  '6. Titik lampu LED tepat di tengah koordinat (X/2, Y/2) pada ketinggian Z dari lantai.'
];

function buatKanvasGambarTeknik() {
  const { Z, X, Y, panelH: H } = renderMeta;
  const bp = document.createElement('canvas');
  bp.width = 2000; bp.height = 1600;
  const ctx = bp.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, bp.width, bp.height);
  ctx.lineWidth = 2; ctx.strokeStyle = '#262b33'; ctx.strokeRect(20, 20, bp.width - 40, bp.height - 40);
  ctx.fillStyle = '#0b0d10'; ctx.font = 'bold 36px "IBM Plex Sans", sans-serif';
  ctx.fillText('SHADOW ART BLUEPRINT — RENCANA MANUFAKTUR CETAKAN', 50, 80);
  ctx.fillStyle = '#565d68'; ctx.font = '16px "IBM Plex Mono", monospace';
  ctx.fillText(`ID Rencana: SHADOW-ART-${Date.now()}  |  Tinggi Lampu (Z): ${Z}cm  |  Tinggi Panel Seragam: ${H}cm  |  X:${X}cm, Y:${Y}cm`, 50, 115);
  ctx.beginPath(); ctx.moveTo(50, 140); ctx.lineTo(1950, 140); ctx.stroke();
  ctx.fillStyle = '#14171c'; ctx.font = 'italic 16px "IBM Plex Sans", sans-serif';
  let my = 175;
  MANUAL_LINES.forEach(l => { ctx.fillText(l, 50, my); my += 24; });

  const posLayout = {
    Atas: { x: 150, y: 400, wMax: 750, hMax: 450 }, Bawah: { x: 1050, y: 400, wMax: 750, hMax: 450 },
    Kiri: { x: 150, y: 960, wMax: 750, hMax: 450 }, Kanan: { x: 1050, y: 960, wMax: 750, hMax: 450 }
  };
  sisiList.forEach(side => {
    const p = dataRenderGlobal[side], box = posLayout[side];
    const s = Math.min(box.wMax / p.pxW, box.hMax / p.pxH);
    const dw = p.pxW * s, dh = p.pxH * s;
    ctx.lineWidth = 1; ctx.strokeStyle = sisiColor[side]; ctx.strokeRect(box.x, box.y, dw, dh);
    ctx.save(); ctx.translate(box.x, box.y);
    ctx.fillStyle = '#0e1114'; traceLoops(ctx, p.loops, s); ctx.fill('evenodd');
    ctx.restore();
    ctx.fillStyle = '#0b0d10'; ctx.font = 'bold 20px "IBM Plex Mono", monospace';
    ctx.fillText(`PANEL ${side.toUpperCase()}`, box.x, box.y - 35);
    ctx.fillStyle = '#565d68'; ctx.font = '15px "IBM Plex Mono", monospace';
    ctx.fillText(`Dimensi: ${p.wCm.toFixed(1)} cm × ${p.hCm.toFixed(1)} cm  (${p.pxW}×${p.pxH}px)`, box.x, box.y - 12);
    ctx.strokeStyle = '#8b929e'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(box.x, box.y + dh + 15); ctx.lineTo(box.x + dw, box.y + dh + 15); ctx.stroke();
    ctx.fillText(`${p.wCm.toFixed(1)} cm`, box.x + dw / 2 - 25, box.y + dh + 35);
    ctx.beginPath(); ctx.moveTo(box.x + dw + 15, box.y); ctx.lineTo(box.x + dw + 15, box.y + dh); ctx.stroke();
    ctx.fillText(`${p.hCm.toFixed(1)} cm`, box.x + dw + 25, box.y + dh / 2 + 5);
  });
  ctx.fillStyle = '#8b929e'; ctx.font = '12px "IBM Plex Mono", monospace';
  ctx.fillText('Shadow Art Engine — blueprint otomatis', 50, 1550);
  return bp;
}

function xmlEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function buatSvgGambarTeknik() {
  const { Z, X, Y, panelH: H } = renderMeta;
  const posLayout = {
    Atas: { x: 100, y: 380, wMax: 700, hMax: 400 }, Bawah: { x: 1000, y: 380, wMax: 700, hMax: 400 },
    Kiri: { x: 100, y: 980, wMax: 700, hMax: 400 }, Kanan: { x: 1000, y: 980, wMax: 700, hMax: 400 }
  };
  let inner = '';
  sisiList.forEach(side => {
    const p = dataRenderGlobal[side], box = posLayout[side];
    const s = Math.min(box.wMax / p.pxW, box.hMax / p.pxH);
    const dw = p.pxW * s, dh = p.pxH * s;
    inner += `
  <text x="${box.x}" y="${box.y - 35}" font-family="monospace" font-size="22" font-weight="bold" fill="#0b0d10">PANEL ${side.toUpperCase()}</text>
  <text x="${box.x}" y="${box.y - 12}" font-family="monospace" font-size="15" fill="#565d68">Dimensi Fisik: ${p.wCm.toFixed(1)} cm x ${p.hCm.toFixed(1)} cm</text>
  <rect x="${box.x}" y="${box.y}" width="${dw}" height="${dh}" fill="none" stroke="${sisiColor[side]}" stroke-width="2"/>
  <g transform="translate(${box.x},${box.y}) scale(${s})"><path d="${loopsToPathD(p.loops)}" fill="#14171c" stroke="none" fill-rule="evenodd"/></g>
  <line x1="${box.x}" y1="${box.y + dh + 15}" x2="${box.x + dw}" y2="${box.y + dh + 15}" stroke="#8b929e"/>
  <text x="${box.x + dw / 2 - 25}" y="${box.y + dh + 35}" font-family="sans-serif" font-size="14" fill="#565d68">${p.wCm.toFixed(1)} cm</text>
  <line x1="${box.x + dw + 15}" y1="${box.y}" x2="${box.x + dw + 15}" y2="${box.y + dh}" stroke="#8b929e"/>
  <text x="${box.x + dw + 25}" y="${box.y + dh / 2 + 5}" font-family="sans-serif" font-size="14" fill="#565d68">${p.hCm.toFixed(1)} cm</text>`;
  });
  const manual = MANUAL_LINES.map((l, i) => `<text x="50" y="${175 + i * 24}" font-family="sans-serif" font-size="15" ${i === 0 ? 'font-weight="bold" ' : ''}fill="#14171c" xml:space="preserve">${xmlEsc(l)}</text>`).join('\n  ');
  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 1600" width="2000" height="1600">
  <rect width="100%" height="100%" fill="#ffffff" stroke="#262b33" stroke-width="4"/>
  <text x="50" y="80" font-family="sans-serif" font-size="36" font-weight="bold" fill="#0b0d10">SHADOW ART BLUEPRINT — RENCANA MANUFAKTUR VEKTOR</text>
  <text x="50" y="115" font-family="monospace" font-size="16" fill="#565d68">ID Rencana: SHADOW-ART-SVG-${Date.now()}  |  Tinggi Lampu (Z): ${Z}cm  |  Tinggi Panel Seragam: ${H}cm  |  X:${X}cm, Y:${Y}cm</text>
  <line x1="50" y1="140" x2="1950" y2="140" stroke="#262b33" stroke-width="2"/>
  ${manual}
  ${inner}
</svg>`;
}

/* ---------- Ekspor ZIP ---------- */
async function exportPaketZIP(tipe) {
  if (!dataRenderGlobal) return;
  showToast(`Mempersiapkan paket ${tipe.toUpperCase()}...`);
  const uniqueId = `shadow-art-${Date.now()}`;
  const files = [];
  try {
    if (tipe === 'png') {
      for (const side of daftarSisiEkspor()) {
        const item = dataRenderGlobal[side];
        if (!canvasUkuranAman(item.pxW, item.pxH)) { showToast(`Panel ${side} terlalu besar untuk PNG — pakai SVG/PDF atau turunkan resolusi`, true); continue; }
        const bytes = await pngWithDpi(renderItemKeKanvas(item, '#14171c'), item.pxW / item.wCm);
        files.push({ name: `${uniqueId}/panel-${side.toLowerCase()}.png`, data: bytes });
      }
      files.push({ name: `${uniqueId}/panduan-teknis-manufaktur.png`, data: await pngWithDpi(buatKanvasGambarTeknik(), 96 / 2.54) });
    } else {
      for (const side of daftarSisiEkspor()) files.push({ name: `${uniqueId}/panel-${side.toLowerCase()}.svg`, data: generateSvgString(dataRenderGlobal[side]) });
      files.push({ name: `${uniqueId}/panduan-teknis-manufaktur.svg`, data: buatSvgGambarTeknik() });
    }
    downloadBlobLink(buildZip(files), `${uniqueId}-paket-${tipe}.zip`);
    showToast(`Paket ${tipe.toUpperCase()} berhasil diunduh!`);
  } catch (err) {
    console.error(err);
    showToast('Gagal membuat paket ' + tipe.toUpperCase() + ': ' + err.message, true);
  }
}

/* ---------- PDF A4 vektor ---------- */
async function exportPdfA4() {
  if (!dataRenderGlobal) return;
  showToast('Menyusun PDF A4 vektor...');
  try {
    const doc = new PdfDoc(PDF_PAGE_W, PDF_PAGE_H);
    const panels = daftarSisiEkspor().map(side => {
      const it = dataRenderGlobal[side];
      return { label: side.toUpperCase(), wCm: it.wCm, hCm: it.hCm, formId: doc.addForm(it.loops, it.pxW, it.pxH, it.wCm, it.hCm) };
    });
    const pages = tataLetakPotongan(panels);
    const instruksi = [
      '1. Cetak dengan Skala "100%" / "Ukuran Sebenarnya" (Actual Size), orientasi Landscape.',
      '2. JANGAN pilih "Fit to Page" / "Sesuaikan ke Halaman" — itu mengubah ukuran cetak.',
      '3. Ukur kotak kalibrasi di bawah dengan penggaris sebelum memotong kertas.',
      '4. Jika bukan 5 cm × 5 cm, printer/aplikasi masih menskalakan otomatis — matikan pengepasan halaman.',
      '5. Panel disusun berdampingan hemat kertas. Panel besar dipecah jadi potongan; sambungkan dengan',
      '   mencocokkan angka penanda ukur (cm, diukur dari kiri/atas panel utuh) di tepi tiap potongan.',
      '6. ORIENTASI: pola tiap panel harus terbaca benar (tidak cermin) bila dilihat dari DALAM boks (sisi menghadap lampu).',
      '   Tepi bawah panel menempel di lantai boks.',
      renderMeta.pangkas
        ? `7. Tinggi panel seragam = titik hitam tertinggi + padding ${renderMeta.padMm} mm (batas rumus ${renderMeta.hRumus} cm). Bagian atas yang dipangkas hanya berisi lubang.`
        : '7. Tinggi panel dihitung otomatis dari geometri radius bayangan — bukan sama dengan tinggi lampu (Z).'
    ];
    if (dataRenderGlobal.Alas) {
      instruksi.push('8. Panel ALAS bukan hasil proyeksi bayangan — potongan langsung bagian tengah gambar (dilihat dari atas),');
      instruksi.push('   dipasang di dasar boks untuk mengisi blind spot di sekitar tiang lampu.');
    }
    const { Z, X, Y, panelH } = renderMeta;
    gambarHalamanPetunjuk(doc, 'PANDUAN CETAK A4 LANDSCAPE — SKALA FISIK 1:1', instruksi,
      `Z lampu: ${Z}cm  |  X: ${X}cm  |  Y: ${Y}cm  |  Tinggi panel: ${panelH}cm`, pages.length + 1);
    gambarHalamanPotongan(doc, panels, pages, (p, t) => (t.nCols > 1 || t.nRows > 1)
      ? `${p.label} [k${t.c + 1}/${t.nCols} b${t.r + 1}/${t.nRows}] ${t.tileW.toFixed(1)}×${t.tileH.toFixed(1)}cm`
      : `${p.label}  ${p.wCm.toFixed(1)}×${p.hCm.toFixed(1)}cm`);
    downloadBlobLink(await doc.toBlob(), `shadow-art-${Date.now()}-panduan-cetak-a4.pdf`);
    showToast('PDF A4 vektor berhasil diunduh!');
  } catch (err) {
    console.error(err);
    showToast('Gagal membuat PDF: ' + err.message, true);
  }
}

initStl({ getImage: () => loadedImage });
