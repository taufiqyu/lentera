// Gambar uji sintetis deterministik + konfigurasi kasus golden (tanpa DOM).
export function buatGambarUji(n = 1200) {
  const lum = new Uint8Array(n * n);
  const soft = (d) => Math.min(1, Math.max(0, 0.5 - d));          // tepi anti-alias 1 px
  const c = (n - 1) / 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = x - c, dy = y - c;
    let v = soft(Math.hypot(dx, dy) - 250);                        // cakram besar
    v = Math.min(v, 1 - soft(Math.hypot(dx, dy) - 80));           // lubang di tengah
    v = Math.max(v, soft(Math.max(Math.abs(x - 600) * 0.9 + (y - 40) * -0.5, y - 200) ));  // segitiga di atas
    v = Math.max(v, soft(Math.max(Math.abs(x - 600) - 450, Math.abs(y - 850) - 50)));         // balok bawah
    { const r = Math.hypot(dx, dy); if (r > 300) v = Math.max(v, soft(Math.abs((r % 70) - 35) - 9)); }     // cincin konsentris
    lum[y * n + x] = Math.round(Math.min(1, Math.max(0, v)) * 255);
  }
  return { lum, w: n, h: n };
}

export function cfgPersegi(img, ppc = 50) {
  const Z = 10, X = 12, Y = 16, panelH = 9, R = 4 * Z;
  return { w: img.w, h: img.h, Z, X, Y, panelH, ppc, scale: (2 * R) / img.w, cx0: (img.w - 1) / 2, cy0: (img.h - 1) / 2 };
}
export function tasksPersegi(cfg) {
  const { X, Y, panelH, ppc } = cfg, pxH = Math.round(panelH * ppc), inset = Math.round(0.3 * ppc);
  const t = ['Atas', 'Bawah', 'Kanan', 'Kiri'].map(side => {
    const nominal = (side === 'Atas' || side === 'Bawah') ? X : Y;
    const ins = (side === 'Kiri' || side === 'Kanan') ? inset : 0;
    return { kind: 'wall', side, name: side, wNom: nominal, insetPx: ins, pxW: Math.round(nominal * ppc) - 2 * ins, pxH };
  });
  t.push({ kind: 'alas', name: 'Alas', pxW: Math.round(X * ppc), pxH: Math.round(Y * ppc) });
  return t;
}
export function cfgSilinder(img, ppc = 50) {
  const Z = 10, radius = 10, panelH = 8, R = 4 * Z, circ = 2 * Math.PI * radius;
  return { w: img.w, h: img.h, Z, radius, panelH, ppc, scale: (2 * R) / img.w, cx0: (img.w - 1) / 2, cy0: (img.h - 1) / 2, circ, totalPx: Math.round(circ * ppc) };
}
export function tasksSilinder(cfg) {
  const { totalPx, ppc, panelH } = cfg, pxH = Math.round(panelH * ppc), n = 3, tabPx = Math.round(1 * ppc);
  const b = [0, 1, 2, 3].map(i => Math.round(i * totalPx / n));
  const t = [];
  for (let i = 0; i < n; i++) t.push({ index: i + 1, segStart: b[i], segLen: b[i + 1] - b[i], tabPx, lanjutkan: i !== 1, pxW: b[i + 1] - b[i] + tabPx, pxH });
  const d = Math.round(2 * cfg.radius * ppc);
  t.push({ kind: 'alas', index: 0, pxW: d, pxH: d });
  return t;
}
export function metrik(item) {
  let titik = 0, luas = 0;
  for (const l of item.loops) {
    const n = l.length / 2; titik += n;
    let a = 0; for (let i = 0, j = n - 1; i < n; j = i++) a += l[2 * j] * l[2 * i + 1] - l[2 * i] * l[2 * j + 1];
    luas += Math.abs(a) / 2;
  }
  return { loops: item.loops.length, titik, luas: Math.round(luas * 100) / 100, solid: item.solid, pxW: item.pxW, pxH: item.pxH };
}
