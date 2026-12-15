import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { phase } from '../lib/lesson-time';
import { dt } from '../lib/time';
import { lessonFor } from './access';
import { db } from './database';
import { requireThat } from './errors';
import { actor, digest, id, inviteToken, sid, throttle, token } from './security';
import { BotFailure, disconnectTelegram, localTime, type BotSend } from './reminders';
import type { Events } from './events';

export type BotProfile = { username?: string; send?: BotSend };
const ttl = 10 * 60_000;
const stale = 'Ссылка устарела. Создайте новую в разделе «Уведомления».';

export function telegramRouter(events: Events, profile: BotProfile) {
  const r = Router();
  r.get('/telegram', async (req, res) => {
    const userId = actor(res).id;
    const [linked, link] = await Promise.all([
      db.telegramAccount.findUnique({ where: { userId }, select: { userId: true } }),
      db.telegramLink.findFirst({
        where: { userId, sessionHash: sid(req.headers.cookie), expiresAt: { gt: new Date() } },
        select: { firstName: true, confirmation: true, expiresAt: true },
      }),
    ]);
    res.json({
      available: !!profile.username,
      linked: !!linked,
      expiresAt: link?.expiresAt,
      pending: link?.confirmation ? { name: link.firstName, id: link.confirmation } : undefined,
    });
  });
  r.post('/telegram/connect', async (req, res) => {
    const userId = actor(res).id;
    requireThat(profile.username, 503, 'Telegram временно недоступен. Попробуйте позже.');
    throttle('telegram:' + userId, 10);
    const nonce = token();
    const data = {
      sessionHash: sid(req.headers.cookie),
      digest: digest(nonce),
      expiresAt: new Date(Date.now() + ttl),
    };
    await db.$transaction(async (tx) => {
      requireThat(
        !(await tx.telegramAccount.findUnique({ where: { userId } })),
        409,
        'Telegram уже подключён.',
      );
      await tx.telegramLink.upsert({
        where: { userId },
        create: { userId, ...data },
        update: { ...data, chatId: null, firstName: null, confirmation: null },
      });
    });
    res.json({ url: 'https://t.me/' + profile.username + '?start=' + nonce, expiresAt: data.expiresAt });
  });
  r.post('/telegram/confirm', async (req, res) => {
    const userId = actor(res).id;
    const input = z.object({ id }).parse(req.body);
    const where = {
      userId,
      sessionHash: sid(req.headers.cookie),
      confirmation: input.id,
      expiresAt: { gt: new Date() },
    };
    await db.$transaction(async (tx) => {
      const link = await tx.telegramLink.findFirst({ where });
      requireThat(link?.chatId, 409, stale);
      const used = await tx.telegramLink.deleteMany({ where });
      requireThat(used.count === 1, 409, stale);
      const taken = await tx.telegramAccount.findFirst({
        where: { OR: [{ chatId: link.chatId }, { userId }] },
      });
      requireThat(
        !taken,
        409,
        'Этот Telegram уже подключён. Чтобы сменить аккаунт, отправьте боту /stop.',
      );
      await tx.telegramAccount.create({ data: { userId, chatId: link.chatId } });
    });
    events.refresh([userId]);
    res.json({ ok: true });
  });
  r.post('/telegram/test', async (_req, res) => {
    const userId = actor(res).id;
    const account = await db.telegramAccount.findUnique({ where: { userId } });
    requireThat(account, 409, 'Сначала подключите Telegram.');
    requireThat(profile.username && profile.send, 503, 'Бот временно недоступен. Попробуйте позже.');
    throttle('test-telegram:' + userId, 3);
    try {
      await profile.send(
        account.chatId,
        'Проверка из «Штриха». Всё работает! Сюда будут приходить напоминания об уроках.',
        { label: 'Расписание', path: '/schedule' },
      );
    } catch (error) {
      if (error instanceof BotFailure && error.code === 403) {
        await db.$transaction((tx) => disconnectTelegram(tx, userId, account.chatId));
        events.refresh([userId]);
        requireThat(false, 409, 'Бот заблокирован. Разблокируйте его и подключите Telegram заново.');
      }
      requireThat(false, 503, 'Не удалось доставить сообщение. Попробуйте ещё раз.');
    }
    res.json({ ok: true });
  });
  r.post('/telegram/cancel', async (req, res) => {
    const userId = actor(res).id;
    await db.telegramLink.deleteMany({ where: { userId, sessionHash: sid(req.headers.cookie) } });
    res.json({ ok: true });
  });
  r.post('/telegram/disconnect', async (_req, res) => {
    const userId = actor(res).id;
    await db.$transaction((tx) => disconnectTelegram(tx, userId));
    events.refresh([userId]);
    res.json({ ok: true });
  });
  return r;
}

