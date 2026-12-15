import type { Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { z } from 'zod';
import { command, cursor, point } from '../lib/board';
import type { ClientEvents, ServerEvents, Ack, Snapshot, DeviceMode } from '../lib/wire';
import type { Me } from '../lib/types';
import { db } from './database';
import { links, enrolled } from './groups';
import { lockLesson, lessonFor } from './access';
import { id, isTrusted, session, cleanText, throttle } from './security';
import { accessible, Problem, requireThat } from './errors';
import { guestSession } from './quick';
import { Calls } from './calls';
import { revokeTurnRoom, revokeTurnSocket } from './local-turn';
import { retryBoardWrite, saveBoard } from './board';
import type { Events } from './events';

const entrySchema = z.union([id, z.object({ id, mode: z.enum(['auto', 'board']), tab: id })]);
const areaSchema = point.extend({
  width: z.number().finite().positive().max(20_000_000),
  height: z.number().finite().positive().max(20_000_000),
});
const signalSchema = z.object({
  call: id,
  description: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(60000) }).optional(),
  candidate: z
    .object({
      candidate: z.string().max(3000),
      sdpMLineIndex: z.number().int().nullish(),
      sdpMid: z.string().max(256).nullish(),
      usernameFragment: z.string().max(256).nullish(),
    })
    .optional(),
  media: z.object({ mic: z.boolean(), camera: z.boolean(), screen: z.boolean() }).optional(),
});
export type Context = {
  me: Me;
  hash: string;
  expires: number;
  guest?: string;
  room?: string;
  device?: DeviceMode;
  tab?: string;
  closed?: boolean;
};
const userRoom = (id: string) => 'user:' + id;
const room = (id: string) => 'room:' + id;
const personal = (roomId: string, userId: string) => 'devices:' + roomId + ':' + userId;
const serialMessage = (m: { id: string; text: string; authorId: string; createdAt: Date }) => ({
  id: m.id,
  text: m.text,
  authorId: m.authorId,
  createdAt: m.createdAt.toISOString(),
});
function fail(error: unknown, ack: Ack) {
  if (typeof ack === 'function')
    ack({
      ok: false,
      error: error instanceof Problem ? error.message : 'Команда не выполнена. Повторите попытку.',
    });
  if (!(error instanceof Problem || error instanceof z.ZodError))
    console.error('Realtime:', error instanceof Error ? error.name : 'unknown');
}

