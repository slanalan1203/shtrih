import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { parse, serialize } from 'cookie';
import { z } from 'zod';
import { db, type Tx } from './database';
import {
  actor,
  cleanText,
  digest,
  id,
  inviteToken,
  meFields,
  session,
  sessionSeconds,
  token,
  throttle,
} from './security';
import { teacher } from './access';
import { requireThat } from './errors';
import { maxPupils } from '../lib/groups';
import type { Events } from './events';

const closed = 'Срок ссылки истёк или преподаватель завершил урок.';
const full = 'Все места заняты. Для повторного входа откройте ссылку в том же браузере.';
const cookie = (lessonId: string) => 'shtrih.g.' + lessonId;
function device(header: string | undefined, lessonId: string) {
  const value = inviteToken.safeParse(parse(header || '')[cookie(lessonId)]);
  return value.success ? value.data : undefined;
}
const fingerprint = (lessonId: string, value: string) => digest(lessonId + ':' + value);
const quickInput = z.object({
  title: cleanText(140),
  seats: z.number().int().min(1).max(maxPupils),
  hours: z
    .number()
    .int()
    .min(1)
    .max(24 * 365)
    .nullable(),
});
const entry = z.object({ key: inviteToken });
const live = { accessKey: { not: null }, lesson: { status: 'LIVE' as const } };
const valid = () => ({ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] });
const view = {
  lessonId: true,
  accessKey: true,
  expiresAt: true,
  createdAt: true,
  lesson: { select: { title: true, finishedAt: true } },
  seats: { select: { joinedAt: true, user: { select: { name: true } } }, orderBy: { position: 'asc' } },
} as const;
function listItem(link: {
  lessonId: string;
  accessKey: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  lesson: { title: string; finishedAt: Date | null };
  seats: { joinedAt: Date | null; user: { name: string } }[];
}) {
  return {
    id: link.lessonId,
    title: link.lesson.title,
    createdAt: link.createdAt,
    key: link.expiresAt && link.expiresAt.getTime() <= Date.now() ? null : link.accessKey,
    expiresAt: link.expiresAt,
    finishedAt: link.lesson.finishedAt,
    seats: link.seats.length,
    names: link.seats.filter((s) => s.joinedAt).map((s) => s.user.name),
  };
}

export function quickRouter() {
  const r = Router();
  r.get('/quick', async (_req, res) => {
    const me = actor(res);
    teacher(me);
    const links = await db.quickLesson.findMany({
      where: { lesson: { pair: { teacherId: me.id } } },
      select: view,
      orderBy: { createdAt: 'desc' },
    });
    res.json(links.map(listItem));
  });
  r.post('/quick', async (req, res) => {
    const me = actor(res);
    teacher(me);
    throttle('create-quick:' + me.id, 20);
    const { seats, hours, title } = quickInput.parse(req.body);
    const expiresAt = hours === null ? null : new Date(Date.now() + hours * 3600000);
    const lessonId = randomUUID();
    const pairs = Array.from({ length: seats }, (_, position) => ({
      position,
      userId: randomUUID(),
      pairId: randomUUID(),
    }));
    const result = await db.$transaction(async (tx) => {
      // Name and immutable identity slots let the existing board, group call,
      // chat and file checks work unchanged even if the teacher joins first.
      // No email-shaped identifier, password verifier or regular session exists.
      await tx.user.createMany({
        data: pairs.map((p) => ({
          id: p.userId,
          email: 'guest:' + p.userId,
          password: '',
          role: 'STUDENT',
          name: 'Гость ' + (p.position + 1),
          timezone: me.timezone,
          color: p.position % 6,
        })),
      });
      await tx.pair.createMany({
        data: pairs.map((p) => ({ id: p.pairId, teacherId: me.id, studentId: p.userId })),
      });
      await tx.lesson.create({
        data: {
          id: lessonId,
          pairId: pairs[0].pairId,
          title,
          status: 'LIVE',
          startsAt: new Date(),
          duration: 60,
          guests: {
            create: pairs.slice(1).map((p) => ({ pairId: p.pairId, position: p.position - 1 })),
          },
        },
      });
      return tx.quickLesson.create({
        data: {
          lessonId,
          accessKey: token(),
          expiresAt,
          seats: { create: pairs.map(({ userId, position }) => ({ userId, position })) },
        },
        select: view,
      });
    });
    res.json(listItem(result));
  });
  return r;
}

