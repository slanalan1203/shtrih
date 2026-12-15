import type { Tx } from './database';
import { accessible, requireThat } from './errors';
import type { Me } from '../lib/types';

export const withUser = (userId: string) => ({ OR: [{ teacherId: userId }, { studentId: userId }] });
// Enrolment is fixed on each lesson, independently of any editable group.
export const lessonFor = (userId: string) => ({
  OR: [{ pair: withUser(userId) }, { guests: { some: { pair: { studentId: userId } } } }],
});
export const lessonWithPair = (pairId: string) => ({
  OR: [{ pairId }, { guests: { some: { pairId } } }],
});
export const people = (p: { teacherId: string; studentId: string }) => [p.teacherId, p.studentId];
export function teacher(me: Me) {
  requireThat(me.role === 'TEACHER', 403, 'Только для преподавателя.');
}
export async function teaching(tx: Tx, me: Me, pairId: string) {
  teacher(me);
  return accessible(
    await tx.pair.findFirst({ where: { id: pairId, teacherId: me.id, student: { guestSeat: null } } }),
  );
}
export async function lockLesson(tx: Tx, lessonId: string, userId: string) {
  const found = await tx.$queryRaw<
    { id: string }[]
  >`SELECT l.id FROM "Lesson" l JOIN "Pair" p ON l."pairId"=p.id
    WHERE l.id=${lessonId}::uuid AND (p."teacherId"=${userId}::uuid OR p."studentId"=${userId}::uuid OR EXISTS (SELECT 1 FROM "LessonGuest" g JOIN "Pair" gp ON gp.id=g."pairId" WHERE g."lessonId"=l.id AND gp."studentId"=${userId}::uuid)) FOR UPDATE OF l`;
  accessible(found[0]);
  return tx.lesson.findUniqueOrThrow({ where: { id: lessonId }, include: { pair: true } });
}
export const filesSelect = { id: true, name: true, size: true, mime: true } as const;