export function startRealtime(server: HttpServer) {
  const io = new Server<ClientEvents, ServerEvents, Record<string, never>, Context>(server, {
    serveClient: false,
    transports: ['websocket'],
    maxHttpBufferSize: 192 * 1024,
    allowRequest: (req, done) => done(null, isTrusted(req.headers.origin, req.headers.host)),
  });
  const calls = new Calls();
  const events: Events = {
    callRooms(userId) {
      const connected = new Set<string>();
      for (const { data } of io.of('/').sockets.values()) {
        if (
          data.room &&
          !data.closed &&
          data.device === 'call' &&
          (userId ? data.me.id === userId : data.me.role === 'TEACHER')
        )
          connected.add(data.room);
      }
      return connected;
    },
    arrival(lessonId, person) {
      io.to(room(lessonId)).emit('arrival', person);
    },
    refresh(users) {
      io.to(users.map(userRoom)).emit('refresh');
    },
    revoke(hash) {
      io.to('sid:' + hash).emit('revoked');
      io.in('sid:' + hash).disconnectSockets(true);
    },
    status(lessonId, status) {
      if (status === 'DONE' || status === 'CANCELLED') {
        calls.finish(lessonId);
        revokeTurnRoom(lessonId);
      }
      for (const s of io.of('/').sockets.values()) {
        if (s.data.room !== lessonId) continue;
        if (status === 'DONE' || status === 'CANCELLED') {
          s.data.closed = true;
        }
        s.emit('status', status);
      }
    },
  };
  io.use(async (socket, next) => {
    try {
      const guest = socket.handshake.auth?.guest;
      if (guest !== undefined) {
        const seat =
          typeof guest === 'string' && (await guestSession(socket.request.headers.cookie, guest));
        if (!seat) return next(new Error('Гостевой доступ завершён.'));
        socket.data = { me: seat.user, hash: seat.hash, guest, expires: seat.expiresAt.getTime() };
        return next();
      }
      const current = await session(socket.request.headers.cookie);
      if (!current) return next(new Error('Войдите в аккаунт'));
      socket.data = { me: current.user, hash: current.hash, expires: current.expiresAt.getTime() };
      next();
    } catch {
      next(new Error('Сессия недоступна'));
    }
  });
  io.on('connection', (socket) => {
    const ctx = socket.data;
    const userId = ctx.me.id;
    socket.join([userRoom(userId), 'sid:' + ctx.hash]);
    // A user can edit on several screens, with just one camera endpoint.
    // Count opposite roles, so two silent boards never look like an active call.
    const otherDevices = (lessonId: string) =>
      [...io.of('/').sockets.values()].filter(
        (other) =>
          other !== socket &&
          other.connected &&
          !other.data.closed &&
          other.data.room === lessonId &&
          other.data.me.id === userId,
      );
    // This short-lived cursor ID is independent of session and socket identifiers.
    const pen = randomUUID();
    const timer = setTimeout(
      () => {
        socket.emit('revoked');
        socket.disconnect(true);
      },
      Math.max(1, ctx.expires - Date.now()),
    );
    const writable = () => (ctx.room && !ctx.closed && ctx.expires > Date.now() ? ctx.room : undefined);
    socket.on('disconnecting', () => {
      clearTimeout(timer);
      revokeTurnSocket(socket.id);
      if (!ctx.room || ctx.closed || !ctx.device) return;
      calls.remove(socket.id);
      socket.to(room(ctx.room)).except(userRoom(userId)).emit('cursor', null, ctx.device, pen, userId);
      const others = socket.to(personal(ctx.room, userId));
      others.emit('cursor', null, 'own', pen);
      const roles = new Set(otherDevices(ctx.room).map((s) => s.data.device));
      others.emit('paired', roles.has('call') && roles.has('board'));
    });
    let joining = false;
    socket.on('enter', async (value, ack) => {
      if (typeof ack !== 'function') return;
      try {
        requireThat(!joining && !ctx.room, 409, 'Комната уже выбрана.');
        joining = true;
        const entry = entrySchema.parse(value);
        const lessonId = typeof entry === 'string' ? entry : entry.id;
        if (ctx.guest)
          requireThat(ctx.guest === lessonId && ctx.expires > Date.now(), 403, 'Нет доступа.');
        const l = accessible(
          await db.lesson.findFirst({
            where: { id: lessonId, ...lessonFor(userId), status: { not: 'CANCELLED' } },
          }),
        );
        if (!socket.connected) return;
        ctx.closed = l.status === 'DONE';
        // Assign the role before the browser opens any capture devices.
        const mine = personal(lessonId, userId);
        if (!ctx.closed) {
          const siblings = otherDevices(lessonId);
          const primary = siblings.find((s) => s.data.device === 'call');
          ctx.tab = typeof entry === 'string' ? undefined : entry.tab;
          const occupied = primary && (!ctx.tab || primary.data.tab !== ctx.tab);
          requireThat(
            typeof entry !== 'string' || !occupied,
            409,
            'Звонок уже открыт. Обновите страницу для подключения доски.',
          );
          ctx.device =
            (typeof entry !== 'string' && entry.mode === 'board') || occupied ? 'board' : 'call';
          // Only a reconnect of this very tab can replace an endpoint.
          const previous = ctx.tab && siblings.find((other) => other.data.tab === ctx.tab);
          if (previous) {
            previous.emit('replaced');
            previous.disconnect(true);
          }
        }
        ctx.room = lessonId;
        await socket.join([room(lessonId), mine]);
        const latest = accessible(
          await db.lesson.findFirst({
            where: { id: lessonId, status: { not: 'CANCELLED' } },
            select: {
              status: true,
              ...links,
              quick: {
                select: {
                  seats: { select: { user: { select: { id: true, name: true, color: true } } } },
                },
              },
              board: { select: { state: true } },
              messages: { orderBy: { createdAt: 'asc' } },
            },
          }),
        );
        ctx.closed = latest.status === 'DONE' || ctx.closed;
        if (ctx.guest)
          requireThat(
            latest.quick && !ctx.closed && ctx.expires > Date.now(),
            403,
            'Гостевой доступ завершён.',
          );
        const paired =
          !ctx.closed && otherDevices(lessonId).some((other) => other.data.device !== ctx.device);
        const result: Snapshot = {
          ok: true,
          device: ctx.device,
          paired,
          board: latest.board?.state,
          boardBatch: true,
          ...(latest.quick ? { visitors: latest.quick.seats.map((s) => s.user) } : {}),
          status: latest.status,
          messages: latest.messages.map(serialMessage),
        };
        if (!socket.connected) return;
        if (paired) socket.to(mine).emit('paired', true);
        if (ctx.device === 'call' && !ctx.closed) {
          calls.add(socket, lessonId, !!latest.guests.length);
          const refreshPresence = () =>
            events.refresh(
              ctx.me.role === 'TEACHER'
                ? [latest.pair.teacherId, ...enrolled(latest).map((p) => p.studentId)]
                : [userId],
            );
          socket.once('disconnect', refreshPresence);
          refreshPresence();
        }
        ack(result);
      } catch (e) {
        fail(e, ack);
        socket.disconnect(true);
      }
    });
    socket.on('ready', (retry) => {
      if (!writable() || ctx.device !== 'call') return;
      try {
        throttle('ready:' + socket.id, 30);
        calls.ready(socket.id, retry);
      } catch {
        return;
      }
    });
    socket.on('talk', (command, ack) => {
      if (typeof ack !== 'function') return;
      try {
        requireThat(writable() && ctx.device === 'call', 403, 'Нет активного звонка.');
        throttle('talk:' + socket.id, 120);
        calls.talk(socket.id, command);
        ack({ ok: true });
      } catch (e) {
        fail(e, ack);
      }
    });
    socket.on('signal', (value) => {
      if (!writable() || ctx.device !== 'call') return;
      try {
        throttle('signal:' + socket.id, 1200);
        calls.signal(socket.id, signalSchema.parse(value));
      } catch {
        return;
      }
    });
    // A one-shot teacher request. No viewport is persisted or sent to other lessons.
    socket.on('gather', (value, ack) => {
      if (typeof ack !== 'function') return;
      try {
        const lessonId = writable();
        requireThat(lessonId && ctx.device && ctx.me.role === 'TEACHER', 403, 'Нет доступа.');
        const area = areaSchema.parse(value);
        requireThat(area.width >= 1 && area.height >= 1, 400, 'Не удалось определить область доски.');
        throttle('gather:' + userId, 3, 3000);
        const students = [...io.of('/').sockets.values()].filter(
          ({ connected, data }) =>
            connected &&
            data.room === lessonId &&
            data.device &&
            !data.closed &&
            data.expires > Date.now() &&
            data.me.role === 'STUDENT',
        );
        requireThat(students.length > 0, 409, 'На занятии пока нет учеников.');
        for (const student of students) student.emit('gather', area);
        ack({ ok: true });
      } catch (e) {
        fail(e, ack);
      }
    });
    // Continuous following is private to the owner's laptop, even in a group.
    socket.on('tabletArea', (value) => {
      const lessonId = writable();
      if (!lessonId || ctx.device !== 'board') return;
      try {
        throttle('area:' + socket.id, 20, 1000);
        const area = areaSchema.parse(value);
        otherDevices(lessonId)
          .find((s) => s.data.device === 'call')
          ?.emit('tabletArea', area);
      } catch {
        return;
      }
    });
    socket.on('cursor', (value) => {
      const lessonId = writable();
      if (!lessonId) return;
      try {
        if (value?.inkId) throttle('finished-ink:' + socket.id, 80, 1000);
        else throttle('cursor:' + socket.id, 70, 1000);
        const safe = cursor.nullable().parse(value);
        if (!ctx.device || (safe?.inkId && safe.preview !== null && safe.preview?.type !== 'pen'))
          return;
        if (safe?.preview?.type === 'image') safe.preview = null;
        const peer = socket.to(room(lessonId)).except(userRoom(userId));
        const otherDevice = socket.to(personal(lessonId, userId));
        if (safe === null || safe.inkId) {
          peer.emit('cursor', safe, ctx.device, pen, userId);
          otherDevice.emit('cursor', safe, 'own', pen);
        } else {
          peer.volatile.emit('cursor', safe, ctx.device, pen, userId);
          otherDevice.volatile.emit('cursor', safe.preview ? safe : null, 'own', pen);
        }
      } catch {
        return;
      }
    });
    socket.on('board', async (value, ack) => {
      if (typeof ack !== 'function') return;
      try {
        const lessonId = accessible(writable());
        const ops = Array.isArray(value) ? value : [value];
        throttle('board:' + userId, 1200, 60_000, Math.max(1, ops.length));
        requireThat(
          ops.length >= 1 && ops.length <= 32,
          400,
          'За раз можно отправить от 1 до 32 изменений.',
        );
        const { update, state, replayed } = await saveBoard(
          lessonId,
          userId,
          ops.map((op) => command.parse(op)),
        );
        if (update) socket.to(room(lessonId)).emit('update', update);
        // Even a partial replay may be missing earlier updates on the sender.
        const authorUpdate = replayed ? state : update;
        if (authorUpdate) socket.emit('update', authorUpdate);
        ack({ ok: true });
      } catch (e) {
        if (retryBoardWrite(e)) {
          ack({
            ok: false,
            retryable: true,
            error: 'Не удалось сохранить изменение. Повторите попытку.',
          });
          return;
        }
        fail(e, ack);
      }
    });
    socket.on('chat', async (value, ack) => {
      if (typeof ack !== 'function') return;
      try {
        const lessonId = accessible(writable());
        throttle('chat:' + userId, 90);
        const input = z.object({ id, text: cleanText(2500) }).parse(value);
        const message = await db.$transaction(async (tx) => {
          const lesson = await lockLesson(tx, lessonId, userId);
          requireThat(
            lesson.status === 'LIVE' || lesson.status === 'PLANNED',
            409,
            'Урок уже завершён.',
          );
          const prior = await tx.message.findUnique({ where: { id: input.id } });
          if (prior) {
            requireThat(
              prior.authorId === userId && prior.lessonId === lessonId,
              409,
              'Повторите отправку.',
            );
            return prior;
          }
          return tx.message.create({ data: { ...input, authorId: userId, lessonId } });
        });
        io.to(room(lessonId)).emit('message', serialMessage(message));
        ack({ ok: true });
      } catch (e) {
        fail(e, ack);
      }
    });
  });
  return { events, io };
}
