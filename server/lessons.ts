import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, type Tx } from './database';
import { accessible, requireThat, invalidTime } from './errors';
import { actor, id, cleanText, publicPerson } from './security';
import { Prisma } from '../generated/prisma/client';
import { groupIds, groupRef, resolveClass, classPairs, enrolled, classList, showLesson } from './groups';
import { lockLesson, teacher, lessonFor } from './access';
import { closeQuick } from './quick';
import { recordCompletion, resetAttendance } from './income';
import { clearReminders, scheduleNotice } from './reminders';
import { phase } from '../lib/lesson-time';
import { localSchedule, overlaps } from '../lib/time';
import type { Events } from './events';

const plan = z.object({
  title: cleanText(140),
  startsAt: z.string().max(20),
  duration: z.number().int().min(10).max(300),
});
const create = plan
  .extend({
    pairId: id.optional(),
    pairIds: groupIds.optional(),
    group: groupRef.optional(),
    count: z.number().int().min(1).max(26).default(1),
  })
  .refine((v) => [v.pairId, v.pairIds, v.group].filter(Boolean).length === 1);
const change = z.discriminatedUnion('action', [
  plan.extend({ action: z.literal('move') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('finish') }),
]);
async function ensureSlot(
  tx: Tx,
  teacherId: string,
  studentIds: string[],
  dates: Date[],
  duration: number,
  except?: string,
) {
  // Lock every calendar in a canonical order, including pupils shared across teachers.
  const ids = [teacherId, ...studentIds];
  await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${Prisma.join(ids.map((user) => Prisma.sql`${user}::uuid`))}) ORDER BY id FOR UPDATE`;
  const existing = await tx.lesson.findMany({
    where: {
      quick: null,
      OR: [
        { pair: { teacherId } },
        { pair: { studentId: { in: studentIds } } },
        { guests: { some: { pair: { studentId: { in: studentIds } } } } },
      ],
      status: { in: ['PLANNED', 'LIVE'] },
      startsAt: {
        gt: new Date(dates[0].getTime() - 300 * 60000),
        lt: new Date(dates.at(-1)!.getTime() + duration * 60000),
      },
      ...(except ? { id: { not: except } } : {}),
    },
    select: { startsAt: true, duration: true },
  });
  requireThat(
    !dates.some((d) => existing.some((l) => overlaps(d, duration, l.startsAt, l.duration))),
    409,
    'У вас или ученика уже есть занятие в это время. Выберите свободное окно.',
  );
}

export function lessonRouter(events: Events) {
  const r = Router();
  r.post('/lessons', async (req, res) => {
    const me = actor(res);
    const input = create.parse(req.body);
    teacher(me);
    const dates = localSchedule(input.startsAt, me.timezone, input.count);
    requireThat(dates, 400, invalidTime);
    const seriesId = dates.length > 1 ? randomUUID() : null;
    const { lessons, students } = await db.$transaction(async (tx) => {
      const group = input.group ? await resolveClass(tx, me.id, input.group) : null;
      const pairs = await classPairs(tx, me.id, group?.pairIds ?? input.pairIds ?? [input.pairId!]);
      const students = pairs.map((p) => p.studentId);
      await ensureSlot(tx, me.id, students, dates, input.duration);
      const rows = dates.map((startsAt) => ({
        id: randomUUID(),
        pairId: pairs[0].id,
        groupName: group?.name ?? null,
        title: input.title,
        duration: input.duration,
        startsAt,
        seriesId,
      }));
      await tx.lesson.createMany({ data: rows });
      if (pairs.length > 1)
        await tx.lessonGuest.createMany({
          data: rows.flatMap((row) =>
            pairs.slice(1).map((p, position) => ({ lessonId: row.id, pairId: p.id, position })),
          ),
        });
      await scheduleNotice(
        tx,
        rows[0],
        students,
        seriesId ? 'series' : 'plan',
        seriesId
          ? 'Новая серия занятий'
          : pairs.length > 1
            ? 'Новое групповое занятие'
            : 'Новое занятие',
      );
      return { lessons: rows, students };
    });
    events.refresh([me.id, ...students]);
    res.json(lessons);
  });
  r.patch('/lessons/:id', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const lessonId = id.parse(req.params.id);
    const input = change.parse(req.body);
    const result = await db.$transaction(async (tx) => {
      const lesson = await lockLesson(tx, lessonId, me.id);
      requireThat(lesson.pair.teacherId === me.id, 403, 'Нет прав.');
      requireThat(
        lesson.status === 'PLANNED' || lesson.status === 'LIVE',
        409,
        'Урок уже завершён или отменён.',
      );
      const quick = await tx.quickLesson.findUnique({ where: { lessonId }, select: { lessonId: true } });
      if (quick) {
        if (input.action === 'start') return null;
        requireThat(input.action === 'finish', 409, 'Разовый урок можно только завершить.');
        const updated = await tx.lesson.update({
          where: { id: lessonId },
          data: { status: 'DONE', finishedAt: new Date() },
        });
        await closeQuick(tx, lessonId);
        const hasIncome = await recordCompletion(tx, lessonId, me.id);
        return { lesson: updated, students: [], hasIncome };
      }
      const time = phase(lesson, Date.now());
      const planned = lesson.status === 'PLANNED' || time === 'future';
      // Older clients also send start on a preparation visit. It must be a no-op.
      if (input.action === 'start' && (lesson.status === 'LIVE' || time !== 'current')) return null;
      const guests = await tx.lessonGuest.findMany({
        where: { lessonId },
        select: { pair: { select: { studentId: true } } },
      });
      const students = enrolled({ pair: lesson.pair, guests }).map((p) => p.studentId);
      let update;
      let text: string;
      switch (input.action) {
        case 'move': {
          requireThat(planned, 409, 'Можно перенести только запланированный урок.');
          const dates = localSchedule(input.startsAt, me.timezone);
          requireThat(dates, 400, invalidTime);
          if (dates[0].getTime() !== lesson.startsAt.getTime() || input.duration !== lesson.duration)
            await resetAttendance(tx, lessonId);
          await ensureSlot(tx, me.id, students, dates, input.duration, lesson.id);
          update = {
            status: 'PLANNED' as const,
            startsAt: dates[0],
            title: input.title,
            duration: input.duration,
          };
          text = 'Изменено занятие';
          break;
        }
        case 'cancel':
          requireThat(planned, 409, 'Остановите и завершите активный урок.');
          await resetAttendance(tx, lessonId);
          update = { status: 'CANCELLED' as const };
          text = 'Отменено занятие';
          break;
        case 'finish':
          update = { status: 'DONE' as const, finishedAt: new Date() };
          text = 'Сохранена доска занятия';
          break;
        case 'start':
          update = { status: 'LIVE' as const };
          text = 'Началось занятие';
          break;
      }
      const updated = await tx.lesson.update({ where: { id: lesson.id }, data: update });
      if (input.action === 'finish') {
        await recordCompletion(tx, lessonId, me.id);
        await clearReminders(tx, lesson.id);
        await tx.notice.createMany({
          data: students.map((userId) => ({
            userId,
            text: text + ' «' + updated.title + '»',
            target: '/room/' + updated.id,
          })),
        });
      } else {
        await scheduleNotice(
          tx,
          updated,
          input.action === 'start' ? [me.id, ...students] : students,
          input.action,
          text,
        );
      }
      return { lesson: updated, students, hasIncome: input.action === 'finish' ? true : undefined };
    });
    if (!result) {
      res.json({ id: lessonId, started: false });
      return;
    }
    events.refresh([me.id, ...result.students]);
    events.status(lessonId, result.lesson.status);
    res.json({ id: lessonId, status: result.lesson.status, hasIncome: result.hasIncome });
  });
  r.get('/rooms/:id', async (req, res) => {
    const me = actor(res);
    const result = accessible(
      await db.lesson.findFirst({
        where: { id: id.parse(req.params.id), ...lessonFor(me.id), status: { not: 'CANCELLED' } },
        include: {
          ...classList,
          quick: { select: { lessonId: true } },
          pair: { select: { ...classList.pair.select, teacher: { select: publicPerson } } },
          messages: {
            select: { id: true, authorId: true, text: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    );
    const { messages, quick, ...row } = result;
    if (res.locals.guest) requireThat(quick && row.status === 'LIVE', 410, 'Гостевой доступ завершён.');
    const lesson = showLesson(row, me);
    const { pair } = row;
    res.json({
      ...(quick ? { quick: true } : {}),
      ...(res.locals.guest ? { guest: me } : {}),
      lesson,
      messages,
      peer: me.role === 'TEACHER' ? pair.student : pair.teacher,
    });
  });
  return r;
}
