import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, type Tx } from './database';
import { accessible, requireThat, invalidTime } from './errors';
import { actor, id, cleanText, publicPerson } from './security';
import { lockLesson, teacher, teaching, people, withUser } from './access';
import { phase } from '../lib/lesson-time';
import { localSchedule, overlaps } from '../lib/time';
import type { Events } from './events';

const plan = z.object({
  title: cleanText(140),
  startsAt: z.string().max(20),
  duration: z.number().int().min(10).max(300),
});
const create = plan.extend({ pairId: id, count: z.number().int().min(1).max(26).default(1) });
const change = z.discriminatedUnion('action', [
  plan.extend({ action: z.literal('move') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('finish') }),
]);
type Link = { teacherId: string; studentId: string };
async function ensureSlot(tx: Tx, pair: Link, dates: Date[], duration: number, except?: string) {
  const { teacherId, studentId } = pair;
  // Lock both calendars in the same order, including across different pairs.
  await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${teacherId}::uuid,${studentId}::uuid) ORDER BY id FOR UPDATE`;
  const existing = await tx.lesson.findMany({
    where: {
      pair: { OR: [{ teacherId }, { studentId }] },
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
    const pair = await teaching(db, me, input.pairId);
    const dates = localSchedule(input.startsAt, me.timezone, input.count);
    requireThat(dates, 400, invalidTime);
    const seriesId = dates.length > 1 ? randomUUID() : null;
    const lessons = await db.$transaction(async (tx) => {
      await ensureSlot(tx, pair, dates, input.duration);
      const rows = dates.map((startsAt) => ({
        id: randomUUID(),
        pairId: pair.id,
        title: input.title,
        duration: input.duration,
        startsAt,
        seriesId,
      }));
      await tx.lesson.createMany({ data: rows });
      await tx.notice.create({
        data: {
          userId: pair.studentId,
          text: (seriesId ? 'Новая серия занятий «' : 'Новое занятие «') + input.title + '»',
          target: '/schedule/' + rows[0].id,
        },
      });
      return rows;
    });
    events.refresh(people(pair));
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
      const time = phase(lesson, Date.now());
      const planned = lesson.status === 'PLANNED' || time === 'future';
      // Older clients also send start on a preparation visit. It must be a no-op.
      if (input.action === 'start' && (lesson.status === 'LIVE' || time !== 'current')) return null;
      let update;
      let text: string;
      switch (input.action) {
        case 'move': {
          requireThat(planned, 409, 'Можно перенести только запланированный урок.');
          const dates = localSchedule(input.startsAt, me.timezone);
          requireThat(dates, 400, invalidTime);
          await ensureSlot(tx, lesson.pair, dates, input.duration, lesson.id);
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
      await tx.notice.create({
        data: {
          userId: lesson.pair.studentId,
          text: text + ' «' + updated.title + '»',
          target: updated.status === 'DONE' ? '/room/' + updated.id : '/schedule/' + updated.id,
        },
      });
      return { lesson: updated, pair: lesson.pair };
    });
    if (!result) {
      res.json({ id: lessonId, started: false });
      return;
    }
    events.refresh(people(result.pair));
    events.status(lessonId, result.lesson.status);
    res.json({ id: lessonId, status: result.lesson.status });
  });
  r.get('/rooms/:id', async (req, res) => {
    const me = actor(res);
    const result = accessible(
      await db.lesson.findFirst({
        where: { id: id.parse(req.params.id), pair: withUser(me.id), status: { not: 'CANCELLED' } },
        include: {
          pair: { select: { teacher: { select: publicPerson }, student: { select: publicPerson } } },
          messages: {
            select: { id: true, authorId: true, text: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
    );
    const { messages, pair, ...lesson } = result;
    res.json({ lesson, messages, peer: me.role === 'TEACHER' ? pair.student : pair.teacher });
  });
  return r;
}
