import * as Y from 'yjs';
import { type BoardRecord, type Command } from '../lib/board';
import { requireThat, Problem } from './errors';
import { lockLesson } from './access';
import { db } from './database';
export function applyCommand(state: Uint8Array | null, input: Command | Command[]) {
  const ops = Array.isArray(input) ? input : [input];
  requireThat(
    new Set(ops.map((op) => op.key)).size === ops.length,
    400,
    'Изменяйте объект по одному разу за отправку.',
  );
  const doc = new Y.Doc();
  try {
    if (state) Y.applyUpdate(doc, state);
    const map = doc.getMap<BoardRecord>('shapes');
    // Yjs transactions do not roll back on throw. Validate every key before writing.
    const pending = new Map<string, BoardRecord>();
    let size = map.size;
    for (const op of ops) {
      const before = map.get(op.key);
      if (before?.v === op.id) continue;
      requireThat(
        (before?.v ?? null) === op.prev,
        409,
        'Объект изменён собеседником. Повторите действие.',
      );
      requireThat(before || (size < 15000 && op.next), 400, 'Достигнут лимит объектов этой доски.');
      pending.set(op.key, { v: op.id, value: op.next, order: before?.order ?? size++ });
    }
    if (!pending.size) return { state, update: null, replayed: true };
    let update: Uint8Array | null = null;
    doc.once('update', (data: Uint8Array) => {
      update = data;
    });
    doc.transact(() => {
      for (const [key, record] of pending) map.set(key, record);
    });
    const snapshot = Y.encodeStateAsUpdate(doc);
    requireThat(snapshot.length <= 8 * 1024 * 1024, 413, 'Эта доска заполнена. Начните новый урок.');
    return { state: snapshot, update: update as Uint8Array | null, replayed: pending.size < ops.length };
  } finally {
    doc.destroy();
  }
}
// Do not consume a PostgreSQL connection waiting for another writer of the
// same lesson. Row locking below still protects against closing the lesson.
const writers = new Map<string, { tail: Promise<void>; size: number }>();

export function retryBoardWrite(error: unknown) {
  if (error instanceof Problem) return error.status === 429 || error.status === 503;
  const code = error instanceof Error && 'code' in error ? error.code : null;
  return (
    typeof code === 'string' &&
    [
      'P1001',
      'P1002',
      'P1008',
      'P1017',
      'P2024',
      'P2028',
      'P2034',
      'P2037',
      'ECONNRESET',
      'ECONNREFUSED',
      'ETIMEDOUT',
      '40001',
      '40P01',
      '53300',
      '57P01',
    ].includes(code)
  );
}

export async function saveBoard(lessonId: string, userId: string, input: Command | Command[]) {
  const ops = Array.isArray(input) ? input : [input];
  const images = new Set(
    ops.flatMap(({ next }) => (next?.type === 'image' ? [next.assetId.toLowerCase()] : [])),
  );
  const queue = writers.get(lessonId) ?? { tail: Promise.resolve(), size: 0 };
  // Two people, two devices each, one in-flight write per healthy device.
  requireThat(queue.size < 8, 503, 'Доска занята.');
  queue.size++;
  const previous = queue.tail;
  const slot = Promise.withResolvers<void>();
  queue.tail = slot.promise;
  writers.set(lessonId, queue);
  try {
    await previous;
    return await db.$transaction(
      async (tx) => {
        const l = await lockLesson(tx, lessonId, userId);
        requireThat(l.status === 'LIVE' || l.status === 'PLANNED', 409, 'Урок уже завершён.');
        if (images.size) {
          const available = await tx.asset.count({
            where: { id: { in: [...images] }, lessonId, mime: { startsWith: 'image/' } },
          });
          requireThat(available === images.size, 403, 'Изображение недоступно.');
        }
        const board = await tx.board.findUnique({ where: { lessonId } });
        const result = applyCommand(board?.state ?? null, ops);
        if (result.update && result.state) {
          const data = new Uint8Array(result.state);
          await tx.board.upsert({
            where: { lessonId },
            create: { lessonId, state: data },
            update: { state: data },
          });
        }
        return result;
      },
      { maxWait: 6000, timeout: 8000 },
    );
  } finally {
    slot.resolve();
    if (--queue.size === 0) writers.delete(lessonId);
  }
}
