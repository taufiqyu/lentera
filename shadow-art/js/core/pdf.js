/* PDF vektor A4 (penulis PDF minimal, tanpa dependensi). Satuan input = cm. */
/* ============================================================
   PDF VEKTOR (penulis PDF minimal; satuan input = cm, titik asal kiri-atas)
   ============================================================ */
export const PDF_K = 72 / 2.54;
export const WIN_ANSI = { 'Ø': 216, '×': 215, '—': 151, '–': 150, '²': 178, '°': 176, '·': 183, '≈': 126 };

export function pdfStr(s) {
  let o = '';
  for (const ch of String(s)) {
    let c = ch.charCodeAt(0);
    if (c > 127) c = WIN_ANSI[ch] || 63;
    if (c === 40 || c === 41 || c === 92) o += '\\' + String.fromCharCode(c);
    else if (c < 32 || c > 126) o += '\\' + c.toString(8).padStart(3, '0');
    else o += String.fromCharCode(c);
  }
  return o;
}

export function pdfTextWidth(s, size) {
  let w = 0;
  for (const ch of String(s)) w += /[0-9]/.test(ch) ? 0.556 : (ch === '.' ? 0.278 : (ch === ' ' ? 0.278 : 0.56));
  return w * size / PDF_K;   // cm
}

export async function deflateBytes(u8) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate');
    const w = cs.writable.getWriter();
    w.write(u8); w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  } catch (e) { return null; }
}

export class PdfDoc {
  constructor(pageWcm, pageHcm) {
    this.PW = pageWcm; this.PH = pageHcm;
    this.forms = []; this.pages = []; this.cur = null;
  }
  X(x) { return x * PDF_K; }
  Y(y) { return (this.PH - y) * PDF_K; }
  n(v) { return (Math.round(v * 100) / 100).toString(); }

  // Pola vektor sekali saja → dipakai ulang tiap potongan (Form XObject).
  // Skala x/y dihitung dari ukuran fisik (cm) agar ukuran cetak persis, terlepas dari pembulatan piksel.
  addForm(loops, pxW, pxH, wCm, hCm) {
    const kx = wCm * PDF_K / pxW, ky = hCm * PDF_K / pxH;
    const hPt = hCm * PDF_K, wPt = wCm * PDF_K;
    const out = ['0 g'];
    for (const l of loops) {
      out.push(this.n(l[0] * kx) + ' ' + this.n(hPt - l[1] * ky) + ' m');
      for (let i = 2; i < l.length; i += 2) out.push(this.n(l[i] * kx) + ' ' + this.n(hPt - l[i + 1] * ky) + ' l');
      out.push('h');
    }
    out.push('f*');
    this.forms.push({ content: out.join('\n'), bbox: [0, 0, wPt, hPt] });
    return this.forms.length - 1;
  }
  addPage() { this.cur = []; this.pages.push(this.cur); }
  raw(s) { this.cur.push(s); }

