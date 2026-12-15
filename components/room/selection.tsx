import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { bounds, type Point, type BoardPage, type Shape } from '@/lib/board';
import type { View } from './drawing';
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
    if (!value) continue;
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

export function Frame({ box, scale, active = false }: { box: Box; scale: number; active?: boolean }) {
  const pad = active ? 0 : 6 / scale;
  return (
    <rect
      className={active ? 'board-marquee' : 'selection-frame'}
      x={box.x - pad}
      y={box.y - pad}
      width={box.w + pad * 2}
      height={box.h + pad * 2}
      rx={5 / scale}
      pointerEvents="none"
      vectorEffect="non-scaling-stroke"
    />
  );
}

// Position contextual controls close to their anchor, staying clear of the toolbars,
// call controls and the videos on the side. The anchor lives in board coordinates.
export function BoardBubble({
  anchor,
  view,
  children,
  label,
}: {
  anchor: Box;
  view: View;
  children: ReactNode;
  label: string;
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
      const above = y * scale + ty - height - 15;
      const below = (y + h) * scale + ty + 15;
      // Beside a tall selection, keep the space above it free for a neighbouring photo.
      const after = (x + w) * scale + tx + 12;
      const before = x * scale + tx - 12 - width;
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
  }, [x, y, w, h, tx, ty, scale]);
  return (
    <div ref={ref} className="board-context floating" role="group" aria-label={label}>
      {children}
    </div>
  );
}
