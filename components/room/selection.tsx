import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { bounds, type Point, type BoardPage, type Shape } from '@/lib/board';
import type { View } from './drawing';
import { isPinned } from './insert-layout';
import { corners } from './image-geometry';
import type { Handle } from './transform';
import { visibleArea } from './viewport';

export type Box = Point & { w: number; h: number };
export type Members = Map<string, { shape: Shape; version: string }>;
export function rectangle(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}
export function capture(board: BoardPage, ids: Iterable<string>) {
  const members: Members = new Map();
  for (const id of ids) {
    const record = board.get(id);
    if (record?.value) members.set(id, { shape: record.value, version: record.v });
  }
  return members;
}
export function enclosed(board: BoardPage, box: Box, scale: number) {
  const ids: string[] = [];
  if (Math.hypot(box.w, box.h) * scale < 4) return ids;
  // Only fully enclosed objects. In particular, keep the page or photo
  // underneath a handwritten answer when selecting just the ink.
  const pad = 2 / scale;
  for (const [id, { value }] of board) {
    if (!value || isPinned(value)) continue;
    const b = bounds(value);
    if (
      b.x >= box.x - pad &&
      b.y >= box.y - pad &&
      b.x + b.w <= box.x + box.w + pad &&
      b.y + b.h <= box.y + box.h + pad
    )
      ids.push(id);
  }
  return ids;
}
export function extent(members: Members): Box | null {
  if (!members.size) return null;
  let x = Infinity,
    y = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const { shape } of members.values()) {
    const b = bounds(shape);
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return { x, y, w: x1 - x, h: y1 - y };
}

function Grip({ id, x, y, scale }: { id: Handle; x: number; y: number; scale: number }) {
  const endpoint = id === 'start' || id === 'end';
  const horizontal = id === 'e' || id === 'w';
  const cursor = endpoint
    ? 'crosshair'
    : horizontal
      ? 'ew-resize'
      : id.length === 1
        ? 'ns-resize'
        : id === 'se' || id === 'nw'
          ? 'nwse-resize'
          : 'nesw-resize';
  return (
    <g
      data-resize={id}
      transform={'translate(' + x + ' ' + y + ') scale(' + 1 / scale + ')'}
      style={{ cursor }}
    >
      <title>{endpoint ? 'Переместить конец линии' : 'Потяните, чтобы изменить размер'}</title>
      <rect x={-14} y={-14} width={28} height={28} fill="transparent" />
      {endpoint ? (
        <circle r={5.5} className="board-grip" />
      ) : (
        <rect
          className="board-grip"
          x={-5}
          y={-5}
          width={10}
          height={10}
          rx={id.length === 1 ? 5 : 2.5}
        />
      )}
    </g>
  );
}

export function Frame({
  box,
  scale,
  item,
  active = false,
}: {
  box: Box;
  scale: number;
  item?: Shape | null;
  active?: boolean;
}) {
  if (!active && item && (item.type === 'line' || item.type === 'arrow')) {
    const angle = Math.atan2(item.h, item.w);
    const extra = Math.max(0, 20 / scale - Math.hypot(item.w, item.h) / 2);
    const dx = Math.cos(angle) * extra,
      dy = Math.sin(angle) * extra;
    return (
      <g aria-hidden="true">
        <Grip id="start" scale={scale} x={item.x - dx} y={item.y - dy} />
        <Grip id="end" scale={scale} x={item.x + item.w + dx} y={item.y + item.h + dy} />
      </g>
    );
  }
  // Keep the touch targets outside ink. Even a single dot must have a centre
  // where it can be grabbed and moved without starting a resize.
  const pad =
    active || item?.type === 'image'
      ? 0
      : Math.max(14, 20 - (Math.min(box.w, box.h) * scale) / 2) / scale;
  const padY = item?.type === 'text' ? Math.max(pad, 28 / scale - box.h / 2) : pad;
  const x = box.x - pad,
    y = box.y - padY,
    w = box.w + 2 * pad,
    h = box.h + 2 * padY;
  const boxShape = item?.type === 'rect' || item?.type === 'ellipse';
  const grips: Handle[] = active || isPinned(item) ? [] : [...corners];
  if (!active && (boxShape || item?.type === 'text') && h * scale >= 52) grips.push('w', 'e');
  if (!active && boxShape && w * scale >= 58) grips.push('n', 's');
  return (
    <g aria-hidden="true">
      <rect
        className={active ? 'board-marquee' : 'selection-frame'}
        x={x}
        y={y}
        width={w}
        height={h}
        rx={4 / scale}
        pointerEvents="none"
        vectorEffect="non-scaling-stroke"
      />
      {grips.map((id) => (
        <Grip
          key={id}
          id={id}
          scale={scale}
          x={x + (id.includes('e') ? w : id.includes('w') ? 0 : w / 2)}
          y={y + (id.includes('s') ? h : id.includes('n') ? 0 : h / 2)}
        />
      ))}
    </g>
  );
}

// Position contextual controls close to their anchor, staying clear of the toolbars,
// call controls and the videos on the side. The anchor lives in board coordinates.
export function BoardBubble({
  anchor,
  view,
  children,
  label,
  gap = 15,
}: {
  anchor: Box;
  view: View;
  children: ReactNode;
  label: string;
  gap?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { x, y, w, h } = anchor;
  const { scale, x: tx, y: ty } = view;
  useLayoutEffect(() => {
    const bubble = ref.current!;
    const container = bubble.closest('.room-main')!;
    const svg = container.querySelector<SVGSVGElement>('.board-surface')!;
    const place = () => {
      const area = visibleArea(svg);
      const width = bubble.offsetWidth,
        height = bubble.offsetHeight;
      const left = area.availableWidth < width ? 8 : area.left;
      const top = area.availableHeight < height ? 8 : area.top;
      const right = left === 8 ? svg.clientWidth - 8 : left + area.availableWidth;
      const bottom = top === 8 ? svg.clientHeight - 8 : top + area.availableHeight;
      const above = y * scale + ty - height - gap;
      const below = (y + h) * scale + ty + gap;
      // Beside a tall selection, keep the space above it free for a neighbouring photo.
      const after = (x + w) * scale + tx + gap;
      const before = x * scale + tx - gap - width;
      const beside = h * scale > height * 2 && (after + width <= right || before >= left);
      const x0 = beside
        ? after + width <= right
          ? after
          : before
        : (x + w / 2) * scale + tx - width / 2;
      const y0 = beside
        ? (y + h / 2) * scale + ty - height / 2
        : above < top && below + height <= bottom
          ? below
          : above;
      bubble.style.left = Math.max(left, Math.min(right - width, x0)) + 'px';
      bubble.style.top = Math.max(top, Math.min(bottom - height, y0)) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    for (const node of [
      bubble,
      svg,
      ...container.querySelectorAll('.video-stack,.room-header,.board-tools'),
    ])
      observer.observe(node);
    return () => observer.disconnect();
  }, [x, y, w, h, tx, ty, scale, gap]);
  return (
    <div ref={ref} className="board-context floating" role="group" aria-label={label}>
      {children}
    </div>
  );
}
