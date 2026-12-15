import { useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import { z } from 'zod';
import { colors, type BoardPage, type Shape } from '@/lib/board';
import type { BoardPointer } from './board-input';
import type { View } from './drawing';
import type { Classroom } from './session';

type Host = Window & {
  __shtrihPencilKit?: number;
  __shtrihThemedInk?: boolean;
  webkit?: { messageHandlers?: { shtrihInk?: { postMessage: (value: object) => void } } };
  __shtrihInkReceive?: (packet: Packet) => string;
};
type Packet = {
  session: string;
  lesson: string;
  kind: string;
  sheet?: string;
  contacts?: unknown;
  line?: unknown;
};
type Source = {
  lesson: string;
  room: Classroom;
  svg: RefObject<SVGSVGElement | null>;
  board: BoardPage;
  view: View;
  enabled: boolean;
  pressure: boolean;
  hover: boolean;
  width: number;
  color: string;
  onTouch: (event: BoardPointer) => void;
  onBegin: () => void;
  onLine: () => void;
};
const uuid = z.uuid();
const contacts = z
  .array(
    z.object({
      id: z.int().positive(),
      phase: z.enum(['down', 'move', 'up', 'cancel']),
      x: z.number().finite(),
      y: z.number().finite(),
    }),
  )
  .min(1)
  .max(16);
const header = z.object({
  id: uuid,
  color: z.enum(colors),
  width: z.number().min(1).max(16),
  points: z.custom<number[][]>((p) => Array.isArray(p) && p.length > 0 && p.length <= 48000),
});
const valid = (x: number) => Number.isFinite(x) && Math.abs(x) <= 10000000;
const round = (n: number) => Math.round(n * 10) / 10;

// PencilKit provides absolute board coordinates. Keep the existing wire format,
// including the overlapping end point when a very long stroke spans records.
function decode(line: unknown) {
  const parsed = header.safeParse(line);
  if (!parsed.success) return;
  const { id, color, width, points } = parsed.data;
  const changes: { key: string; next: Shape }[] = [];
  let pen: Extract<Shape, { type: 'pen' }> | undefined;
  for (const [index, p] of points.entries()) {
    if (
      !Array.isArray(p) ||
      (p.length !== 2 && p.length !== 3) ||
      p.length !== points[0].length ||
      !valid(p[0]) ||
      !valid(p[1]) ||
      (p.length === 3 && !(Number.isFinite(p[2]) && p[2] >= 0 && p[2] <= 1))
    )
      return;
    if (!pen) {
      pen = { type: 'pen', color, width, x: round(p[0]), y: round(p[1]), points: [] };
      changes.push({ key: id, next: pen });
    }
    const dx = round(p[0] - pen.x),
      dy = round(p[1] - pen.y);
    if (!valid(dx) || !valid(dy)) return;
    pen.points.push(p.length === 3 ? [dx, dy, p[2]] : [dx, dy]);
    if (pen.points.length === 3000 && index < points.length - 1) {
      pen = {
        type: 'pen',
        color,
        width,
        x: round(p[0]),
        y: round(p[1]),
        points: [p.length === 3 ? [0, 0, p[2]] : [0, 0]],
      };
      changes.push({ key: crypto.randomUUID(), next: pen });
    }
  }
  return changes;
}
function port() {
  const host = window as Host;
  return host.__shtrihPencilKit === 1 ? host.webkit?.messageHandlers?.shtrihInk : undefined;
}
export function supportsKit() {
  return typeof window !== 'undefined' && typeof port()?.postMessage === 'function';
}

// Older native builds use the stored ink color even before pen-up.
export function legacyInk() {
  return supportsKit() && !(window as Host).__shtrihThemedInk;
}

const controls =
  '.floating,.video-tile,.hide-videos,.room-warning,.room-chat,.call-controls,.image-shortcuts,.board-context,.image-drop,.board-editor';
function rect(el: Element) {
  const { left, top, width, height } = el.getBoundingClientRect();
  return [left, top, width, height];
}

// This runs only inside the signed app. Safari and older builds keep the web
// input path. Neither the network nor a remote drawing can replace the canvas.
function connect(svg: SVGSVGElement, room: Classroom, lesson: string, read: () => Source) {
  const host = window as Host;
  const handler = port()!;
  const session = crypto.randomUUID();
  let revision = 0,
    last = '',
    frameId = 0;
  let attached = true;
  const owner = { lesson, session };
  const controlsSize = new ResizeObserver(schedule);
  const known = new Set<Element>();
  const masked = new Map<string, { sheet: string; version: string; node?: Element }>();
  // Only hide web ink while the native sheet occupies the exact same viewport.
  // Never wait on a round trip to show it after a tool change or a pinch.
  const sheets = new Map<string, string>();
  let viewport = '';
  function reveal(sheet?: string) {
    for (const [key, mark] of masked) {
      if (sheet && mark.sheet !== sheet) continue;
      mark.node?.removeAttribute('data-native-ink');
      masked.delete(key);
    }
  }
  function paint(board: BoardPage) {
    for (const [key, mark] of masked) {
      if (board.get(key)?.v !== mark.version) {
        mark.node?.removeAttribute('data-native-ink');
        masked.delete(key);
      } else if (!mark.node?.isConnected) {
        const node = svg.querySelector('[data-drawings] [data-shape-id="' + key + '"]');
        if (node) {
          node.setAttribute('data-native-ink', mark.sheet);
          mark.node = node;
        }
      }
    }
  }
  function schedule() {
    if (attached && !frameId) frameId = requestAnimationFrame(sync);
  }
  function sync() {
    cancelAnimationFrame(frameId);
    frameId = 0;
    if (!attached) return;
    const { enabled, pressure, hover, view, color, width } = read();
    const nodes = new Set(document.querySelectorAll('.classroom :is(' + controls + ')'));
    for (const node of known)
      if (!nodes.has(node)) {
        controlsSize.unobserve(node);
        known.delete(node);
      }
    const holes: number[][] = [];
    for (const node of nodes) {
      if (!known.has(node)) {
        controlsSize.observe(node);
        known.add(node);
      }
      const frame = rect(node);
      if (frame[2] > 0 && frame[3] > 0 && getComputedStyle(node).visibility !== 'hidden')
        holes.push(frame);
    }
    const frame = rect(svg);
    const usable =
      enabled &&
      frame[2] > 0 &&
      frame[3] > 0 &&
      holes.length <= 48 &&
      !document.hidden &&
      !document.querySelector('[role=dialog]') &&
      !document.activeElement?.closest('input,textarea,[contenteditable]');
    const layout = {
      kind: 'layout',
      version: 1,
      ...owner,
      enabled: usable,
      pressure,
      hover,
      color,
      previewColor: host.__shtrihThemedInk
        ? getComputedStyle(svg)
            .getPropertyValue('--pen-' + color.slice(1))
            .trim() || color
        : undefined,
      width,
      screen: [innerWidth, innerHeight],
      frame: frame[2] > 0 && frame[3] > 0 ? frame : [0, 0, 1, 1],
      view: [view.x, view.y, view.scale],
      holes: holes.slice(0, 48),
    };
    const serialized = JSON.stringify(layout);
    if (serialized === last) return;
    const next = usable ? JSON.stringify([layout.screen, layout.frame, layout.view]) : '';
    if (viewport !== next) reveal();
    viewport = next;
    handler.postMessage({ ...layout, revision: ++revision });
    last = serialized;
  }
  function receive(packet: Packet) {
    if (
      !attached ||
      !packet ||
      packet.lesson !== lesson ||
      packet.session !== session ||
      !['/room/' + lesson, '/room/' + lesson + '/board'].includes(location.pathname)
    )
      return 'stale';
    const { kind, sheet } = packet;
    if (kind === 'retire' && sheet) {
      reveal(sheet);
      sheets.delete(sheet);
      room.setNativePending(sheets.size > 0);
      return 'ok';
    }
    const current = room.read();
    if (current.locked || current.status === 'DONE' || current.status === 'CANCELLED') return 'stale';
    const source = read();
    if (kind === 'touch') {
      const touch = contacts.safeParse(packet.contacts);
      if (!touch.success) return 'invalid';
      for (const { id, phase, x, y } of touch.data) {
        if (phase === 'down' && !source.enabled) continue;
        const el = document.elementFromPoint(x, y);
        const pressed = phase === 'down' || phase === 'move';
        source.onTouch({
          type: 'pointer' + phase,
          pointerId: -1000 - id,
          pointerType: 'touch',
          clientX: x,
          clientY: y,
          button: phase === 'move' ? -1 : 0,
          buttons: pressed ? 1 : 0,
          pressure: pressed ? 0.5 : 0,
          shiftKey: false,
          tiltX: 0,
          tiltY: 0,
          target: el && svg.contains(el) ? el : svg,
        });
      }
      return 'ok';
    }
    if (!sheet || !uuid.safeParse(sheet).success) return 'invalid';
    if (kind === 'begin') {
      room.writing();
      sheets.set(sheet, viewport);
      room.setNativePending(true);
      source.onBegin();
      return 'ok';
    }
    if (kind !== 'commit') return 'invalid';
    const changes = decode(packet.line);
    if (!changes?.length) return 'invalid';
    // An acknowledgement may be lost after the web view has accepted a line.
    // Tombstones also count, so a retry can't undo an intentional erasure.
    if (current.board.has(changes[0].key)) return 'ok';
    if (!sheets.has(sheet)) sheets.set(sheet, viewport);
    room.setNativePending(true);
    room.editMany(changes);
    const board = room.read().board;
    for (const { key } of changes) {
      const record = board.get(key);
      if (!record) return 'stale';
      if (viewport && sheets.get(sheet) === viewport) masked.set(key, { sheet, version: record.v });
    }
    source.onLine();
    return 'ok';
  }
  host.__shtrihInkReceive = receive;
  const changes = new MutationObserver((batch) => {
    if (
      batch.some(
        ({ target }) =>
          !svg.contains(target) &&
          !(target instanceof Element && target.closest('.peer-cursor,.pen-tip')),
      )
    )
      schedule();
  });
  changes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-white-paper'],
  });
  changes.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'open', 'inert'],
  });
  controlsSize.observe(svg);
  window.addEventListener('resize', schedule);
  for (const event of ['focusin', 'focusout', 'visibilitychange', 'transitionend', 'animationend'])
    document.addEventListener(event, schedule);
  sync();
  return {
    sync,
    paint,
    close() {
      attached = false;
      changes.disconnect();
      controlsSize.disconnect();
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', schedule);
      for (const event of ['focusin', 'focusout', 'visibilitychange', 'transitionend', 'animationend'])
        document.removeEventListener(event, schedule);
      if (host.__shtrihInkReceive === receive) delete host.__shtrihInkReceive;
      reveal();
      room.setNativePending(false);
      handler.postMessage({ kind: 'detach', ...owner });
    },
  };
}

export function usePencilKit(options: Source) {
  const { room, svg, lesson, board, enabled, pressure, hover, color, width, view } = options;
  const read = useEffectEvent(() => options);
  const bridge = useRef<ReturnType<typeof connect> | null>(null);
  useLayoutEffect(() => {
    if (!svg.current || !supportsKit()) return;
    const connection = connect(svg.current, room, lesson, () => read());
    bridge.current = connection;
    return () => {
      bridge.current = null;
      connection.close();
    };
  }, [room, svg, lesson]);
  useLayoutEffect(() => {
    bridge.current?.sync();
  }, [view, enabled, pressure, hover, color, width]);
  useLayoutEffect(() => {
    bridge.current?.paint(board);
  }, [board]);
}
