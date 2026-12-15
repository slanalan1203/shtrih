import type { Point } from '@/lib/board';
import { magnify, type View } from './drawing';

function pair(points: Map<number, Point>) {
  const [a, b] = points.values();
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

export class Fingers {
  private contacts = new Map<number, Point>();
  private initial = new Map<number, Point>();
  private pinch?: ReturnType<typeof pair> & { view: View };
  private started = 0;
  private max = 0;
  private moved = false;
  private firstTap?: Point & { time: number };

  get stationary() {
    return !this.moved;
  }

  get active() {
    return this.contacts.size > 0;
  }
  get multiple() {
    return this.max >= 2 && this.active;
  }
  has(id: number) {
    return this.contacts.has(id);
  }
  reset() {
    this.firstTap = undefined;
    this.clearContacts();
  }
  private clearContacts() {
    this.contacts.clear();
    this.initial.clear();
    this.pinch = undefined;
    this.max = 0;
    this.moved = false;
  }
  begin(id: number, p: Point, view: View) {
    if (!this.contacts.size) {
      this.clearContacts();
      this.started = performance.now();
    }
    this.contacts.set(id, p);
    this.initial.set(id, p);
    this.max = Math.max(this.max, this.contacts.size);
    if (this.contacts.size === 2) this.pinch = { ...pair(this.contacts), view };
  }
  move(id: number, p: Point) {
    const first = this.initial.get(id);
    if (!first) return;
    this.contacts.set(id, p);
    if (Math.hypot(p.x - first.x, p.y - first.y) > 6) this.moved = true;
    if (!this.pinch || this.contacts.size !== 2 || !this.moved) return;
    const { center, distance } = pair(this.contacts);
    const start = this.pinch;
    const v = magnify(start.center, start.view, distance / start.distance);
    return { ...v, x: v.x + center.x - start.center.x, y: v.y + center.y - start.center.y };
  }
  end(id: number, cancelled: boolean, doubleTap = false) {
    const initial = this.initial.get(id);
    if (!this.contacts.delete(id)) return;
    this.initial.delete(id);
    if (cancelled) this.moved = true;
    if (this.contacts.size < 2) this.pinch = undefined;
    if (this.contacts.size) return;
    const now = performance.now();
    const count = !this.moved && now - this.started < 330 ? this.max : 0;
    const first = this.firstTap;
    this.reset();
    // Only the non-writing finger in pen-only mode may toggle the eraser.
    if (doubleTap && count === 1 && initial && now - this.started < 230) {
      if (first && now - first.time < 350 && Math.hypot(initial.x - first.x, initial.y - first.y) <= 24)
        return 'eraser';
      this.firstTap = { ...initial, time: now };
    }
    return count === 2 ? 'undo' : count === 3 ? 'redo' : undefined;
  }
}
