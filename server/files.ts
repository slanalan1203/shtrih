import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Router, raw } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { dataDir, db, type Tx } from './database';
import { accessible, Problem, requireThat } from './errors';
import { actor, cleanText, id, throttle } from './security';
import { filesSelect, people, teaching, teacher, withUser, lessonFor } from './access';
import type { Events } from './events';

const binaryDir = join(dataDir, 'files');
const bucket = process.env.S3_BUCKET;
const s3 = bucket
  ? new S3Client({
      region: process.env.S3_REGION || 'us-east-1',
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
  : null;
export async function persist(fileId: string, mime: string, bytes: Buffer) {
  if (bucket && s3) {
    await s3.send(
      new PutObjectCommand({ Bucket: bucket, Key: 'files/' + fileId, ContentType: mime, Body: bytes }),
    );
    return 's3';
  }
  await mkdir(binaryDir, { recursive: true, mode: 0o700 });
  await writeFile(join(binaryDir, fileId), bytes, { mode: 0o600, flag: 'wx' });
  return 'disk';
}
async function load(file: { id: string; backend: string }) {
  if (file.backend === 's3') {
    requireThat(s3 && bucket, 503, 'Хранилище S3 не подключено.');
    const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: 'files/' + file.id }));
    return Buffer.from(await accessible(Body).transformToByteArray());
  }
  return readFile(join(binaryDir, file.id));
}
const formats: Record<string, string> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.gif': 'gif',
  '.png': 'png',
  '.webp': 'webp',
};
const office: Record<string, [string, string]> = {
  '.docx': ['word/document.xml', 'wordprocessingml.document'],
  '.xlsx': ['xl/workbook.xml', 'spreadsheetml.sheet'],
  '.pptx': ['ppt/presentation.xml', 'presentationml.presentation'],
};
export async function detectMime(name: string, buf: Buffer) {
  requireThat(buf?.length > 0 && buf.length <= 10485760, 413, 'Файл должен быть от 1 байта до 10 МБ.');
  const ext = extname(name).toLowerCase();
  if (formats[ext]) {
    try {
      const meta = await sharp(buf, { limitInputPixels: 32000000, failOn: 'error' }).metadata();
      if (
        meta.format === formats[ext] &&
        meta.width &&
        meta.height &&
        meta.width * meta.height <= 32000000 &&
        meta.width * meta.height * (meta.pages || 1) <= 64000000 &&
        meta.width <= 15000 &&
        meta.height <= 15000 &&
        (meta.pages || 1) <= 150
      )
        return 'image/' + meta.format;
    } catch {
      throw new Problem(415, 'Не удалось прочитать изображение. Проверьте формат и размер.');
    }
  }
  if (
    ext === '.pdf' &&
    buf.subarray(0, 5).toString() === '%PDF-' &&
    buf.subarray(-4096).includes('%%EOF')
  )
    return 'application/pdf';
  if (
    office[ext] &&
    buf.length >= 4 &&
    buf.readUInt16LE(0) === 0x4b50 &&
    buf.includes('[Content_Types].xml') &&
    buf.includes(office[ext][0]) &&
    !buf.includes('vbaProject.bin')
  )
    return 'application/vnd.openxmlformats-officedocument.' + office[ext][1];
  if (['.txt', '.md', '.csv'].includes(ext) && !buf.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buf);
      return ext === '.csv' ? 'text/csv' : 'text/plain';
    } catch {
      throw new Problem(415, 'Сохраните текстовый файл в UTF-8.');
    }
  }
  throw new Problem(
    415,
    'Поддерживаются PDF, PNG, JPG, GIF, WebP, DOCX, XLSX, PPTX и текстовые файлы UTF-8.',
  );
}
export async function lockAttachments(tx: Tx, ownerId: string, ids: string[]) {
  for (const fileId of [...ids].sort()) {
    const valid = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "Asset" WHERE id=${fileId}::uuid AND "ownerId"=${ownerId}::uuid
      AND "entryId" IS NULL AND "lessonId" IS NULL AND NOT "exerciseOriginal" FOR UPDATE`;
    requireThat(
      valid.length === 1 &&
        !(await tx.material.findUnique({ where: { assetId: fileId } })) &&
        !(await tx.asset.findFirst({
          where: { id: fileId, sharedEntries: { some: {} } },
          select: { id: true },
        })),
      403,
      'Файл уже использован или недоступен.',
    );
  }
}
export function fileRouter(events: Events) {
  const r = Router();
  r.post(
    '/files',
    raw({ type: 'application/octet-stream', limit: 10485760, inflate: false }),
    async (req, res) => {
      const me = actor(res);
      throttle('uploads:' + me.id, 25);
      const { name, lesson } = z
        .object({
          name: cleanText(175).refine(
            (n) => !/[\\/]/.test(n) && ![...n].some((c) => c.charCodeAt(0) < 32),
          ),
          lesson: id.optional(),
        })
        .parse(req.query);
      requireThat(Buffer.isBuffer(req.body), 415, 'Выберите файл.');
      const mime = await detectMime(name, req.body);
      if (lesson) {
        requireThat(mime.startsWith('image/'), 415, 'На доску можно добавить только изображение.');
        accessible(
          await db.lesson.findFirst({
            where: { id: lesson, ...lessonFor(me.id), status: { in: ['PLANNED', 'LIVE'] } },
          }),
        );
      }
      const assetId = randomUUID();
      const backend = await persist(assetId, mime, req.body);
      const file = await db.asset.create({
        data: {
          id: assetId,
          ownerId: me.id,
          lessonId: lesson,
          name,
          mime,
          size: req.body.length,
          backend,
        },
        select: filesSelect,
      });
      res.json(file);
    },
  );
  r.get('/files/:id', async (req, res) => {
    const me = actor(res);
    const user = withUser(me.id);
    const found = accessible(
      await db.asset.findFirst({
        where: {
          id: id.parse(req.params.id),
          OR: [
            { ownerId: me.id },
            {
              exerciseOriginal: false,
              OR: [
                { material: { pair: user } },
                { entry: { task: { pair: user } } },
                { sharedEntries: { some: { task: { pair: user } } } },
                { lesson: { ...lessonFor(me.id), status: { not: 'CANCELLED' } } },
              ],
            },
          ],
        },
      }),
    );
    const data = await load(found);
    requireThat(data.length === found.size, 500, 'Ошибка чтения файла.');
    const inline = found.mime.startsWith('image/') && (!!found.lessonId || found.exerciseOriginal);
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Type', found.mime);
    const encoded = encodeURIComponent(found.name).replace(
      /['()*]/g,
      (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    res.setHeader(
      'Content-Disposition',
      (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encoded,
    );
    res.send(data);
  });
  r.post('/materials', async (req, res) => {
    const me = actor(res);
    teacher(me);
    const input = z
      .object({ title: cleanText(140), pairId: id.optional(), assetId: id })
      .parse(req.body);
    const pair = input.pairId ? await teaching(db, me, input.pairId) : null;
    const material = await db.$transaction(async (tx) => {
      await lockAttachments(tx, me.id, [input.assetId]);
      const row = await tx.material.create({ data: { ...input, ownerId: me.id } });
      if (pair)
        await tx.notice.create({
          data: {
            userId: pair.studentId,
            text: 'Новый материал «' + input.title + '»',
            target: '/materials',
          },
        });
      return row;
    });
    events.refresh(pair ? people(pair) : [me.id]);
    res.json(material);
  });
  return r;
}
