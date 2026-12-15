import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { parse, serialize } from 'cookie';
import { z } from 'zod';
import type { Request, Response } from 'express';
import { db, demoEnabled } from './database';
import { requireThat } from './errors';
import { demo, type Me } from '../lib/types';

// Only the fixed fixtures are reserved. Other addresses, including test domains, are ordinary users.
const fixtureEmails = new Set([
  demo.teacher,
  demo.student,
  'sofia@shtrih.test',
  'artem@shtrih.test',
  'vera@shtrih.test',
  'nikita@shtrih.test',
]);
export const isDemoAccount = (email: string) => fixtureEmails.has(email);

export const publicPerson = { id: true, name: true, timezone: true, bio: true, color: true } as const;
export const meFields = { ...publicPerson, role: true, email: true } as const;
export const token = () => randomBytes(32).toString('base64url');
export const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export const id = z.uuid();
export const emailField = z.string().trim().toLowerCase().max(254).email();
export const cleanText = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((s) => !s.includes('\0'));
export const optionalText = (n: number) =>
  z
    .string()
    .trim()
    .max(n)
    .refine((s) => !s.includes('\0'));
export const inviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const sessionSeconds = 60 * 60 * 24 * 14;
export const cookieName = 'shtrih.sid';

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}
export async function makePassword(plain: string) {
  const salt = randomBytes(16).toString('hex');
  return ['s1', salt, (await derive(plain, salt)).toString('hex')].join('$');
}
export async function checkPassword(plain: string, encoded?: string) {
  const [version, salt, key] = encoded?.split('$') || ['', '0'.repeat(32), '0'.repeat(128)];
  const actual = await derive(plain, salt);
  return version === 's1' && key?.length === 128 && timingSafeEqual(Buffer.from(key, 'hex'), actual);
}
export function sid(header?: string) {
  const value = parse(header || '')[cookieName];
  return value ? digest(value) : '';
}
export async function session(header?: string) {
  const hash = sid(header);
  if (!hash) return null;
  const found = await db.session.findFirst({
    where: { hash, expiresAt: { gt: new Date() } },
    select: { user: { select: meFields }, expiresAt: true, hash: true },
  });
  return found && (demoEnabled || !isDemoAccount(found.user.email)) ? found : null;
}
export function sendCookie(res: Response, value: string) {
  res.setHeader(
    'Set-Cookie',
    serialize(cookieName, value, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.APP_ORIGIN?.startsWith('https://') || false,
      maxAge: value ? sessionSeconds : 0,
    }),
  );
}
export const actor = (res: Response) => res.locals.me as Me;
export function isTrusted(origin?: string, host?: string) {
  const port = process.env.PORT || '3000';
  if (!host || !origin) return false;
  const origins = process.env.APP_ORIGIN
    ? [new URL(process.env.APP_ORIGIN).origin]
    : ['http://127.0.0.1:' + port, 'http://localhost:' + port];
  return origins.some((o) => o === origin && new URL(o).host === host);
}
const counts = new Map<string, { n: number; until: number }>();
export function throttle(key: string, max: number, windowMs = 60000, cost = 1) {
  const now = Date.now();
  let slot = counts.get(key);
  if (!slot || slot.until <= now) {
    slot = { n: 0, until: now + windowMs };
    counts.set(key, slot);
  }
  slot.n += cost;
  requireThat(slot.n <= max, 429, 'Слишком много попыток. Попробуйте позже.');
}
setInterval(() => {
  for (const [key, slot] of counts) if (slot.until < Date.now()) counts.delete(key);
}, 60000).unref();
export function guardRequest(req: Request) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    requireThat(isTrusted(req.headers.origin, req.headers.host), 403, 'Недопустимый источник запроса');
    requireThat(
      req.is('application/json') || req.is('application/octet-stream'),
      415,
      'Неподдерживаемый тип данных',
    );
  }
}
