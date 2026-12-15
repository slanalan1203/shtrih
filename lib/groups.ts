import type { Lesson, Face } from './types';

export const maxPupils = 4;

export function lessonPairs(l: Lesson): string[] {
  const ids = l.students?.flatMap((p) => (p.pairId ? [p.pairId] : []));
  return ids?.length ? ids : [l.pairId];
}
export const attends = (lesson: Lesson, pairId: string) => lessonPairs(lesson).includes(pairId);
export function shortName(person: Face, others: Face[]) {
  const [first, second] = person.name.trim().split(/\s+/);
  if (!others.some((p) => p.id !== person.id && p.name.trim().split(/\s+/)[0] === first)) return first;
  return second ? first + ' ' + second[0] + '.' : person.name;
}
export function classNameOf(l: Lesson) {
  return l.groupName || (l.students?.length ? 'Группа · ' + l.students.length + ' ученика' : '');
}
export function audience(l: Lesson, person: Face, isTeacher: boolean) {
  if (!l.students?.length) return person.name;
  return isTeacher ? classNameOf(l) : person.name + ' · ' + classNameOf(l);
}
export function lessonMatches(l: Lesson, person: Face, query: string) {
  return [l.title, person.name, l.groupName, ...(l.students ?? []).map((p) => p.name)]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}
