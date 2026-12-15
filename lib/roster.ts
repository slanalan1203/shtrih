import type { Lesson, Pair } from './types';
import { lessonPairs } from './groups';
import { remaining } from './lesson-time';

export function roster(pairs: Pair[], lessons: Lesson[], now: number) {
  const starts = (l: Lesson) => Date.parse(l.startsAt);
  const byTime = (a: Lesson, b: Lesson) => starts(a) - starts(b);
  const nextByPerson = new Map<string, Lesson>();
  const completed = new Map<string, number>();
  for (const lesson of lessons) {
    for (const id of lessonPairs(lesson)) {
      if (lesson.status === 'DONE') completed.set(id, (completed.get(id) ?? 0) + 1);
      if (!remaining(lesson, now)) continue;
      const prev = nextByPerson.get(id);
      if (!prev || byTime(lesson, prev) < 0) nextByPerson.set(id, lesson);
    }
  }
  return pairs
    .map((p) => ({ p, next: nextByPerson.get(p.id), completed: completed.get(p.id) ?? 0 }))
    .sort((a, b) => {
      if (a.next && !b.next) return -1;
      if (b.next && !a.next) return 1;
      return (
        (a.next && b.next && byTime(a.next, b.next)) ||
        a.p.person.name.localeCompare(b.p.person.name, 'ru')
      );
    });
}
