'use client';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useImperativeHandle,
  type Ref,
} from 'react';
import {
  ArrowUpRight,
  LocateFixed,
  Tablet,
  Circle,
  Download,
  Hand,
  ImagePlus,
  BookOpen,
  FileText,
  CirclePlus,
  Pin,
  PinOff,
  ClipboardPaste,
  Maximize2,
  Minus,
  MousePointer2,
  Pencil,
  PenTool,
  Plus,
  Redo2,
  Square,
  Shapes,
  Type,
  Undo2,
  Eraser,
  Trash2,
  Check,
  Palette,
  X,
} from 'lucide-react';
import { flushSync } from 'react-dom';
import { caretAt, layoutText, lineHeight } from '@/lib/board-text';
import { TextEditor, type EditorHandle, type TextSession } from './text-editor';
import { writingWidth, placePaste, revealText } from './text-placement';
import {
  colors,
  bounds,
  textLimit,
  type BoardText,
  type BoardRecord,
  type BoardTool,
  type Point,
  type Shape,
} from '@/lib/board';
import { messageOf } from '@/lib/http';
import { inkPoint } from '@/lib/ink';
import { PeerCursors } from './peer-cursors';
import { LiveInk } from './live-ink';
import { coalesced, listenForBoardInput, type BoardPointer } from './board-input';
import { Fingers } from './fingers';
import {
  capture,
  extent,
  enclosed,
  Frame,
  BoardBubble,
  rectangle,
  type Box,
  type Members,
} from './selection';
import { PencilSettings, usePencil, usePencilActions } from './pencil';
import { legacyInk, usePencilKit } from './pencil-kit';
import { useImages } from './use-images';
import { BoardInsert, type Addition } from './board-insert';
import { isPinned } from './insert-layout';
import { planTransform, transformed, type Handle, type Transform } from './transform';
import { IconButton, cn } from '../ui';
import { Drawing, DrawingBatch, magnify, world, type View } from './drawing';
import { fitView, visibleArea, sharedArea } from './viewport';
import { useViewportSync } from './viewport-sync';
import { listenForNavigation } from './navigation';
import { downloadBoard } from './export';
import type { Classroom, RoomState } from './session';

const displayInk = (color: string) => 'var(--pen-' + color.slice(1) + ', ' + color + ')';

const tools = [
  ['select', 'Выделить', MousePointer2, 'V'],
  ['pan', 'Перемещение', Hand, 'H'],
  ['pen', 'Карандаш', Pencil, 'P'],
  ['text', 'Текст', Type, 'T'],
  ['rect', 'Прямоугольник', Square, 'R'],
  ['ellipse', 'Эллипс', Circle, 'O'],
  ['line', 'Линия', Minus, 'L'],
  ['arrow', 'Стрелка', ArrowUpRight, 'A'],
  ['erase', 'Ластик', Eraser, 'E'],
] as const;
type Draft = { key: string; shape: Shape; version?: string };
type Drag = {
  kind: 'pan' | 'draw' | 'move' | 'resize' | 'erase' | 'text' | 'marquee' | 'press';
  activate?: () => void;
  members?: Members;
  additive?: boolean;
  pendingErase?: string;
  holdDistance?: number;
  handle?: Handle;
  box?: Box;
  preview?: Transform;
  objectId?: string;
  start: Point;
  view: View;
  id: number;
  draft?: Draft;
  origin: Point;
};
type Lettering = Pick<BoardText, 'size' | 'bold' | 'italic' | 'align'> & { color?: BoardText['color'] };
export type BoardSettings = {
  view: View;
  tool: BoardTool;
  color: (typeof colors)[number];
  width: number;
};
type Props = {
  ref: Ref<BoardSettings>;
  resume: BoardSettings | null;
  room: Classroom;
  state: RoomState;
  lessonId: string;
  title: string;
  peer: string;
  alignRequest: number;
  teacher: boolean;
  readOnly: boolean;
  setUploading: (n: number) => void;
};
const shapeTools: BoardTool[] = ['line', 'arrow', 'ellipse', 'rect'];
const noSelection: Members = new Map();
const uid = () => crypto.randomUUID();
function round(n: number) {
  return Math.round(n * 10) / 10;
}
function objectAt(target: EventTarget | null) {
  return target instanceof Element
    ? (target.closest('[data-shape-id]')?.getAttribute('data-shape-id') ?? null)
    : null;
}

