import type { Point } from '@/lib/board';

export type Position = Point & { gapMs?: number; label?: string; tone?: number };
type Waypoint = Point & { at: number };

// Time is always local to the viewer. Only the interval between samples comes
// from the sender, so neither clock synchronisation nor a stable RTT is needed.
export class CursorMotion {
  private path: Waypoint[] = [];
  private arrival = 0;
  private shown?: Point;
  private lastFrame = 0;
  private settling = false;
  get animating() {
    return this.moving || this.settling;
  }
  // Smooth only the remote overlay. No extra buffering on outgoing pen or board events.
  paint(now: number): Point {
    const target = this.sample(now);
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    const previous = this.shown;
    const age = now - this.path[0].at;
    if (
      !previous ||
      dt >= 90 ||
      (!this.moving && (age >= 44 || Math.hypot(previous.x - target.x, previous.y - target.y) < 0.12))
    ) {
      this.settling = false;
      return (this.shown = { x: target.x, y: target.y });
    }
    const a = 1 - Math.exp(-Math.max(0, dt) / 18);
    this.settling = true;
    return (this.shown = {
      x: previous.x + (target.x - previous.x) * a,
      y: previous.y + (target.y - previous.y) * a,
    });
  }

  get moving() {
    return this.path.length > 1;
  }

  push({ x, y, gapMs }: Position, now: number, scale: number, reduced: boolean) {
    const elapsed = now - this.arrival;
    this.arrival = now;
    this.advance(now);
    const last = this.path.at(-1);
    // Don't fly across the screen after tab suspension, leaving the board or
    // jumping to a distant part of a zoomed-in drawing.
    if (!last || reduced || elapsed > 240 || Math.hypot(x - last.x, y - last.y) * scale > 520) {
      this.shown = undefined;
      this.settling = false;
      this.path = [{ x, y, at: now }];
      return;
    }
    const interval = gapMs ?? elapsed;
    if (last.at <= now) {
      last.at = now;
      this.path.push({ x, y, at: now + Math.min(68, Math.max(48, interval)) });
      return;
    }
    // A small playout window absorbs uneven packet spacing. Coalesce a burst
    // instead of accumulating lag. Never predict past a known coordinate.
    const at = Math.max(now + 24, last.at + Math.max(8, interval));
    if (at <= now + 80) {
      this.path.push({ x, y, at });
      return;
    }
    // Several packets can arrive together after a pause. Spread the catch-up
    // over the remaining path so the last segment doesn't become one big jump.
    const here = this.sample(now);
    this.path[0] = { ...here, at: now };
    this.path.push({ x, y, at });
    const ratio = 80 / (at - now);
    for (let i = 1; i < this.path.length; i++) {
      const current = this.path[i];
      current.at = now + (current.at - now) * ratio;
    }
    // A burst can contain more samples than the screen can display.
    while (this.path.length > 2 && this.path[1].at - now < 6) this.path.splice(1, 1);
  }

  private advance(now: number) {
    while (this.path.length > 1 && this.path[1].at <= now) this.path.shift();
  }

  sample(now: number): Point {
    this.advance(now);
    const [a, b] = this.path;
    if (!b) return a;
    const t = Math.max(0, (now - a.at) / (b.at - a.at));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
}

// Hovering must not invalidate the entire classroom, video and drawing tree.
export class PeerPositions {
  private points: Record<string, Position> = {};
  private listeners = new Set<() => void>();
  read = () => this.points;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  set(key: string, point: Position | null) {
    if (!point && !this.points[key]) return;
    this.points = { ...this.points };
    if (point)
      this.points[key] = {
        x: point.x,
        y: point.y,
        gapMs: point.gapMs,
        label: point.label,
        tone: point.tone,
      };
    else delete this.points[key];
    for (const fn of this.listeners) fn();
  }
  clear() {
    this.points = {};
    for (const fn of this.listeners) fn();
  }
}
