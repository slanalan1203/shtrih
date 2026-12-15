import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import { centerArea, fitView, sharedArea } from './viewport';
import type { Classroom, RoomState } from './session';
import type { View } from './drawing';

export function useViewportSync(
  svg: RefObject<SVGSVGElement | null>,
  room: Classroom,
  { device, paired, following, online, spotlight }: RoomState,
  readOnly: boolean,
  view: View,
  apply: (next: View) => void,
  busy: () => boolean,
  alignRequest: number,
  resume: boolean,
) {
  // Keep the newest view, including the final position, even on a long pan.
  // Never publish the laptop's computed transform back to the tablet.
  const share = useEffectEvent((canvas: SVGSVGElement) => room.shareArea(sharedArea(canvas, view)));
  const publish = useRef<(() => void) | null>(null);
  useEffect(() => {
    const canvas = svg.current;
    if (!canvas || readOnly || !online || !paired || device !== 'board') return;
    let timer: number | undefined;
    const schedule = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        share(canvas);
      }, 70);
    };
    publish.current = schedule;
    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    schedule();
    return () => {
      publish.current = null;
      clearTimeout(timer);
      resize.disconnect();
    };
  }, [room, svg, readOnly, online, paired, device]);
  useEffect(() => {
    publish.current?.();
  }, [view]);

  const aligned = useRef<number | null>(resume && !paired ? alignRequest : null);
  const blocked = useEffectEvent(
    () => busy() || !!document.querySelector('[role=dialog],.video-stack.expanded,.enlarged-deck'),
  );
  const current = useEffectEvent(() => view);
  const follow = following && paired && device === 'call' && !readOnly;
  useEffect(() => {
    const canvas = svg.current;
    if (!canvas || !online) return;
    let frame = 0,
      timer = 0;
    let target: View | undefined;
    let last = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const update = (now: number) => {
      frame = 0;
      if (follow && !room.read().following) return;
      if (spotlight && Date.now() - spotlight.at > 60_000) {
        room.consume(spotlight);
        return;
      }
      // Never move the paper under the pen. Wait for the text editor, menus,
      // drawing, pinch gestures and native ink to finish, then use the latest area.
      if (blocked()) {
        timer = window.setTimeout(schedule, 100);
        return;
      }
      if (spotlight && !readOnly) {
        aligned.current = alignRequest;
        apply(centerArea(canvas, spotlight.area));
        room.consume(spotlight);
        room.activity.show('Преподаватель показал область доски');
        return;
      }
      if (!follow && aligned.current === alignRequest) return;
      const area = !readOnly && device === 'call' && paired && room.tabletArea;
      if (!area && paired && device === 'call' && !readOnly && (follow || alignRequest > 0)) {
        timer = window.setTimeout(schedule, 100);
        return;
      }
      if (!follow || !area || reduced || aligned.current !== alignRequest) {
        aligned.current = alignRequest;
        apply(area ? centerArea(canvas, area) : fitView(canvas));
        return;
      }
      target ??= centerArea(canvas, area);
      const from = current();
      const dx = target.x - from.x,
        dy = target.y - from.y,
        ds = target.scale - from.scale;
      if (Math.abs(dx) + Math.abs(dy) < 0.35 && Math.abs(ds) < 0.0001) {
        apply(target);
        last = 0;
        return;
      }
      const fraction = 1 - Math.exp(-Math.min(50, last ? now - last : 16) / 48);
      last = now;
      apply({ x: from.x + fraction * dx, y: from.y + fraction * dy, scale: from.scale + fraction * ds });
      frame = requestAnimationFrame(update);
    };
    function schedule() {
      clearTimeout(timer);
      target = undefined;
      if (!frame) frame = requestAnimationFrame(update);
    }
    const stop = follow ? room.watchTablet(schedule) : undefined;
    const resize = follow ? new ResizeObserver(schedule) : undefined;
    resize?.observe(canvas);
    const video = canvas.closest('.room-main')?.querySelector('.video-stack');
    if (video) resize?.observe(video);
    if (spotlight || follow || aligned.current !== alignRequest) schedule();
    return () => {
      stop?.();
      resize?.disconnect();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [alignRequest, follow, room, readOnly, online, device, paired, spotlight, svg, apply]);
}
