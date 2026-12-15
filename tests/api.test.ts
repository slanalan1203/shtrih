import { io as connect } from 'socket.io-client';
import * as Y from 'yjs';
import type { LinkSocket, Snapshot } from '../lib/wire';
import type { Command } from '../lib/board';
import { test, before, after } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';

// All synthetic accounts share the suite's single local loopback address.
process.env.AUTH_IP_LIMIT = '120';
process.env.DATA_DIR = '.data/api-tests';
process.env.PG_LOCAL_PORT = process.env.TEST_DB_PORT || '55434';
process.env.DEMO_MODE = 'false';
process.env.S3_BUCKET = '';
delete process.env.TEACHER_CODE_HASH;
delete process.env.APP_ORIGIN;
delete process.env.DATABASE_URL;
const { connectDB, disconnectDB } = await import('../server/database');
const { createAPI } = await import('../server/api');
const { startRealtime } = await import('../server/realtime');
const app = express();
const server = createServer(app);
const { io, events } = startRealtime(server);
let origin = '';
before(async () => {
  await connectDB();
  app.use('/api', createAPI(events));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  process.env.PORT = String(port);
  origin = 'http://127.0.0.1:' + port;
});
after(async () => {
  await io.close();
  await disconnectDB();
});

function client() {
  let cookie = '';
  return async function api(path: string, body?: object, method = body ? 'POST' : 'GET', from = origin) {
    const response = await fetch(origin + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json', origin: from, cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const header = response.headers.get('set-cookie');
    if (header) cookie = header.split(';')[0];
    const data = await response.json();
    return { code: response.status, data, header, cookie };
  };
}
const account = (role = 'TEACHER') => ({
  email: randomUUID() + '@test.ru',
  password: '8#тест1234',
  name: 'Олег Никитин',
  role,
  timezone: 'Europe/Moscow',
});

test('Закрытая регистрация проверяет код преподавателя и требует действующую ссылку ученика', async () => {
  const { digest } = await import('../server/security');
  const code = randomUUID();
  process.env.TEACHER_CODE_HASH = digest(code);
  try {
    const t = client(),
      s = client(),
      profile = account(),
      pupil = account('STUDENT');
    const info = await t('session');
    assert.equal(info.data.restricted, true);
    assert.ok(!JSON.stringify(info.data).includes(digest(code)));
    assert.equal((await t('register', profile)).code, 403);
    assert.equal((await t('register', { ...profile, teacherCode: 'invalid' })).code, 403);
    assert.equal((await t('register', { ...profile, teacherCode: code })).code, 200);
    const invite = (await t('invites', {})).data.token;
    assert.equal((await s('register', { ...pupil, teacherCode: code })).code, 403);
    assert.equal((await s('register', { ...pupil, invite: 'A'.repeat(43) })).code, 410);
    assert.equal((await s('register', { ...pupil, invite })).code, 200);
    assert.equal((await client()('register', { ...account('STUDENT'), invite })).code, 410);
    assert.equal((await client()('login', profile)).code, 200);
  } finally {
    delete process.env.TEACHER_CODE_HASH;
  }
});

test('Одно приглашение, конкурирующие получатели и изоляция сессий', async () => {
  const teacher = client(),
    a = client(),
    b = client();
  const t = account(),
    s = account('STUDENT'),
    s2 = account('STUDENT');
  const signup = await teacher('register', t);
  assert.equal(signup.code, 200);
  assert.ok(signup.header?.includes('HttpOnly'));
  assert.ok(signup.header?.includes('SameSite=Lax'));
  assert.equal(signup.data.password, undefined);
  assert.equal((await a('invites', {})).code, 401);
  assert.equal((await teacher('invites', {}, 'POST', 'https://unrelated.test')).code, 403);
  const invite = (await teacher('invites', {})).data.token;
  assert.equal((await a('invites/' + invite)).data.name, t.name);
  const res = await Promise.all([a('register', { ...s, invite }), b('register', { ...s2, invite })]);
  assert.deepEqual(res.map((r) => r.code).sort(), [200, 410]);
  const student = res[0].code === 200 ? a : b;
  assert.equal((await student('invites', {})).code, 403);
  assert.equal((await teacher('invites/' + invite)).code, 410);
  assert.equal((await student('session')).data.me.role, 'STUDENT');
  assert.equal((await teacher('session')).data.me.role, 'TEACHER');
  await teacher('logout', {});
  assert.equal((await teacher('session')).data.me, null);
  assert.equal((await teacher('login', { ...t, password: 'badpassword' })).code, 401);
  assert.equal((await teacher('login', t)).code, 200);
});
test('Ограничение почты и откат регистрации при ошибке', async () => {
  const t = client(),
    s = client(),
    accountS = account('STUDENT');
  await t('register', account());
  const invite = (await t('invites', { email: accountS.email })).data.token;
  assert.equal((await s('register', { ...account('STUDENT'), invite })).code, 403);
  assert.equal((await s('session')).data.me, null);
  assert.equal((await s('register', { ...accountS, invite })).code, 200);
  assert.equal(
    (await s('profile', { name: 'Анна', timezone: 'Bogus/Zone', bio: '', color: 2 }, 'PATCH')).code,
    400,
  );
  assert.equal(
    (
      await s(
        'profile',
        { name: 'Анна', timezone: 'Asia/Yekaterinburg', bio: 'Геометрия', color: 2 },
        'PATCH',
      )
    ).code,
    200,
  );
  assert.equal((await s('session')).data.me.name, 'Анна');
});

test('Демонстрационные адреса защищены при отключённом деморежиме', async () => {
  const actor = client();
  const { demo } = await import('../lib/types');
  assert.equal((await actor('session')).data.demo, false);
  assert.equal((await actor('register', { ...account(), email: demo.teacher })).code, 409);
  assert.equal((await actor('login', { email: demo.student, password: demo.password })).code, 401);
  assert.equal((await actor('session')).data.me, null);
});

async function createPair() {
  const t = client(),
    s = client();
  assert.equal((await t('register', account())).code, 200);
  const invite = (await t('invites', {})).data.token;
  assert.equal((await s('register', { ...account('STUDENT'), invite })).code, 200);
  const pairId = (await t('workspace')).data.pairs[0].id;
  return { t, s, pairId };
}
test('Планирование серии, конкурентное назначение, перенос, отмена и приватные заметки', async () => {
  const { t, s, pairId } = await createPair();
  const data = { pairId, title: 'Функции', startsAt: '2030-10-10T14:00', duration: 60, count: 3 };
  const creates = await Promise.all([t('lessons', data), t('lessons', data)]);
  assert.deepEqual(creates.map((r) => r.code).sort(), [200, 409]);
  const rows = creates.find((r) => r.code === 200)!.data;
  assert.equal(rows.length, 3);
  assert.equal(rows[1].startsAt, '2030-10-17T11:00:00.000Z');
  assert.equal(rows[0].seriesId, rows[2].seriesId);
  assert.equal((await s('lessons', data)).code, 403);
  const move = { action: 'move', ...data, startsAt: '2030-10-10T16:30' };
  assert.equal((await t('lessons/' + rows[0].id, move, 'PATCH')).code, 200);
  assert.equal((await s('lessons/' + rows[0].id, move, 'PATCH')).code, 403);
  assert.equal((await t('lessons/' + rows[1].id, { action: 'cancel' }, 'PATCH')).code, 200);
  assert.equal((await s('rooms/' + rows[1].id)).code, 404);
  await t('pairs/' + pairId, { notes: 'Приватная информация' }, 'PATCH');
  const ws = (await s('workspace')).data;
  assert.equal(ws.pairs[0].notes, undefined);
  assert.equal(ws.lessons[0].startsAt, '2030-10-10T13:30:00.000Z');
  assert.equal(ws.notices.length, 4);
  assert.equal(
    (await t('pairs/' + pairId, { previous: '', notes: 'Параллельная запись' }, 'PATCH')).code,
    409,
  );
  assert.equal(
    (await s('pairs/' + pairId, { previous: '', notes: 'Изменение учеником' }, 'PATCH')).code,
    403,
  );
  assert.equal((await t('workspace')).data.pairs[0].notes, 'Приватная информация');
});
async function enter(cookie: string, lesson: import('../lib/wire').Entry) {
  const socket: LinkSocket = connect(origin, {
    transports: ['websocket'],
    extraHeaders: { Cookie: cookie, Origin: origin },
    forceNew: true,
    reconnection: false,
    timeout: 4000,
  });
  const doc = new Y.Doc();
  socket.on('update', (data) => Y.applyUpdate(doc, new Uint8Array(data)));
  socket.on('connect_error', () => socket.close());
  const snapshot: Snapshot = await socket.timeout(5000).emitWithAck('enter', lesson);
  if (snapshot.board?.byteLength) Y.applyUpdate(doc, new Uint8Array(snapshot.board));
  return { socket, snapshot, doc };
}
test('Две доски, чат, повторный вход, посторонний пользователь и завершение', async () => {
  const { t, s, pairId } = await createPair();
  const other = client();
  await other('register', account('STUDENT'));
  const lesson = (
    await t('lessons', { pairId, title: 'Векторы', startsAt: '2031-02-20T14:00', duration: 60 })
  ).data[0].id;
  assert.equal((await other('rooms/' + lesson)).code, 404);
  assert.equal((await other('workspace')).data.lessons.length, 0);
  const outsider = await enter((await other('session')).cookie, lesson);
  assert.equal(outsider.snapshot.ok, false);
  outsider.socket.close();
  const ta = await enter((await t('session')).cookie, lesson);
  const sa = await enter((await s('session')).cookie, lesson);
  assert.ok(ta.snapshot.ok && sa.snapshot.ok);
  const waitCall = (socket: LinkSocket) =>
    new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Не получен сигнал сборки звонка')), 5000);
      socket.once('call', (call) => {
        clearTimeout(timer);
        resolve(call);
      });
    });
  const calls = Promise.all([waitCall(ta.socket), waitCall(sa.socket)]);
  ta.socket.emit('ready');
  sa.socket.emit('ready');
  const [first, second] = await calls;
  assert.equal(first, second);
  const relayed = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Нет пересылки статуса')), 5000);
    sa.socket.once('signal', (msg) => {
      clearTimeout(timer);
      resolve(msg.call);
    });
  });
  ta.socket.emit('signal', { call: first, media: { mic: true, camera: true, screen: false } });
  assert.equal(await relayed, first);
  const box = (): Command => ({
    id: randomUUID(),
    key: randomUUID(),
    prev: null,
    next: { type: 'rect', x: 10, y: 15, w: 100, h: 55, color: '#212943', width: 2 },
  });
  const a = box(),
    b = box();
  const changes = await Promise.all([
    ta.socket.timeout(4000).emitWithAck('board', a),
    sa.socket.timeout(4000).emitWithAck('board', b),
  ]);
  assert.ok(changes.every((x) => x.ok));
  // Each ack belongs to its own socket. The other author's last binary update
  // can still be in transit when both acks have arrived.
  await Promise.all(
    [ta, sa].map(async ({ doc, socket }) => {
      const shapes = doc.getMap<{ v: string }>('shapes');
      if (shapes.size < 2)
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Не получена вторая правка')), 4000);
          socket.once('update', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      assert.equal(shapes.size, 2);
      for (const op of [a, b]) assert.equal(shapes.get(op.key)?.v, op.id);
    }),
  );
  assert.deepEqual(ta.doc.getMap('shapes').toJSON(), sa.doc.getMap('shapes').toJSON());
  // A replay of an already committed operation only repairs the sender.
  const before = ta.doc.getMap('shapes').toJSON();
  const replay = await ta.socket.timeout(4000).emitWithAck('board', a);
  assert.ok(replay.ok);
  assert.deepEqual(ta.doc.getMap('shapes').toJSON(), before);
  assert.equal(
    (await sa.socket.timeout(4000).emitWithAck('board', { ...a, id: randomUUID(), next: null })).ok,
    false,
  );
  assert.equal(
    (await ta.socket.timeout(4000).emitWithAck('chat', { id: randomUUID(), text: 'Проверь решение' }))
      .ok,
    true,
  );
  assert.equal(ta.doc.getMap('shapes').size, 2);
  assert.deepEqual(ta.doc.getMap('shapes').toJSON(), sa.doc.getMap('shapes').toJSON());
  sa.socket.close();
  const sb = await enter((await s('session')).cookie, lesson);
  assert.deepEqual(sb.doc.getMap('shapes').toJSON(), ta.doc.getMap('shapes').toJSON());
  assert.equal(sb.snapshot.messages![0].text, 'Проверь решение');
  await t('lessons/' + lesson, { action: 'finish' }, 'PATCH');
  assert.equal((await sb.socket.timeout(4000).emitWithAck('board', box())).ok, false);
  ta.socket.close();
  sb.socket.close();
});
test('Пакет штрихов сохраняется целиком и безопасно повторяется после потери ответа', async (ctx) => {
  const { t, s, pairId } = await createPair();
  const lesson = (
    await t('lessons', { pairId, title: 'Почерк', startsAt: '2031-02-20T14:00', duration: 60 })
  ).data[0].id;
  const cookie = (await t('session')).cookie;
  const author = await enter(cookie, lesson);
  const peer = await enter((await s('session')).cookie, lesson);
  ctx.after(() => {
    author.socket.close();
    peer.socket.close();
  });
  assert.ok(author.snapshot.boardBatch && peer.snapshot.boardBatch);
  const stroke = (): Command => ({
    id: randomUUID(),
    key: randomUUID(),
    prev: null,
    next: {
      type: 'pen',
      x: 0,
      y: 0,
      points: [
        [0, 0],
        [20, 20],
      ],
      color: '#212943',
      width: 2,
    },
  });
  const a = stroke(),
    b = stroke(),
    c = stroke(),
    d = stroke();
  const send = (ops: Command[]) => author.socket.timeout(4000).emitWithAck('board', ops);
  const authorUpdates: Uint8Array[] = [],
    peerUpdates: Uint8Array[] = [];
  author.socket.on('update', (data) => authorUpdates.push(new Uint8Array(data)));
  peer.socket.on('update', (data) => peerUpdates.push(new Uint8Array(data)));
  const decode = (update: Uint8Array) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    const shapes = doc.getMap('shapes').toJSON();
    doc.destroy();
    return shapes;
  };
  assert.ok((await send([a, b])).ok);
  const first = author.doc.getMap('shapes').toJSON();
  assert.deepEqual(first, {
    [a.key]: { v: a.id, value: a.next, order: 0 },
    [b.key]: { v: b.id, value: b.next, order: 1 },
  });
  assert.ok((await send([a, b])).ok);
  assert.deepEqual(decode(authorUpdates[1]), first);
  assert.ok((await send([a, c])).ok);
  const addition = { [c.key]: { v: c.id, value: c.next, order: 2 } };
  const expected = { ...first, ...addition };
  assert.deepEqual(decode(authorUpdates[2]), expected);

  const conflict = await send([d, { ...a, id: randomUUID() }]);
  assert.equal(conflict.ok, false);
  assert.match(conflict.error!, /Объект изменён/);
  const image: Command = {
    ...stroke(),
    next: { type: 'image', assetId: randomUUID(), x: 0, y: 0, w: 10, h: 10, color: '#212943', width: 2 },
  };
  assert.equal((await send([d, image])).error, 'Изображение недоступно.');
  assert.equal((await send([d, { ...d, id: randomUUID(), prev: d.id }])).ok, false);
  assert.equal((await send([])).ok, false);
  assert.equal((await send(Array.from({ length: 33 }, stroke))).ok, false);
  assert.equal(authorUpdates.length, 3);
  assert.deepEqual(author.doc.getMap('shapes').toJSON(), expected);

  // Wait for earlier broadcasts on this socket and replay from the other device.
  assert.ok((await peer.socket.timeout(4000).emitWithAck('board', [a])).ok);
  assert.equal(peerUpdates.length, 3);
  assert.deepEqual(decode(peerUpdates[0]), first);
  assert.deepEqual(decode(peerUpdates[1]), addition);
  assert.deepEqual(decode(peerUpdates[2]), expected);
  assert.deepEqual(peer.doc.getMap('shapes').toJSON(), expected);
  const fresh = await enter(cookie, { id: lesson, mode: 'board', tab: randomUUID() });
  fresh.socket.close();
  assert.deepEqual(fresh.doc.getMap('shapes').toJSON(), expected);
});
async function uploadText(v: ReturnType<typeof client>, name: string, text: string, lesson?: string) {
  const who = await v('session');
  const r = await fetch(
    origin + '/api/files?name=' + encodeURIComponent(name) + (lesson ? '&lesson=' + lesson : ''),
    {
      method: 'POST',
      headers: { cookie: who.cookie, origin, 'Content-Type': 'application/octet-stream' },
      body: text,
    },
  );
  return { code: r.status, data: await r.json() };
}
async function download(v: ReturnType<typeof client>, id: string) {
  const who = await v('session');
  return fetch(origin + '/api/files/' + id, { headers: { cookie: who.cookie } });
}
test('Доступ к материалам и защита вложений от повторного назначения', async () => {
  const { t, s, pairId } = await createPair();
  const stranger = client();
  await stranger('register', account());
  assert.equal((await uploadText(t, 'script.svg', '<svg/>')).code, 415);
  assert.equal((await uploadText(t, 'ошибка.png', 'не картинка')).code, 415);
  assert.equal((await uploadText(t, '../a.txt', 'не путь')).code, 400);
  const a = await uploadText(t, 'Вариант.txt', 'Ответ 15');
  assert.equal(a.code, 200);
  assert.equal((await download(s, a.data.id)).status, 404);
  assert.equal((await stranger('materials', { title: 'Нет', assetId: a.data.id })).code, 403);
  const material = { title: 'Примеры', pairId, assetId: a.data.id };
  assert.equal((await t('materials', material)).code, 200);
  assert.equal((await t('materials', material)).code, 403);
  assert.equal((await download(stranger, a.data.id)).status, 404);
  const shared = await download(s, a.data.id);
  assert.equal(await shared.text(), 'Ответ 15');
  assert.match(shared.headers.get('content-disposition')!, /attachment/);
  const personal = await uploadText(t, 'тест.txt', 'Личное');
  await t('materials', { assetId: personal.data.id, title: 'Только себе' });
  assert.equal((await download(s, personal.data.id)).status, 404);
  assert.equal((await s('workspace')).data.materials.length, 1);
  assert.equal((await t('workspace')).data.materials.length, 2);
});
test('Задание, проверка ролей, возврат, повторная сдача и защита от двойной проверки', async () => {
  const { t, s, pairId } = await createPair();
  const other = client();
  await other('register', account('STUDENT'));
  const file = await uploadText(t, 'задача.txt', 'Теорема');
  const task = (
    await t('tasks', {
      pairId,
      title: 'Функции',
      text: 'Исследовать график',
      dueAt: '2035-09-10T18:00',
      files: [file.data.id],
    })
  ).data;
  assert.equal((await download(other, file.data.id)).status, 404);
  assert.equal((await download(s, file.data.id)).status, 200);
  const path = 'tasks/' + task.id + '/entries';
  const lastEntryId = (await s('workspace')).data.tasks[0].entries[0].id;
  const answer = await uploadText(s, 'график.txt', 'Ответ ученика');
  const submission = {
    lastEntryId,
    status: 'SUBMITTED',
    text: 'Первая версия',
    files: [answer.data.id],
  };
  assert.equal((await t(path, submission)).code, 403);
  assert.equal((await other(path, submission)).code, 404);
  const sent = await s(path, submission);
  assert.equal(sent.code, 200);
  assert.equal((await download(t, answer.data.id)).status, 200);
  assert.equal((await download(other, answer.data.id)).status, 404);
  const revision = { lastEntryId: sent.data.id, status: 'REVISION', text: 'Исправьте знак' };
  assert.equal((await s(path, revision)).code, 403);
  const reviews = await Promise.all([t(path, revision), t(path, revision)]);
  assert.deepEqual(reviews.map((r) => r.code).sort(), [200, 409]);
  const again = await s(path, {
    lastEntryId: reviews.find((r) => r.code === 200)!.data.id,
    status: 'SUBMITTED',
    text: 'Исправлено',
  });
  assert.equal(
    (await t(path, { lastEntryId: again.data.id, status: 'ACCEPTED', text: 'Отлично!' })).code,
    200,
  );
  const result = (await s('workspace')).data.tasks[0];
  assert.equal(result.entries.length, 5);
  assert.equal(result.status, 'ACCEPTED');
  assert.equal(result.entries[4].text, 'Отлично!');
  assert.equal((await other('workspace')).data.tasks.length, 0);
});

