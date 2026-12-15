import type { Point, Shape } from '@/lib/board';
import { world, type View } from './drawing';
import type { visibleArea } from './viewport';

type ImageShape = Extract<Shape, { type: 'image' }>;
export const corners = ['nw', 'ne', 'sw', 'se'] as const;
export type Corner = (typeof corners)[number];

export function resizeImage(
  image: ImageShape,
  corner: Corner,
  dx: number,
  dy: number,
  zoom: number,
): ImageShape {
  const { w, h } = image;
  if (w <= 0 || h <= 0) return image;
  const left = corner.endsWith('w');
  const top = corner.startsWith('n');
  // Project the drag onto the diagonal, keeping the opposite corner fixed.
  const scale = 1 + ((left ? -dx : dx) * w + (top ? -dy : dy) * h) / (w * w + h * h);
  const min = Math.min(1, 40 / (Math.max(w, h) * zoom));
  const factor = Math.min(10000000 / Math.max(w, h), Math.max(min, scale));
  return {
    ...image,
    w: w * factor,
    h: h * factor,
    x: left ? image.x + w * (1 - factor) : image.x,
    y: top ? image.y + h * (1 - factor) : image.y,
  };
}

// A single drop is centred on the pointer. Groups share a grid in the unobstructed area.
export function imagePlacement(
  area: ReturnType<typeof visibleArea>,
  view: View,
  ratio: number,
  count: number,
  index: number,
  target?: Point,
) {
  const { left, top, availableWidth: width, availableHeight: height } = area;
  const columns = Math.min(count, Math.max(1, Math.round(Math.sqrt((count * width) / height))));
  const rows = Math.ceil(count / columns);
  const gap = Math.min(20, width / columns / 8, height / rows / 8);
  const cellW = Math.min((width + gap) / columns, (count === 1 ? 520 : 400) + gap);
  const cellH = Math.min((height + gap) / rows, (count === 1 ? height * 0.72 : 350) + gap);
  const w = Math.min(cellW - gap, (cellH - gap) / ratio);
  const h = w * ratio;
  const gx = (cellW * columns - gap) / 2;
  const gy = (cellH * rows - gap) / 2;
  const x = target ? Math.max(left + gx, Math.min(target.x, left + width - gx)) : left + width / 2;
  const y = target ? Math.max(top + gy, Math.min(target.y, top + height - gy)) : top + height / 2;
  const center =
    count === 1 && target
      ? target
      : {
          x: x + ((index % columns) - (columns - 1) / 2) * cellW,
          y: y + (Math.floor(index / columns) - (rows - 1) / 2) * cellH,
        };
  return {
    ...world({ x: center.x - w / 2, y: center.y - h / 2 }, view),
    w: w / view.scale,
    h: h / view.scale,
  };
}
