/* Loop kontur → path SVG / kanvas. */
import { fmtNum } from './util.js';
export const MAX_CANVAS_PX = 120e6;

export function loopsToPathD(loops) {
  const parts = [];
  for (const l of loops) {
    const s = ['M' + fmtNum(l[0]) + ',' + fmtNum(l[1])];
    for (let i = 2; i < l.length; i += 2) s.push('L' + fmtNum(l[i]) + ',' + fmtNum(l[i + 1]));
    parts.push(s.join('') + 'Z');
  }
  return parts.join(' ');
}

export function traceLoops(ctx, loops, s) {
  ctx.beginPath();
  for (const l of loops) {
    ctx.moveTo(l[0] * s, l[1] * s);
    for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i] * s, l[i + 1] * s);
    ctx.closePath();
  }
}

export function canvasUkuranAman(w, h) {
  return w <= 32767 && h <= 32767 && w * h <= MAX_CANVAS_PX;
}

export function renderItemKeKanvas(item, fillColor = '#14171c', maxW = 0) {
  const s = maxW && item.pxW > maxW ? maxW / item.pxW : 1;
  const cw = Math.max(1, Math.round(item.pxW * s)), ch = Math.max(1, Math.round(item.pxH * s));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
  ctx.fillStyle = fillColor;
  traceLoops(ctx, item.loops, s);
  ctx.fill('evenodd');
  if (item.disk) {
    ctx.strokeStyle = '#8b929e';
    ctx.lineWidth = Math.max(1, cw / 400);
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, cw / 2 - ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvas;
}

