import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { bounds, shape, type BoardText } from '../lib/board';
import { layoutText, caretAt, withWrapping } from '../lib/board-text';
const sample: BoardText = {
  type: 'text',
  x: 10,
  y: 15,
  width: 1,
  color: '#212943',
  size: 20,
  text: '  Привет\n\nМир  ',
};
const mono = (s: string) => [...s].length * 10;
test('Текст сохраняет пробелы, ручные переводы строк и прежний формат', () => {
  const parsed = shape.parse(sample);
  assert.deepEqual(parsed, sample);
  assert.equal(bounds(parsed).h, 78);
  const a = layoutText(sample, mono);
  assert.deepEqual(
    a.lines.map((l) => [l.value, l.start]),
    [
      ['  Привет', 0],
      ['', 9],
      ['Мир  ', 10],
    ],
  );
  assert.equal(a.w, 80);
  assert.equal(a.h, 78);
  assert.equal(caretAt(sample, { x: 34, y: 76 }, mono), 12);
  assert.equal(caretAt(sample, { x: 150, y: 49 }, mono), 9);
});
test('Мягкие переносы по словам и графемам не переписывают текст. Другой участник видит те же строки', () => {
  const s = { ...sample, text: 'один два три\n⏱️🙂abcгде' };
  const wrapped = withWrapping(s, 50, mono);
  assert.equal(wrapped.text, s.text);
  assert.ok(wrapped.breaks?.length);
  assert.equal(wrapped.boxWidth, 50);
  const a = layoutText(wrapped, mono);
  assert.deepEqual(
    a.lines.map((l) => l.value),
    ['один ', 'два ', 'три', '⏱️🙂ab', 'cгде'],
  );
  assert.deepEqual(
    layoutText(wrapped, () => 1).lines.map((l) => l.value),
    a.lines.map((l) => l.value),
  );
  const wide = withWrapping(wrapped, 400, mono);
  assert.equal(layoutText(wide, mono).lines.length, 2);
  const tiny = withWrapping({ ...sample, text: '👨‍👩‍👦йя' }, 3, mono);
  assert.deepEqual(
    layoutText(tiny, mono).lines.map((l) => l.value),
    ['👨‍👩‍👦', 'й', 'я'],
  );
});
test('Границы и курсор учитывают ширину блока и выравнивание', () => {
  const s = { ...sample, text: 'АБ', align: 'center', boxWidth: 100 } as const;
  assert.equal(caretAt(s, { x: 61, y: 17 }, mono), 1);
  assert.equal(caretAt({ ...s, align: 'right' }, { x: 112, y: 24 }, mono), 2);
  assert.equal(caretAt({ ...s, align: 'right' }, { x: 84, y: 24 }, mono), 0);
  assert.equal(bounds(s).w, 100);
  for (const bad of [
    { boxWidth: 0 },
    { bold: 'yes' },
    { align: 'over' },
    { color: 'red' },
    { breaks: [-1] },
    { size: 500 },
  ])
    assert.equal(shape.safeParse({ ...sample, ...bad }).success, false);
});
