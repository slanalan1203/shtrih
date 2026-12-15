import assert from 'node:assert/strict';
import test from 'node:test';
import { onAir, phase, upcomingLessons } from '../lib/lesson-time';
import type { Lesson, Pair } from '../lib/types';
import { roster } from '../lib/roster';
const early: Lesson = {
  id: '1',
  pairId: 'a',
  title: 'ЕГЭ',
  startsAt: '2026-12-16T21:00:00+03:00',
  duration: 60,
  status: 'LIVE',
  teacherPresent: true,
  finishedAt: null,
  seriesId: null,
};
test('Досрочный вход и забытый LIVE не меняют хронологию занятий', () => {
  const now = Date.parse('2026-12-12T21:34:00+03:00');
  const nearer: Lesson = { ...early, id: '2', startsAt: '2026-12-13T04:30:00Z', status: 'PLANNED' };
  const past = { ...early, id: '3', startsAt: '2026-12-10T12:00:00Z' };
  const list = [past, early, nearer];
  assert.equal(phase(early, now), 'future');
  assert.equal(onAir(early, now), false);
  assert.equal(onAir(past, now), false);
  assert.deepEqual(upcomingLessons(list, now), [nearer, early]);
  assert.equal(roster([{ id: 'a' } as Pair], list, now)[0].next, nearer);
});
test('Эфир требует присутствия преподавателя в интервале от начала до конца занятия', () => {
  const start = Date.parse('2026-12-16T18:00:00Z');
  assert.equal(phase(early, start - 1), 'future');
  assert.equal(onAir(early, start - 1), false);
  assert.equal(onAir(early, start), true);
  assert.equal(onAir({ ...early, teacherPresent: false }, start), false);
  assert.equal(onAir({ ...early, status: 'DONE' }, start), false);
  assert.equal(onAir({ ...early, status: 'CANCELLED' }, start), false);
  assert.equal(onAir(early, start + 3599999), true);
  assert.equal(onAir(early, start + 3600000), false);
  assert.equal(phase(early, start + 3600000), 'past');
});