test('У планшета нет доступа к сигналам звонка, две доски одного участника остаются подключены', async (tst) => {
  const { t, s, pairId } = await createPair();
  const id = (
    await t('lessons', {
      pairId,
      title: 'На двух устройствах',
      startsAt: '2031-02-20T14:00',
      duration: 60,
    })
  ).data[0].id;
  const teacher = (await t('session')).cookie,
    pupil = (await s('session')).cookie;
  const joins: LinkSocket[] = [];
  tst.after(() => {
    for (const socket of joins) socket.close();
  });
  const join = async (cookie: string, mode: 'board' | 'auto') => {
    const result = await enter(cookie, { id, mode, tab: randomUUID() });
    joins.push(result.socket);
    return result;
  };
  const a = await join(teacher, 'auto');
  const b = await join(pupil, 'auto');
  assert.equal(a.snapshot.device, 'call');
  assert.equal(b.snapshot.device, 'call');
  const outsider = client();
  assert.equal((await outsider('register', account('STUDENT'))).code, 200);
  assert.equal((await join((await outsider('session')).cookie, 'board')).snapshot.ok, false);
  const c = await join(teacher, 'auto');
  const d = await join(pupil, 'board');
  assert.equal(c.snapshot.device, 'board');
  assert.equal(d.snapshot.device, 'board');
  assert.equal(c.snapshot.paired, true);
  assert.equal(d.snapshot.paired, true);
  let privateMedia = 0,
    signalCount = 0,
    calls = 0,
    hangups = 0;
  for (const pad of [c, d]) {
    pad.socket.on('call', () => privateMedia++);
    pad.socket.on('signal', () => privateMedia++);
    pad.socket.emit('ready');
  }
  for (const { socket } of [a, b]) {
    socket.on('left', () => hangups++);
    socket.on('call', () => calls++);
    socket.on('signal', () => signalCount++);
  }
  const receive = (socket: LinkSocket) =>
    new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Нет звонка')), 5000);
      socket.once('call', (call) => {
        clearTimeout(timer);
        resolve(call);
      });
    });
  const result = Promise.all([receive(a.socket), receive(b.socket)]);
  a.socket.emit('ready');
  b.socket.emit('ready');
  const [call, second] = await result;
  assert.equal(call, second);
  const signal = { call, media: { mic: true, camera: true, screen: false } };
  const delivered = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Нет сигнала')), 5000);
    b.socket.once('signal', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  a.socket.emit('signal', signal);
  await delivered;
  const area = { x: 170, y: -350, width: 1142, height: 740 };
  const ownAreas: object[] = [],
    foreignAreas: object[] = [];
  a.socket.on('tabletArea', (value) => ownAreas.push(value));
  for (const { socket } of [b, c, d]) socket.on('tabletArea', (value) => foreignAreas.push(value));
  c.socket.emit('tabletArea', { ...area, height: -12 });
  c.socket.emit('tabletArea', area);
  a.socket.emit('tabletArea', area);
  c.socket.emit('signal', signal);
  d.socket.emit('signal', signal);
  // An acknowledged message puts a barrier behind each attempted signal.
  for (const { socket } of [c, d])
    assert.equal(
      (await socket.timeout(4000).emitWithAck('chat', { id: randomUUID(), text: 'Проверка соединения' }))
        .ok,
      true,
    );
  const pairing: boolean[] = [];
  a.socket.on('paired', (value) => pairing.push(value));
  const anotherBoard = await join(teacher, 'board');
  assert.equal(anotherBoard.snapshot.device, 'board');
  assert.equal(anotherBoard.snapshot.paired, true);
  anotherBoard.socket.on('call', () => privateMedia++);
  anotherBoard.socket.on('signal', () => privateMedia++);
  anotherBoard.socket.emit('ready');
  anotherBoard.socket.emit('signal', signal);
  anotherBoard.socket.emit('tabletArea', { ...area, x: 550 });
  const previews = new Set<string>();
  b.socket.on('cursor', (cursor, role, pen) => {
    if (cursor && role === 'board' && pen) previews.add(pen);
  });
  for (const { socket } of [c, anotherBoard]) {
    socket.emit('cursor', { x: 4, y: 7, preview: null });
    assert.equal(
      (await socket.timeout(4000).emitWithAck('chat', { id: randomUUID(), text: 'Открыта доска' })).ok,
      true,
    );
  }
  assert.equal(c.socket.connected, true);
  assert.equal(anotherBoard.socket.connected, true);
  anotherBoard.socket.close();
  d.socket.close();
  await new Promise((resolve) => setTimeout(resolve, 130));
  assert.equal(c.socket.connected, true);
  assert.equal(previews.size, 2);
  assert.ok(pairing.length && pairing.every(Boolean));
  assert.equal(a.socket.connected, true);
  assert.equal(b.socket.connected, true);
  assert.deepEqual(ownAreas, [area, { ...area, x: 550 }]);
  assert.deepEqual(foreignAreas, []);
  assert.equal(privateMedia, 0);
  assert.equal(signalCount, 1);
  assert.equal(calls, 2);
  assert.equal(hangups, 0);
  const workspace = (await t('workspace')).data;
  assert.equal(workspace.lessons[0].myCallOpen, true);
  const done = await t('lessons/' + id, { action: 'finish' }, 'PATCH');
  assert.equal(done.code, 200);
  assert.equal(
    (await c.socket.timeout(4000).emitWithAck('chat', { id: randomUUID(), text: 'Уже поздно' })).ok,
    false,
  );
});

test('Временная недоступность БД допускает повтор, конфликт и отказ в доступе окончательны', async () => {
  const { retryBoardWrite } = await import('../server/board');
  const { Problem } = await import('../server/errors');
  const { Prisma } = await import('../generated/prisma/client');
  for (const code of ['P2028', 'P2024', 'P2034']) {
    assert.ok(
      retryBoardWrite(new Prisma.PrismaClientKnownRequestError('busy', { code, clientVersion: 'test' })),
    );
  }
  for (const status of [429, 503]) assert.ok(retryBoardWrite(new Problem(status, 'busy')));
  for (const status of [400, 403, 404, 409, 413])
    assert.equal(retryBoardWrite(new Problem(status, 'invalid')), false);
  assert.equal(retryBoardWrite(new Error('invalid')), false);
});
