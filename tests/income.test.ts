import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseRate, rateInput, formatMoney, formatMinutes, earned, summarize } from '../lib/income';
import type { IncomeLesson, IncomeSeat } from '../lib/types';

const seat = (
  hourlyKopecks: number | null,
  minutes: number,
  held: boolean | null = true,
): IncomeSeat => ({
  pairId: 'p',
  person: { id: 's', name: 'Ученик', color: 2 },
  minutes,
  hourlyKopecks,
  held,
  version: 1,
});
const lesson = (...seats: IncomeSeat[]): IncomeLesson => ({
  seats,
  id: 'l',
  revision: '1',
  status: 'DONE',
  title: 'Урок',
  startsAt: '2026-02-14T12:00:00Z',
  duration: 60,
  quick: false,
});

test('Доход · ставка в рублях без потери копеек, бесплатное занятие отличается от неизвестной цены', () => {
  for (const [value, expected] of [
    ['', null],
    ['   ', null],
    ['0', 0],
    ['0,01', 1],
    ['1 200,50', 120050],
    ['1\u202f500.5', 150050],
    ['9999999,99', 999999999],
  ] as const) {
    assert.equal(parseRate(value), expected);
    assert.equal(parseRate(rateInput(expected)), expected);
  }
  for (const invalid of [
    '-1',
    '1,567',
    '1e3',
    '1.2.3',
    '1 2',
    '0,0001',
    '10000000',
    'Infinity',
    '200 руб',
  ])
    assert.equal(parseRate(invalid), undefined);
  assert.match(formatMoney(120050), /1\s200,50\s₽/);
  assert.match(formatMoney(150000), /1\s500\s₽/);
  assert.equal(formatMinutes(45), '45 мин');
  assert.equal(formatMinutes(120), '2 ч');
  assert.equal(formatMinutes(90), '1 ч 30 мин');
});

test('Доход · округляем до копейки для каждого ученика, пропуск и неподтверждённое занятие не учитываются', () => {
  assert.equal(earned(seat(150000, 90)), 225000);
  assert.equal(earned(seat(100001, 30)), 50001);
  assert.equal(earned(seat(100001, 10)), 16667);
  assert.equal(earned(seat(999999999, 1440)), 23999999976);
  assert.equal(earned(seat(150000, 90, false)), 0);
  assert.equal(earned(seat(150000, 90, null)), 0);
  assert.equal(earned(seat(null, 90)), 0);
});

test('Доход · групповой урок один, у каждого своя ставка и продолжительность, учитываем самое долгое присутствие', () => {
  const group = lesson(seat(90000, 90), seat(150000, 60), seat(null, 120, false));
  const unknown = lesson(seat(null, 45), seat(null, 30));
  const free = lesson(seat(0, 20));
  const missed = lesson(seat(100000, 120, false));
  const pending = lesson(seat(120000, 60, null), seat(null, 60, null));
  const cancelled = { ...group, status: 'CANCELLED' as const };
  assert.deepEqual(summarize([group, unknown, free, missed, pending, cancelled]), {
    total: 285000,
    minutes: 155,
    count: 3,
    unpriced: 1,
    pending: 1,
  });
  assert.deepEqual(summarize([]), { total: 0, minutes: 0, count: 0, unpriced: 0, pending: 0 });
});
