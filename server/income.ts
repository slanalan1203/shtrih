import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { maxPupils } from '../lib/groups';
import { phase } from '../lib/lesson-time';
import type { IncomeLesson } from '../lib/types';
import type { Prisma } from '../generated/prisma/client';
import { lockLesson, teacher, teaching } from './access';
import { db, type Tx } from './database';
import { requireThat } from './errors';
import type { Events } from './events';
import { enrolled } from './groups';
import { actor, id } from './security';

const version = z.number().int().min(0).max(2147483646);
const hourlyKopecks = z.number().int().min(0).max(999999999).nullable();
const rateChange = z
  .object({
    minutes: z.number().int().min(10).max(300),
    hourlyKopecks,
    version,
    applyMissing: z.boolean().optional(),
  })
  .refine((v) => !v.applyMissing || v.hourlyKopecks !== null);
const correction = z.object({
  revision: z.string().length(64),
  seats: z
    .array(
      z.object({
        pairId: id,
        held: z.boolean(),
        minutes: z.number().int().min(1).max(1440),
        hourlyKopecks,
        version,
      }),
    )
    .min(1)
    .max(maxPupils),
});

const participant = {
  id: true,
  teacherId: true,
  rate: { select: { hourlyKopecks: true } },
  student: {
    select: {
      id: true,
      name: true,
      color: true,
      guestSeat: { select: { joinedAt: true, lessonId: true } },
    },
  },
} as const;
const ledger = {
  id: true,
  title: true,
  startsAt: true,
  finishedAt: true,
  duration: true,
  status: true,
  groupName: true,
  quick: { select: { lessonId: true } },
  pair: { select: participant },
  guests: { select: { pair: { select: participant } }, orderBy: { position: 'asc' } },
  income: { select: { pairId: true, held: true, minutes: true, hourlyKopecks: true, version: true } },
} as const;
type Row = Prisma.LessonGetPayload<{ select: typeof ledger }>;

function roster(l: Row) {
  return enrolled(l).filter(
    ({ teacherId, student: { guestSeat } }) =>
      teacherId === l.pair.teacherId &&
      (!l.quick || (guestSeat?.lessonId === l.id && guestSeat.joinedAt)),
  );
}

function eligible(l: Row, now: number) {
  return l.status === 'DONE' || (!l.quick && l.status !== 'CANCELLED' && phase(l, now) === 'past');
}

function showIncome(l: Row): IncomeLesson {
  const date = l.finishedAt && (l.quick || l.finishedAt < l.startsAt) ? l.finishedAt : l.startsAt;
  const row = {
    id: l.id,
    title: l.title,
    startsAt: date.toISOString(),
    duration: l.duration,
    status: l.status,
    groupName: l.groupName,
    quick: !!l.quick,
    seats: roster(l).map(({ id: pairId, rate, student: { id, name, color } }) => {
      const saved = l.income.find((v) => v.pairId === pairId);
      return {
        person: { id, name, color },
        ...(saved ?? {
          pairId,
          held: null,
          minutes: l.duration,
          hourlyKopecks: rate?.hourlyKopecks ?? null,
          version: 0,
        }),
      };
    }),
  };
  // Unmarked lessons have no per-seat version yet. Their time, participants or default
  // rate can still change while the form is open in another tab.
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.startsAt,
        row.duration,
        row.title,
        row.status,
        row.seats.map((s) => [s.pairId, s.version, s.minutes, s.hourlyKopecks, s.held]),
      ]),
    )
    .digest('hex');
  return { ...row, revision };
}