export function Board({
  ref,
  resume,
  room,
  state,
  lessonId,
  title,
  peer,
  readOnly,
  setUploading,
  alignRequest,
  teacher,
}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const [addition, setAddition] = useState<(Addition & { canvas: SVGSVGElement }) | null>(null);
  const editor = useRef<EditorHandle>(null);
  const lastTextTap = useRef<{ key: string; time: number; point: Point } | null>(null);
  const [view, applyView] = useState<View>(resume?.view ?? { x: 0, y: 0, scale: 1 });
  const setView = useCallback(
    (next: View | ((v: View) => View)) => {
      room.follow(false);
      applyView(next);
    },
    [room],
  );
  const [tool, changeTool] = useState<BoardTool>(readOnly ? 'pan' : (resume?.tool ?? 'pen'));
  const currentTool = useRef<BoardTool>(tool);
  const previousTool = useRef<BoardTool>('pen');
  const pencil = usePencil();
  const { setSettings } = pencil;
  // Counts stay on this board instance and don't cause any renders while writing.
  const penCheck = useRef({ contacts: 0, strokes: 0 });
  const checkPen = useCallback((reset = false) => {
    if (reset) penCheck.current = { contacts: 0, strokes: 0 };
    return { ...penCheck.current };
  }, []);
  const setTool = useCallback(
    (next: BoardTool) => {
      if (next !== currentTool.current) previousTool.current = currentTool.current;
      currentTool.current = next;
      changeTool(next);
      setSettings(false);
    },
    [setSettings],
  );
  const [color, setColor] = useState<(typeof colors)[number]>(resume?.color ?? colors[0]);
  const [width, setWidth] = useState(resume?.width ?? 3);
  useImperativeHandle(ref, () => ({ view, tool, color, width }), [view, tool, color, width]);
  const [palette, setPalette] = useState(false);
  const [paletteAt, setPaletteAt] = useState<Point | null>(null);
  const [chosen, choose] = useState<Members>(noSelection);
  const members = useMemo(
    () =>
      chosen.size
        ? new Map([...chosen].filter(([key, member]) => state.board.get(key)?.v === member.version))
        : noSelection,
    [chosen, state.board],
  );
  const selected = members.size === 1 ? [...members.keys()][0] : '';
  const select = useCallback(
    (key: string) => choose(key ? capture(room.read().board, [key]) : noSelection),
    [room],
  );
  const deleteChosen = useCallback(() => {
    if (!members.size || readOnly || [...members.values()].some(({ shape }) => isPinned(shape))) return;
    room.editMany([...members].map(([key, { version }]) => ({ key, version, next: null })));
    select('');
  }, [members, room, readOnly, select]);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [insertAt, setInsertAt] = useState<Point | null>(null);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [nativePaste, setNativePaste] = useState(false);
  const atPixel = (p: Point) => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y });
  const [writer, write] = useState<TextSession | null>(null);
  const [lettering, setLettering] = useState<Lettering>({ size: 24 });
  const newText = useCallback(
    (point: Point, text = ''): BoardText => ({
      ...point,
      type: 'text',
      text,
      width: 1,
      ...lettering,
      color: lettering.color ?? color,
    }),
    [lettering, color],
  );
  const startText = useCallback(
    (key?: string, point?: Point, touch = false, boxWidth?: number) => {
      if (!svg.current || readOnly) return;
      const record = key ? room.read().board.get(key) : null;
      const existing = record?.value?.type === 'text' ? record.value : null;
      if (!existing && (key || !point)) return;
      const initial = existing ?? { ...newText(point!), ...(boxWidth ? { boxWidth } : {}) };
      const area = visibleArea(svg.current);
      const moved = revealText(initial, area, view);
      if (moved !== view) setView(moved);
      const limit = Math.max(
        layoutText(initial).w,
        writingWidth(area, view, {
          x: initial.x * moved.scale + moved.x,
          y: initial.y * moved.scale + moved.y,
        }),
      );
      setInsertAt(null);
      setPalette(false);
      setShapesOpen(false);
      setSettings(false);
      lastTextTap.current = null;
      // Keep focus inside the initiating pointer/key event so iPadOS opens
      // the keyboard even when the editor is created by a native listener.
      flushSync(() =>
        write({
          key: key ?? uid(),
          version: record?.v,
          initial,
          limit,
          touch:
            touch || navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches,
          caret: existing && point ? caretAt(initial, point) : initial.text.length,
        }),
      );
    },
    [newText, readOnly, room, view, setSettings, setView],
  );
  const [preview, setPreview] = useState<Transform>();
  const [draft, assignDraft] = useState<Draft | null>(null);
  const [liveInk] = useState(() => new LiveInk());
  const setDraft = useCallback(
    (value: Draft | null) => {
      if (!value) {
        liveInk.clear();
        setPreview(undefined);
      }
      assignDraft(value);
    },
    [liveInk],
  );
  const [error, setError] = useState('');
  const openAddition = useCallback(
    (next: Addition) => {
      setInsertAt(null);
      setPalette(false);
      setSettings(false);
      setShapesOpen(false);
      setError('');
      if (svg.current) setAddition({ ...next, canvas: svg.current });
    },
    [setSettings],
  );
  const images = useImages({
    svg,
    view,
    room,
    lessonId,
    readOnly,
    setUploading,
    setError,
    pasteAt: insertAt ? atPixel(insertAt) : undefined,
    onPdf(file, point) {
      openAddition({ mode: 'pdf', file, point });
    },
    onBlocked(target) {
      setPalette(false);
      setInsertAt(world(target, view));
      setNativePaste(true);
    },
    onText(value, target) {
      if (!svg.current || readOnly) return;
      const text = value.replace(/\r\n?/g, '\n');
      if (!text.trim() || text.length > textLimit)
        return setError('Вставьте от 1 до ' + textLimit + ' символов за раз.');
      const area = visibleArea(svg.current);
      const key = uid();
      room.edit(key, placePaste(newText({ x: 0, y: 0 }, text), area, view, target));
      setError('');
      setInsertAt(null);
      setPalette(false);
      setTool('select');
      select(key);
    },
    onAdded(key) {
      setInsertAt(null);
      select(key);
      setPalette(false);
      setTool('select');
    },
  });
  const pickImage = images.pick;
  function addToBoard(shapes: Shape[], kind: 'pdf' | 'library') {
    const changes = shapes.map((next) => ({ key: uid(), next }));
    room.editMany(changes);
    setTool(kind === 'pdf' ? 'pen' : 'select');
    choose(
      kind === 'pdf'
        ? noSelection
        : capture(
            room.read().board,
            changes.map((c) => c.key),
          ),
    );
  }

  function erase(key: string | null) {
    if (!key) return;
    const entry = room.read().board.get(key);
    if (entry?.value && !isPinned(entry.value)) room.edit(key, null, entry.v);
  }
  const [exporting, setExporting] = useState(false);
  async function savePNG() {
    if (!svg.current || exporting) return;
    setExporting(true);
    setError('');
    try {
      await downloadBoard(svg.current, title);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setExporting(false);
    }
  }
  const drag = useRef<Drag | null>(null);
  const space = useRef(false);
  const fingers = useRef(new Fingers());
  const penId = useRef<number | null>(null);
  const penTip = useRef<HTMLDivElement>(null);
  const lastPen = useRef<Point | null>(null);
  const hold = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hold.current), []);
  function openInsert(position: Point, key: string | null) {
    setSettings(false);
    setShapesOpen(false);
    setNativePaste(false);
    setPalette(false);
    setError('');
    if (key) {
      if (!members.has(key)) select(key);
      setTool('select');
    } else select('');
    setInsertAt(position);
  }
  function quickPalette(point: Point) {
    setInsertAt(null);
    setShapesOpen(false);
    const canvas = svg.current!;
    setSettings(false);
    const area = visibleArea(canvas);
    const x = area.availableWidth < 252 ? 8 : area.left;
    const y = area.availableHeight < 194 ? 8 : area.top;
    const right = area.availableWidth < 252 ? canvas.clientWidth - 8 : area.left + area.availableWidth;
    const bottom =
      area.availableHeight < 194 ? canvas.clientHeight - 8 : area.top + area.availableHeight;
    const beside = point.x + 267 <= right ? point.x + 15 : point.x - 267;
    setPaletteAt({
      x: Math.max(x, Math.min(beside, right - 252)),
      y: Math.max(y, Math.min(point.y - 97, bottom - 194)),
    });
    setPalette(true);
  }
  useEffect(() => {
    if (!paletteAt || !palette || !svg.current) return;
    const canvas = svg.current;
    const { clientWidth, clientHeight } = canvas;
    const observer = new ResizeObserver(() => {
      if (canvas.clientWidth !== clientWidth || canvas.clientHeight !== clientHeight) setPalette(false);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [paletteAt, palette]);
  function switchTool(action: 'eraser' | 'previous') {
    const active = currentTool.current;
    const last = previousTool.current === active ? 'pen' : previousTool.current;
    setInsertAt(null);
    setShapesOpen(false);
    setTool(action === 'eraser' && active !== 'erase' ? 'erase' : last);
    select('');
    setPalette(false);
  }
  usePencilActions((action, position) => {
    if (
      readOnly ||
      (drag.current && drag.current.kind !== 'pan' && action !== 'eraser' && action !== 'previous') ||
      writer ||
      document.querySelector('[role=dialog]') ||
      document.activeElement?.closest('input,textarea,[contenteditable]')
    )
      return;
    pencil.detect();
    if (action === 'eraser' || action === 'previous') return switchTool(action);
    select('');
    if (palette) setPalette(false);
    else quickPalette(position ? relative(position.x, position.y) : lastPen.current || middle());
  });
  const isPan = tool === 'pan' || readOnly;
  const items = useMemo(() => {
    const groups: [string, BoardRecord][][] = [];
    const sheets: [string, BoardRecord][] = [];
    for (const entry of state.board) {
      const shape = entry[1].value;
      if (!shape) continue;
      if (shape.type === 'image' && shape.pdfPage) {
        sheets.push(entry);
        continue;
      }
      if (!groups.length || groups[groups.length - 1].length === 64) groups.push([]);
      groups[groups.length - 1].push(entry);
    }
    // Even when reloading or undoing, a PDF remains behind every annotation.
    if (sheets.length) groups.unshift(sheets);
    return groups;
  }, [state.board]);
  const writerKey = readOnly ? undefined : writer?.key;
  function relative(x: number, y: number) {
    const rect = svg.current!.getBoundingClientRect();
    return { x: x - rect.left, y: y - rect.top };
  }
  function middle() {
    return { x: svg.current!.clientWidth / 2, y: svg.current!.clientHeight / 2 };
  }
  function zoom(factor: number) {
    setView((v) => magnify(middle(), v, factor));
  }
  function fit() {
    if (svg.current) setView(fitView(svg.current));
  }
  useViewportSync(
    svg,
    room,
    state,
    readOnly,
    view,
    applyView,
    () =>
      !!(
        drag.current ||
        fingers.current.active ||
        penId.current !== null ||
        writer ||
        state.nativePending ||
        insertAt ||
        palette ||
        shapesOpen ||
        pencil.settings
      ),
    alignRequest,
    !!resume,
  );
  useEffect(
    () =>
      listenForNavigation(
        svg.current!,
        setView,
        () => fingers.current.multiple || penId.current !== null,
      ),
    [setView],
  );
  // On interruption keep only real pen samples. A cancelled tap, an attempted
  // pinch or a palm must never commit a dot or a line to the cancel coordinates.
  const preservePenStroke = useCallback(() => {
    const d = drag.current;
    if (
      d &&
      d.id === penId.current &&
      d.kind === 'draw' &&
      d.draft?.shape.type === 'pen' &&
      d.draft.shape.points.length > 1
    ) {
      room.edit(d.draft.key, d.draft.shape);
      if (room.read().board.has(d.draft.key)) penCheck.current.strokes++;
    }
  }, [room]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement)?.closest('textarea,input,select,[role=dialog],[contenteditable]') ||
        document.querySelector('[role=dialog]')
      )
        return;
      if (
        e.key === 'Enter' &&
        !e.repeat &&
        currentTool.current === 'select' &&
        selected &&
        members.get(selected)?.shape.type === 'text' &&
        !(e.target as HTMLElement)?.closest('button')
      ) {
        e.preventDefault();
        startText(selected);
        return;
      }
      if (e.code === 'Space' && !(e.target as HTMLElement)?.closest('button')) {
        e.preventDefault();
        space.current = true;
      }
      if (e.key === 'Escape') {
        setSettings(false);
        setPalette(false);
        select('');
        setDraft(null);
        setInsertAt(null);
        setShapesOpen(false);
        setMarquee(null);
        window.clearTimeout(hold.current);
        fingers.current.reset();
        penId.current = null;
        drag.current = null;
        room.cursor(null);
      }
      if (readOnly) return;
      if (e.metaKey || e.ctrlKey) {
        if (e.code === 'KeyZ') {
          e.preventDefault();
          if (e.shiftKey) room.redo();
          else room.undo();
        }
        if (e.code === 'KeyY') {
          e.preventDefault();
          room.redo();
        }
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        members.size &&
        currentTool.current === 'select'
      ) {
        e.preventDefault();
        deleteChosen();
      }
      if (e.code === 'KeyI' && !e.repeat && state.online) pickImage(imageInput.current);
      if (e.code === 'KeyK' && teacher && !e.repeat && state.online && !drag.current)
        openAddition({ mode: 'library' });
      const option = tools.find((t) => e.code === 'Key' + t[3]);
      if (option) {
        setTool(option[0]);
        select('');
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') space.current = false;
    };
    const blur = () => {
      space.current = false;
      window.clearTimeout(hold.current);
      preservePenStroke();
      if (drag.current) room.cursor(null);
      fingers.current.reset();
      penId.current = null;
      drag.current = null;
      setMarquee(null);
      setDraft(null);
      if (penTip.current) penTip.current.hidden = true;
    };
    const hide = () => {
      if (document.hidden) blur();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [
    readOnly,
    room,
    select,
    members,
    selected,
    startText,
    deleteChosen,
    state.online,
    setTool,
    setSettings,
    pickImage,
    teacher,
    openAddition,
    setDraft,
    preservePenStroke,
  ]);
  function begin(e: BoardPointer) {
    const tool = currentTool.current;
    const pen = e.pointerType === 'pen';
    const finger = e.pointerType === 'touch';
    const erasing = pen && (e.button === 5 || (e.buttons & 32) !== 0);
    if (e.button !== 0 && e.button !== 1 && !erasing) return;
    // A broad fingertip can have a larger contact patch than a palm. Track every
    // finger for pinches, except while a pen stroke owns the canvas.
    if (!pen && penId.current !== null) return;
    if (insertAt && finger) {
      setInsertAt(null);
      return;
    }
    if (pen) {
      window.clearTimeout(hold.current);
      preservePenStroke();
      penId.current = null;
      pencil.detect();
      if (penTip.current) penTip.current.hidden = true;
      fingers.current.reset();
      drag.current = null;
      setDraft(null);
    }
    setSettings(false);
    setInsertAt(null);
    setShapesOpen(false);
    setMarquee(null);
    if (writer) {
      editor.current?.commit();
      return;
    }
    setPalette(false);
    setError('');
    const local = relative(e.clientX, e.clientY);
    const p = world(local, view);
    const corner = (e.target as Element)
      .closest('[data-resize]')
      ?.getAttribute('data-resize') as Handle | null;
    const el = corner ? (members.keys().next().value ?? null) : objectAt(e.target);
    if (e.isTrusted) {
      try {
        svg.current!.setPointerCapture(e.pointerId);
      } catch (error) {
        // Very short contacts can already be released before capture is requested.
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
      }
    }
    if (!pen && document.activeElement !== svg.current) svg.current!.focus({ preventScroll: true });
    else if (
      pen &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement.matches('textarea,input,[contenteditable]')
    )
      document.activeElement.blur();
    if (pen) {
      penId.current = e.pointerId;
      lastPen.current = local;
    }
    if (finger) {
      fingers.current.begin(e.pointerId, local, view);
      if (fingers.current.multiple) {
        window.clearTimeout(hold.current);
        drag.current = null;
        setDraft(null);
        room.cursor(null);
        return;
      }
    }
    if (finger && !readOnly && !corner) {
      // Wait only for a stationary finger. Normal strokes draw immediately.
      const id = e.pointerId;
      window.clearTimeout(hold.current);
      hold.current = window.setTimeout(() => {
        if (
          !svg.current ||
          !fingers.current.has(id) ||
          fingers.current.multiple ||
          !fingers.current.stationary ||
          penId.current !== null
        )
          return;
        fingers.current.reset();
        drag.current = null;
        setDraft(null);
        setMarquee(null);
        room.cursor(null);
        openInsert(p, el);
      }, 510);
    }
    const base = {
      view,
      start: p,
      id: e.pointerId,
      origin: { x: e.clientX - local.x, y: e.clientY - local.y },
    };
    // Other tools can erase, open the editor, or change the selection on
    // contact. Resolve a stationary press before performing any such action.
    // Freehand ink still paints on the first sample.
    const canHold = pen && pencil.prefs.hold && !readOnly && !space.current && e.button !== 1 && !corner;
    function startAction() {
      drag.current = null;
      if (currentTool.current !== tool) return;
      if (
        tool === 'pan' ||
        readOnly ||
        space.current ||
        e.button === 1 ||
        (finger && pencil.prefs.only && !corner)
      ) {
        drag.current = { ...base, kind: 'pan', start: local };
        return;
      }
      if (tool === 'erase' || erasing) {
        if (!finger) erase(el);
        drag.current = { ...base, kind: 'erase', pendingErase: finger && el ? el : undefined };
        return;
      }
      const original = el ? state.board.get(el)?.value : null;
      if (tool === 'select') {
        if (!el || !original || isPinned(original)) {
          if (!e.shiftKey || isPinned(members.get(selected)?.shape)) select('');
          drag.current = { ...base, kind: 'marquee', additive: e.shiftKey, objectId: el ?? undefined };
          return;
        }
        if (e.shiftKey && !corner) {
          const updated = new Map(isPinned(members.get(selected)?.shape) ? noSelection : members);
          if (updated.has(el)) updated.delete(el);
          else updated.set(el, { shape: original, version: state.board.get(el)!.v });
          choose(updated);
          return;
        }
        const group = members.has(el) ? members : capture(state.board, [el]);
        choose(group);
        drag.current = {
          ...base,
          kind: corner ? 'resize' : 'move',
          handle: corner || undefined,
          members: group,
          box: extent(group)!,
          objectId: el,
        };
        return;
      }
      select('');
      if (tool === 'text') {
        drag.current = {
          ...base,
          kind: 'text',
          objectId: original?.type === 'text' && el ? el : undefined,
        };
        return;
      }
      const style = { x: round(p.x), y: round(p.y), color, width };
      if (tool === 'image') return;
      const shape: Shape =
        tool === 'pen'
          ? { ...style, type: 'pen', points: [inkPoint(0, 0, e, pen && pencil.prefs.pressure)] }
          : { ...style, type: tool, w: 0, h: 0 };
      const draft = { key: uid(), shape };
      const stroke: Drag = { ...base, kind: 'draw', draft, holdDistance: 0 };
      drag.current = stroke;
      if (pen && shape.type === 'pen') penCheck.current.contacts++;
      if (shape.type === 'pen') {
        liveInk.draw(shape);
        room.writing();
      } else setDraft(draft);
    }
    if (canHold && (tool !== 'pen' || erasing)) {
      drag.current = { ...base, kind: 'press', start: local, activate: startAction };
    } else startAction();
    if (canHold) {
      const current = drag.current;
      hold.current = window.setTimeout(() => {
        if (!current || drag.current !== current || penId.current !== base.id || !svg.current) return;
        drag.current = null;
        setDraft(null);
        room.cursor(null);
        if (currentTool.current === tool && !document.querySelector('[role=dialog]'))
          quickPalette(local);
      }, 510);
    }
  }
  function move(e: BoardPointer) {
    if (penId.current !== null && penId.current !== e.pointerId) return;
    if (e.pointerType === 'touch' && !fingers.current.has(e.pointerId)) return;
    const waiting = drag.current;
    if (waiting?.kind === 'press' && waiting.id === e.pointerId) {
      const moved = ({ clientX, clientY }: Pick<BoardPointer, 'clientX' | 'clientY'>) =>
        Math.hypot(
          clientX - waiting.origin.x - waiting.start.x,
          clientY - waiting.origin.y - waiting.start.y,
        ) > 4;
      if (!moved(e) && !coalesced(e).some(moved)) return;
      window.clearTimeout(hold.current);
      waiting.activate?.();
    }
    const active = drag.current;
    const origin = active?.id === e.pointerId && active.kind === 'draw' ? active.origin : null;
    const local = origin
      ? { x: e.clientX - origin.x, y: e.clientY - origin.y }
      : relative(e.clientX, e.clientY);
    if (e.pointerType === 'touch') {
      const next = fingers.current.move(e.pointerId, local);
      if (!fingers.current.stationary) window.clearTimeout(hold.current);
      if (next) setView(next);
      if (fingers.current.multiple) return;
    }
    if (e.pointerType === 'pen' && e.type === 'pointermove') {
      lastPen.current = local;
      const hover = penTip.current;
      if (hover) {
        hover.hidden =
          !!e.buttons || !pencil.prefs.hover || readOnly || (tool !== 'pen' && tool !== 'erase');
        if (!hover.hidden)
          hover.style.transform = 'translate(' + local.x + 'px,' + local.y + 'px) translate(-50%, -50%)';
      }
    }
    const d = active,
      p = world(local, origin ? active!.view : view);
    if (d && d.id === e.pointerId) {
      if (d.kind === 'text' && !d.objectId) {
        const w = Math.abs(p.x - d.start.x);
        setMarquee(
          w * d.view.scale >= 40
            ? { x: Math.min(d.start.x, p.x), y: d.start.y, w, h: lettering.size * lineHeight }
            : null,
        );
        return;
      }
      if (d.kind === 'marquee') {
        setMarquee(rectangle(d.start, p));
        return;
      }
      if (d.kind === 'pan') {
        if (e.pointerType === 'touch' && pencil.prefs.only && fingers.current.stationary) return;
        setView({ ...d.view, x: d.view.x + local.x - d.start.x, y: d.view.y + local.y - d.start.y });
        return;
      }
      if (d.kind === 'erase') {
        if (d.pendingErase && Math.hypot(p.x - d.start.x, p.y - d.start.y) * view.scale < 6) return;
        if (d.pendingErase) {
          erase(d.pendingErase);
          d.pendingErase = undefined;
        }
        const target = document.elementFromPoint(e.clientX, e.clientY);
        if (svg.current?.contains(target)) {
          const key = objectAt(target);
          erase(key);
        }
      }
      if (d.members && d.box) {
        const delta = { x: round(p.x - d.start.x), y: round(p.y - d.start.y) };
        d.preview =
          Math.hypot(delta.x, delta.y) * d.view.scale < 2
            ? undefined
            : planTransform(d.members, d.box, d.handle, delta, d.view.scale, e.shiftKey);
        setPreview(d.preview);
      }
      if (d.draft) {
        const s = d.draft.shape;
        let x = round(p.x - d.start.x),
          y = round(p.y - d.start.y);
        if (s.type === 'pen') {
          // This private buffer only becomes immutable once the pointer is lifted.
          const points = s.points;
          const events =
            e.type === 'pointermove' && (e.pointerType === 'pen' || e.pointerType === 'touch')
              ? coalesced(e)
              : [];
          const pressure = s.points[0].length === 3;
          let changed = false;
          // A coalesced event is a summary. Replaying it after its own samples can
          // briefly reverse direction on a curve and make a spike at the tip.
          for (const sample of events.length ? events : [e]) {
            const a =
              sample === e
                ? p
                : world({ x: sample.clientX - d.origin.x, y: sample.clientY - d.origin.y }, d.view);
            const sx = round(a.x - d.start.x),
              sy = round(a.y - d.start.y);
            const last = points.at(-1)!;
            const distance = Math.hypot(last[0] - sx, last[1] - sy) * d.view.scale;
            if (distance <= 0.35) continue;
            changed = true;
            // The summary of a tiny loop may be right back at its starting point.
            if (d.holdDistance !== undefined) {
              d.holdDistance += distance;
              if (d.holdDistance > 10 || Math.hypot(sx, sy) * d.view.scale > 4) {
                window.clearTimeout(hold.current);
                d.holdDistance = undefined;
              }
            }
            if (points.length >= 3000) {
              room.edit(d.draft.key, { ...s, ...d.start, points: [...points] });
              d.start = { x: d.start.x + last[0], y: d.start.y + last[1] };
              d.draft.key = uid();
              points.length = 0;
              points.push(last.length === 3 ? [0, 0, last[2]] : [0, 0]);
            }
            const dx = round(a.x - d.start.x),
              dy = round(a.y - d.start.y);
            // pointerup reports zero force. Keep the final measured thickness.
            points.push(
              (e.type === 'pointerup' || sample.pressure === 0) && last.length === 3
                ? [dx, dy, last[2]]
                : inkPoint(dx, dy, sample, pressure),
            );
          }
          if (changed) {
            s.x = d.start.x;
            s.y = d.start.y;
            if (e.type === 'pointermove') {
              const tip = e.prediction;
              liveInk.draw(
                s,
                tip && {
                  x: (tip.clientX - d.origin.x - d.view.x) / d.view.scale - s.x,
                  y: (tip.clientY - d.origin.y - d.view.y) / d.view.scale - s.y,
                },
                d.view.scale,
              );
            }
          }
        } else if ('w' in s) {
          if (e.shiftKey) {
            if (s.type === 'line' || s.type === 'arrow') {
              if (Math.abs(x) > Math.abs(y)) y = 0;
              else x = 0;
            } else y = Math.abs(x) * (Math.sign(y) || 1);
          }
          d.draft.shape = { ...s, w: x, h: y };
        }
        if (s.type !== 'pen') setDraft({ ...d.draft });
      }
    }
    if (e.type === 'pointermove' && !readOnly) {
      room.cursor({ ...p, preview: d?.kind === 'draw' ? d.draft?.shape : null });
    }
  }
  function end(e: BoardPointer, cancel = false) {
    const waiting = drag.current;
    if (!cancel && waiting?.kind === 'press' && waiting.id === e.pointerId) waiting.activate?.();
    const d = drag.current;
    // WebKit can omit pointerType when cancelling a contact.
    const pen = penId.current === e.pointerId;
    const finger = fingers.current.has(e.pointerId);
    if (!pen && !finger && d?.id !== e.pointerId) return;
    // A rapid stroke may consist entirely of down and up, with no move events.
    if (
      !cancel &&
      d?.id === e.pointerId &&
      ((d.kind === 'draw' && (finger || pen)) || d.kind === 'move' || d.kind === 'resize')
    )
      move(e);
    if (pen) {
      window.clearTimeout(hold.current);
      if (cancel) preservePenStroke();
      penId.current = null;
    }
    if (finger) {
      window.clearTimeout(hold.current);
      if (!cancel && fingers.current.stationary)
        fingers.current.move(e.pointerId, relative(e.clientX, e.clientY));
      const action = fingers.current.end(
        e.pointerId,
        cancel,
        !readOnly && pencil.prefs.only && pencil.prefs.doubleTap,
      );
      if (action === 'eraser') switchTool(action);
      else if (action && !readOnly && pencil.prefs.history) room[action]();
    }
    if (!d || d.id !== e.pointerId) return;
    if (d.kind === 'marquee') {
      if (!cancel) {
        const box = rectangle(d.start, world(relative(e.clientX, e.clientY), d.view));
        if (d.objectId && Math.hypot(box.w, box.h) * d.view.scale < 4) select(d.objectId);
        else {
          const matched = capture(state.board, enclosed(state.board, box, d.view.scale));
          choose(
            d.additive && !isPinned(members.get(selected)?.shape)
              ? new Map([...members, ...matched])
              : matched,
          );
        }
      }
      setMarquee(null);
    }
    if (!cancel && d.pendingErase) erase(d.pendingErase);
    if (d.kind === 'text') {
      setMarquee(null);
      if (!cancel) {
        const p = world(relative(e.clientX, e.clientY), d.view);
        const w = Math.abs(p.x - d.start.x);
        const column = !d.objectId && w * d.view.scale >= 40;
        startText(
          d.objectId,
          column ? { x: Math.min(d.start.x, p.x), y: d.start.y } : d.start,
          finger || pen,
          column ? w : undefined,
        );
      }
    }
    if (
      !cancel &&
      (finger || pen) &&
      d.kind === 'move' &&
      d.objectId &&
      !d.preview &&
      d.members?.size === 1 &&
      d.members.get(d.objectId)?.shape.type === 'text'
    ) {
      const last = lastTextTap.current;
      const time = performance.now();
      if (
        last &&
        last.key === d.objectId &&
        time - last.time < 380 &&
        Math.hypot(last.point.x - d.start.x, last.point.y - d.start.y) * d.view.scale < 25
      )
        startText(d.objectId, d.start, finger || pen);
      else lastTextTap.current = { key: d.objectId, time, point: d.start };
    }
    if (!cancel && d.members && d.preview) {
      const change = d.preview;
      room.editMany(
        [...d.members].map(([key, { shape, version }]) => ({
          key,
          version,
          next: transformed(shape, change),
        })),
      );
      choose(capture(room.read().board, d.members.keys()));
    }
    if (!cancel && d.draft) {
      const { key, shape } = d.draft;
      if (!('w' in shape) || Math.hypot(shape.w, shape.h) > 2) {
        room.edit(key, shape, d.draft.version);
        if (pen && shape.type === 'pen' && room.read().board.has(key)) penCheck.current.strokes++;
      }
    }
    drag.current = null;
    setDraft(null);
    room.cursor(null);
  }

  // Capture is only a routing aid. In particular a late lostpointercapture
  // can refer to an earlier stroke with the same id. Follow the actual contact
  // through its release, including a release outside the SVG after a transfer.
  const penMode = useEffectEvent(() => {
    if (readOnly || writer || addition || space.current) return false;
    return currentTool.current === 'pen' ? ('ink' as const) : ('tool' as const);
  });
  function route(e: BoardPointer) {
    if (e.type === 'pointerdown') return begin(e);
    if (e.type !== 'pointermove') return end(e, e.type === 'pointercancel');
    const owns =
      drag.current?.id === e.pointerId ||
      penId.current === e.pointerId ||
      fingers.current.has(e.pointerId);
    if (!owns && !(e.target instanceof Node && svg.current?.contains(e.target))) return;
    if (owns && e.isTrusted && !e.buttons && !e.pressure && e.pointerType === 'pen') return end(e, true);
    move(e);
  }
  const routePointer = useEffectEvent(route);
  useEffect(() => {
    return listenForBoardInput(
      svg.current!,
      () => penMode(),
      (event) => routePointer(event),
    );
  }, []);
  usePencilKit({
    svg,
    room,
    lesson: lessonId,
    board: state.board,
    view,
    color,
    width,
    pressure: pencil.prefs.pressure,
    hover: pencil.prefs.hover,
    enabled: pencil.prefs.kit && !readOnly && !state.locked && !writer && !addition && tool === 'pen',
    onTouch: route,
    onBegin() {
      window.clearTimeout(hold.current);
      preservePenStroke();
      penId.current = null;
      penCheck.current.contacts++;
      pencil.detect();
      fingers.current.reset();
      drag.current = null;
      if (penTip.current) penTip.current.hidden = true;
      setDraft(null);
      setSettings(false);
      setInsertAt(null);
      setPalette(false);
      setShapesOpen(false);
      setMarquee(null);
      setError('');
      select('');
    },
    onLine() {
      penCheck.current.strokes++;
    },
  });
  function insertDraft() {
    const saved = state.textDraft;
    if (!saved || !svg.current || readOnly) return;
    const target = atPixel({ x: saved.x, y: saved.y + layoutText(saved).h + 32 / view.scale });
    const area = visibleArea(svg.current);
    const copy = placePaste(saved, area, view, target);
    const key = uid();
    room.edit(key, copy);
    if (!room.read().board.has(key)) return;
    room.discardText();
    setTool('select');
    select(key);
  }
  function finishText(next?: BoardText) {
    if (!writer) return;
    write(null);
    if (!next || readOnly) return;
    const { key, version, initial } = writer;
    if (!next.text.trim()) {
      if (version) room.edit(key, null, version);
      select('');
      return;
    }
    const changed =
      !version ||
      next.text !== initial.text ||
      next.size !== initial.size ||
      next.color !== initial.color ||
      !!next.italic !== !!initial.italic ||
      !!next.bold !== !!initial.bold ||
      (next.align ?? 'left') !== (initial.align ?? 'left');
    if (changed) {
      room.edit(key, next, version);
      if (svg.current) {
        const moved = revealText(next, visibleArea(svg.current), view);
        if (moved !== view) setView(moved);
      }
    }
    if (!version) {
      const { size, color, italic, bold, align } = next;
      setLettering({ size, color, italic, bold, align });
    }
    setTool('select');
    select(key);
  }
  const showSelection = tool === 'select' && !writer && !readOnly && !marquee;
  const selection = showSelection && selected ? members.get(selected)?.shape : undefined;
  const frameShape = preview && 'shape' in preview ? preview.shape : selection;
  const baseBox = useMemo(() => extent(members), [members]);
  const groupBox =
    showSelection && baseBox
      ? preview
        ? 'shape' in preview
          ? bounds(preview.shape)
          : {
              x: baseBox.x * preview.scale + preview.x,
              y: baseBox.y * preview.scale + preview.y,
              w: baseBox.w * preview.scale,
              h: baseBox.h * preview.scale,
            }
        : baseBox
      : null;
  const drawings = useMemo(
    () =>
      items.map((group, index) => (
        <DrawingBatch
          key={index}
          items={group}
          draft={draft?.key}
          writer={writerKey}
          selected={showSelection && members.size ? members : undefined}
          preview={preview}
        />
      )),
    [items, draft?.key, writerKey, preview, members, showSelection],
  );
  const pasteKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ V' : 'Ctrl V';
  const grid = 24 * view.scale * Math.max(1, Math.ceil(0.5 / view.scale));
  return (
    <div
      className={cn('board-wrap', !readOnly && pencil.prefs.kit && legacyInk() && 'legacy-ink')}
      {...images.handlers}
    >
      <svg
        ref={svg}
        tabIndex={0}
        role="application"
        aria-label="Интерактивная доска"
        aria-description={
          readOnly
            ? undefined
            : 'Перетащите PDF или картинку на доску. Для выбора изображения нажмите I, для вставки из буфера — ⌘V или Ctrl+V.'
        }
        data-testid="canvas"
        className={'board-surface tool-' + (isPan ? 'pan' : tool)}
        onPointerLeave={() => {
          room.cursor(null);
          if (penTip.current) penTip.current.hidden = true;
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (
            !readOnly &&
            !writer &&
            !fingers.current.active &&
            penId.current === null &&
            e.button === 2
          )
            openInsert(world(relative(e.clientX, e.clientY), view), objectAt(e.target));
        }}
        onDoubleClick={(e) => {
          if (readOnly || writer || tool !== 'select') return;
          // Pointer capture retargets the double-click to the canvas in Chromium.
          const key = objectAt(document.elementFromPoint(e.clientX, e.clientY)) ?? objectAt(e.target);
          const s = key && state.board.get(key)?.value;
          if (key && s && s.type === 'text') startText(key, world(relative(e.clientX, e.clientY), view));
        }}
      >
        <defs>
          <pattern
            id="dot-grid"
            patternUnits="userSpaceOnUse"
            x={view.x % grid}
            y={view.y % grid}
            width={grid}
            height={grid}
          >
            <circle cx="2" cy="2" r="1.05" fill="#dce1ed" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#dot-grid)" />
        <g transform={'translate(' + view.x + ' ' + view.y + ') scale(' + view.scale + ')'}>
          <g data-drawings="">{drawings}</g>
          <path
            ref={liveInk.attach}
            data-live-ink=""
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
          {draft && <Drawing shape={draft.shape} />}
          {marquee && <Frame box={marquee} scale={view.scale} active />}
          {groupBox && <Frame box={groupBox} scale={view.scale} item={frameShape} />}
          <g data-preview="" pointerEvents="none">
            {[...state.pendingInk].map(([key, shape]) => (
              <Drawing key={key} shape={shape} />
            ))}
            {Object.entries(state.previews).map(([source, shape]) => (
              <Drawing key={source} shape={shape} />
            ))}
          </g>
        </g>
      </svg>
      <div
        className="pen-tip"
        hidden
        aria-hidden="true"
        ref={penTip}
        style={{
          color: tool === 'erase' ? 'var(--danger)' : displayInk(color),
          width: tool === 'erase' ? 25 : Math.max(7, width * view.scale),
        }}
      />
      {writer && !readOnly && (
        <TextEditor key={writer.key} ref={editor} session={writer} view={view} finish={finishText} />
      )}
      <PeerCursors positions={room.pointers} peer={peer} view={view} />
      {!readOnly && (
        <>
          {insertAt && (
            <BoardBubble anchor={{ ...insertAt, w: 0, h: 0 }} view={view} label="Вставка на доску">
              {nativePaste ? (
                <textarea
                  rows={1}
                  aria-label="Вставить через меню устройства"
                  placeholder="Удержите здесь → Вставить"
                  onPaste={(e) => {
                    e.preventDefault();
                    images.pasteData(e.clipboardData, atPixel(insertAt));
                  }}
                  onChange={(e) => {
                    e.target.value = '';
                  }}
                />
              ) : (
                <>
                  <button type="button" onClick={() => void images.fromClipboard(atPixel(insertAt))}>
                    <ClipboardPaste size={17} />
                    Вставить
                  </button>
                  <button
                    type="button"
                    aria-label="Добавить на доску здесь"
                    disabled={!state.online || !!images.progress}
                    onClick={() => openAddition({ mode: 'menu', point: atPixel(insertAt) })}
                  >
                    <CirclePlus size={18} />
                    <span>Добавить</span>
                  </button>
                  {selection?.type === 'text' && (
                    <IconButton label="Редактировать текст" onClick={() => startText(selected)}>
                      <Pencil />
                    </IconButton>
                  )}
                  {members.size > 0 && !isPinned(selection) && (
                    <IconButton
                      label="Удалить выделение"
                      className="remove-selection"
                      onClick={() => {
                        deleteChosen();
                        setInsertAt(null);
                      }}
                    >
                      <Trash2 />
                    </IconButton>
                  )}
                </>
              )}
              <IconButton label="Закрыть вставку" onClick={() => setInsertAt(null)}>
                <X />
              </IconButton>
            </BoardBubble>
          )}
          {groupBox &&
            !draft &&
            !preview &&
            !palette &&
            !pencil.settings &&
            !insertAt &&
            !shapesOpen && (
              <BoardBubble
                anchor={groupBox}
                gap={selection?.type === 'image' ? 15 : 32}
                view={view}
                label={'Выбрано объектов · ' + members.size}
              >
                {selection?.type === 'text' && (
                  <button
                    type="button"
                    className="edit-selection"
                    aria-label="Редактировать текст"
                    onClick={() => startText(selected)}
                  >
                    <Pencil size={17} />
                    <span>Изменить</span>
                  </button>
                )}
                {selection?.type === 'image' && selection.pdfPage && (
                  <button
                    type="button"
                    className="toggle-pdf-lock"
                    aria-label={selection.locked ? 'Открепить страницу' : 'Закрепить страницу'}
                    onClick={() => {
                      room.edit(
                        selected,
                        { ...selection, locked: !selection.locked },
                        members.get(selected)?.version,
                      );
                      select(selected);
                    }}
                  >
                    {selection.locked ? <PinOff size={17} /> : <Pin size={17} />}
                    <span>{selection.locked ? 'Открепить' : 'Закрепить'}</span>
                  </button>
                )}
                {!isPinned(selection) && (
                  <button
                    type="button"
                    className="remove-selection"
                    aria-label={members.size === 1 ? 'Удалить объект' : 'Удалить выделенные объекты'}
                    onClick={deleteChosen}
                  >
                    <Trash2 size={17} />
                    <span className="delete-caption">Удалить</span>
                    {members.size > 1 && <span>{members.size}</span>}
                  </button>
                )}
                <IconButton label="Снять выделение" onClick={() => select('')}>
                  <X />
                </IconButton>
              </BoardBubble>
            )}
          <div className="board-tools floating" role="toolbar" aria-label="Инструменты доски">
            {tools.map(([key, title, Icon, shortcut]) => (
              <IconButton
                key={key}
                label={title}
                title={
                  key === 'pan'
                    ? 'Перемещение (H) или прокрутка двумя пальцами'
                    : title + ' (' + shortcut + ')'
                }
                aria-pressed={tool === key}
                className={cn(
                  tool === key && 'is-tool',
                  key === 'line' && 'line-icon',
                  shapeTools.includes(key) && 'full-shape-tool',
                )}
                onClick={() => {
                  setTool(key);
                  setInsertAt(null);
                  setShapesOpen(false);
                  select('');
                  setPalette(false);
                }}
              >
                <Icon />
              </IconButton>
            ))}
            <IconButton
              className={cn('shapes-button', (shapesOpen || shapeTools.includes(tool)) && 'is-tool')}
              label="Фигуры и линии"
              aria-expanded={shapesOpen}
              onClick={() => {
                setInsertAt(null);
                setPalette(false);
                setSettings(false);
                setShapesOpen(!shapesOpen);
              }}
            >
              <Shapes />
            </IconButton>
            <IconButton
              label="Добавить на доску"
              title={
                teacher
                  ? 'Добавить PDF, изображение (I) или задание из библиотеки (K)'
                  : 'Добавить PDF или изображение (I)'
              }
              disabled={!!images.progress || !state.online}
              onClick={() => openAddition({ mode: 'menu' })}
            >
              <CirclePlus />
            </IconButton>
            {teacher && (
              <IconButton
                className="board-library"
                label="Библиотека заданий"
                title="Библиотека заданий (K)"
                disabled={!!images.progress || !state.online}
                onClick={() => openAddition({ mode: 'library' })}
              >
                <BookOpen />
              </IconButton>
            )}
            <input
              hidden
              aria-label="Файл PDF"
              ref={pdfInput}
              type="file"
              accept="application/pdf,.pdf"
              onChange={images.fromPicker}
            />
            <input
              hidden
              aria-label="Файл изображения"
              ref={imageInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,.heic,.heif,application/pdf,.pdf"
              multiple
              onChange={images.fromPicker}
            />
            <i />
            <IconButton
              label="Цвет и толщина"
              aria-expanded={palette}
              onClick={() => {
                setShapesOpen(false);
                setInsertAt(null);
                setPaletteAt(null);
                setSettings(false);
                setPalette(!palette);
              }}
            >
              <Palette style={{ color: palette ? 'currentColor' : displayInk(color) }} />
            </IconButton>
            {pencil.available && (
              <IconButton
                label="Настройки Apple Pencil"
                aria-expanded={pencil.settings}
                className={cn(pencil.settings && 'is-tool', 'pen-settings-button')}
                onClick={() => {
                  setPalette(false);
                  setInsertAt(null);
                  setShapesOpen(false);
                  setSettings(!pencil.settings);
                }}
              >
                <PenTool />
              </IconButton>
            )}
          </div>
          {shapesOpen && (
            <div className="shape-options floating" role="group" aria-label="Выбор фигуры">
              {tools
                .filter(([key]) => shapeTools.includes(key))
                .map(([key, title, Icon]) => (
                  <IconButton
                    key={key}
                    label={title}
                    aria-pressed={tool === key}
                    className={cn(tool === key && 'is-tool', key === 'line' && 'line-icon')}
                    onClick={() => {
                      setTool(key);
                      select('');
                      setShapesOpen(false);
                    }}
                  >
                    <Icon />
                  </IconButton>
                ))}
            </div>
          )}
          {pencil.settings && <PencilSettings pencil={pencil} checkPen={checkPen} />}
          {tool === 'select' &&
            !members.size &&
            !writer &&
            !marquee &&
            !insertAt &&
            !!items.length &&
            !palette &&
            !shapesOpen &&
            !pencil.settings && (
              <div className="select-tip floating">Коснитесь объекта или обведите несколько рамкой</div>
            )}
          {!items.length &&
            !insertAt &&
            !shapesOpen &&
            !palette &&
            !pencil.settings &&
            !draft &&
            !writer &&
            !images.progress &&
            !images.dragging &&
            state.online && (
              <div className="image-shortcuts" role="group" aria-label="Быстрая вставка на доску">
                <button
                  onClick={() => images.pick(imageInput.current)}
                  aria-label="Добавить изображение"
                  title="Можно выбрать несколько изображений"
                >
                  <ImagePlus size={17} /> <span>Изображение</span>
                </button>
                <button
                  type="button"
                  aria-label="Добавить PDF"
                  onClick={() => images.pick(pdfInput.current)}
                  title="Выбрать страницы PDF"
                >
                  <FileText size={17} /> PDF
                </button>
                {teacher && (
                  <button
                    type="button"
                    onClick={() => openAddition({ mode: 'library' })}
                    aria-label="Задания из библиотеки"
                    title="Библиотека заданий (K)"
                  >
                    <BookOpen size={17} /> Задания
                  </button>
                )}
                <i />
                <button
                  onClick={() => void images.fromClipboard()}
                  aria-label={'Вставить ' + pasteKeys}
                  title="Вставить изображение или текст из буфера обмена"
                >
                  <ClipboardPaste size={16} /> <span>Вставить</span>
                  <kbd>{pasteKeys}</kbd>
                </button>
              </div>
            )}
          {images.dragging && (
            <div className="image-drop" role="status">
              <div>
                <ImagePlus size={24} />
                <div>
                  <strong>Отпустите на доске</strong>
                  <span>PDF до 40 МБ или изображения до 10 МБ</span>
                </div>
              </div>
            </div>
          )}
          {palette && (
            <div
              className={cn('board-palette floating', paletteAt && 'quick-palette')}
              role="group"
              aria-label="Палитра рисования"
              style={paletteAt ? { left: paletteAt.x, top: paletteAt.y } : undefined}
            >
              {paletteAt && (
                <div className="quick-tools">
                  {tools
                    .filter(([id]) => ['pen', 'erase', 'select', 'line'].includes(id))
                    .map(([id, label, Icon]) => (
                      <IconButton
                        key={id}
                        label={'Быстро выбрать · ' + label}
                        aria-pressed={tool === id}
                        className={cn(tool === id && 'is-tool', id === 'line' && 'line-icon')}
                        onClick={() => {
                          setTool(id);
                          select('');
                          setPalette(false);
                        }}
                      >
                        <Icon />
                      </IconButton>
                    ))}
                  <IconButton label="Закрыть палитру" onClick={() => setPalette(false)}>
                    <X />
                  </IconButton>
                </div>
              )}
              <div>
                {colors.map((c) => (
                  <button
                    key={c}
                    className="ink-swatch"
                    aria-label={'Цвет ' + c}
                    aria-pressed={c === color}
                    style={{ background: displayInk(c) }}
                    onClick={() => {
                      setColor(c);
                      if (tool === 'text') setLettering((old) => ({ ...old, color: c }));
                      if (paletteAt && (tool === 'erase' || tool === 'select' || tool === 'pan'))
                        setTool('pen');
                    }}
                  >
                    {c === color && <Check size={15} />}
                  </button>
                ))}
              </div>
              <div>
                {[2, 3, 6, 10].map((n) => (
                  <button
                    key={n}
                    className={cn(width === n && 'is-tool')}
                    aria-label={'Толщина ' + n}
                    aria-pressed={width === n}
                    onClick={() => setWidth(n)}
                  >
                    <span style={{ width: n, height: n, background: displayInk(color) }} />
                  </button>
                ))}
              </div>
              {paletteAt && (
                <button
                  className="quick-paste"
                  type="button"
                  onClick={() => void images.fromClipboard(lastPen.current ?? paletteAt)}
                >
                  <ClipboardPaste size={16} />
                  Вставить
                </button>
              )}
            </div>
          )}
          <div className="board-history floating">
            <IconButton label="Отменить действие" disabled={!state.undo} onClick={room.undo}>
              <Undo2 />
            </IconButton>
            <IconButton label="Повторить действие" disabled={!state.redo} onClick={room.redo}>
              <Redo2 />
            </IconButton>
            {teacher && (
              <IconButton
                label="Подозвать к себе"
                className="gather"
                disabled={!state.online}
                onClick={() => {
                  if (svg.current) void room.gather(sharedArea(svg.current, view));
                }}
              >
                <LocateFixed />
                <span>Подозвать к себе</span>
              </IconButton>
            )}
          </div>
        </>
      )}
      {readOnly && (
        <div className="board-history floating">
          <IconButton
            label="Скачать доску в PNG"
            disabled={!items.length || exporting}
            onClick={savePNG}
          >
            <Download />
          </IconButton>
        </div>
      )}
      <div className="board-zoom floating">
        {state.following && (
          <IconButton
            className="tracking"
            label="Перестать следить за планшетом"
            onClick={() => room.follow(false)}
          >
            <Tablet />
          </IconButton>
        )}
        <IconButton label="Уменьшить" onClick={() => zoom(1 / 1.2)}>
          <Minus />
        </IconButton>
        <button
          aria-label={'Масштаб 100%, сейчас ' + Math.max(0.01, Math.round(view.scale * 100)) + '%'}
          title="Вернуть 100%. Масштаб можно менять щипком или Ctrl + колёсико"
          onClick={() => zoom(1 / view.scale)}
        >
          {Math.max(0.01, Math.round(view.scale * 100))}%
        </button>
        <IconButton label="Увеличить" onClick={() => zoom(1.2)}>
          <Plus />
        </IconButton>
        <IconButton label="Показать всю доску" onClick={fit}>
          <Maximize2 />
        </IconButton>
      </div>
      {addition && !readOnly && (
        <BoardInsert
          addition={addition}
          svg={addition.canvas}
          room={room}
          teacher={teacher}
          lessonId={lessonId}
          view={view}
          close={() => setAddition(null)}
          jump={setView}
          insert={addToBoard}
          setUploading={setUploading}
          open={(mode) => {
            const { point } = addition;
            if (mode === 'library') return openAddition({ mode, point });
            flushSync(() => setAddition(null));
            if (mode === 'paste') void images.fromClipboard(point);
            else images.pick(mode === 'image' ? imageInput.current : pdfInput.current, point);
          }}
        />
      )}
      {state.textDraft && !readOnly && !writer && !error && !images.progress && (
        <div className="room-warning draft-copy" role="status">
          <button type="button" onClick={insertDraft}>
            Добавить мой текст копией
          </button>
          <IconButton label="Убрать черновик" onClick={room.discardText}>
            <X />
          </IconButton>
        </div>
      )}
      {(error || images.progress || exporting) && (
        <div
          className={cn('room-warning', (images.progress || exporting) && 'image-progress')}
          role="status"
        >
          {exporting ? 'Готовим PNG…' : images.progress || error}
          {!images.progress && !exporting && (
            <IconButton label="Скрыть" onClick={() => setError('')}>
              <X />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}
