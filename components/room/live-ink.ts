import { diameter, inkPath, linePath, type Stroke, type InkPoint } from '@/lib/ink';
import type { Point } from '@/lib/board';

// The system forecast is only a visual hint. Never join a predicted point
// to the stored stroke, send it to peers or extrapolate through a turn.
function temporaryTip(points: InkPoint[], tip: Point, scale: number): InkPoint | undefined {
  const b = points.at(-1),
    a = points.at(-2);
  if (!a || !b) return;
  const dx = tip.x - b[0],
    dy = tip.y - b[1];
  const distance = Math.hypot(dx, dy);
  const ax = b[0] - a[0],
    ay = b[1] - a[1];
  const step = Math.hypot(ax, ay);
  if (
    !Number.isFinite(distance) ||
    distance * scale < 0.35 ||
    step === 0 ||
    dx * ax + dy * ay < 0.8 * distance * step
  )
    return;
  const fraction = Math.min(1, 6 / (scale * distance), (step * 1.5) / distance);
  const x = b[0] + dx * fraction,
    y = b[1] + dy * fraction;
  return b.length === 3 ? [x, y, b[2]] : [x, y];
}

// The sampling loop must not rebuild the React tree (including the call and all
// existing objects) for each pointer event. Paint the newest complete sample set
// on a dedicated layer, then replace it with the identical persistent SVG.
export class LiveInk {
  private path: SVGPathElement | null = null;
  private frame = 0;
  private stroke?: Stroke;
  private tip?: InkPoint;
  private style = '';
  attach = (path: SVGPathElement | null) => {
    if (!path) this.clear();
    this.path = path;
  };
  private paint = () => {
    this.frame = 0;
    const path = this.path,
      s = this.stroke;
    if (!path || !s) return;
    const points = this.tip ? [...s.points, this.tip] : s.points;
    if (this.tip) {
      this.tip = undefined;
      // If the pen stops moving, retract the hint on the very next frame.
      this.frame = requestAnimationFrame(this.paint);
    }
    const dot = points.length === 1;
    const fill = !dot && points[0].length === 3;
    const d = dot ? 'M0 0 L0 0' : fill ? inkPath(points, s.width) : linePath(points);
    // Within a stroke only the geometry changes after the initial dot, except
    // when the sample limit causes a new segment with a different origin.
    const origin = 'translate(' + s.x + ' ' + s.y + ')';
    const style = origin + (dot ? 'dot' : 'line');
    if (style !== this.style) {
      this.style = style;
      path.setAttribute('transform', origin);
      path.setAttribute('fill', fill ? s.color : 'none');
      path.setAttribute('stroke', fill ? 'none' : s.color);
      path.setAttribute('stroke-width', String(dot ? diameter(s.width, s.points[0]) : s.width));
    }
    path.setAttribute('d', d);
  };
  draw(s: Stroke, tip?: Point, scale = 1) {
    this.tip = tip && temporaryTip(s.points, tip, scale);
    const first = !this.stroke;
    this.stroke = s;
    if (first) this.paint();
    else if (!this.frame) this.frame = requestAnimationFrame(this.paint);
  }
  clear = () => {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.stroke = undefined;
    this.tip = undefined;
    this.style = '';
    this.path?.removeAttribute('d');
  };
}
