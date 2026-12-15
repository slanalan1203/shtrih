import { dt } from '../lib/time';
import { phase } from '../lib/lesson-time';
import { db, type Tx } from './database';
import { enrolled, links } from './groups';
import type { Events } from './events';
import type { LessonStatus } from '../lib/types';

type Slot = {
  groupName?: string | null;
  id: string;
  startsAt: Date;
  title: string;
  duration: number;
  status?: LessonStatus;
};
type Kind = 'plan' | 'series' | 'move' | 'cancel' | 'start' | 'before';
export type BotSend = (
  to: string,
  text: string,
  action?: { label: string; path: string },
) => Promise<void>;
export class BotFailure extends Error {
  constructor(
    public code: number,
    public retryAfter = 0,
  ) {
    super('Telegram unavailable');
  }
}
export const localTime = (date: Date, zone: string) =>
  dt(date.toISOString(), zone).toFormat('d MMMM, HH:mm');

const minute = 60_000;

export async function scheduleNotice(
  tx: Tx,
  slot: Slot,
  users: string[],
  kind: Kind,
  label: string,
  now = Date.now(),
) {
  const change = kind === 'move' || kind === 'cancel';
  if (change) await clearReminders(tx, slot.id);
  const reminder = kind === 'start' || kind === 'before';
  const people = await tx.user.findMany({
    where: { id: { in: users }, guestSeat: null },
    select: { id: true, name: true, role: true, timezone: true, telegram: { select: { userId: true } } },
  });
  const pupils = people.filter((p) => p.role === 'STUDENT');
  const audience =
    slot.groupName || (pupils.length === 1 ? pupils[0].name : 'Группа · ' + pupils.length + ' ученика');
  const description = (p: (typeof people)[number]) =>
    label +
    ' «' +
    slot.title +
    '» · ' +
    localTime(slot.startsAt, p.timezone) +
    (p.role === 'TEACHER' ? ' · ' + audience : '');
  const result = await tx.notice.createMany({
    skipDuplicates: true,
    data: people.map((person) => ({
      userId: person.id,
      lessonId: slot.id,
      slot: slot.startsAt,
      event: kind,
      dedup: reminder ? [person.id, slot.id, slot.startsAt.getTime(), kind].join(':') : null,
      sendAt: person.telegram ? new Date(now) : null,
      target: (reminder ? '/room/' : '/schedule/') + slot.id,
      text: description(person),
    })),
  });
  // When the teacher joins at the scheduled time, update the existing reminder
  // in place. Never deliver a second Telegram message for the same start.
  if (kind === 'start' && slot.status === 'LIVE' && result.count < people.length) {
    for (const p of people)
      await tx.notice.updateMany({
        where: { userId: p.id, lessonId: slot.id, slot: slot.startsAt, event: 'start' },
        data: { text: description(p) },
      });
  }
  return result.count;
}
export async function clearReminders(tx: Tx, lessonId: string) {
  await tx.notice.deleteMany({ where: { lessonId, event: { in: ['before', 'start'] } } });
  await tx.notice.updateMany({ where: { lessonId, sendAt: { not: null } }, data: { sendAt: null } });
}

// Look back briefly after restarts, but never announce an ended lesson.
// Lock only due rows and re-read their status under the same lock as edits.
export async function remind(events: Events, now = Date.now()) {
  const slots = await db.lesson.findMany({
    where: {
      quick: null,
      status: { in: ['PLANNED', 'LIVE'] },
      startsAt: { gte: new Date(now - 5 * minute), lte: new Date(now + 15 * minute) },
    },
    select: { id: true, startsAt: true },
  });
  const refresh = new Set<string>();
  for (const slot of slots) {
    const before = slot.startsAt.getTime() > now;
    const event = before ? 'before' : 'start';
    if (
      await db.notice.findFirst({
        where: { lessonId: slot.id, slot: slot.startsAt, event },
        select: { id: true },
      })
    )
      continue;
    const ids = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Lesson" WHERE id=${slot.id}::uuid FOR UPDATE`;
      const lesson = await tx.lesson.findFirst({
        where: {
          id: slot.id,
          startsAt: slot.startsAt,
          quick: null,
          status: { in: ['PLANNED', 'LIVE'] },
        },
        include: links,
      });
      if (!lesson || phase(lesson, now) === 'past') return [];
      const users = [lesson.pair.teacherId, ...enrolled(lesson).map((p) => p.studentId)];
      const label = before ? 'Скоро занятие' : 'Сейчас по расписанию';
      const count = await scheduleNotice(tx, lesson, users, event, label, now);
      return count ? users : [];
    });
    ids.forEach((id) => refresh.add(id));
  }
  if (refresh.size) events.refresh([...refresh]);
}

export async function disconnectTelegram(tx: Tx, userId: string, chatId?: string) {
  const result = await tx.telegramAccount.deleteMany({ where: { userId, chatId } });
  if (chatId && !result.count) return;
  await tx.telegramLink.deleteMany({ where: { userId } });
  await tx.notice.updateMany({ where: { userId, sendAt: { not: null } }, data: { sendAt: null } });
}

export async function deliver(send: BotSend, now = Date.now()) {
  const due = await db.notice.findMany({
    where: { sendAt: { lte: new Date(now) } },
    orderBy: { sendAt: 'asc' },
    take: 25,
    select: { id: true, sendAt: true },
  });
  for (const row of due) {
    // Atomically lease one notification; crashes leave it eligible for another try.
    const claimed = await db.notice.updateMany({
      where: { id: row.id, sendAt: row.sendAt },
      data: { sendAt: new Date(now + minute), attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;
    const item = await db.notice.findUnique({
      where: { id: row.id },
      include: {
        user: { select: { telegram: true, timezone: true } },
      },
    });
    if (!item?.sendAt || !item.lessonId || !item.slot) continue;
    const account = item.user.telegram;
    const lesson = await db.lesson.findUnique({
      where: { id: item.lessonId },
      select: {
        status: true,
        startsAt: true,
        duration: true,
      },
    });
    const cancelled = item.event === 'cancel';
    const current =
      !!lesson &&
      lesson.startsAt.getTime() === item.slot.getTime() &&
      (cancelled
        ? lesson.status === 'CANCELLED'
        : lesson.status !== 'CANCELLED' &&
          lesson.status !== 'DONE' &&
          phase(lesson, now) !== 'past' &&
          (item.event !== 'before' || lesson.startsAt.getTime() > now));
    let next: Date | null = null;
    if (account && item.createdAt >= account.linkedAt && current) {
      const room = item.event === 'before' || item.event === 'start';
      const zone = item.user.timezone;
      const text =
        item.text +
        ' (' +
        (zone === 'Europe/Moscow' ? 'МСК' : dt(item.slot.toISOString(), zone).toFormat("'UTC'ZZ")) +
        ')';
      try {
        await send(
          account.chatId,
          text,
          cancelled
            ? { label: 'Расписание', path: '/schedule' }
            : { label: room ? 'Открыть урок' : 'Подробнее', path: item.target },
        );
      } catch (error) {
        const failure = error instanceof BotFailure ? error : new BotFailure(0);
        if (failure.code === 403)
          await db.$transaction((tx) => disconnectTelegram(tx, item.userId, account.chatId));
        else if (item.attempts < 8 && failure.code !== 400)
          next = new Date(
            now + 1000 * Math.max(failure.retryAfter, Math.min(600, 5 * 2 ** item.attempts)),
          );
      }
    }
    await db.notice.updateMany({ where: { id: item.id, sendAt: item.sendAt }, data: { sendAt: next } });
  }
}
