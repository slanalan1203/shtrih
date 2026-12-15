import { layoutText, lineHeight, withWrapping } from '@/lib/board-text';
import type { BoardText, Point } from '@/lib/board';
import { world, type View } from './drawing';
import { visibleArea } from './viewport';

type Area = ReturnType<typeof visibleArea>;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// The width belongs to the board. It must not be changed by opening the
// keyboard, rotating the tablet or rendering on a smaller participant device.
export function writingWidth(area: Area, view: View, point?: Point) {
  const max = Math.min(680, Math.max(80, area.availableWidth - 16));
  const remaining = point ? area.left + area.availableWidth - point.x - 8 : max;
  return Math.min(max, Math.max(180, remaining)) / view.scale;
}
// Pan only the local viewport when the text would otherwise disappear past
// its edge. Never move a saved object to accommodate a smaller screen.
export function revealText(s: BoardText, area: Area, view: View) {
  const { w, h } = layoutText(s);
  function offset(origin: number, size: number, start: number, available: number) {
    const room = available - size;
    if (room < 0) return start - origin;
    const inset = Math.min(18, room / 2);
    return clamp(origin, start + inset, start + room - inset) - origin;
  }
  const width = s.text ? w * view.scale : Math.max(168, w * view.scale);
  const x = view.x + offset(s.x * view.scale + view.x, width, area.left, area.availableWidth);
  const y = view.y + offset(s.y * view.scale + view.y, h * view.scale, area.top, area.availableHeight);
  return x === view.x && y === view.y ? view : { ...view, x, y };
}

export function placePaste(s: BoardText, area: Area, view: View, target?: Point): BoardText {
  const limit = writingWidth(area, view, target);
  const wrapped = layoutText(s).w > limit ? withWrapping(s, limit) : s;
  const { w, h } = layoutText(wrapped);
  const x = target?.x ?? area.left + (area.availableWidth - w * view.scale) / 2;
  const y = target?.y ?? area.top + (area.availableHeight - h * view.scale) / 2;
  const origin = world(
    {
      x: clamp(x, area.left, area.left + area.availableWidth - w * view.scale),
      y: clamp(y, area.top, area.top + area.availableHeight - h * view.scale),
    },
    view,
  );
  return { ...wrapped, ...origin };
}

export function positionEditor(
  field: HTMLTextAreaElement,
  bar: HTMLDivElement,
  shape: BoardText,
  view: View,
) {
  const canvas = field.closest('.board-wrap')!.querySelector<SVGSVGElement>('.board-surface')!;
  const rect = canvas.getBoundingClientRect();
  const viewport = window.visualViewport;
  const vTop = (viewport?.offsetTop ?? 0) - rect.top;
  const vLeft = (viewport?.offsetLeft ?? 0) - rect.left;
  const bottom = Math.min(rect.height, vTop + (viewport?.height ?? rect.height)) - 12;
  const right = Math.min(rect.width, vLeft + (viewport?.width ?? rect.width)) - 12;
  const area = visibleArea(canvas);
  const barHeight = bar.offsetHeight,
    barWidth = bar.offsetWidth;
  const safeTop = Math.max(vTop + 12, area.top);
  const safeBottom = Math.min(bottom, area.top + area.availableHeight);
  const small = safeBottom - safeTop < barHeight + 84;
  field.parentElement?.toggleAttribute('data-compact', small);
  const top = small ? Math.max(10, vTop + 8) : safeTop;
  const end = small ? bottom : safeBottom;
  const safeLeft = Math.max(area.left, vLeft + 12);
  const safeRight = Math.min(right, area.left + area.availableWidth);
  const left = safeRight - safeLeft < 180 ? Math.max(12, vLeft + 12) : safeLeft;
  const edge = safeRight - left < 180 ? right : safeRight;
  const gap = 14;
  const maxHeight = Math.max(26, end - top - barHeight - gap);
  const maxWidth = Math.max(60, edge - left);
  const { w, h } = layoutText(shape);
  // Size the actual textarea at >= 16px to prevent Safari's focus zoom.
  // Its visual scale follows the board, with readable limits at extreme zoom.
  const scale = Math.max(
    12 / shape.size,
    Math.min(
      view.scale,
      (maxHeight - 8) / (shape.size * lineHeight),
      shape.boxWidth ? (maxWidth - 16) / shape.boxWidth : Infinity,
    ),
  );
  const font = Math.max(16, shape.size * scale);
  const zoom = (shape.size * scale) / font;
  const align = shape.align === 'right' ? 1 : shape.align === 'center' ? 0.5 : 0;
  const contentWidth = w * scale;
  const inner = shape.boxWidth ? contentWidth : Math.max(168, contentWidth + 4);
  const width = Math.min(maxWidth, inner + 16);
  const x = clamp(
    shape.x * view.scale + view.x - 8 - (width - 16 - contentWidth) * align,
    left,
    edge - width,
  );
  const height = Math.min(maxHeight, h * scale + 14);
  const y0 = shape.y * view.scale + view.y - 6;
  const above = y0 - top >= barHeight + gap || y0 - top > end - y0 - height;
  const y = clamp(y0, above ? top + barHeight + gap : top, end - height - (above ? 0 : barHeight + gap));

  Object.assign(field.style, {
    width: width / zoom + 'px',
    height: height / zoom + 'px',
    left: x + 'px',
    top: y + 'px',
    fontSize: font + 'px',
    padding: 6 / zoom + 'px ' + 8 / zoom + 'px',
    transform: 'scale(' + zoom + ')',
  });
  const minLeft = barWidth > edge - left ? Math.max(8, vLeft + 8) : left;
  const maxLeft = (barWidth > edge - left ? right : edge) - barWidth;
  bar.style.left = clamp(x + width / 2 - barWidth / 2, minLeft, maxLeft) + 'px';
  bar.style.top = (above ? y - gap - barHeight : y + height + gap) + 'px';
}
