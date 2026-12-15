import type { Cursor } from '@/lib/board';

// A temporary cursor needs a recognisable outline and the current tip. The
// permanent operation and the final provisional ink always keep all samples.
function outline(value: Cursor) {
  const shape = value.preview;
  if (shape?.type !== 'pen' || shape.points.length <= 96) return value;
  const n = shape.points.length - 1;
  const points = Array.from({ length: 96 }, (_, i) => shape.points[Math.round((i * n) / 95)]);
  return { ...value, preview: { ...shape, points } };
}

export class InkTraffic {
  private cursor?: Cursor | null;
  private finished: Cursor[] = [];
  private live = false;
  private sentAt = 0;
  private trailing = 0;
  private frame = 0;
  private fallback = 0;
  private afterPaint = 0;
  private quiet = 0;
  private deadline = 0;
  private incoming: (() => void)[] = [];
  private waiting = 0;

  constructor(
    private send: (value: Cursor | null) => void,
    private write: () => void,
  ) {}

  // Use only a timestamp on the pointer path. Never wait for the connection.
  writing = () => {
    this.quiet = performance.now() + 55;
  };

  preview(value: Cursor | null) {
    if (value?.preview?.type === 'pen') this.writing();
    this.cursor = value;
    if (value || this.live || this.finished.length) this.schedule();
  }

  finish(value: Cursor) {
    this.writing();
    this.cursor = undefined;
    this.finished.push(value);
    this.schedule();
  }

  schedule() {
    if (this.fallback) return;
    // Serialize outside pointer dispatch and leave the drawing frame to paint.
    // Throttled or background tabs still drain via the timer.
    this.frame = requestAnimationFrame(() => {
      this.afterPaint = window.setTimeout(this.drain, 0);
    });
    this.fallback = window.setTimeout(this.drain, 48);
  }

  private cancelFrame() {
    if (this.frame) cancelAnimationFrame(this.frame);
    clearTimeout(this.fallback);
    clearTimeout(this.afterPaint);
    this.frame = this.fallback = this.afterPaint = 0;
  }

  private drain = () => {
    this.cancelFrame();
    const previous = this.finished;
    const cursor = this.cursor;
    this.finished = [];
    this.cursor = undefined;
    if (previous.length) this.live = false;
    for (const stroke of previous) this.send(stroke);
    clearTimeout(this.trailing);
    this.trailing = 0;
    if (cursor) {
      const now = performance.now();
      const elapsed = now - this.sentAt;
      if (this.live && elapsed < 31) {
        // Keep the newest coordinate even if the pointer stops between sends.
        // Never delay an ink commit or a pointer leaving the surface.
        this.cursor = cursor;
        this.trailing = window.setTimeout(() => this.schedule(), 31 - elapsed);
      } else {
        const sample = outline(cursor);
        this.send(this.live ? { ...sample, gapMs: Math.min(250, Math.round(elapsed)) } : sample);
        this.sentAt = now;
        this.live = true;
      }
    } else if (cursor === null && this.live) {
      this.send(null);
      this.live = false;
    }
    this.write();
  };

  // Apply binary updates and their acknowledgements in wire order. On a
  // continuous run of strokes limit the wait so other edits remain visible.
  receive(job: () => void) {
    const now = performance.now();
    if (!this.waiting && now >= this.quiet) return job();
    this.incoming.push(job);
    if (this.waiting) return;
    this.deadline = now + 140;
    this.waiting = window.setTimeout(this.apply, Math.min(this.quiet, this.deadline) - now);
  }

  private apply = () => {
    const wait = Math.min(this.quiet, this.deadline) - performance.now();
    if (wait > 1) {
      this.waiting = window.setTimeout(this.apply, wait);
      return;
    }
    this.flushReceived();
  };

  flushReceived() {
    clearTimeout(this.waiting);
    this.waiting = 0;
    const incoming = this.incoming;
    this.incoming = [];
    for (const job of incoming) job();
  }

  reset() {
    this.cancelFrame();
    clearTimeout(this.waiting);
    clearTimeout(this.trailing);
    this.trailing = this.sentAt = 0;
    this.waiting = this.quiet = this.deadline = 0;
    this.cursor = undefined;
    this.live = false;
    this.finished = [];
    this.incoming = [];
  }
}
