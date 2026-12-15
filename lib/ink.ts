import type { Point, Shape } from './board';

export type Stroke = Extract<Shape, { type: 'pen' }>;
export type InkPoint = Stroke['points'][number];

export function inkPoint(
  x: number,
  y: number,
  event: Pick<PointerEvent, 'pressure' | 'tiltX' | 'tiltY'>,
  pressure: boolean,
): InkPoint {
  if (!pressure) return [x, y];
  const force = event.pressure > 0 ? event.pressure : 0.5;
  const tilt = Math.min(1, Math.hypot(event.tiltX || 0, event.tiltY || 0) / 90);
  return [x, y, Math.round(100 * Math.min(1, force + 0.17 * tilt * tilt)) / 100];
}
export function diameter(width: number, point: InkPoint) {
  return point.length === 2 ? width : width * (0.32 + 1.36 * point[2]);
}

const fixed = (n: number) => Math.round(n * 100) / 100;
const xy = (p: Point) => fixed(p.x) + ' ' + fixed(p.y);
const mid = (a: Point, b: Point) => fixed((a.x + b.x) / 2) + ' ' + fixed((a.y + b.y) / 2);

// Filter small coordinate steps across the stroke, not along its direction of travel.
// An irregular sampling interval must not slow the tip or move the two endpoints.
export function centerline(samples: InkPoint[]) {
  const points: Point[] = [];
  for (let i = 0; i < samples.length; i++) {
    const [x, y] = samples[i],
      a = samples[i - 1],
      b = samples[i + 1];
    if (!a || !b) {
      points.push({ x, y });
      continue;
    }
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const squared = dx * dx + dy * dy;
    const t = squared ? ((x - a[0]) * dx + (y - a[1]) * dy) / squared : 0;
    if (t <= 0 || t >= 1) {
      points.push({ x, y });
      continue;
    }
    const ex = a[0] + t * dx - x,
      ey = a[1] + t * dy - y;
    // Keep fine corners of small numbers. Only attenuate subpixel wobble.
    const blend = 0.56 / (1 + (ex * ex + ey * ey) * 0.45);
    points.push({ x: x + ex * blend, y: y + ey * blend });
  }
  return points;
}

// The first and last half-segments are mirrors. Omitting either one shifts one
// side of a pressure ribbon relative to the other, producing visible kinks and holes.
function curve(points: Point[]) {
  if (points.length < 3) return ' L' + xy(points.at(-1)!);
  let path = ' L' + mid(points[0], points[1]);
  for (let i = 1; i < points.length - 1; i++) {
    path += ' Q' + xy(points[i]) + ' ' + mid(points[i], points[i + 1]);
  }
  return path + ' L' + xy(points.at(-1)!);
}
export function linePath(samples: InkPoint[]) {
  const points = centerline(samples);
  return 'M' + xy(points[0]) + curve(points);
}

const cap = (r: number, to: Point) => ' A' + fixed(r) + ' ' + fixed(r) + ' 0 0 0 ' + xy(to);
function ribbon(points: Point[], radii: number[], start: number, end: number) {
  const left: Point[] = [],
    right: Point[] = [];
  let nx = 0,
    ny = 1;
  for (let i = start; i <= end; i++) {
    const p = points[i],
      a = i === start ? p : points[i - 1],
      b = i === end ? p : points[i + 1];
    const before = Math.hypot(p.x - a.x, p.y - a.y) || 1,
      after = Math.hypot(b.x - p.x, b.y - p.y) || 1;
    const dx = (p.x - a.x) / before + (b.x - p.x) / after;
    const dy = (p.y - a.y) / before + (b.y - p.y) / after;
    const length = Math.hypot(dx, dy);
    if (length > 0.0001) {
      nx = -dy / length;
      ny = dx / length;
    }
    const r = radii[i];
    left.push({ x: p.x + nx * r, y: p.y + ny * r });
    right.push({ x: p.x - nx * r, y: p.y - ny * r });
  }
  right.reverse();
  return (
    'M' +
    xy(left[0]) +
    curve(left) +
    cap(radii[end], right[0]) +
    curve(right) +
    cap(radii[start], left[0]) +
    ' Z'
  );
}

// One non-zero-fill SVG path. Round overlapping caps on a sharp reversal avoid
// folding the two sides through each other (the downstroke of a small handwritten 1).
export function inkPath(samples: InkPoint[], width: number) {
  const points = centerline(samples);
  const radii: number[] = [];
  let radius = diameter(width, samples[0]) / 2;
  for (let i = 0; i < samples.length; i++) {
    const measured = diameter(width, samples[i]) / 2;
    const neighbour =
      i > 0 && i + 1 < samples.length
        ? (diameter(width, samples[i - 1]) + diameter(width, samples[i + 1])) / 4
        : measured;
    radius = radius * 0.36 + (measured * 0.68 + neighbour * 0.32) * 0.64;
    radii.push(radius);
  }
  let path = '',
    start = 0;
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i - 1],
      p = points[i],
      b = points[i + 1];
    const ax = p.x - a.x,
      ay = p.y - a.y,
      bx = b.x - p.x,
      by = b.y - p.y;
    if (ax * bx + ay * by < -0.42 * Math.hypot(ax, ay) * Math.hypot(bx, by)) {
      path += ribbon(points, radii, start, i);
      start = i;
    }
  }
  return path + ribbon(points, radii, start, points.length - 1);
}
