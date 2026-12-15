import { quickRouter, guestRouter } from './quick';
import { telegramRouter, type BotProfile } from './telegram';
import { groupRouter } from './groups';
import { taskRouter } from './tasks';
import { fileRouter } from './files';
import { lessonRouter } from './lessons';
import { incomeRouter } from './income';
import { exerciseRouter } from './exercises';
import { workspaceRouter } from './workspace';
import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { authRouter } from './auth';
import type { Events } from './events';
import { Problem } from './errors';
import { guardRequest } from './security';
import { db } from './database';
import { Prisma } from '../generated/prisma/client';

const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err instanceof Problem) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res
      .status(400)
      .json({ error: 'Проверьте заполнение полей.', fields: err.issues.map((i) => i.path.join('.')) });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res
        .status(409)
        .json({ error: 'Такая запись уже существует. Проверьте почту или войдите в аккаунт.' });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'Запись не найдена.' });
      return;
    }
    if (err.code === 'P2034') {
      res.status(409).json({ error: 'Данные изменились. Обновите страницу и повторите действие.' });
      return;
    }
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Файл или сообщение слишком большие.' });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Проверьте формат запроса.' });
    return;
  }
  console.error(
    'Ошибка API',
    err instanceof Error ? err.name + ' ' + (err as { code?: string }).code : 'unknown',
  );
  res.status(500).json({ error: 'Не удалось выполнить запрос. Повторите попытку.' });
};

export function createAPI(events: Events, bot: BotProfile = {}) {
  const api = express.Router();
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    guardRequest(req);
    next();
  });
  api.get('/health', async (_req, res) => {
    await db.$queryRaw`SELECT 1`;
    res.json({ ok: true, service: 'shtrih' });
  });
  api.use(express.json({ limit: '160kb' }));
  api.use(guestRouter(events));
  api.use(authRouter(events));
  api.use(quickRouter());
  api.use(telegramRouter(events, bot));
  api.use(workspaceRouter(events));
  api.use(groupRouter(events));
  api.use(lessonRouter(events));
  api.use(incomeRouter(events));
  api.use(exerciseRouter(events));
  api.use(fileRouter(events));
  api.use(taskRouter(events));
  api.use((_req, res) => {
    res.status(404).json({ error: 'Адрес не найден.' });
  });
  api.use(errors);
  return api;
}