const message = z.object({
  chat: z.object({ id: z.number().int().positive(), type: z.literal('private') }),
  from: z.object({
    id: z.number().int().positive(),
    first_name: z.string().optional(),
    is_bot: z.boolean().optional(),
  }),
  date: z.number().int(),
  text: z.string().trim().max(160),
});
const settings = { label: 'Уведомления в «Штрихе»', path: '/?notices=1' };
const instructions =
  'Чтобы получать напоминания, откройте «Уведомления» в кабинете и нажмите «Подключить Telegram». После запуска бота подтвердите имя в том же браузере.';

export async function handleBotMessage(input: unknown, events: Events, send: BotSend) {
  const parsed = message.safeParse(input);
  if (!parsed.success) return;
  const { chat, from, date, text } = parsed.data;
  const age = Date.now() - date * 1000;
  if (from.id !== chat.id || from.is_bot || age < -60_000) return;
  const [raw, arg] = text.split(/\s+/, 2);
  const cmd = raw.split('@')[0].toLowerCase();
  if (!['/start', '/help', '/stop', '/next', '/settings'].includes(cmd)) return;
  if (age > ttl && cmd !== '/stop') return;
  const chatId = String(chat.id);
  if (cmd === '/stop') {
    const ids = await db.$transaction(async (tx) => {
      const account = await tx.telegramAccount.findUnique({ where: { chatId } });
      const pending = await tx.telegramLink.findMany({ where: { chatId }, select: { userId: true } });
      await tx.telegramLink.deleteMany({ where: { chatId } });
      if (account && account.linkedAt.getTime() < date * 1000 + 1000) {
        await disconnectTelegram(tx, account.userId, chatId);
        pending.push(account);
      }
      return pending.map((p) => p.userId);
    });
    if (ids.length) events.refresh(ids);
    return send(
      chatId,
      'Уведомления в Telegram отключены. Напоминания в кабинете по-прежнему работают.',
      settings,
    );
  }
  const account = await db.telegramAccount.findUnique({
    where: { chatId },
    select: {
      userId: true,
      user: { select: { timezone: true } },
      linkedAt: true,
    },
  });
  if (cmd === '/start' && arg) {
    if (account)
      return send(
        chatId,
        'Telegram уже подключён. Чтобы сменить аккаунт, сначала отправьте /stop.',
        settings,
      );
    const code = inviteToken.safeParse(arg);
    if (!code.success) return send(chatId, stale, settings);
    const key = digest(code.data);
    const firstName =
      from.first_name
        ?.replace(/[\p{Cc}\p{Cf}]/gu, '')
        .trim()
        .slice(0, 64) || 'Пользователь Telegram';
    const result = await db.telegramLink.updateManyAndReturn({
      where: { digest: key, expiresAt: { gt: new Date() }, chatId: null },
      data: { chatId, firstName, confirmation: randomUUID() },
      select: { userId: true },
    });
    if (!result.length) return send(chatId, stale, settings);
    events.refresh([result[0].userId]);
    return send(
      chatId,
      'Остался один шаг. Вернитесь в тот же браузер, где открыли «Штрих», и подтвердите имя в разделе «Уведомления».',
    );
  }
  if (!account || account.linkedAt.getTime() >= date * 1000 + 1000)
    return send(chatId, instructions, settings);
  if (cmd === '/next') {
    const now = Date.now();
    const slots = await db.lesson.findMany({
      where: {
        ...lessonFor(account.userId),
        quick: null,
        status: { in: ['PLANNED', 'LIVE'] },
        startsAt: { gt: new Date(now - 300 * 60_000) },
      },
      orderBy: { startsAt: 'asc' },
      take: 32,
      select: { id: true, title: true, startsAt: true, duration: true },
    });
    const next = slots.find((l) => phase(l, now) !== 'past');
    if (!next)
      return send(chatId, 'Пока нет запланированных занятий.', {
        label: 'Расписание',
        path: '/schedule',
      });
    const zone = account.user.timezone;
    const date =
      localTime(next.startsAt, zone) + ' · ' + dt(next.startsAt.toISOString(), zone).toFormat("'UTC'ZZ");
    const soon = next.startsAt.getTime() - now <= 15 * 60_000;
    return send(chatId, '«' + next.title + '»\n' + date + ' · ' + next.duration + ' мин', {
      label: soon ? 'Открыть урок' : 'Подробнее',
      path: (soon ? '/room/' : '/schedule/') + next.id,
    });
  }
  return send(
    chatId,
    'Telegram подключён. Напомню об уроках за 15 минут и в момент начала, сообщу об изменениях в расписании.\n\n/next — ближайший урок\n/settings — настройки\n/stop — отключить сообщения',
    settings,
  );
}
