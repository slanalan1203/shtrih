import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parsePdfPages, pdfPageList } from '../lib/pdf-pages';

test('PDF · номера и диапазоны объединяются в порядке документа без повторов', () => {
  const parsed = parsePdfPages(' 7, 3 - 5; 1, 4–6, 9—10 ', 10);
  assert.equal(parsed.error, '');
  assert.deepEqual(parsed.pages, [1, 3, 4, 5, 6, 7, 9, 10]);
  const list = pdfPageList(parsed.pages);
  assert.equal(list, '1, 3–7, 9–10');
  assert.deepEqual(parsePdfPages(list, 10), parsed);
  assert.deepEqual(parsePdfPages('  ', 10), { pages: [], error: '' });
});

test('PDF · ошибочные номера и незавершённые диапазоны не дают частичного импорта', () => {
  for (const input of [
    '0',
    '6',
    '1,2.5',
    '7–1',
    '3-2',
    '1,',
    '1,,3',
    '2–',
    '1-2-3',
    '1, 4-6',
    '-2',
    '2e1',
    '1a',
  ]) {
    const parsed = parsePdfPages(input, 5);
    assert.ok(parsed.error, input);
    assert.deepEqual(parsed.pages, []);
  }
});

test('PDF · ограничение в 20 страниц учитывает повторы и не зависит от объёма документа', () => {
  assert.equal(parsePdfPages('81–100, 98, 99-100', 100).pages.length, 20);
  assert.deepEqual(parsePdfPages('2500', 2500).pages, [2500]);
  for (const input of ['1–21', '1-20,31', '1–999999999']) {
    const parsed = parsePdfPages(input, 999999999);
    assert.match(parsed.error, /20/);
    assert.deepEqual(parsed.pages, []);
  }
});

test('PDF · в задание можно прикрепить одну страницу по номеру', () => {
  assert.deepEqual(parsePdfPages(' 03 ', 4, true).pages, [3]);
  for (const input of ['1-2', '1,3', '1,1', '5']) {
    assert.ok(parsePdfPages(input, 4, true).error);
  }
});
