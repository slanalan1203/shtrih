import { maxTextSize, minTextSize, type Shape, type Point } from '@/lib/board';
import { withWrapping } from '@/lib/board-text';
import { resizeImage, type Corner } from './image-geometry';
import type { Box, Members } from './selection';

export type Handle = Corner | 'e' | 'w' | 's' | 'n' | 'start' | 'end';
// The same transform drives the local SVG preview and the final undo group.
// Even a large selection of handwritten notes needs no point copies during drag.
export type Transform = { shape: Shape } | (Point & { scale: number });
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function transformed(s: Shape, t: Transform): Shape {
  if ('shape' in t) return t.shape;
  const k = t.scale;
  const pos = { x: s.x * k + t.x, y: s.y * k + t.y };
  if (k === 1) return { ...s, ...pos };
  if (s.type === 'text') {
    return {
      ...s,
      ...pos,
      size: clamp(s.size * k, minTextSize, maxTextSize),
      ...(s.boxWidth !== undefined ? { boxWidth: s.boxWidth * k } : {}),
    };
  }
  const width = s.type === 'image' ? s.width : clamp(s.width * k, 1, 16);
  if (s.type === 'pen')
    return {
      ...s,
      ...pos,
      width,
      points: s.points.map((p) => (p.length === 3 ? [p[0] * k, p[1] * k, p[2]] : [p[0] * k, p[1] * k])),
    };
  return { ...s, ...pos, width, w: s.w * k, h: s.h * k };
}

export function planTransform(
  members: Members,
  b: Box,
  handle: Handle | undefined,
  delta: Point,
  zoom: number,
  lock: boolean,
): Transform | undefined {
  const { x: dx, y: dy } = delta;
  if (!dx && !dy) return;
  if (!handle) return { ...delta, scale: 1 };
  const item = members.size === 1 ? members.values().next().value?.shape : undefined;
  if (handle === 'start' || handle === 'end') {
    if (item?.type !== 'line' && item?.type !== 'arrow') return;
    const start = handle === 'start';
    let w = item.w + (start ? -dx : dx),
      h = item.h + (start ? -dy : dy);
    if (lock) {
      if (Math.abs(w) > Math.abs(h)) h = 0;
      else w = 0;
    }
    if ((w === item.w && h === item.h) || Math.hypot(w, h) * zoom < 2) return;
    return {
      shape: { ...item, w, h, ...(start ? { x: item.x + item.w - w, y: item.y + item.h - h } : {}) },
    };
  }
  const west = handle.includes('w'),
    north = handle.includes('n');
  const corner = handle.length === 2;
  const shiftW = west ? -dx : handle.includes('e') ? dx : 0;
  const shiftH = north ? -dy : handle.includes('s') ? dy : 0;
  if (item?.type === 'image' && corner) {
    const next = resizeImage(item, handle as Corner, dx, dy, zoom);
    return next.w === item.w ? undefined : { shape: next };
  }
  if (item?.type === 'text' && !corner) {
    const boxWidth = clamp(b.w + shiftW, Math.min(b.w, Math.max(item.size * 2, 36 / zoom)), 10000000);
    if (boxWidth === b.w) return;
    return { shape: withWrapping({ ...item, x: west ? b.x + b.w - boxWidth : b.x }, boxWidth) };
  }
  if ((item?.type === 'rect' || item?.type === 'ellipse') && (!corner || !lock || !b.w || !b.h)) {
    const w = clamp(b.w + shiftW, Math.min(b.w, 6 / zoom), 10000000);
    const h = clamp(b.h + shiftH, Math.min(b.h, 6 / zoom), 10000000);
    if (w === b.w && h === b.h) return;
    return { shape: { ...item, x: west ? b.x + b.w - w : b.x, y: north ? b.y + b.h - h : b.y, w, h } };
  }

  const diagonal = b.w * b.w + b.h * b.h;
  if (!diagonal) {
    if (item?.type !== 'pen') return;
    const width = clamp(item.width + (shiftW + shiftH) / 2, 1, 16);
    return width === item.width ? undefined : { shape: { ...item, width } };
  }
  // Project along the diagonal. Clamp the scale for the entire selection so
  // a text limit never pulls members out of alignment with one another.
  let min = Math.min(1, 8 / (Math.max(b.w, b.h) * zoom));
  let max = 10000000 / Math.max(b.w, b.h);
  for (const { shape: s } of members.values()) {
    if (s.type !== 'text') continue;
    min = Math.max(min, minTextSize / s.size);
    max = Math.min(max, maxTextSize / s.size);
  }
  const scale = clamp(1 + (shiftW * b.w + shiftH * b.h) / diagonal, min, max);
  if (scale === 1) return;
  return {
    scale,
    x: (b.x + (west ? b.w : 0)) * (1 - scale),
    y: (b.y + (north ? b.h : 0)) * (1 - scale),
  };
}
