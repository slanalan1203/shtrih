import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Command } from '../lib/board';
import { BoardJournal, writeBatch } from '../components/room/outbox';

const stroke = (): Command => ({
  key: randomUUID(),
  id: randomUUID(),
  prev: null,
  next: {
    type: 'pen',
    color: '#212943',
    x: 30,
    y: 20,
    width: 3,
    points: [
      [0, 0, 0.7],
      [31, 22, 0.55],
    ],
  },
});
test('Отправка ограничена размером кадра и останавливается перед зависимой правкой', () => {
  const ops = Array.from({ length: 42 }, stroke);
  assert.deepEqual(writeBatch(ops), ops.slice(0, 32));
  const undo = { ...stroke(), key: ops[2].key, prev: ops[2].id, next: null };
  assert.deepEqual(writeBatch([...ops.slice(0, 5), undo, ops[6]]), ops.slice(0, 5));
  const wide = ops.map((op) => ({
    ...op,
    next: {
      type: 'text' as const,
      x: 5,
      y: 3,
      width: 2,
      size: 17,
      color: '#212943' as const,
      text: '語'.repeat(1400),
    },
  }));
  const paths = ops.slice(0, 3).map((op) => ({
    ...op,
    next: {
      type: 'pen' as const,
      x: 1,
      y: 2,
      color: '#212943' as const,
      width: 1,
      points: Array<[number, number, number]>(3000).fill([-9999999.99, -8888888.77, 0.35]),
    },
  }));
  assert.equal(writeBatch(paths).length, 1);
  const mixed = writeBatch([paths[0], ...wide.slice(1)]);
  assert.ok(mixed.length > 1 && mixed.length < 32);
  assert.ok(Buffer.byteLength(JSON.stringify(mixed)) <= 160 * 1024);
});

test('Запись затрагивает только новые штрихи. Обновление вкладки восстанавливает очередь по порядку', () => {
  const key = 'shtrih.board.one';
  const legacy = [stroke(), stroke()];
  const rows = new Map([
    [key, JSON.stringify(legacy)],
    ['shtrih.board.other.2', 'untouched'],
  ]);
  let writes = 0;
  const storage: Storage = {
    get length() {
      return rows.size;
    },
    key: (i: number) => [...rows.keys()].reverse()[i] ?? null,
    setItem: (name: string, value: string) => {
      writes++;
      rows.set(name, value);
    },
    getItem: (name: string) => rows.get(name) ?? null,
    removeItem: (name: string) => {
      rows.delete(name);
    },
    clear() {
      rows.clear();
    },
  };
  const journal = new BoardJournal(key);
  const queue = journal.restore(storage);
  assert.deepEqual(queue, legacy);
  for (let i = 0; i < 80; i++) {
    queue.push(stroke());
    journal.save(storage, queue);
  }
  assert.equal(writes, 80);
  queue.splice(0, 1);
  journal.save(storage, queue);
  const after = new BoardJournal(key);
  assert.deepEqual(after.restore(storage), queue);
  queue.splice(0, 33);
  after.save(storage, queue);
  queue.splice(0, 32);
  after.save(storage, queue);
  assert.equal(writes, 81);
  assert.deepEqual(new BoardJournal(key).restore(storage), queue);
  after.save(storage, []);
  assert.deepEqual([...rows], [['shtrih.board.other.2', 'untouched']]);
});
