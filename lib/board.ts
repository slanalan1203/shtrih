import { z } from 'zod';
import { layoutText } from './board-text';
import type * as Y from 'yjs';
export const colors = ['#212943', '#4659ed', '#009e86', '#f06b39', '#da407f', '#9256d9'] as const;
export const coordinate = z.number().finite().min(-10000000).max(10000000);
export const point = z.object({ x: coordinate, y: coordinate });
const style = point.extend({ color: z.enum(colors), width: z.number().min(1).max(16) });
const box = style.extend({ w: coordinate, h: coordinate });
export const minTextSize = 10;
export const maxTextSize = 256;
export const textLimit = 1400;
export const shape = z.discriminatedUnion('type', [
  style.extend({
    type: z.literal('pen'),
    points: z
      .array(
        z.union([
          z.tuple([coordinate, coordinate]),
          z.tuple([coordinate, coordinate, z.number().finite().min(0).max(1)]),
        ]),
      )
      .min(1)
      .max(3000),
  }),
  style.extend({
    type: z.literal('text'),
    text: z.string().min(1).max(textLimit),
    size: z.number().min(minTextSize).max(maxTextSize),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    boxWidth: z.number().finite().positive().max(10000000).optional(),
    // UTF-16 offsets of soft line starts. Explicit newlines remain in text.
    breaks: z
      .array(z.number().int().positive().lt(textLimit))
      .max(textLimit - 1)
      .optional(),
  }),
  box.extend({ type: z.literal('line') }),
  box.extend({ type: z.literal('arrow') }),
  box.extend({ type: z.literal('rect') }),
  box.extend({ type: z.literal('ellipse') }),
  box.extend({
    type: z.literal('image'),
    assetId: z.uuid(),
    // Rendered PDF pages use the same permission checks and storage as photographs.
    pdfPage: z.number().int().min(1).max(10000000).optional(),
    locked: z.boolean().optional(),
  }),
]);
export const command = z.object({
  id: z.uuid(),
  key: z.uuid(),
  prev: z.uuid().nullable(),
  next: shape.nullable(),
});
export const cursor = point.extend({
  // Only for cursor playback. The sender and viewer need no common clock.
  gapMs: z.number().int().min(0).max(250).optional(),
  preview: shape.nullable().optional(),
  // Keep the last ink frame visible while its persistent update is in flight.
  inkId: z.uuid().optional(),
});
export type Point = z.infer<typeof point>;
export type Shape = z.infer<typeof shape>;
export type BoardText = Extract<Shape, { type: 'text' }>;
export type Command = z.infer<typeof command>;
export type Cursor = z.infer<typeof cursor>;
export type BoardRecord = { v: string; value: Shape | null; order: number };
export type BoardPage = Map<string, BoardRecord>;
export type BoardTool = Shape['type'] | 'select' | 'pan' | 'erase';
export function records(doc: Y.Doc): BoardPage {
  return new Map(
    [...doc.getMap<BoardRecord>('shapes').entries()].sort((a, b) => a[1].order - b[1].order),
  );
}
export function translated(s: Shape, by: Point): Shape {
  return { ...s, x: s.x + by.x, y: s.y + by.y };
}
export function bounds(s: Shape) {
  if (s.type === 'pen') {
    const xx = s.points.map((p) => p[0]),
      yy = s.points.map((p) => p[1]);
    return {
      x: s.x + Math.min(...xx),
      y: s.y + Math.min(...yy),
      w: Math.max(...xx) - Math.min(...xx),
      h: Math.max(...yy) - Math.min(...yy),
    };
  }
  if (s.type === 'text') {
    const { w, h } = layoutText(s);
    return { x: s.x, y: s.y, w, h };
  }
  return {
    x: Math.min(s.x, s.x + s.w),
    y: Math.min(s.y, s.y + s.h),
    w: Math.abs(s.w),
    h: Math.abs(s.h),
  };
}
