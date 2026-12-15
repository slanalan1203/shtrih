import { colors, type Point, type Shape, type BoardText } from '@/lib/board';
import { layoutText, withWrapping } from '@/lib/board-text';
import { world, type View } from './drawing';
import type { visibleArea } from './viewport';

type Area = ReturnType<typeof visibleArea>;
type Sheet = { width: number; height: number; number: number; assetId: string };
type Picture = { assetId: string; ratio: number; pdfPage?: number | null };
type ImageShape = Extract<Shape, { type: 'image' }>;
const ink = { color: colors[0], width: 1 };

export const isPinned = (s?: Shape | null) => s?.type === 'image' && s.locked === true;

function center(area: Area, view: View, point?: Point) {
  return world(
    point ?? { x: area.left + area.availableWidth / 2, y: area.top + area.availableHeight / 2 },
    view,
  );
}

// Use one column. The first page fits inside the unobstructed area, with the
// remaining pages underneath. A rotated sheet keeps its own aspect ratio.
export function pageLayout(area: Area, view: View, pages: Sheet[], point?: Point): ImageShape[] {
  const origin = center(area, view, point);
  let y = origin.y;
  return pages.map((p, i) => {
    const ratio =
      (0.91 * Math.min(area.availableWidth / p.width, area.availableHeight / p.height)) / view.scale;
    const w = p.width * ratio,
      h = p.height * ratio;
    if (!i) y -= h / 2;
    const page: ImageShape = {
      type: 'image',
      ...ink,
      assetId: p.assetId,
      pdfPage: p.number,
      locked: true,
      x: origin.x - w / 2,
      y,
      w,
      h,
    };
    y += h + 28 / view.scale;
    return page;
  });
}

// For repeated imports with no explicit drop point, use the next free column.
export function placeSheets(sheets: ImageShape[], existing: ImageShape[], scale: number) {
  if (!sheets.length || !existing.length) return 0;
  const left = Math.min(...sheets.map((s) => s.x));
  const right = Math.max(...sheets.map((s) => s.x + s.w));
  const top = sheets[0].y;
  const last = sheets[sheets.length - 1];
  const bottom = last.y + last.h;
  const gap = 28 / scale;
  let shift = 0;
  for (const page of [...existing].sort((a, b) => a.x - b.x)) {
    if (bottom <= page.y || top >= page.y + page.h) continue;
    if (right + shift <= page.x) break;
    if (left + shift < page.x + page.w) shift = page.x + page.w + gap - left;
  }
  if (shift) for (const page of sheets) page.x += shift;
  return shift;
}

// Keep the wording as editable board text and the illustration as its own image.
export function exerciseLayout(
  area: Area,
  view: View,
  text: string,
  image?: Picture,
  point?: Point,
): Shape[] {
  const { x, y } = center(area, view, point);
  const maxWidth = Math.min(area.availableWidth * 0.92, 670) / view.scale;
  const maxHeight = (area.availableHeight * 0.9) / view.scale;
  const size = Math.max(10, Math.min(128, (area.availableWidth < 480 ? 18 : 23) / view.scale));
  const content: BoardText = { type: 'text', x: 0, y: 0, ...ink, size, text };
  const label = text && layoutText(content).w > maxWidth ? withWrapping(content, maxWidth) : content;
  const metrics = text ? layoutText(label) : { w: 0, h: 0 };
  const gap = text && image ? 16 / view.scale : 0;
  const room = Math.max(maxHeight - metrics.h - gap, maxHeight * 0.4);
  const w = image ? Math.min(maxWidth, room / image.ratio) : 0;
  const h = image ? w * image.ratio : 0;
  const top = y - Math.min(maxHeight, metrics.h + h + gap) / 2;
  const shapes: Shape[] = [];
  if (text) shapes.push({ ...label, x: x - metrics.w / 2, y: top });
  if (image)
    shapes.push({
      type: 'image',
      ...ink,
      x: x - w / 2,
      y: top + metrics.h + gap,
      w,
      h,
      assetId: image.assetId,
      ...(image.pdfPage ? { pdfPage: image.pdfPage, locked: true } : {}),
    });
  return shapes;
}
