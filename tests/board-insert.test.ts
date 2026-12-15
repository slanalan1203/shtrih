import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { placeSheets, pageLayout, exerciseLayout, isPinned } from '../components/room/insert-layout';
import { bounds, shape, type BoardPage } from '../lib/board';
import { enclosed } from '../components/room/selection';

const area = { left: 81, top: 58, availableHeight: 530, availableWidth: 925 };
const view = { x: 179, y: -85, scale: 2 };
test('Следующий PDF занимает свободную колонку и не перекрывает уже разобранные страницы', () => {
  const make = () =>
    pageLayout(area, view, [{ number: 1, assetId: crypto.randomUUID(), width: 300, height: 400 }]);
  const first = make(),
    second = make(),
    third = make();
  assert.ok(placeSheets(second, first, view.scale) > 0);
  assert.ok(placeSheets(third, [...second, ...first], view.scale) > 0);
  assert.ok(first[0].x + first[0].w < second[0].x);
  assert.ok(second[0].x + second[0].w < third[0].x);
  assert.equal(placeSheets(third, first, view.scale), 0);
});
const assetId = '0d155e74-6658-43df-844a-9c0cc523c08a';
test('Страницы PDF не пересекаются и сохраняют размеры при разных масштабах и ориентациях', () => {
  const sizes = [
    { width: 360, height: 480, number: 1, assetId },
    { width: 480, height: 360, number: 4, assetId },
  ];
  for (const scale of [0.2, 1, 6]) {
    const [a, b] = pageLayout(area, { ...view, scale }, sizes);
    assert.ok(a.y + a.h < b.y);
    assert.equal(a.x + a.w / 2, b.x + b.w / 2);
    assert.ok(Math.abs(a.w / a.h - 0.75) < 1e-6);
    assert.ok(Math.abs(b.w / b.h - 4 / 3) < 1e-6);
    assert.ok(a.h * scale <= area.availableHeight && b.w * scale <= area.availableWidth);
    assert.equal(a.pdfPage, 1);
    assert.equal(b.pdfPage, 4);
    assert.equal(isPinned(shape.parse(a)), true);
    const board: BoardPage = new Map([['a', { value: a, order: 0, v: '0' }]]);
    assert.deepEqual(enclosed(board, bounds(a), scale), []);
    assert.equal(isPinned({ ...a, locked: false }), false);
  }
});
test('Задание · условие и иллюстрация помещаются на узкий экран, текст остаётся редактируемым', () => {
  const phone = { ...area, availableWidth: 290 };
  const text = 'Найдите все значения переменной x, для которых верно\\n2x + 4 = 10';
  const [label, image] = exerciseLayout(phone, view, text, { ratio: 0.6, assetId });
  assert.equal(label.type, 'text');
  if (label.type === 'text') assert.equal(label.text, text);
  assert.equal(image.type, 'image');
  assert.ok(label.y + bounds(label).h <= image.y);
  for (const item of [image, label]) {
    assert.ok(bounds(item).w * view.scale <= phone.availableWidth + 1);
    assert.deepEqual(shape.parse(item), item);
  }
  assert.equal(exerciseLayout(area, view, text).length, 1);
  assert.equal(exerciseLayout(area, view, '', { ratio: 1, assetId })[0].type, 'image');
});
