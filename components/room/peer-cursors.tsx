import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MousePointer2 } from 'lucide-react';
import type { View } from './drawing';
import { CursorMotion, type PeerPositions, type Position } from './cursor-motion';

const Pointer = memo(function Pointer({
  point,
  view,
  name,
}: {
  point: Position;
  view: View;
  name: string;
}) {
  const node = useRef<HTMLDivElement>(null);
  const [motion] = useState(() => new CursorMotion());
  const viewport = useRef<View | null>(null);
  const previous = useRef<Position | null>(null);
  useLayoutEffect(() => {
    // Interpolate in board coordinates. Pan and zoom on the viewer's screen
    // reproject immediately and never become samples of the speaker's motion.
    if (previous.current !== point) {
      previous.current = point;
      motion.push(
        point,
        performance.now(),
        view.scale,
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      );
    }
    let frame = 0;
    function paint() {
      if (!node.current) return;
      const p = motion.paint(performance.now());
      const x = p.x * view.scale + view.x;
      const y = p.y * view.scale + view.y;
      node.current.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
      if (motion.animating) frame = requestAnimationFrame(paint);
    }
    if (viewport.current !== view || !motion.animating) paint();
    else frame = requestAnimationFrame(paint);
    viewport.current = view;
    return () => cancelAnimationFrame(frame);
  }, [motion, point, view]);
  return (
    <div ref={node} className="peer-cursor" data-tone={point.tone} data-testid="peer-cursor">
      <MousePointer2 size={22} fill="currentColor" />
      <span>{name}</span>
    </div>
  );
});

export const PeerCursors = memo(function PeerCursors({
  positions,
  view,
  peer,
}: {
  positions: PeerPositions;
  view: View;
  peer: string;
}) {
  const points = useSyncExternalStore(positions.subscribe, positions.read, positions.read);
  return Object.entries(points).map(([source, point]) => (
    <Pointer key={source} point={point} view={view} name={point.label || peer.split(' ')[0]} />
  ));
});
