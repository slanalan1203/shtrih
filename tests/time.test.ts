import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { localSchedule, overlaps, monthGrid, dt } from '../lib/time';
test('Недели сохраняют местное время при переходе на летнее', () => {
  const d = localSchedule('2026-03-22T12:15', 'Europe/Berlin', 2)!;
  assert.equal(d[1].getTime() - d[0].getTime(), 167 * 3600000);
  assert.equal(localSchedule('2026-03-29T02:30', 'Europe/Berlin'), null);
  assert.equal(localSchedule('2026-10-25T02:30', 'Europe/Berlin'), null);
  assert.equal(localSchedule('2026-02-29T10:30', 'UTC'), null);
  assert.equal(localSchedule('2026-08-10T09:30', 'America/Bogus'), null);
  assert.equal(monthGrid(dt('2026-11-01', 'UTC'))[0].weekday, 1);
});
test('Соседние слоты допустимы, пересечения запрещены', () => {
  assert.equal(overlaps(new Date(0), 60, new Date(3600000), 30), false);
  assert.equal(overlaps(new Date(0), 60, new Date(3599999), 30), true);
});
