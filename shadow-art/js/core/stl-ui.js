/* Bagian UI STL yang dipakai persegi & silinder: nilai bawaan, pembacaan parameter, pesan. */
import { STL_DEFAULT } from './stl-box.js';

export const $ = (id) => document.getElementById(id);
export const num = (id, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : def; };

export const ISI = { stlZ: 'Z', stlTPanel: 'tPanel', stlTPlate: 'tPlate', stlTLid: 'tLid', stlRuang: 'hRuang', stlRim: 'tRim', stlPoleOD: 'poleOD', stlPoleID: 'poleID',
  stlSeat: 'ledSeat', stlPilot: 'pilot', stlClear: 'clear', stlBoss: 'bossD', stlBattL: 'batt.l', stlBattD: 'batt.d', stlModL: 'module.l', stlModW: 'module.w',
  stlSwW: 'sw.w', stlSwH: 'sw.h', stlAtap: 'atapMaks', stlBedX: 'bed.x', stlBedY: 'bed.y', stlBedZ: 'bed.z' };

// Sumber tunggal nilai bawaan: isi kolom dari STL_DEFAULT (HTML hanya cadangan)
export function isiDefault() {
  for (const [id, path] of Object.entries(ISI)) {
    const v = path.split('.').reduce((o, k) => o[k], STL_DEFAULT);
    if ($(id) && v !== undefined) $(id).value = v;
  }
}

export function bacaParameter() {
  const D = STL_DEFAULT;
  return {
    ...D,
    Z: num('stlZ', D.Z), tPanel: num('stlTPanel', D.tPanel), tPlate: num('stlTPlate', D.tPlate), tLid: num('stlTLid', D.tLid),
    hRuang: num('stlRuang', D.hRuang), tRim: num('stlRim', D.tRim), poleOD: num('stlPoleOD', D.poleOD), poleID: num('stlPoleID', D.poleID),
    ledSeat: num('stlSeat', D.ledSeat), pilot: num('stlPilot', D.pilot), clear: num('stlClear', D.clear), bossD: num('stlBoss', D.bossD),
    batt: { l: num('stlBattL', D.batt.l), d: num('stlBattD', D.batt.d) },
    module: { l: num('stlModL', D.module.l), w: num('stlModW', D.module.w) },
    sw: { w: num('stlSwW', D.sw.w), h: num('stlSwH', D.sw.h) },
    atapMaks: Math.max(0, num('stlAtap', D.atapMaks)),
    sisi: $('stlSisi') ? $('stlSisi').value : D.sisi, pad: Math.max(0, num('paddingMm', 5)),
    bed: { x: num('stlBedX', D.bed.x), y: num('stlBedY', D.bed.y), z: num('stlBedZ', D.bed.z) }
  };
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const merah = (s) => `<div style="color:var(--red);margin-top:4px;">${esc(s)}</div>`;
export const kuning = (s) => `<div style="color:#b7791f;margin-top:4px;">⚠ ${esc(s)}</div>`;