// Serialize rate changes (including the first rate), corrections and snapshots
// for this teacher. Lesson writers always lock the lesson first. Keep this
// lock independent of the calendar's ordered locks on teachers and pupils.
async function lockIncome(tx: Tx, teacherId: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended('income:' || ${teacherId}::text, 0))`;
}

// Called only for an explicit Finish, in the same transaction. An automatic
// expiry of a guest link leaves attendance unconfirmed. Keep prior corrections.
export async function recordCompletion(tx: Tx, lessonId: string, teacherId: string) {
  await lockIncome(tx, teacherId);
  const l = await tx.lesson.findUniqueOrThrow({
    where: { id: lessonId, pair: { teacherId } },
    select: ledger,
  });
  const data = roster(l).map(({ id: pairId, rate }) => ({
    lessonId,
    pairId,
    minutes: l.duration,
    hourlyKopecks: rate?.hourlyKopecks ?? null,
  }));
  if (data.length) await tx.lessonIncome.createMany({ data, skipDuplicates: true });
  return data.length > 0;
}

// Called with the lesson locked. Never silently lose a manual confirmation.
export async function resetAttendance(tx: Tx, lessonId: string) {
  requireThat(
    !(await tx.lessonIncome.findFirst({ where: { lessonId, held: true }, select: { pairId: true } })),
    409,
    'Занятие отмечено как проведённое. Сначала измените отметку в разделе «Доход».',
  );
  await tx.lessonIncome.deleteMany({ where: { lessonId } });
}

const stale = 'Данные изменились в другой вкладке. Откройте форму заново и проверьте значения.';

export function incomeRouter(events: Events) {
  const r = Router();
  r.get('/income', async (_req, res) => {
    const me = actor(res);
    teacher(me);
    const now = new Date();
    const [rows] = await db.$transaction(
      [
        db.lesson.findMany({
          where: {
            pair: { teacherId: me.id },
            OR: [
              { status: 'DONE' },
              { status: { in: ['PLANNED', 'LIVE'] }, quick: null, startsAt: { lte: now } },
            ],
          },
          select: ledger,
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const lessons = rows
      .filter((l) => eligible(l, now.getTime()))
      .map(showIncome)
      .filter((l) => l.seats.length)
      .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
    res.json({ lessons });
  });
  r.patch('/income/rates/:pairId', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const pairId = id.parse(req.params.pairId);
    const { version, applyMissing, ...rate } = rateChange.parse(req.body);
    await db.$transaction(async (tx) => {
      await teaching(tx, me, pairId);
      await lockIncome(tx, me.id);
      const current = await tx.studentRate.findUnique({ where: { pairId } });
      requireThat(version === (current?.version ?? 0), 409, stale);
      await tx.studentRate.upsert({
        where: { pairId },
        create: { pairId, ...rate },
        update: { ...rate, version: { increment: 1 } },
      });
      if (applyMissing) {
        await tx.lessonIncome.updateMany({
          where: {
            pairId,
            held: true,
            hourlyKopecks: null,
            lesson: { pair: { teacherId: me.id }, status: { not: 'CANCELLED' } },
          },
          data: { hourlyKopecks: rate.hourlyKopecks, version: { increment: 1 } },
        });
      }
    });
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  r.patch('/income/lessons/:id', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const lessonId = id.parse(req.params.id);
    const { revision, seats } = correction.parse(req.body);
    await db.$transaction(async (tx) => {
      const lesson = await lockLesson(tx, lessonId, me.id);
      requireThat(lesson.pair.teacherId === me.id, 403, 'Нет прав.');
      await lockIncome(tx, me.id);
      const l = await tx.lesson.findUniqueOrThrow({ where: { id: lessonId }, select: ledger });
      requireThat(
        eligible(l, Date.now()),
        409,
        'Отметить можно только прошедшее или завершённое занятие.',
      );
      requireThat(revision === showIncome(l).revision, 409, stale);
      const people = roster(l);
      requireThat(
        people.length === seats.length && people.every((p) => seats.some((v) => v.pairId === p.id)),
        400,
        'Проверьте состав занятия.',
      );
      for (const { pairId, version, ...values } of seats) {
        const saved = l.income.find((v) => v.pairId === pairId);
        requireThat(version === (saved?.version ?? 0), 409, stale);
        await tx.lessonIncome.upsert({
          where: { lessonId_pairId: { lessonId, pairId } },
          create: { lessonId, pairId, ...values },
          update: { ...values, version: { increment: 1 } },
        });
      }
    });
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  return r;
}
