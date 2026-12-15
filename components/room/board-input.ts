// Safari can send both Pointer Events and Touch Events for one Pencil
// contact. Merge Pencil input independently of the active tool and retain
// the original hit target. Finger contacts keep their own IDs.
type Sample = Pick<PointerEvent, 'clientX' | 'clientY' | 'pressure' | 'tiltX' | 'tiltY'>;
export type BoardPointer = Sample &
  Pick<
    PointerEvent,
    'pointerId' | 'pointerType' | 'type' | 'button' | 'buttons' | 'target' | 'shiftKey'
  > & {
    getCoalescedEvents?: () => readonly Sample[];
    isTrusted?: boolean;
    prediction?: Sample;
  };

type PencilTouch = Touch & { touchType?: string; altitudeAngle?: number; azimuthAngle?: number };
function touchSample(t: PencilTouch): Sample {
  const tilt = Math.PI / 2 - (t.altitudeAngle ?? Math.PI / 2);
  const angle = t.azimuthAngle ?? 0;
  return {
    clientX: t.clientX,
    clientY: t.clientY,
    pressure: t.force || 0,
    tiltX: (Math.cos(angle) * tilt * 180) / Math.PI,
    tiltY: (Math.sin(angle) * tilt * 180) / Math.PI,
  };
}

// Some WebKit versions expose the optional sampling APIs without returning
// usable data. A failed enhancement must never consume the actual event.
export function coalesced(e: BoardPointer) {
  try {
    return e.getCoalescedEvents?.() || [];
  } catch {
    return [];
  }
}

function forecast(e: PointerEvent) {
  try {
    const next = e.getPredictedEvents?.()[0];
    if (next && next.timeStamp > e.timeStamp && next.timeStamp - e.timeStamp <= 24) return next;
  } catch {
    // Measured positions alone are sufficient.
  }
}

function close(a: Sample, b: Sample) {
  // Touch coordinates can be rounded to CSS pixels while pen samples are fractional.
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) < 0.75;
}

function held(e: PointerEvent) {
  return !(e.buttons & 32) && (!!(e.buttons & 1) || (!e.buttons && e.pressure > 0));
}

type Source = 'pointer' | 'touch';
type Contact = {
  pointer?: number;
  touch?: number;
  start: Sample;
  last?: Sample;
  pending?: Sample;
  cancelTimer?: number;
  touchFrame?: number;
  time: number;
};

