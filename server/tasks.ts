import { Router } from 'express';
import { z } from 'zod';
import { db, type Tx } from './database';
import { accessible, requireThat, invalidTime } from './errors';
import { actor, id, optionalText, cleanText } from './security';
import { people, teaching, withUser } from './access';
import { lockAttachments } from './files';
import { localSchedule } from '../lib/time';
import { canChangeTask, taskNames, type TaskStatus } from '../lib/types';
import type { Events } from './events';

const details = z.object({
  text: optionalText(10000),
  files: z
    .array(id)
    .max(5)
    .default([])
    .refine((list) => new Set(list).size === list.length),
});
const create = details.extend({
  pairId: id,
  title: cleanText(140),
  dueAt: z.string().max(20),
  lessonId: id.optional(),
});
const edit = details.extend({ status: z.enum(['SUBMITTED', 'REVISION', 'ACCEPTED']), lastEntryId: id });
async function record(
  tx: Tx,
  taskId: string,
  authorId: string,
  status: TaskStatus,
  input: z.infer<typeof details>,
) {
  requireThat(
    input.text || input.files.length || status === 'ACCEPTED',
    400,
    'Добавьте сообщение или прикрепите файл.',
  );
  if (status === 'REVISION') requireThat(input.text, 400, 'Напишите, что нужно доработать.');
  await lockAttachments(tx, authorId, input.files);
  return tx.entry.create({
    data: {
      taskId,
      authorId,
      status,
      text: input.text,
      files: { connect: input.files.map((id) => ({ id })) },
    },
  });
}
export function taskRouter(events: Events) {
  const r = Router();
  r.post('/tasks', async (req, res) => {
    const me = actor(res);
    const input = create.parse(req.body);
    const pair = await teaching(db, me, input.pairId);
    const dueAt = localSchedule(input.dueAt, me.timezone)?.[0];
    requireThat(dueAt, 400, invalidTime);
    requireThat(dueAt > new Date(), 400, 'Срок сдачи должен быть в будущем.');
    if (input.lessonId)
      accessible(
        await db.lesson.findFirst({
          where: { id: input.lessonId, pairId: pair.id, status: { not: 'CANCELLED' } },
        }),
      );
    const task = await db.$transaction(async (tx) => {
      const t = await tx.task.create({
        data: { title: input.title, pairId: pair.id, dueAt, lessonId: input.lessonId },
      });
      await record(tx, t.id, me.id, 'ASSIGNED', input);
      await tx.notice.create({
        data: {
          userId: pair.studentId,
          text: 'Новое задание «' + t.title + '»',
          target: '/homework/' + t.id,
        },
      });
      return t;
    });
    events.refresh(people(pair));
    res.json(task);
  });
  r.post('/tasks/:id/entries', async (req, res) => {
    const me = actor(res);
    const taskId = id.parse(req.params.id);
    const input = edit.parse(req.body);
    const result = await db.$transaction(async (tx) => {
      accessible(
        await tx.task.findFirst({ where: { id: taskId, pair: withUser(me.id) }, select: { id: true } }),
      );
      await tx.$queryRaw`SELECT id FROM "Task" WHERE id=${taskId}::uuid FOR UPDATE`;
      const task = await tx.task.findUniqueOrThrow({
        where: { id: taskId },
        include: { pair: true, entries: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });
      requireThat(
        task.entries[0].id === input.lastEntryId,
        409,
        'Работа изменилась. Обновите страницу и проверьте историю.',
      );
      requireThat(
        canChangeTask(me.role, task.status, input.status),
        403,
        'Для этого статуса действие недоступно.',
      );
      const entry = await record(tx, task.id, me.id, input.status, input);
      await tx.task.update({ where: { id: taskId }, data: { status: input.status } });
      await tx.notice.create({
        data: {
          userId: me.role === 'TEACHER' ? task.pair.studentId : task.pair.teacherId,
          text: taskNames[input.status] + ' · ' + task.title,
          target: '/homework/' + task.id,
        },
      });
      return { entry, pair: task.pair };
    });
    events.refresh(people(result.pair));
    res.json(result.entry);
  });
  return r;
}
