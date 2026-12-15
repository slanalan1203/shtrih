import { active, type Lesson } from './types';

type TimeSlot = { startsAt: Date | string; duration: number };

export function phase(slot: TimeSlot, now: number) {
  const start = typeof slot.startsAt === 'string' ? Date.parse(slot.startsAt) : slot.startsAt.getTime();
  if (now < start) return 'future';
  return now < start + slot.duration * 60_000 ? 'current' : 'past';
}

// Legacy classrooms marked a lesson LIVE on the first visit, even days in advance.
// Never use that persisted flag as evidence that the teacher is in the room now.
export function onAir(lesson: Lesson, now: number) {
  return active(lesson) && phase(lesson, now) === 'current' && lesson.teacherPresent === true;
}

export function remaining(lesson: Lesson, now: number) {
  return active(lesson) && phase(lesson, now) !== 'past';
}
export function upcomingLessons(lessons: Lesson[], now: number) {
  return lessons
    .filter((l) => remaining(l, now))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
