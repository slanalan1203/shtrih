import assert from 'node:assert/strict';
import test from 'node:test';
import { shape } from '../lib/board';
import { diameter, inkPath, inkPoint, centerline, linePath, type InkPoint } from '../lib/ink';
import { Fingers } from '../components/room/fingers';

test('Обычный штрих, нажим и наклон совместимы со снимками доски', () => {
  const pointer = { pressure: 0.15, tiltX: 0, tiltY: 0 };
  const old = inkPoint(5, 6, pointer, false);
  const light = inkPoint(5, 6, pointer, true);
  const flat = inkPoint(5, 6, { ...pointer, tiltX: -75 }, true);
  const heavy = inkPoint(5, 6, { ...pointer, pressure: 0.92 }, true);
  const full = inkPoint(5, 6, { ...pointer, pressure: 1, tiltX: 90 }, true);
  const neutral = inkPoint(5, 6, { ...pointer, pressure: 0 }, true);
  assert.deepEqual(old, [5, 6]);
  assert.equal(diameter(3, old), 3);
  assert.equal(diameter(3, neutral), 3);
  assert.ok(diameter(3, light) < diameter(3, flat));
  assert.ok(diameter(3, flat) < diameter(3, heavy));
  assert.deepEqual(full, [5, 6, 1]);
  const stroke = { type: 'pen', x: 0, y: 0, color: '#212943', width: 3 };
  assert.ok(shape.safeParse({ ...stroke, points: [old] }).success);
  assert.ok(shape.safeParse({ ...stroke, points: [light, flat, heavy, full] }).success);
  for (const z of [-1, 1.1, Number.NaN, Infinity, '0.5']) {
    assert.equal(shape.safeParse({ ...stroke, points: [[3, 4, z]] }).success, false);
  }
  const path = inkPath([light, flat, [80, 80, 0.72], [70, 30, 0.6], [80, 80, 0.7], heavy], 3);
  assert.ok(path.startsWith('M'));
  assert.ok(path.endsWith(' Z'));
  assert.doesNotMatch(path, /NaN|Infinity|undefined/);
});
test('Короткие касания отличаются от перетаскивания и прерванного жеста', () => {
  const fingers = new Fingers();
  const view = { x: 51, y: -14, scale: 2 };
  for (const count of [2, 3, 4]) {
    for (let i = 1; i <= count; i++) fingers.begin(i, { x: i * 50, y: 60 }, view);
    for (let i = 1; i < count; i++) assert.equal(fingers.end(i, false), undefined);
    assert.equal(fingers.end(count, false), count === 2 ? 'undo' : count === 3 ? 'redo' : undefined);
    assert.equal(fingers.multiple, false);
  }
  fingers.begin(1, { x: 10, y: 15 }, view);
  fingers.begin(2, { x: 110, y: 15 }, view);
  assert.equal(fingers.move(1, { x: 13, y: 16 }), undefined);
  fingers.move(1, { x: 30, y: 25 });
  assert.deepEqual(fingers.move(2, { x: 130, y: 25 }), { x: 71, y: -4, scale: 2 });
  assert.equal(fingers.end(2, false), undefined);
  assert.equal(fingers.end(1, false), undefined);
  fingers.begin(1, { x: 10, y: 15 }, view);
  fingers.begin(2, { x: 110, y: 15 }, view);
  fingers.end(1, true);
  assert.equal(fingers.end(2, false), undefined);
});

test('Плавное перо · подавление дрожания, сохранение концов и симметрия обратного хода', () => {
  const noisy: InkPoint[] = Array.from({ length: 45 }, (_, i) => [i * 0.9, i % 2 ? -0.43 : 0.43, 0.5]);
  const smooth = centerline(noisy);
  const energy = smooth.slice(1, -1).reduce((sum, p) => sum + p.y * p.y, 0);
  assert.ok(
    energy < noisy.length * 0.43 * 0.43 * 0.1,
    'Подавлено менее 90% энергии синтетического дрожания',
  );
  assert.deepEqual(smooth[0], { x: noisy[0][0], y: noisy[0][1] });
  assert.deepEqual(smooth.at(-1), { x: noisy.at(-1)![0], y: noisy.at(-1)![1] });
  const straight: InkPoint[] = [
    [0, 0],
    [0.5, 1.5],
    [1, 3],
    [1.9, 5.7],
    [10, 30],
  ];
  for (const [i, p] of centerline(straight).entries())
    assert.ok(Math.hypot(p.x - straight[i][0], p.y - straight[i][1]) < 1e-8);
  assert.match(linePath(straight), /^M0 0 L0.25 0.75 Q.* L10 30$/);
  const path = inkPath(
    [
      [0, 0, 0.5],
      [6, 0, 0.5],
      [12, 0, 0.5],
    ],
    4,
  );
  assert.ok(path.startsWith('M0 2 L3 2 Q6 2 9 2 L12 2 A2'));
  assert.ok(path.includes('12 -2 L9 -2 Q6 -2 3 -2 L0 -2 A2'));
});
test('Разворот пера не перекручивает контур, предельный штрих сохраняет конечные координаты', () => {
  const reverse = inkPath(
    [
      [0, 0, 0.4],
      [30, 12, 0.6],
      [2, 1, 0.6],
    ],
    3,
  );
  assert.equal(reverse.match(/Z/g)?.length, 2);
  assert.doesNotMatch(reverse, /NaN|undefined|Infinity/);
  const long: InkPoint[] = Array.from({ length: 3000 }, (_, i) => [
    i * 0.65,
    24 * Math.sin(i / 50),
    0.45 + 0.32 * Math.sin(i / 18),
  ]);
  const curve = inkPath(long, 4);
  assert.doesNotMatch(curve, /NaN|undefined|Infinity/);
  assert.ok(curve.endsWith(' Z'));
  assert.equal(curve.match(/Q/g)?.length, 5996);
  assert.equal(curve.match(/A/g)?.length, 2);
});