// The public URL uses a fragment. A preview never consumes a place or starts
// media. The per-lesson, HttpOnly cookie is separate from the account session.
export function guestRouter(events: Events) {
  const r = Router();
  r.post('/quick/preview', async (req, res) => {
    throttle('preview-quick:' + req.ip, 90);
    const { key } = entry.parse(req.body);
    const link = await db.quickLesson.findFirst({
      where: { ...live, ...valid(), accessKey: key },
      select: {
        lessonId: true,
        expiresAt: true,
        lesson: {
          select: { title: true, pair: { select: { teacher: { select: { id: true, name: true } } } } },
        },
        seats: { select: { hash: true, user: { select: { name: true } } } },
      },
    });
    requireThat(link, 410, closed);
    const { lessonId, expiresAt, lesson, seats } = link;
    const owner = lesson.pair.teacher;
    const account = await session(req.headers.cookie);
    const mine = account?.user.id === owner.id;
    const secret = device(req.headers.cookie, lessonId) ?? token();
    const seat = seats.find((s) => s.hash === fingerprint(lessonId, secret));
    if (!mine)
      res.setHeader(
        'Set-Cookie',
        serialize(cookie(lessonId), secret, {
          httpOnly: true,
          path: '/',
          sameSite: 'lax',
          secure: process.env.APP_ORIGIN?.startsWith('https://') || false,
          maxAge: expiresAt
            ? Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000))
            : 365 * 86400,
        }),
      );
    res.json({
      title: lesson.title,
      teacher: owner.name,
      expiresAt,
      seats: seats.length,
      full: !mine && !seat && seats.every((s) => s.hash),
      name: seat?.user.name,
      owner: mine ? lessonId : undefined,
    });
  });
  r.post('/quick/join', async (req, res) => {
    throttle('join-quick:' + req.ip, 60);
    const { key, name } = entry
      .extend({ name: cleanText(60).transform((v) => v.replace(/\s+/g, ' ')) })
      .parse(req.body);
    const joined = await db.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<
        { lessonId: string }[]
      >`SELECT "lessonId" FROM "QuickLesson" WHERE "accessKey"=${key} FOR UPDATE`;
      requireThat(row, 410, closed);
      const lessonId = row.lessonId;
      const link = await tx.quickLesson.findFirst({
        where: { lessonId, ...live, ...valid() },
        select: {
          lesson: { select: { pair: { select: { teacherId: true } } } },
          seats: { select: { hash: true, userId: true }, orderBy: { position: 'asc' } },
        },
      });
      requireThat(link, 410, closed);
      const secret = device(req.headers.cookie, lessonId);
      requireThat(secret, 403, 'Для этого урока нужны cookie. Откройте ссылку ещё раз в браузере.');
      const hash = fingerprint(lessonId, secret);
      if (link.seats.some((s) => s.hash === hash)) return { id: lessonId };
      const place = link.seats.find((s) => !s.hash);
      requireThat(place, 409, full);
      await tx.quickSeat.update({
        where: { userId: place.userId },
        data: { hash, joinedAt: new Date() },
      });
      const person = await tx.user.update({
        where: { id: place.userId },
        data: { name },
        select: { id: true, name: true, color: true },
      });
      return { id: lessonId, person };
    });
    if (joined.person) events.arrival(joined.id, joined.person);
    res.json({ id: joined.id });
  });
  return r;
}

export async function guestSession(header: string | undefined, lessonId: string) {
  if (!id.safeParse(lessonId).success) return null;
  const secret = device(header, lessonId);
  if (!secret) return null;
  const hash = fingerprint(lessonId, secret);
  const seat = await db.quickSeat.findFirst({
    where: { lessonId, hash, link: { ...live, ...valid() } },
    select: {
      user: { select: meFields },
      link: {
        select: { expiresAt: true, lesson: { select: { pair: { select: { teacherId: true } } } } },
      },
    },
  });
  if (!seat) return null;
  const end = Date.now() + sessionSeconds * 1000;
  return {
    hash,
    user: { ...seat.user, email: '' },
    teacherId: seat.link.lesson.pair.teacherId,
    expiresAt: new Date(Math.min(end, seat.link.expiresAt?.getTime() ?? end)),
  };
}

// The only HTTP capabilities for a guest are reading this classroom and
// uploading/reading images on its board. Never accept this cookie as a login.
export async function requestGuest(req: Request) {
  if (!req.headers.cookie?.includes('shtrih.g.')) return;
  let lessonId: string | undefined;
  const room = req.path.match(/^\/rooms\/([a-f0-9-]+)$/);
  const file = req.path.match(/^\/files\/([a-f0-9-]+)$/);
  if (req.method === 'GET' && room) lessonId = room[1];
  else if (req.method === 'GET' && file && id.safeParse(file[1]).success)
    lessonId =
      (await db.asset.findUnique({ where: { id: file[1] }, select: { lessonId: true } }))?.lessonId ??
      undefined;
  else if (req.method === 'POST' && req.path === '/files' && typeof req.query.lesson === 'string')
    lessonId = req.query.lesson;
  if (!lessonId || !id.safeParse(lessonId).success || !device(req.headers.cookie, lessonId)) return;
  const active = await guestSession(req.headers.cookie, lessonId);
  if (active) return active;
  if (room) return null;
}
export async function closeQuick(tx: Tx, lessonId: string) {
  await tx.quickLesson.update({ where: { lessonId }, data: { accessKey: null } });
  await tx.quickSeat.updateMany({ where: { lessonId }, data: { hash: null } });
}
export async function expireQuick(events: Events) {
  const expired = await db.quickLesson.findMany({
    where: { expiresAt: { lte: new Date() }, ...live },
    select: { lessonId: true, lesson: { select: { pair: { select: { teacherId: true } } } } },
    take: 50,
  });
  for (const { lessonId, lesson } of expired) {
    const changed = await db.$transaction(async (tx) => {
      const result = await tx.lesson.updateMany({
        where: { id: lessonId, status: 'LIVE' },
        data: { status: 'DONE', finishedAt: new Date() },
      });
      if (!result.count) return false;
      await closeQuick(tx, lessonId);
      return true;
    });
    if (changed) {
      events.status(lessonId, 'DONE');
      events.refresh([lesson.pair.teacherId]);
    }
  }
}
