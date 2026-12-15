import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { bounds, shape, type Shape } from '../lib/board';
import { extent, type Members } from '../components/room/selection';
import { planTransform, transformed, type Handle } from '../components/room/transform';

const style = { x: 30, y: 40, width: 3, color: '#212943' } as const;
function change(shapes: Shape[], handle: Handle | undefined, dx: number, dy: number, aspect = false) {
  const selection: Members = new Map(shapes.map((s, i) => [String(i), { shape: s, version: 'v' + i }]));
  const plan = planTransform(selection, extent(selection)!, handle, { x: dx, y: dy }, 1, aspect);
  return shapes.map((s) => shape.parse(plan ? transformed(s, plan) : s));
}
test('У фигуры зафиксирована противоположная сторона, в том числе при рисовании справа налево', () => {
  const rect = { ...style, type: 'rect', w: -20, h: 50 } as const;
  const [big] = change([rect], 'nw', -30, -5);
  assert.deepEqual(bounds(big), { x: -20, y: 35, w: 50, h: 55 });
  const [wide] = change([rect], 'e', 50, 150);
  assert.deepEqual(bounds(wide), { x: 10, y: 40, w: 70, h: 50 });
  const [round] = change([{ ...rect, type: 'ellipse' }], 'se', 20, 50, true);
  assert.deepEqual(bounds(round), { x: 10, y: 40, w: 40, h: 100 });
  assert.deepEqual(change([rect], 'se', 0, 0), [rect]);
});
test('Концы стрелок и отрезков меняют направление, в том числе на горизонтали и вертикали', () => {
  const line = { ...style, type: 'arrow', w: 50, h: 0 } as const;
  assert.deepEqual(change([line], 'start', 60, 25), [{ ...line, x: 90, y: 65, w: -10, h: -25 }]);
  assert.deepEqual(change([line], 'end', -50, -85), [{ ...line, w: 0, h: -85 }]);
  assert.deepEqual(change([{ ...line, type: 'line' }], 'end', 4, 7, true), [
    { ...line, type: 'line', w: 54, h: 0 },
  ]);
});
test('При изменении группы данные пера, надписи и изображение масштабируются относительно общей точки', () => {
  const pen: Shape = {
    ...style,
    type: 'pen',
    points: [
      [0, 0, 0.1],
      [12, 7, 0.8],
      [50, 60, 1],
    ],
  };
  const text: Shape = {
    ...style,
    x: 100,
    type: 'text',
    text: 'А',
    size: 15,
    boxWidth: 40,
    bold: true,
    italic: true,
    align: 'right',
  };
  const image: Shape = {
    ...style,
    type: 'image',
    w: 180,
    h: 120,
    assetId: 'bbf2f368-a172-4b2d-87d1-e28c6d5aa9a2',
  };
  const source = [pen, text, image];
  const [p, t, i] = change(source, 'nw', -180, -120);
  assert.deepEqual(p, {
    ...pen,
    x: -150,
    y: -80,
    width: 6,
    points: [
      [0, 0, 0.1],
      [24, 14, 0.8],
      [100, 120, 1],
    ],
  });
  assert.deepEqual(t, { ...text, x: -10, y: -80, boxWidth: 80, size: 30 });
  assert.deepEqual(i, { ...image, x: -150, y: -80, w: 360, h: 240 });
  assert.deepEqual(
    change(source, undefined, 5, -10),
    source.map((s) => ({ ...s, x: s.x + 5, y: s.y - 10 })),
  );
  assert.deepEqual(pen.points[1], [12, 7, 0.8]);
  const [narrow] = change([text], 'w', -30, 65);
  assert.deepEqual(narrow, { ...text, x: 70, boxWidth: 70 });
  const [, tiny] = change(source, 'se', -2000, -2000);
  assert.ok(tiny.type === 'text' && tiny.size >= 10);
});
test('Точка и горизонтальный штрих без высоты остаются корректными при resize', () => {
  const pen: Shape = { ...style, type: 'pen', points: [[0, 0]] };
  const [dot] = change([pen], 'se', 18, 12);
  assert.ok(dot.width > pen.width && dot.width <= 16);
  const [bar] = change(
    [
      {
        ...pen,
        points: [
          [0, 0],
          [20, 0],
        ],
      },
    ],
    'ne',
    10,
    40,
  );
  assert.deepEqual(bounds(bar), { x: 30, y: 40, w: 30, h: 0 });
});
