import type { BoardText, Point } from './board';

export const textFamily = 'Arial, sans-serif';
export const lineHeight = 1.3;
type Measure = (value: string) => number;
type Row = { value: string; start: number; width: number };
type Layout = { w: number; h: number; lines: Row[] };
const layouts = new WeakMap<BoardText, Layout>();
const clusters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
let context: CanvasRenderingContext2D | null | undefined;

// Measure at a constant font size. Zoom and fractional point sizes must
// never change which characters belong to a line.
function metrics(s: BoardText): Measure {
  if (!context && typeof document !== 'undefined')
    context = document.createElement('canvas').getContext('2d');
  const ctx = context;
  if (!ctx) return (value) => [...value].length * s.size * 0.6;
  ctx.font = (s.italic ? 'italic ' : '') + (s.bold ? '700 ' : '400 ') + '100px ' + textFamily;
  return (value) => (ctx.measureText(value.replaceAll('\t', '    ')).width * s.size) / 100;
}

function wrap(value: string, limit: number, measure: Measure): number[] {
  if (measure(value) <= limit) return [];
  const offsets = [...clusters.segment(value)].map((g) => g.index);
  offsets.push(value.length);
  const starts: number[] = [];
  let from = 0;
  while (from < offsets.length - 1) {
    // For narrow columns, grow the search window from the beginning of
    // this line instead of measuring the whole remaining paragraph.
    const fits = (end: number) =>
      measure(value.slice(offsets[from], offsets[end]).replace(/[ \t]+$/u, '')) <= limit;
    let lo = from + 1;
    let hi = Math.min(offsets.length - 1, from + 2);
    while (hi < offsets.length - 1 && fits(hi)) {
      lo = hi;
      hi = Math.min(offsets.length - 1, from + 2 * (hi - from));
    }
    if (fits(hi)) lo = hi;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    if (lo >= offsets.length - 1) break;
    let edge = lo;
    while (edge > from && !/[ \t\u200b\u2010-]/u.test(value[offsets[edge] - 1])) edge--;
    from = edge > from ? edge : lo;
    starts.push(offsets[from]);
  }
  return starts;
}

export function layoutText(s: BoardText, measure?: Measure): Layout {
  const cached = !measure && layouts.get(s);
  if (cached) return cached;
  const width = measure ?? metrics(s);
  const lines: Row[] = [];
  // A saved layout uses the author's line breaks on every device. Ignore
  // stale/out-of-range offsets and never split a combined character.
  const breaks = s.boxWidth && s.breaks ? new Set(s.breaks) : null;
  let start = 0,
    widest = 0;
  for (const para of s.text.split('\n')) {
    const ends = breaks
      ? [...clusters.segment(para)].flatMap(({ index }) =>
          index && breaks.has(start + index) ? [index] : [],
        )
      : s.boxWidth
        ? wrap(para, s.boxWidth, width)
        : [];
    let at = 0;
    for (const end of [...ends, para.length]) {
      const value = para.slice(at, end),
        w = width(value);
      widest = Math.max(widest, w);
      lines.push({ value, start: start + at, width: w });
      at = end;
    }
    start += para.length + 1;
  }
  const result = { w: s.boxWidth ?? widest, h: s.size * lineHeight * lines.length, lines };
  if (!measure) layouts.set(s, result);
  return result;
}

export function withWrapping(s: BoardText, boxWidth: number | undefined, measure?: Measure): BoardText {
  const next = { ...s };
  delete next.breaks;
  if (!boxWidth) {
    delete next.boxWidth;
    return next;
  }
  next.boxWidth = boxWidth;
  const starts = layoutText(next, measure)
    .lines.filter((row) => row.start && s.text[row.start - 1] !== '\n')
    .map((l) => l.start);
  if (starts.length) return { ...next, breaks: starts };
  return next;
}

export function caretAt(s: BoardText, at: Point, measure?: Measure) {
  const { w, lines } = layoutText(s, measure);
  const index = Math.max(
    0,
    Math.min(lines.length - 1, Math.floor((at.y - s.y) / (lineHeight * s.size))),
  );
  const line = lines[index];
  const align = s.align === 'right' ? 1 : s.align === 'center' ? 0.5 : 0;
  const x = at.x - s.x - (w - line.width) * align;
  const width = measure ?? metrics(s);
  const offsets = [...clusters.segment(line.value)].map((g) => g.index);
  offsets.push(line.value.length);
  let lo = 0,
    hi = offsets.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const middle =
      (width(line.value.slice(0, offsets[mid])) + width(line.value.slice(0, offsets[mid + 1]))) / 2;
    if (x < middle) hi = mid;
    else lo = mid + 1;
  }
  return line.start + offsets[lo];
}
