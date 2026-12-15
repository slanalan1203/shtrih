import { memo } from 'react';
import { layoutText, lineHeight, textFamily } from '@/lib/board-text';
import { diameter, inkPath, linePath } from '@/lib/ink';
import type { Transform } from './transform';
import { bounds, type BoardRecord, type Shape, type Point } from '@/lib/board';
export type View = Point & { scale: number };

export function world(p: Point, view: View) {
  return { x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale };
}
export function magnify(origin: Point, view: View, factor: number) {
  const scale = Math.min(6, Math.max(Math.min(0.15, view.scale), view.scale * factor));
  const p = world(origin, view);
  return { x: origin.x - p.x * scale, y: origin.y - p.y * scale, scale };
}
export const Drawing = memo(function Drawing({
  shape: s,
  objectId,
  selected,
}: {
  shape: Shape;
  objectId?: string;
  selected?: boolean;
}) {
  const b = s.type === 'pen' && !selected ? { x: 0, y: 0, w: 0, h: 0 } : bounds(s);
  function content() {
    switch (s.type) {
      case 'pen': {
        if (s.points.length === 1)
          return (
            <circle
              cx={s.x}
              cy={s.y}
              r={diameter(s.width, s.points[0]) / 2}
              stroke="none"
              fill={s.color}
            />
          );
        const pressure = s.points[0].length === 3;
        const d = !pressure || objectId ? linePath(s.points) : undefined;
        return (
          <g transform={'translate(' + s.x + ' ' + s.y + ')'}>
            {pressure ? (
              <path data-ink="pressure" d={inkPath(s.points, s.width)} fill={s.color} stroke="none" />
            ) : (
              <path d={d} />
            )}
            {objectId && <path d={d} stroke="transparent" strokeWidth={s.width + 11} />}
          </g>
        );
      }
      case 'text': {
        const { lines } = layoutText(s);
        const x = s.x + (s.align === 'right' ? b.w : s.align === 'center' ? b.w / 2 : 0);
        return (
          <>
            {objectId && (
              <rect
                className="text-hit"
                x={s.x}
                y={s.y}
                width={b.w}
                height={b.h}
                fill="transparent"
                stroke="none"
              />
            )}
            <text
              x={x}
              y={s.y}
              fontFamily={textFamily}
              fontSize={s.size}
              fontWeight={s.bold ? 700 : 400}
              fontStyle={s.italic ? 'italic' : 'normal'}
              textAnchor={s.align === 'right' ? 'end' : s.align === 'center' ? 'middle' : 'start'}
              fill={s.color}
              stroke="none"
              style={{ whiteSpace: 'pre' }}
            >
              {lines.map(({ value, start }, i) => (
                <tspan key={start} x={x} y={s.y + s.size * (1 + i * lineHeight)}>
                  {value}
                </tspan>
              ))}
            </text>
          </>
        );
      }
      case 'image':
        return (
          <image
            data-pdf-page={s.pdfPage}
            data-locked={s.locked || undefined}
            href={'/api/files/' + s.assetId}
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
          />
        );
      case 'ellipse':
        return (
          <ellipse cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={b.w / 2} ry={b.h / 2} fill="transparent" />
        );
      case 'rect':
        return <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={3} fill="transparent" />;
      case 'line':
      case 'arrow': {
        const x = s.x + s.w,
          y = s.y + s.h;
        const path = 'M' + s.x + ' ' + s.y + ' L' + x + ' ' + y;
        return (
          <>
            <path d={path} />
            <path d={path} stroke="transparent" strokeWidth={s.width + 11} />
            {s.type === 'arrow' && (
              <path
                d="M -13 -6 L 0 0 L -13 6"
                transform={
                  'translate(' +
                  x +
                  ' ' +
                  y +
                  ') rotate(' +
                  (Math.atan2(s.h, s.w) * 180) / Math.PI +
                  ') scale(' +
                  Math.max(1, s.width / 4) +
                  ')'
                }
              />
            )}
          </>
        );
      }
    }
  }
  return (
    <g
      data-shape-id={objectId}
      stroke={s.color}
      strokeWidth={s.width}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {content()}
      {selected && (
        <rect
          data-selection-outline=""
          x={b.x - 6}
          y={b.y - 6}
          width={b.w + 12}
          height={b.h + 12}
          fill="none"
          stroke="#4659ed"
          strokeDasharray="5 3"
          strokeWidth={1.5}
          pointerEvents="none"
        />
      )}
    </g>
  );
});

type Batch = {
  items: [string, BoardRecord][];
  draft?: string;
  writer?: string;
  selected?: ReadonlyMap<string, unknown>;
  preview?: Transform;
};

// Appending a stroke only rebuilds the tail of a long lesson. A record's
// version identifies its immutable content even after the server echoes it.
export const DrawingBatch = memo(
  function DrawingBatch({ items, draft, writer, selected, preview }: Batch) {
    return items.map(([id, record]) => {
      if (id === draft || id === writer || !record.value) return null;
      const active = selected?.has(id);
      const change = active ? preview : undefined;
      const drawing = (
        <Drawing
          key={id}
          objectId={id}
          shape={change && 'shape' in change ? change.shape : record.value}
          selected={active && selected!.size > 1}
        />
      );
      return change && 'scale' in change ? (
        <g
          key={id}
          transform={'translate(' + change.x + ' ' + change.y + ') scale(' + change.scale + ')'}
        >
          {drawing}
        </g>
      ) : (
        drawing
      );
    });
  },
  (a, b) =>
    a.draft === b.draft &&
    a.writer === b.writer &&
    a.selected === b.selected &&
    a.preview === b.preview &&
    a.items.length === b.items.length &&
    a.items.every(([id, record], i) => id === b.items[i][0] && record.v === b.items[i][1].v),
);
