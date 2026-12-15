import { testServer } from './test-server';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { io } from 'socket.io-client';
import * as Y from 'yjs';
import type { LinkSocket } from '../lib/wire';
import { demo, type Asset, type Lesson, type Workspace } from '../lib/types';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

const remote = process.argv.includes('--s3');
const storage = remote ? 's3' : 'disk';
const port = process.env.RESTART_PORT || '3211';

if (remote) {
  const endpoint = new URL(process.env.S3_ENDPOINT || '');
  assert.equal(endpoint.hostname, '127.0.0.1', 'В этом тесте допустим только локальный S3');
  assert.match(process.env.S3_BUCKET || '', /test/);
  assert.ok(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}
const { origin, launch, stop } = testServer({
  port,
  storage,
  databasePort: process.env.RESTART_DB_PORT || '55437',
  name: 'restart-' + storage,
});
function makeClient() {
  let cookie = '';
  const call = async <T>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> => {
    const response = await fetch(origin + '/api/' + path, {
      method,
      headers: { cookie, origin, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.ok(response.ok, path + ' ' + response.status);
    const sid = response.headers.get('set-cookie');
    if (sid) cookie = sid.split(';')[0];
    return response.json();
  };
  return { call, headers: () => ({ cookie, origin }) };
}
const t = makeClient(),
  s = makeClient();
const coords = () => ({
  email: randomUUID() + '@local.test',
  name: 'Тест Перезапуска',
  password: 'Test-' + randomUUID(),
  timezone: 'Europe/Moscow',
});
async function inRoom(person: ReturnType<typeof makeClient>, id: string) {
  const socket: LinkSocket = io(origin, {
    extraHeaders: person.headers(),
    transports: ['websocket'],
    reconnection: false,
  });
  const result = await socket.timeout(7000).emitWithAck('enter', id);
  assert.ok(result.ok);
  return { socket, result };
}
try {
  const first = await launch(!remote);
  const fixture = makeClient();
  let fixtureLink = '';
  if (!remote) {
    await fixture.call('login', { email: demo.teacher, password: demo.password });
    fixtureLink = (await fixture.call<{ token: string }>('invites', {})).token;
  }
  await t.call('register', { ...coords(), role: 'TEACHER' });
  const invite = await t.call<{ token: string }>('invites', {});
  await s.call('register', { ...coords(), role: 'STUDENT', invite: invite.token });
  const workspace = await t.call<Workspace>('workspace');
  const pairId = workspace.pairs[0].id;
  const [lesson] = await t.call<Lesson[]>('lessons', {
    title: 'После перезапуска',
    pairId,
    startsAt: '2034-05-01T10:00',
    duration: 55,
  });
  const { socket } = await inRoom(t, lesson.id);
  const objectId = randomUUID();
  const shape = {
    type: 'text' as const,
    x: 110,
    y: 80,
    width: 3,
    color: '#212943' as const,
    text: 'Сохранено в PostgreSQL',
    size: 24,
  };
  assert.ok(
    (
      await socket
        .timeout(5000)
        .emitWithAck('board', { id: randomUUID(), key: objectId, prev: null, next: shape })
    ).ok,
  );
  assert.ok(
    (await socket.timeout(5000).emitWithAck('chat', { id: randomUUID(), text: 'Переписка сохранена' }))
      .ok,
  );
  socket.close();
  const bytes = 'Долговременное хранение ' + randomUUID();
  const upload = await fetch(origin + '/api/files?name=test.txt', {
    method: 'POST',
    headers: { ...t.headers(), 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  assert.equal(upload.status, 200);
  const file: Asset = await upload.json();
  await t.call('materials', { assetId: file.id, title: 'Пример', pairId });
  await t.call('lessons/' + lesson.id, { action: 'finish' }, 'PATCH');
  await t.call('tasks', {
    lessonId: lesson.id,
    pairId,
    title: 'Пересказ',
    text: 'Подготовить текст',
    dueAt: '2035-05-03T18:00',
  });
  if (remote) {
    const client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION || 'us-east-1',
      forcePathStyle: true,
    });
    const result = await client.send(
      new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: 'files/' + file.id }),
    );
    assert.equal(await result.Body!.transformToString(), bytes);
    client.destroy();
    const anonymous = await fetch(
      process.env.S3_ENDPOINT + '/' + process.env.S3_BUCKET + '/files/' + file.id,
    );
    assert.ok([401, 403, 404].includes(anonymous.status), 'Бакет не должен быть публичным');
  }
  await stop();
  const second = await launch();
  assert.notEqual(first, second);
  if (!remote) {
    assert.equal((await fixture.call<{ me: unknown }>('session')).me, null);
    assert.equal((await fetch(origin + '/api/workspace', { headers: fixture.headers() })).status, 401);
    assert.equal((await fetch(origin + '/api/invites/' + fixtureLink)).status, 410);
    assert.equal(
      (
        await fetch(origin + '/api/login', {
          method: 'POST',
          headers: { origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: demo.teacher, password: demo.password }),
        })
      ).status,
      401,
    );
    console.log('OK · Демо отключено · старая сессия, пароль и приглашение недействительны');
  }
  const after = await s.call<Workspace>('workspace');
  assert.equal(after.pairs[0].id, pairId);
  assert.equal(after.lessons[0].id, lesson.id);
  assert.equal(after.lessons[0].status, 'DONE');
  assert.equal(after.tasks[0].entries[0].text, 'Подготовить текст');
  assert.equal(after.materials[0].asset.id, file.id);
  const downloaded = await fetch(origin + '/api/files/' + file.id, { headers: s.headers() });
  assert.equal(await downloaded.text(), bytes);
  const restored = await inRoom(s, lesson.id);
  restored.socket.close();
  assert.equal(restored.result.messages?.[0].text, 'Переписка сохранена');
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(restored.result.board!));
  const object = doc.getMap<{ value: unknown }>('shapes').get(objectId);
  assert.deepEqual(object?.value, shape);
  doc.destroy();
  console.log(
    'OK · ' +
      storage +
      ' · PID ' +
      first +
      ' → ' +
      second +
      ' · сессии, связь, урок, доска, чат, задание, материал и содержимое файла сохранены',
  );
} finally {
  await stop();
}
