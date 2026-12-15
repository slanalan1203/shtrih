import type { Point } from '@/lib/board';
import { magnify, type View } from './drawing';

type GestureEvent = Event & { clientX: number; clientY: number; scale: number };

export function listenForNavigation(
  canvas: SVGSVGElement,
  update: (transform: (view: View) => View) => void,
  isTouchPinching: () => boolean,
) {
  let gesture: { origin: Point; scale: number } | null = null;
  function origin(e: WheelEvent | GestureEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x >= 0 && x <= rect.width && y >= 0 && y <= rect.height) return { x, y };
    return { x: rect.width / 2, y: rect.height / 2 };
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (isTouchPinching() || gesture) return;

    const mode = e.deltaMode;
    const lines = mode === WheelEvent.DOM_DELTA_LINE;
    const pages = mode === WheelEvent.DOM_DELTA_PAGE;
    const dx = e.deltaX * (pages ? canvas.clientWidth : lines ? 16 : 1);
    const dy = e.deltaY * (pages ? canvas.clientHeight : lines ? 16 : 1);

    // Touchpad pinches arrive as Ctrl+wheel in Chromium and Firefox.
    if (e.ctrlKey) {
      const center = origin(e);
      const factor = Math.exp(-Math.max(-100, Math.min(100, dy)) / 100);
      update((v) => magnify(center, v, factor));
      return;
    }
    // Pan in screen pixels at every zoom level. Some browsers already swap Shift+wheel.
    const horizontal = e.shiftKey && dx === 0;
    update((v) => ({
      ...v,
      x: v.x - (horizontal ? dy : dx),
      y: v.y - (horizontal ? 0 : dy),
    }));
  }

  // Safari reports cumulative scale from gesturestart. Direct touchscreen input
  // is handled by the board's pointer events, so it must not be scaled twice.
  function start(e: Event) {
    e.preventDefault();
    gesture = isTouchPinching() ? null : { origin: origin(e as GestureEvent), scale: 1 };
  }
  function change(e: Event) {
    e.preventDefault();
    if (!gesture || isTouchPinching()) return;
    const { scale } = e as GestureEvent;
    if (!Number.isFinite(scale) || scale <= 0) return;
    const center = gesture.origin;
    const factor = scale / gesture.scale;
    gesture.scale = scale;
    update((v) => magnify(center, v, factor));
  }
  function end(e: Event) {
    if (e.type === 'gestureend') e.preventDefault();
    gesture = null;
  }

  const options = { passive: false };
  canvas.addEventListener('wheel', wheel, options);
  canvas.addEventListener('gesturestart', start, options);
  canvas.addEventListener('gesturechange', change, options);
  canvas.addEventListener('gestureend', end, options);
  window.addEventListener('blur', end);
  return () => {
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('gesturestart', start);
    canvas.removeEventListener('gesturechange', change);
    canvas.removeEventListener('gestureend', end);
    window.removeEventListener('blur', end);
  };
}
