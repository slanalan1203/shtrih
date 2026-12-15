import test from 'node:test';
import assert from 'node:assert/strict';
import { CursorMotion, PeerPositions } from '../components/room/cursor-motion';

test('Указатель плавно проходит поворот и не выходит за последнюю известную точку', () => {
  const path = new CursorMotion();
  path.push({ x: 10, y: 15 }, 0, 1, false);
  path.push({ x: 70, y: 15, gapMs: 60 }, 60, 1, false);
  path.push({ x: 70, y: 75, gapMs: 60 }, 104, 1, false);
  assert.equal(path.moving, true);
  assert.deepEqual(path.sample(110), { x: 60, y: 15 });
  assert.deepEqual(path.sample(150), { x: 70, y: 45 });
  const tip = path.sample(180);
  assert.equal(tip.x, 70);
  assert.equal(tip.y, 75);
  assert.equal(path.moving, false);
  assert.equal(path.sample(500).y, 75);
});
test('Поздний пакет, большой скачок и ограничение движения сразу выставляют указатель', () => {
  const p = new CursorMotion();
  p.push({ x: 0, y: 0 }, 20, 1, false);
  p.push({ x: 41, y: 20 }, 390, 1, false);
  assert.equal(p.sample(390).x, 41);
  p.push({ x: 400, y: 20 }, 425, 2, false);
  assert.equal(p.sample(425).x, 400);
  p.push({ x: 408, y: 26 }, 470, 2, true);
  assert.equal(p.sample(470).x, 408);
  assert.equal(p.moving, false);
});
test('При серии из 100 быстрых сообщений указатель догоняет цель за 80 мс без отдачи назад', () => {
  const path = new CursorMotion();
  for (let i = 0; i < 100; i++) path.push({ x: i, y: 0, gapMs: 40 }, i / 10, 1, false);
  let last = 0;
  for (let t = 10; t <= 90; t++) {
    const { x } = path.sample(t);
    assert.ok(x >= last && x <= 99);
    last = x;
  }
  assert.equal(last, 99);
  assert.equal(path.moving, false);
});
test('У каждого устройства свой указатель, отключение очищает его данные', () => {
  const positions = new PeerPositions();
  let changes = 0;
  const stop = positions.subscribe(() => changes++);
  positions.set('first', { x: 1, y: 0 });
  positions.set('second', { x: 2, y: 0 });
  const snapshot = positions.read();
  positions.set('first', null);
  assert.equal(positions.read().second.x, 2);
  assert.equal(positions.read().first, undefined);
  assert.equal(snapshot.first.x, 1);
  positions.clear();
  assert.equal(changes, 4);
  assert.deepEqual(positions.read(), {});
  stop();
  positions.set('first', { x: 3, y: 0 });
  assert.equal(changes, 4);
});

test('Плавная остановка смягчает скачки скорости в кадрах, конечная точка остаётся точной', () => {
  const p = new CursorMotion();
  const frames: { raw: number; shown: number }[] = [];
  for (let ms = 0; ms <= 560; ms += 8) {
    if (ms % 72 === 0 && ms <= 360) p.push({ x: ms, y: 0, gapMs: 48 }, ms, 1, false);
    frames.push({ raw: p.sample(ms).x, shown: p.paint(ms).x });
  }
  const jerk = (key: 'raw' | 'shown') =>
    frames
      .slice(2)
      .reduce((sum, f, i) => sum + Math.abs(f[key] - 2 * frames[i + 1][key] + frames[i][key]), 0);
  assert.ok(jerk('shown') < jerk('raw') * 0.8);
  assert.ok(frames.every((f, i) => f.shown >= (frames[i - 1]?.shown ?? 0) && f.shown <= f.raw));
  assert.equal(frames[60].shown, 360);
  assert.equal(p.animating, false);
  p.push({ x: 1000, y: 20 }, 600, 1, false);
  assert.equal(p.paint(600).x, 1000);
  p.push({ x: 1002, y: 21 }, 603, 1, true);
  assert.equal(p.paint(603).x, 1002);
});
