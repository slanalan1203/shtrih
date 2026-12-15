import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { db, type Tx } from './database';
import { actor, cleanText, id } from './security';
import { accessible, requireThat, Problem } from './errors';
import { teacher } from './access';
import type { Events } from './events';
import type { Me, StudyGroup, Face } from '../lib/types';
import { maxPupils } from '../lib/groups';

export const groupIds = z
  .array(id)
  .min(2)
  .max(maxPupils)
  .refine((list) => new Set(list).size === list.length);
const spec = z.object({
  name: cleanText(64).transform((s) => s.replace(/\s+/g, ' ')),
  pairIds: groupIds,
});
const version = z.number().int().positive().max(2147483646);
export const groupRef = z.object({ id, version });
export const groupView = {
  id: true,
  name: true,
  version: true,
  members: { select: { pairId: true }, orderBy: { position: 'asc' } },
} as const;
type Group = Prisma.StudyGroupGetPayload<{ select: typeof groupView }>;
export function toGroup({ members, ...group }: Group): StudyGroup {
  return { ...group, pairIds: members.map((p) => p.pairId) };
}
const face = { id: true, name: true, color: true } as const;
const seat = { id: true, teacherId: true, studentId: true, student: { select: face } } as const;
export const classList = {
  pair: { select: seat },
  guests: { select: { pair: { select: seat } }, orderBy: { position: 'asc' } },
} as const;
export const links = {
  pair: { select: { id: true, studentId: true, teacherId: true } },
  guests: {
    select: { pair: { select: { id: true, studentId: true, teacherId: true } } },
    orderBy: { position: 'asc' },
  },
} as const;
export function enrolled<T>(l: { pair: T; guests: { pair: T }[] }) {
  return [l.pair, ...l.guests.map((g) => g.pair)];
}
type Seat = { id: string; student: Face; studentId: string };
export function showLesson<T extends { pairId: string; pair: Seat; guests: { pair: Seat }[] }>(
  l: T,
  me: Me,
) {
  const { pair, guests, ...lesson } = l;
  if (!guests.length) return lesson;
  const roster = enrolled({ pair, guests });
  const isTeacher = me.role === 'TEACHER';
  return {
    ...lesson,
    pairId: isTeacher ? pair.id : accessible(roster.find((p) => p.studentId === me.id)).id,
    students: roster.map((p) => (isTeacher ? { ...p.student, pairId: p.id } : p.student)),
  };
}
export async function classPairs(tx: Tx, teacherId: string, ids: string[]) {
  const pairs = await tx.pair.findMany({
    where: { teacherId, id: { in: ids }, student: { guestSeat: null } },
    select: { id: true, teacherId: true, studentId: true },
  });
  requireThat(pairs.length === ids.length, 404, 'Не удалось найти выбранных учеников.');
  return ids.map((id) => accessible(pairs.find((p) => p.id === id)));
}
const changed = 'Группа изменилась в другой вкладке. Откройте её заново и проверьте состав.';
export async function resolveClass(tx: Tx, teacherId: string, ref: z.infer<typeof groupRef>) {
  // A concurrent edit must not change who receives an already reviewed invitation.
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "StudyGroup" WHERE id=${ref.id}::uuid AND "teacherId"=${teacherId}::uuid FOR SHARE`;
  accessible(locked[0]);
  const group = toGroup(
    await tx.studyGroup.findUniqueOrThrow({ where: { id: ref.id }, select: groupView }),
  );
  requireThat(group.version === ref.version, 409, changed);
  return group;
}
function memberRows(list: string[]) {
  return list.map((pairId, position) => ({ pairId, position }));
}
export function groupRouter(events: Events) {
  const r = Router();
  r.post('/groups', mutate('create'));
  r.patch('/groups/:id', mutate('edit'));
  function mutate(action: 'create' | 'edit'): import('express').RequestHandler {
    return async (req, res) => {
      const me = actor(res);
      teacher(me);
      const input = spec.parse(req.body);
      const name = input.name.normalize('NFC');
      const nameKey = name.toLocaleLowerCase('ru');
      const group = await db
        .$transaction(async (tx) => {
          await classPairs(tx, me.id, input.pairIds);
          const members = { create: memberRows(input.pairIds) };
          if (action === 'create') {
            return tx.studyGroup.create({
              data: { name, nameKey, teacherId: me.id, members },
              select: groupView,
            });
          }
          const groupId = id.parse(req.params.id);
          const previous = version.parse(req.body.version);
          const own = { id: groupId, teacherId: me.id };
          accessible(await tx.studyGroup.findFirst({ where: own, select: { id: true } }));
          const updated = await tx.studyGroup.updateMany({
            where: { ...own, version: previous },
            data: { name, nameKey, version: { increment: 1 } },
          });
          requireThat(updated.count === 1, 409, changed);
          await tx.groupMember.deleteMany({ where: { groupId } });
          return tx.studyGroup.update({ where: { id: groupId }, data: { members }, select: groupView });
        })
        .catch((e: unknown) => {
          if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
            throw new Problem(409, 'Группа с таким названием уже есть.');
          throw e;
        });
      events.refresh([me.id]);
      res.json(toGroup(group));
    };
  }
  r.delete('/groups/:id', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const own = { id: id.parse(req.params.id), teacherId: me.id };
    const previous = z.object({ version }).parse(req.body);
    accessible(await db.studyGroup.findFirst({ where: own, select: { id: true } }));
    const result = await db.studyGroup.deleteMany({ where: { ...own, version: previous.version } });
    requireThat(result.count === 1, 409, changed);
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  return r;
}
