import assert from 'node:assert/strict';
import test from 'node:test';
import { VoiceLevel } from '../components/room/speech';
import { Fingers } from '../components/room/fingers';
import { capture, enclosed, extent, rectangle } from '../components/room/selection';
import type { BoardPage } from '../lib/board';

test('Обводка отсекает щелчок, фон и паузу между слогами', () => {
  const level = new VoiceLevel();
  for (let i = 0; i < 20; i++) assert.equal(level.sample(0.004, i * 50), false);
  assert.equal(level.sample(0.25, 1000), false);
  assert.equal(level.sample(0.002, 1050), false);
  assert.equal(level.sample(0.09, 1100), false);
  assert.equal(level.sample(0.07, 1150), true);
  assert.equal(level.sample(0.001, 1400), true);
  assert.equal(level.sample(0.001, 1550), false);
});
test('Рамка в обратном направлении захватывает штрихи и точку, оставляя фон и пересекающую контур линию', () => {
  const base = { x: 22, y: 27, color: '#212943', width: 3 } as const;
  const board: BoardPage = new Map([
    [
      'ink',
      {
        v: '1',
        order: 0,
        value: {
          ...base,
          type: 'pen',
          points: [
            [0, 0],
            [12, 14],
            [-2, 11],
          ],
        },
      },
    ],
    ['dot', { v: '2', order: 1, value: { ...base, type: 'pen', points: [[0, 0]] } }],
    ['line', { v: '3', order: 2, value: { ...base, type: 'line', w: -120, h: 12 } }],
    ['image', { v: '4', order: 3, value: { ...base, type: 'image', w: 400, h: 300, assetId: 'page' } }],
  ]);
  const ids = enclosed(board, rectangle({ x: 50, y: 50 }, { x: 8, y: 5 }), 2);
  assert.deepEqual(ids, ['ink', 'dot']);
  assert.deepEqual(extent(capture(board, ids)), { x: 20, y: 27, w: 14, h: 14 });
  assert.deepEqual(enclosed(board, { x: 22, y: 27, w: 1, h: 1 }, 1), []);
});
test('Двойное касание пальцем не срабатывает на перетаскивание, отмену или при выключенной настройке', () => {
  const f = new Fingers(),
    view = { x: 0, y: 0, scale: 1 };
  const tap = (x: number, enabled = true, cancel = false) => {
    f.begin(11, { x, y: 14 }, view);
    return f.end(11, cancel, enabled);
  };
  assert.equal(tap(40), undefined);
  assert.equal(tap(44), 'eraser');
  assert.equal(tap(44, false), undefined);
  assert.equal(tap(45, false), undefined);
  assert.equal(tap(44), undefined);
  f.begin(11, { x: 44, y: 14 }, view);
  f.move(11, { x: 60, y: 70 });
  assert.equal(f.end(11, false, true), undefined);
  assert.equal(tap(44), undefined);
  assert.equal(tap(46, true, true), undefined);
  assert.equal(tap(44), undefined);
  assert.equal(tap(91), undefined);
  f.reset();
  assert.equal(tap(91), undefined);
});