  placeForm(id, panelLeft, panelTop, hCm, clip) {
    const cx = this.X(clip.x), cy = this.Y(clip.y + clip.h);
    this.raw(`q ${this.n(cx)} ${this.n(cy)} ${this.n(clip.w * PDF_K)} ${this.n(clip.h * PDF_K)} re W n 1 0 0 1 ${this.n(this.X(panelLeft))} ${this.n(this.Y(panelTop + hCm))} cm /Fm${id} Do Q`);
  }
  rect(x, y, w, h, lw = 0.02, gray = 0.5) {
    this.raw(`q ${gray} G ${this.n(lw * PDF_K)} w ${this.n(this.X(x))} ${this.n(this.Y(y + h))} ${this.n(w * PDF_K)} ${this.n(h * PDF_K)} re S Q`);
  }
  circle(cx, cy, r, lw = 0.02, gray = 0.5, clip = null) {
    const k = 0.5522847498 * r;
    const P = (x, y) => this.n(this.X(x)) + ' ' + this.n(this.Y(y));
    let s = 'q ';
    if (clip) s += `${this.n(this.X(clip.x))} ${this.n(this.Y(clip.y + clip.h))} ${this.n(clip.w * PDF_K)} ${this.n(clip.h * PDF_K)} re W n `;
    s += `${gray} G ${this.n(lw * PDF_K)} w ${P(cx + r, cy)} m ${P(cx + r, cy + k)} ${P(cx + k, cy + r)} ${P(cx, cy + r)} c ` +
         `${P(cx - k, cy + r)} ${P(cx - r, cy + k)} ${P(cx - r, cy)} c ${P(cx - r, cy - k)} ${P(cx - k, cy - r)} ${P(cx, cy - r)} c ` +
         `${P(cx + k, cy - r)} ${P(cx + r, cy - k)} ${P(cx + r, cy)} c S Q`;
    this.raw(s);
  }
  line(x1, y1, x2, y2, lw = 0.02, gray = 0.5, dash = null) {
    const d = dash ? `[${dash.map(v => this.n(v * PDF_K)).join(' ')}] 0 d` : '[] 0 d';
    this.raw(`q ${gray} G ${this.n(lw * PDF_K)} w ${d} ${this.n(this.X(x1))} ${this.n(this.Y(y1))} m ${this.n(this.X(x2))} ${this.n(this.Y(y2))} l S Q`);
  }
  text(str, x, y, size = 9, o = {}) {
    const font = o.bold ? 'F2' : 'F1';
    let w = 0;
    if (o.align === 'center' || o.align === 'right') w = pdfTextWidth(str, size) * (o.align === 'center' ? 0.5 : 1);
    let tx = this.X(x), ty = this.Y(y);
    const m = o.rot === 90 ? [0, 1, -1, 0] : [1, 0, 0, 1];
    if (o.rot === 90) ty -= w * PDF_K; else tx -= w * PDF_K;
    this.raw(`BT /${font} ${size} Tf ${o.gray === undefined ? 0 : o.gray} g ${m.join(' ')} ${this.n(tx)} ${this.n(ty)} Tm (${pdfStr(str)}) Tj ET`);
  }

