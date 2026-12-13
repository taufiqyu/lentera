/* PNG dengan metadata DPI (chunk pHYs). */
import { crc32 } from './crc.js';

export function pngWithDpi(canvas, pxPerCm) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) { reject(new Error('Gagal membuat PNG (kanvas terlalu besar?)')); return; }
      blob.arrayBuffer().then(ab => {
        const buf = new Uint8Array(ab);
        const pxPerMeter = Math.round(pxPerCm * 100);
        const data = new Uint8Array(9);
        const dv = new DataView(data.buffer);
        dv.setUint32(0, pxPerMeter); dv.setUint32(4, pxPerMeter); data[8] = 1;
        const typeBytes = new TextEncoder().encode('pHYs');
        const body = new Uint8Array(13);
        body.set(typeBytes, 0); body.set(data, 4);
        const chunk = new Uint8Array(21);
        const cdv = new DataView(chunk.buffer);
        cdv.setUint32(0, 9);
        chunk.set(typeBytes, 4); chunk.set(data, 8);
        cdv.setUint32(17, crc32(body));
        const insertPos = 33;   // 8 byte signature + 25 byte chunk IHDR
        const out = new Uint8Array(buf.length + chunk.length);
        out.set(buf.subarray(0, insertPos), 0);
        out.set(chunk, insertPos);
        out.set(buf.subarray(insertPos), insertPos + chunk.length);
        resolve(new Uint8Array(out));
      }).catch(reject);
    }, 'image/png');
  });
}

