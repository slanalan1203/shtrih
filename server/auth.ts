import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, demoEnabled, type Tx } from './database';
import { Problem, requireThat } from './errors';
import { requestGuest } from './quick';
import { validZone } from '../lib/time';
import type { Me } from '../lib/types';
import {
  actor,
  checkPassword,
  cleanText,
  digest,
  emailField,
  inviteToken,
  isDemoAccount,
  makePassword,
  meFields,
  optionalText,
  sendCookie,
  session,
  sessionSeconds,
  sid,
  throttle,
  token,
} from './security';
import type { Events } from './events';

const profile = z.object({ name: cleanText(70), timezone: z.string().refine(validZone) });
const authFields = z.object({
  email: emailField,
  password: z.string().min(8).max(128),
  invite: inviteToken.optional(),
});
const registration = authFields.extend({
  ...profile.shape,
  role: z.enum(['TEACHER', 'STUDENT']),
  teacherCode: z.string().trim().max(128).optional(),
});
function checkRegistration(input: z.infer<typeof registration>) {
  const expected = process.env.TEACHER_CODE_HASH;
  if (!expected) return;
  if (input.role === 'STUDENT') {
    // The invite itself is checked and claimed atomically with account creation.
    requireThat(input.invite, 403, 'Для регистрации откройте ссылку от преподавателя.');
    return;
  }
  requireThat(
    !input.invite &&
      /^[0-9a-f]{64}$/.test(expected) &&
      !!input.teacherCode &&
      timingSafeEqual(Buffer.from(digest(input.teacherCode), 'hex'), Buffer.from(expected, 'hex')),
    403,
    'Проверьте код преподавателя.',
  );
}
export async function consume(tx: Tx, value: string, student: Me) {
  requireThat(student.role === 'STUDENT', 403, 'По ссылке приглашения можно войти только как ученик.');
  const hash = digest(value);
  const invite = await tx.invite.findUnique({
    where: { hash },
    include: { teacher: { select: { name: true, email: true } } },
  });
  requireThat(
    invite &&
      (demoEnabled || !isDemoAccount(invite.teacher.email)) &&
      !invite.usedAt &&
      invite.expiresAt > new Date(),
    410,
    'Приглашение уже использовано или истекло.',
  );
  requireThat(
    !invite.email || invite.email === student.email,
    403,
    'Приглашение предназначено для другой почты.',
  );
  const claimed = await tx.invite.updateMany({
    where: { hash, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  requireThat(claimed.count === 1, 410, 'Ссылка уже использована.');
  const key = { studentId: student.id, teacherId: invite.teacherId };
  const pair = await tx.pair.upsert({ where: { teacherId_studentId: key }, update: {}, create: key });
  await tx.notice.createMany({
    data: [
      {
        userId: invite.teacherId,
        text: student.name + ' принял(а) приглашение',
        target: '/students/' + pair.id,
      },
      { userId: student.id, text: 'Ваш преподаватель — ' + invite.teacher.name, target: '/schedule' },
    ],
  });
  return invite.teacherId;
}
export function authRouter(events: Events) {
  const r = Router();
  r.get('/session', async (req, res) => {
    const current = await session(req.headers.cookie);
    res.json({
      me: current?.user ?? null,
      demo: demoEnabled,
      restricted: !!process.env.TEACHER_CODE_HASH,
    });
  });
  r.get('/invites/:token', async (req, res) => {
    const hash = digest(inviteToken.parse(req.params.token));
    const invite = await db.invite.findFirst({
      where: { hash, usedAt: null, expiresAt: { gt: new Date() } },
      select: { teacher: { select: { name: true, email: true } }, email: true },
    });
    requireThat(
      invite && (demoEnabled || !isDemoAccount(invite.teacher.email)),
      410,
      'Ссылка уже использована или срок приглашения истёк. Попросите новую ссылку.',
    );
    res.json({ name: invite.teacher.name, restricted: Boolean(invite.email) });
  });
  r.post(['/login', '/register'], async (req, res) => {
    const signup = req.path === '/register';
    const limit = Number(process.env.AUTH_IP_LIMIT);
    throttle('auth:' + req.ip, Number.isInteger(limit) && limit > 0 && limit <= 300 ? limit : 30);
    const input = authFields.parse(req.body);
    throttle('email:' + digest(input.email), 10);
    requireThat(
      !signup || !isDemoAccount(input.email),
      409,
      'Этот адрес занят. Используйте другую почту.',
    );
    const registrationData = signup ? registration.parse(req.body) : null;
    if (registrationData) checkRegistration(registrationData);
    const existing = !signup
      ? await db.user.findUnique({
          where: { email: input.email },
          select: { ...meFields, password: true },
        })
      : null;
    if (
      !signup &&
      (!(await checkPassword(input.password, existing?.password)) ||
        (!demoEnabled && isDemoAccount(input.email)))
    )
      throw new Problem(401, 'Почта или пароль не подходят.');
    const password = signup ? await makePassword(input.password) : '';
    const value = token();
    const previous = sid(req.headers.cookie);
    const result = await db.$transaction(async (tx) => {
      const user = registrationData
        ? await tx.user.create({
            data: {
              name: registrationData.name,
              email: input.email,
              timezone: registrationData.timezone,
              role: registrationData.role,
              password,
              color: parseInt(digest(input.email).slice(0, 2), 16) % 6,
            },
            select: meFields,
          })
        : await tx.user.findUniqueOrThrow({ where: { id: existing!.id }, select: meFields });
      const teacherId = input.invite ? await consume(tx, input.invite, user) : null;
      if (previous) await tx.session.deleteMany({ where: { hash: previous } });
      await tx.session.create({
        data: {
          hash: digest(value),
          userId: user.id,
          expiresAt: new Date(Date.now() + sessionSeconds * 1000),
        },
      });
      return { user, teacherId };
    });
    if (previous) events.revoke(previous);
    if (result.teacherId) events.refresh([result.teacherId, result.user.id]);
    sendCookie(res, value);
    res.json(result.user);
  });
  r.post('/logout', async (req, res) => {
    const hash = sid(req.headers.cookie);
    if (hash) {
      await db.session.deleteMany({ where: { hash } });
      events.revoke(hash);
    }
    sendCookie(res, '');
    res.json({ ok: true });
  });
  r.use(async (req, res, next) => {
    const guest = await requestGuest(req);
    const account = await session(req.headers.cookie);
    if (guest && guest.teacherId !== account?.user.id) {
      res.locals.me = guest.user;
      res.locals.guest = true;
      throttle('guest:' + guest.user.id, 300);
      return next();
    }
    if (guest === null && !account) requireThat(false, 410, 'Гостевой доступ завершён.');
    const found = account;
    requireThat(found, 401, 'Войдите в аккаунт');
    res.locals.me = found.user;
    throttle('api:' + found.user.id, 300);
    next();
  });
  r.patch('/profile', async (req, res) => {
    const me = actor(res);
    const data = profile
      .extend({ bio: optionalText(240), color: z.number().int().min(0).max(5) })
      .parse(req.body);
    const updated = await db.user.update({ where: { id: me.id }, data, select: meFields });
    const pairs = await db.pair.findMany({
      where: { OR: [{ teacherId: me.id }, { studentId: me.id }] },
      select: { teacherId: true, studentId: true },
    });
    events.refresh([me.id, ...pairs.map((p) => (p.teacherId === me.id ? p.studentId : p.teacherId))]);
    res.json(updated);
  });
  r.post('/invites', async (req, res) => {
    const me = actor(res);
    requireThat(me.role === 'TEACHER', 403, 'Приглашать может только преподаватель.');
    throttle('invite:' + me.id, 20);
    const { email } = z.object({ email: emailField.optional() }).parse(req.body);
    const value = token();
    const expiresAt = new Date(Date.now() + 7 * 86400000);
    await db.invite.create({ data: { hash: digest(value), teacherId: me.id, email, expiresAt } });
    res.json({ token: value, expiresAt });
  });
  r.post('/invites/accept', async (req, res) => {
    const me = actor(res);
    const value = inviteToken.parse(req.body.token);
    const teacherId = await db.$transaction((tx) => consume(tx, value, me));
    events.refresh([me.id, teacherId]);
    res.json({ ok: true });
  });
  return r;
}
