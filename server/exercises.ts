import { Router } from 'express';
import { z } from 'zod';
import { filesSelect, teacher } from './access';
import { db, type Tx } from './database';
import { accessible, requireThat } from './errors';
import type { Events } from './events';
import { lockAttachments } from './files';
import { actor, cleanText, id } from './security';

const fields = z.object({
  topic: cleanText(80),
  title: cleanText(120),
  text: z
    .string()
    .max(1400)
    .refine((value) => !value.includes('\0')),
  assetId: id.toLowerCase().nullable(),
  pdfPage: z.number().int().min(1).max(10_000_000).nullable().optional(),
});
const version = z.object({ version: z.number().int().positive().max(2147483646) });
const hasContent = ({ text, assetId, pdfPage }: z.infer<typeof fields>) =>
  !!assetId || (!!text.trim() && pdfPage == null);
const create = fields.refine(hasContent);
const edit = fields.extend(version.shape).refine(hasContent);
const view = {
  id: true,
  topic: true,
  title: true,
  text: true,
  asset: { select: filesSelect },
  pdfPage: true,
  version: true,
  updatedAt: true,
} as const;

async function lockExercise(tx: Tx, exerciseId: string, ownerId: string, version: number) {
  const rows = await tx.$queryRaw<
    { version: number; assetId: string | null }[]
  >`SELECT "version", "assetId" FROM "Exercise"
    WHERE id=${exerciseId}::uuid AND "ownerId"=${ownerId}::uuid FOR UPDATE`;
  const previous = accessible(rows[0]);
  requireThat(
    previous.version === version,
    409,
    'Задание изменилось в другой вкладке. Откройте его заново.',
  );
  return previous;
}

async function reserveImage(tx: Tx, ownerId: string, assetId: string) {
  await lockAttachments(tx, ownerId, [assetId]);
  const reserved = await tx.asset.updateMany({
    where: {
      id: assetId,
      ownerId,
      mime: { in: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
    },
    data: { exerciseOriginal: true },
  });
  requireThat(reserved.count === 1, 415, 'Для задания подойдёт изображение PNG, JPEG, WebP или GIF.');
}

export function exerciseRouter(events: Events) {
  const r = Router();
  r.get('/exercises', async (_req, res) => {
    const me = actor(res);
    teacher(me);
    const exercises = await db.exercise.findMany({
      where: { ownerId: me.id },
      select: view,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    res.json({ exercises });
  });
  r.post('/exercises', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const values = create.parse(req.body);
    const exercise = await db.$transaction(async (tx) => {
      if (values.assetId) await reserveImage(tx, me.id, values.assetId);
      return tx.exercise.create({ data: { ownerId: me.id, ...values }, select: view });
    });
    events.refresh([me.id]);
    res.json(exercise);
  });
  r.patch('/exercises/:id', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const exerciseId = id.parse(req.params.id);
    const { version, ...values } = edit.parse(req.body);
    const exercise = await db.$transaction(async (tx) => {
      const previous = await lockExercise(tx, exerciseId, me.id, version);
      if (values.assetId !== previous.assetId) {
        if (values.assetId) await reserveImage(tx, me.id, values.assetId);
        // An older client can omit pdfPage. Never carry it over to a different file.
        values.pdfPage ??= null;
      }
      return tx.exercise.update({
        where: { id: exerciseId, ownerId: me.id },
        data: { ...values, version: { increment: 1 } },
        select: view,
      });
    });
    events.refresh([me.id]);
    res.json(exercise);
  });
  r.delete('/exercises/:id', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const exerciseId = id.parse(req.params.id);
    const input = version.parse(req.body);
    await db.$transaction(async (tx) => {
      await lockExercise(tx, exerciseId, me.id, input.version);
      await tx.exercise.delete({ where: { id: exerciseId, ownerId: me.id } });
    });
    events.refresh([me.id]);
    res.json({ ok: true });
  });
  return r;
}