export function listenForBoardInput(
  canvas: SVGSVGElement,
  penMode: () => 'ink' | 'tool' | false,
  send: (event: BoardPointer) => void,
) {
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let current: Contact | undefined;
  let outside: number | undefined;
  // A release from one API finishes the stroke immediately. Remember only
  // its paired endpoint, never a time window in which new downs are ignored.
  let tail: { source: Source; id: number; point: Sample; time: number } | undefined;
  function trailing(source: Source, id: number, point: Sample, end: boolean, cancel = false) {
    if (!tail || tail.source !== source || tail.id !== id) return false;
    const match =
      performance.now() - tail.time < 80 &&
      (cancel || Math.hypot(tail.point.clientX - point.clientX, tail.point.clientY - point.clientY) < 2);
    if (end || !match) tail = undefined;
    return match;
  }
  const inside = (target: EventTarget | null) => target instanceof Node && canvas.contains(target);

  // Use one internal ID until release, even if the second stream joins late.
  // Never synthesize DOM events or give recovered contacts pointer capture.
  function ink(
    type: string,
    point: Sample,
    samples?: readonly Sample[],
    prediction?: Sample,
    target?: EventTarget | null,
    shiftKey = false,
  ) {
    const pressed = type === 'pointerdown' || type === 'pointermove';
    send({
      type,
      pointerId: -2,
      pointerType: 'pen',
      target: target || canvas,
      prediction,
      shiftKey,
      button: type === 'pointermove' ? -1 : 0,
      buttons: pressed ? 1 : 0,
      clientX: point.clientX,
      clientY: point.clientY,
      pressure: point.pressure,
      tiltX: point.tiltX,
      tiltY: point.tiltY,
      getCoalescedEvents: samples ? () => samples : undefined,
    });
  }
  function contact(
    source: Source,
    id: number,
    time: number,
    point: Sample,
    target?: EventTarget | null,
    shiftKey = false,
  ) {
    if (tail?.source === source) tail = undefined;
    // Match only the other report of a down. Two downs from the same
    // stream always start separate strokes, even within a single frame.
    if (
      current &&
      current[source] === undefined &&
      !current.last &&
      !current.pending &&
      !current.cancelTimer &&
      Math.abs(time - current.time) < 40 &&
      Math.hypot(current.start.clientX - point.clientX, current.start.clientY - point.clientY) < 4
    ) {
      current[source] = id;
      return;
    }
    if (current) {
      flushTouch(current);
      clearContact();
    }
    current = { start: point, time, [source]: id };
    ink('pointerdown', point, undefined, undefined, target, shiftKey);
  }

  function clearContact() {
    if (current?.cancelTimer) window.clearTimeout(current.cancelTimer);
    if (current?.touchFrame) cancelAnimationFrame(current.touchFrame);
    current = undefined;
  }
  function flushTouch(active: Contact, points?: readonly Sample[]) {
    const sample = active.pending;
    if (!sample) return;
    if (active.touchFrame) cancelAnimationFrame(active.touchFrame);
    active.touchFrame = undefined;
    active.pending = undefined;
    if (points?.some((point) => close(point, sample))) return;
    active.last = sample;
    ink('pointermove', sample);
  }
  function progress(
    source: Source,
    id: number,
    time: number,
    point: Sample,
    samples?: readonly Sample[],
    prediction?: Sample,
  ) {
    if (trailing(source, id, point, false)) return;
    if (!current) {
      if (penMode() !== 'ink') return;
      // Recover a missing down from actual contact, including the first
      // coalesced measurement. Never start a stroke from a hover or an up.
      contact(source, id, time, samples?.[0] ?? point);
    }
    const active = current!;
    active[source] ??= id;
    if (active[source] !== id) return;
    if (active.cancelTimer) {
      window.clearTimeout(active.cancelTimer);
      active.cancelTimer = undefined;
    }
    // A touch summary may arrive just before its batch of high-resolution
    // pen samples. Hold only that redundant report until the matching batch,
    // a new touch sample, release, or the next frame, whichever comes first.
    if (source === 'touch' && active.pointer !== undefined) {
      flushTouch(active);
      if (active.last && close(active.last, point)) return;
      active.pending = point;
      active.touchFrame = requestAnimationFrame(() => flushTouch(active));
      return;
    }
    if (active.pending) flushTouch(active, samples ?? [point]);
    active.last = samples?.at(-1) ?? point;
    ink('pointermove', point, samples, prediction);
  }
  function finish(source: Source, id: number, point: Sample, cancel: boolean) {
    if (trailing(source, id, point, true, cancel)) return;
    const active = current;
    if (!active || (active[source] !== undefined && active[source] !== id)) return;
    flushTouch(active);
    // A cancel on one API can be followed by a real release on the other.
    // A surviving stream can resume several frames later. The watchdog
    // releases a stuck contact, never delaying an up or the next stroke.
    if (cancel && active.pointer !== undefined && active.touch !== undefined && !active.cancelTimer) {
      active.cancelTimer = window.setTimeout(() => {
        if (current !== active) return;
        clearContact();
        ink('pointercancel', point);
      }, 120);
      return;
    }
    const other = source === 'pointer' ? 'touch' : 'pointer';
    const paired = active[other];
    if (!cancel && paired !== undefined && !active.cancelTimer)
      tail = { source: other, id: paired, point, time: performance.now() };
    clearContact();
    ink(cancel ? 'pointercancel' : 'pointerup', point);
  }
  function pointer(e: PointerEvent) {
    const id = e.pointerId;
    if (e.type === 'pointerdown') {
      if (e.pointerType === 'pen') outside = inside(e.target) ? undefined : id;
      if (!inside(e.target)) return;
      if (e.cancelable) e.preventDefault();
      if (
        e.pointerType === 'pen' &&
        penMode() &&
        !(e.buttons & 32) &&
        (e.button === 0 || (e.button === -1 && held(e)))
      ) {
        contact('pointer', id, e.timeStamp, e, e.target, e.shiftKey);
        return;
      }
    } else if (e.pointerType === 'pen' || current?.pointer === id) {
      if (outside === id) {
        if (e.type !== 'pointermove') outside = undefined;
        return;
      }
      if (e.type === 'pointermove') {
        if (held(e) && (current || (inside(e.target) && penMode() === 'ink'))) {
          const samples = coalesced(e);
          progress('pointer', id, e.timeStamp, e, samples.length ? samples : undefined, forecast(e));
          return;
        }
        if (current) {
          if (current.touch === undefined && e.isTrusted && !e.buttons && !e.pressure)
            finish('pointer', id, e, true);
          return;
        }
      } else if (current) {
        finish('pointer', id, e, e.type === 'pointercancel');
        return;
      }
    }
    send(e);
  }

  function touch(e: TouchEvent) {
    const mode = penMode();
    if (!current && !mode) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i] as PencilTouch;
      if (t.target && !inside(t.target)) continue;
      // CSS touch-action and cancelling pointerdown alone don't cancel
      // WebKit's own tap/handwriting gestures. Keep the listener non-passive
      // and restricted to the drawing surface, never menus or text fields.
      const pencil = t.touchType === 'stylus' || (!t.touchType && current?.touch === t.identifier);
      if (e.cancelable && (pencil || (ios && mode === 'ink' && e.touches.length < 2)))
        e.preventDefault();
      if (!pencil) continue;
      const sample = touchSample(t);
      if (e.type === 'touchstart')
        contact('touch', t.identifier, e.timeStamp, sample, t.target || e.target, e.shiftKey);
      else if (e.type === 'touchmove') progress('touch', t.identifier, e.timeStamp, sample);
      else finish('touch', t.identifier, sample, e.type === 'touchcancel');
    }
  }
  function reset() {
    clearContact();
    outside = undefined;
    tail = undefined;
  }
  function hide() {
    if (document.hidden) reset();
  }
  const pointers = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
  const touches = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
  for (const name of pointers) window.addEventListener(name, pointer, true);
  for (const name of touches) canvas.addEventListener(name, touch, { capture: true, passive: false });
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', hide);
  return () => {
    clearContact();
    for (const name of pointers) window.removeEventListener(name, pointer, true);
    for (const name of touches) canvas.removeEventListener(name, touch, true);
    window.removeEventListener('blur', reset);
    document.removeEventListener('visibilitychange', hide);
  };
}