  async toBlob() {
    const enc = new TextEncoder();
    const chunks = []; const offsets = [];
    let pos = 0;
    const push = (b) => { const u = typeof b === 'string' ? enc.encode(b) : b; chunks.push(u); pos += u.length; };
    const begin = (num) => { offsets[num] = pos; };
    const nf = this.forms.length;
    const resNum = 5, formBase = 6, pageBase = 6 + nf;
    const totalObjs = 5 + nf + this.pages.length * 2;

    push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const stream = async (dictExtra, text) => {
      const raw = enc.encode(text);
      const z = await deflateBytes(raw);
      const body = z || raw;
      return { head: `${dictExtra}${z ? ' /Filter /FlateDecode' : ''} /Length ${body.length}`, body };
    };
    begin(1); push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    const kids = this.pages.map((_, i) => `${pageBase + i * 2} 0 R`).join(' ');
    begin(2); push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>\nendobj\n`);
    begin(3); push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
    begin(4); push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
    const xo = this.forms.map((_, i) => `/Fm${i} ${formBase + i} 0 R`).join(' ');
    begin(resNum); push(`5 0 obj\n<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xo} >> >>\nendobj\n`);
    for (let i = 0; i < nf; i++) {
      const f = this.forms[i];
      const s = await stream(`/Type /XObject /Subtype /Form /BBox [${f.bbox.map(v => this.n(v)).join(' ')}]`, f.content);
      begin(formBase + i); push(`${formBase + i} 0 obj\n<< ${s.head} >>\nstream\n`); push(s.body); push('\nendstream\nendobj\n');
    }
    const mb = `[0 0 ${this.n(this.PW * PDF_K)} ${this.n(this.PH * PDF_K)}]`;
    for (let i = 0; i < this.pages.length; i++) {
      const pn = pageBase + i * 2, cn = pn + 1;
      begin(pn); push(`${pn} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox ${mb} /Resources ${resNum} 0 R /Contents ${cn} 0 R >>\nendobj\n`);
      const s = await stream('', this.pages[i].join('\n'));
      begin(cn); push(`${cn} 0 obj\n<< ${s.head} >>\nstream\n`); push(s.body); push('\nendstream\nendobj\n');
    }
    const xrefPos = pos;
    let x = `xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= totalObjs; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    x += `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    push(x);
    return new Blob(chunks, { type: 'application/pdf' });
  }
}

/* ---------- Tata letak potongan A4 ---------- */
export const PDF_PAGE_W = 29.7, PDF_PAGE_H = 21.0, PDF_MARGIN = 0.6, PDF_GAP = 0.5;
export const LABEL_H_SINGLE = 0.5, LABEL_H_TILED = 1.0, LEFT_RULER = 0.4;

// Susun potongan ke rak (shelf) first-fit lintas halaman; coba beberapa urutan, ambil yang halamannya paling sedikit.
export function packPotongan(order) {
  const M = PDF_MARGIN, right = PDF_PAGE_W - M, bottom = PDF_PAGE_H - M, eps = 1e-3;
  const pages = [];
  const taruh = (pg, shelf, t, sw) => { t.x = shelf.x + t.lp; t.y = shelf.y; shelf.x += sw + PDF_GAP; pg.items.push(t); };
  for (const src of order) {
    const t = { ...src };
    const sw = t.tileW + t.lp, sh = t.tileH + t.labelH;
    let ok = false;
    for (const pg of pages) {
      for (const sf of pg.shelves) {
        if (sh <= sf.h + eps && sf.x + sw <= right + eps) { taruh(pg, sf, t, sw); ok = true; break; }
      }
      if (ok) break;
    }
    if (!ok) {
      for (const pg of pages) {
        if (pg.nextY + sh <= bottom + eps) {
          const sf = { y: pg.nextY, h: sh, x: M };
          pg.shelves.push(sf); pg.nextY += sh + PDF_GAP; taruh(pg, sf, t, sw); ok = true; break;
        }
      }
    }
    if (!ok) {
      const pg = { shelves: [], items: [], nextY: M };
      pages.push(pg);
      const sf = { y: pg.nextY, h: sh, x: M };
      pg.shelves.push(sf); pg.nextY += sh + PDF_GAP; taruh(pg, sf, t, sw);
    }
  }
  return pages.map(p => p.items);
}

// panels: [{ wCm, hCm, ... }] → halaman berisi potongan (halaman petunjuk ditambahkan pemanggil)
export function tataLetakPotongan(panels) {
  const usableW = PDF_PAGE_W - 2 * PDF_MARGIN, usableH = PDF_PAGE_H - 2 * PDF_MARGIN;
  const tiles = [];
  panels.forEach((p, pi) => {
    const single = p.wCm <= usableW + 1e-6 && p.hCm <= usableH - LABEL_H_SINGLE + 1e-6;
    const maxW = usableW - LEFT_RULER, maxH = usableH - LABEL_H_TILED;
    const nCols = single ? 1 : Math.max(1, Math.ceil(p.wCm / maxW - 1e-9));
    const nRows = single ? 1 : Math.max(1, Math.ceil(p.hCm / maxH - 1e-9));
    const tileW = p.wCm / nCols, tileH = p.hCm / nRows;
    for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) {
      tiles.push({ pi, c, r, nCols, nRows, offX: c * tileW, offY: r * tileH, tileW, tileH,
        labelH: single ? LABEL_H_SINGLE : LABEL_H_TILED, lp: (!single && nRows > 1) ? LEFT_RULER : 0 });
    }
  });
  const slotH = t => t.tileH + t.labelH, slotW = t => t.tileW + t.lp;
  const urutan = [
    tiles,
    tiles.slice().sort((a, b) => slotH(b) - slotH(a)),
    tiles.slice().sort((a, b) => slotW(b) - slotW(a)),
    tiles.slice().sort((a, b) => slotW(b) * slotH(b) - slotW(a) * slotH(a))
  ];
  let terbaik = null;
  for (const o of urutan) {
    const hasil = packPotongan(o);
    if (!terbaik || hasil.length < terbaik.length) terbaik = hasil;
  }
  return terbaik.length ? terbaik : [[]];
}

export function fmtCm(v) { const s = (Math.round(v * 10) / 10).toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s; }

export function gambarPenandaUkur(doc, t, imgX, imgY) {
  const edge = 0.35;
  const marks = (start, len) => {
    const out = [[start, true], [start + len, true]];
    for (let a = Math.ceil((start + edge) / 5) * 5; a < start + len - edge; a += 5) out.push([a, false]);
    return out;
  };
  if (t.nCols > 1) {
    for (const [a, isEdge] of marks(t.offX, t.tileW)) {
      const px = imgX + (a - t.offX);
      doc.line(px, imgY - 0.14, px, imgY, 0.02, 0.35);
      doc.text(fmtCm(a), px, imgY - 0.2, 6, { align: 'center', gray: isEdge ? 0 : 0.35 });
    }
  }
  if (t.nRows > 1) {
    for (const [a, isEdge] of marks(t.offY, t.tileH)) {
      const py = imgY + (a - t.offY);
      doc.line(imgX - 0.14, py, imgX, py, 0.02, 0.35);
      doc.text(fmtCm(a), imgX - 0.2, py, 6, { align: 'center', rot: 90, gray: isEdge ? 0 : 0.35 });
    }
  }
}

// panels[i]: { label, wCm, hCm, formId, tabXcm? }
export function gambarHalamanPotongan(doc, panels, pages, labelFn) {
  const totalPages = pages.length + 1;
  pages.forEach((tiles, pgi) => {
    doc.addPage();
    for (const t of tiles) {
      const p = panels[t.pi];
      const imgX = t.x, imgY = t.y + t.labelH;
      doc.placeForm(p.formId, imgX - t.offX, imgY - t.offY, p.hCm, { x: imgX, y: imgY, w: t.tileW, h: t.tileH });
      doc.rect(imgX, imgY, t.tileW, t.tileH, 0.02, 0.55);
      if (p.disk) doc.circle(imgX - t.offX + p.wCm / 2, imgY - t.offY + p.hCm / 2, p.wCm / 2, 0.03, 0.2, { x: imgX, y: imgY, w: t.tileW, h: t.tileH });
      doc.text(labelFn(p, t), t.x, t.y + 0.33, 8, { bold: true });
      if (t.nCols > 1 || t.nRows > 1) gambarPenandaUkur(doc, t, imgX, imgY);
      if (p.tabXcm && p.tabXcm > t.offX && p.tabXcm < t.offX + t.tileW) {
        const lx = imgX + (p.tabXcm - t.offX);
        doc.line(lx, imgY, lx, imgY + t.tileH, 0.03, 0.2, [0.25, 0.15]);
      }
    }
    doc.text(`Hal ${pgi + 2}/${totalPages}`, PDF_PAGE_W - PDF_MARGIN, PDF_PAGE_H - 0.25, 7, { align: 'right', gray: 0.4 });
  });
}

export function gambarHalamanPetunjuk(doc, judul, instruksi, ringkasan, totalPages) {
  doc.addPage();
  doc.text(judul, PDF_MARGIN, PDF_MARGIN + 0.8, 15, { bold: true });
  let y = PDF_MARGIN + 1.5;
  instruksi.forEach(l => { doc.text(l, PDF_MARGIN, y, 9); y += 0.5; });
  const kx = PDF_MARGIN, ky = y + 0.6;
  doc.rect(kx, ky, 5, 5, 0.035, 0);
  doc.line(kx, ky + 2.5, kx + 5, ky + 2.5, 0.015, 0.4);
  doc.line(kx + 2.5, ky, kx + 2.5, ky + 5, 0.015, 0.4);
  doc.text('Kotak kalibrasi: harus tepat 5 cm × 5 cm setelah dicetak', kx + 5.6, ky + 2.5, 9);
  doc.text(ringkasan, kx, ky + 5.9, 9);
  doc.text(`Hal 1/${totalPages}`, PDF_PAGE_W - PDF_MARGIN, PDF_PAGE_H - 0.25, 7, { align: 'right', gray: 0.4 });
}
