/* Gambar sumber → buffer gelap Uint8 + pratinjau mask. */
export const MAX_DIM = 4000;
export const workCanvas = document.createElement('canvas');
export const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

export function buildSourceBuffers(img) {
  let w = img.naturalWidth, h = img.naturalHeight;
  if (Math.max(w, h) > MAX_DIM) {
    const s = MAX_DIM / Math.max(w, h);
    w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
  }
  workCanvas.width = w; workCanvas.height = h;
  workCtx.clearRect(0, 0, w, h);
  workCtx.drawImage(img, 0, 0, w, h);
  const imgData = workCtx.getImageData(0, 0, w, h);
  const px = imgData.data;
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < px.length; i += 4, p++) {
    const alpha = px[i + 3] / 255;
    const gray = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
    lum[p] = Math.round((1 - gray) * alpha * 255);
  }
  return { lum, w, h, imgData };
}

export function tampilkanPratinjauBiner(w, h, lum, imgData) {
  document.getElementById('previewCard').style.display = '';
  const em = document.getElementById('emptyPreview'); if (em) em.style.display = 'none';
  document.getElementById('previewMeta').textContent = `Mask Internal (${w}×${h}px)`;
  const canvas = document.getElementById('viewCanvas');
  canvas.width = w; canvas.height = h;
  const d = imgData.data;
  for (let i = 0; i < lum.length; i++) {
    const v = lum[i] >= 128 ? 20 : 255;
    d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  canvas.getContext('2d').putImageData(imgData, 0, 0);
}

