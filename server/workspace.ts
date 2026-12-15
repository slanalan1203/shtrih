import { Router } from 'express';
import { z } from 'zod';
import { requireThat } from './errors';
import { db } from './database';
import { actor, id, optionalText, publicPerson } from './security';
import { groupView, toGroup, classList, showLesson } from './groups';
import { teaching, filesSelect, withUser, lessonFor } from './access';
import type { Events } from './events';

export function workspaceRouter(events: Events) {
  const r = Router();
  r.get('/workspace', async (_req, res) => {
    const me = actor(res);
    const teacher = me.role === 'TEACHER';
    const where = withUser(me.id);
    const [pairs, lessons, tasks, materials, notices, groups] = await db.$transaction(
      [
        db.pair.findMany({
          where: { ...(teacher ? { teacherId: me.id } : where), student: { guestSeat: null } },
          select: {
            id: true,
            createdAt: true,
            notes: teacher,
            rate: teacher && { select: { minutes: true, hourlyKopecks: true, version: true } },
            teacher: { select: publicPerson },
            student: { select: publicPerson },
          },
          orderBy: { createdAt: 'desc' },
        }),
        db.lesson.findMany({
          where: { ...lessonFor(me.id), quick: null },
          include: classList,
          orderBy: { startsAt: 'asc' },
        }),
        db.task.findMany({
          where: { pair: where },
          include: {
            entries: {
              include: { files: { select: filesSelect }, sharedFiles: { select: filesSelect } },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: { updatedAt: 'desc' },
        }),
        db.material.findMany({
          where: { OR: [{ ownerId: me.id }, { pair: { studentId: me.id } }] },
          select: {
            id: true,
            title: true,
            pairId: true,
            createdAt: true,
            asset: { select: filesSelect },
          },
          orderBy: { createdAt: 'desc' },
        }),
        db.notice.findMany({
          where: { userId: me.id },
          orderBy: { createdAt: 'desc' },
          take: 80,
          select: {
            id: true,
            text: true,
            createdAt: true,
            read: true,
            target: true,
            event: true,
            slot: true,
          },
        }),
        db.studyGroup.findMany({
          where: { teacherId: me.id },
          select: groupView,
          orderBy: { nameKey: 'asc' },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const present = events.callRooms();
    const mine = events.callRooms(me.id);
    res.json({
      me,
      pairs: pairs.map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        person: teacher ? p.student : p.teacher,
        ...(teacher ? { notes: p.notes, rate: p.rate } : {}),
      })),
      lessons: lessons.map((l) => ({
        ...showLesson(l, me),
        teacherPresent: present.has(l.id),
        myCallOpen: mine.has(l.id),
      })),
      groups: groups.map(toGroup),
      tasks: tasks.map((t) => ({
        ...t,
        entries: t.entries.map(({ sharedFiles, ...entry }) => ({
          ...entry,
          files: [...entry.files, ...sharedFiles],
        })),
      })),
      materials,
      notices,
    });
  });
  r.patch('/pairs/:id', async (req, res) => {
    const me = actor(res);
    const pair = await teaching(db, me, id.parse(req.params.id));
    const { notes, previous } = z
      .object({ notes: optionalText(12000), previous: optionalText(12000).default('') })
      .parse(req.body);
    const changed = await db.pair.updateMany({
      where: { id: pair.id, teacherId: me.id, notes: previous },
      data: { notes },
    });
    requireThat(changed.count === 1, 409, 'Заметки изменились в другой вкладке. Сверьте обе версии.');
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  r.post('/notices/read', async (req, res) => {
    const me = actor(res);
    const input = z.object({ id: id.optional() }).parse(req.body);
    await db.notice.updateMany({
      where: { id: input.id, userId: me.id, read: false },
      data: { read: true },
    });
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  return r;
}
