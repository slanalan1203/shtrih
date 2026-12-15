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
const recipients: string[] = [];
before(async () => {
  await connectDB();
  app.use(
    '/api',
    createAPI(events, {
      username: 'test_bot',
      send: async (to) => {
        recipients.push(to);
      },
    }),
  );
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
async function enter(cookie: string, lesson: import('../lib/wire').Entry, guest?: string) {
  const socket: LinkSocket = connect(origin, {
    transports: ['websocket'],
    extraHeaders: { Cookie: cookie, Origin: origin },
    auth: guest ? { guest } : undefined,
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
  const targets: object[][] = [[], [], [], []];
  for (const [i, { socket }] of [a, b, c, d].entries())
    socket.on('gather', (value) => targets[i].push(value));
  for (const { socket } of [b, d])
    assert.equal((await socket.timeout(2500).emitWithAck('gather', area)).ok, false);
  assert.equal((await c.socket.timeout(2500).emitWithAck('gather', { ...area, height: 0 })).ok, false);
  for (const { socket } of [a, c])
    assert.equal((await socket.timeout(2500).emitWithAck('gather', area)).ok, true);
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
  assert.deepEqual(targets, [[], [area, area], [], [area, area]]);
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

async function makeClass(size = 3) {
  const t = client();
  const teacher = (await t('register', account())).data;
  const pupils = [];
  for (let i = 0; i < size; i++) {
    const s = client();
    const invite = (await t('invites', {})).data.token;
    const signup = await s('register', { ...account('STUDENT'), name: 'Ученик ' + (i + 1), invite });
    assert.equal(signup.code, 200);
    const me = (await s('session')).data.me;
    const pair = (await s('workspace')).data.pairs[0];
    pupils.push({ s, pairId: pair.id as string, id: me.id as string, email: me.email as string });
  }
  return { t, teacher, pupils, pairIds: pupils.map((p) => p.pairId) };
}
const groupPlan = { title: 'Графики', startsAt: '2035-09-10T12:00', duration: 60 };
test('Группы · личные списки, неизменный состав серии и изоляция чужих уроков', async () => {
  const { t, pupils, pairIds } = await makeClass();
  const [a, b, c] = pupils;
  const unrelated = await createPair();
  const def = { name: 'ОГЭ по средам', pairIds: pairIds.slice(0, 2) };
  assert.equal((await a.s('groups', def)).code, 403);
  for (const invalid of [[a.pairId], [a.pairId, a.pairId], [...pairIds, randomUUID(), randomUUID()]]) {
    assert.equal((await t('groups', { ...def, pairIds: invalid })).code, 400);
    assert.equal((await t('lessons', { ...groupPlan, pairIds: invalid })).code, 400);
  }
  assert.equal((await t('groups', { ...def, pairIds: [a.pairId, unrelated.pairId] })).code, 404);
  const created = await t('groups', def);
  assert.equal(created.code, 200);
  const group = created.data;
  assert.deepEqual(group.pairIds, def.pairIds);
  assert.equal((await t('groups', { ...def, name: '  огэ по средам ' })).code, 409);
  assert.equal(
    (await unrelated.t('groups/' + group.id, { version: group.version }, 'DELETE')).code,
    404,
  );
  const input = { ...groupPlan, group: { id: group.id, version: group.version }, count: 2 };
  assert.equal((await unrelated.t('lessons', input)).code, 404);
  assert.equal((await t('lessons', { ...input, pairId: a.pairId })).code, 400);
  const planned = await t('lessons', input);
  assert.equal(planned.code, 200);
  const [first, second] = planned.data;
  assert.equal(first.seriesId, second.seriesId);
  assert.ok(first.seriesId);
  const edited = { ...def, name: 'Новая группа', version: group.version, pairIds: [a.pairId, c.pairId] };
  assert.equal((await t('groups/' + group.id, edited, 'PATCH')).code, 200);
  assert.equal((await t('groups/' + group.id, edited, 'PATCH')).code, 409);
  assert.equal((await t('lessons', { ...input, startsAt: '2035-11-02T10:00' })).code, 409);
  const w = (await t('workspace')).data;
  assert.equal(w.groups.length, 1);
  assert.equal(w.lessons.length, 2);
  assert.deepEqual(
    w.lessons[0].students.map((p: { pairId: string }) => p.pairId),
    def.pairIds,
  );
  assert.equal(w.lessons[0].groupName, def.name);
  assert.equal((await t('groups/' + group.id, { version: w.groups[0].version }, 'DELETE')).code, 200);
  assert.equal((await t('workspace')).data.groups.length, 0);
  for (const p of [a, b]) {
    const student = (await p.s('workspace')).data;
    assert.deepEqual(student.groups, []);
    assert.equal(student.lessons.length, 2);
    assert.equal(student.lessons[0].pairId, p.pairId);
    assert.deepEqual(
      student.notices
        .filter((n: { target: string }) => n.target.startsWith('/schedule/'))
        .map((n: { target: string }) => n.target),
      ['/schedule/' + first.id],
    );
    const room = (await p.s('rooms/' + first.id)).data;
    assert.equal(room.lesson.groupName, def.name);
    assert.equal(room.lesson.students.length, 2);
    for (const seat of room.lesson.students)
      assert.deepEqual(Object.keys(seat).sort(), ['color', 'id', 'name']);
    const other = p === a ? b : a;
    for (const secret of [other.email, other.pairId]) {
      assert.ok(!JSON.stringify(room).includes(secret));
      assert.ok(!JSON.stringify(student).includes(secret));
    }
  }
  assert.equal((await c.s('rooms/' + first.id)).code, 404);
  assert.equal((await c.s('workspace')).data.lessons.length, 0);
  assert.equal((await enter((await c.s('session')).cookie, first.id)).snapshot.ok, false);
  assert.equal(
    (
      await t(
        'lessons/' + first.id,
        { action: 'move', ...groupPlan, startsAt: '2035-09-11T13:00' },
        'PATCH',
      )
    ).code,
    200,
  );
  assert.equal((await t('lessons/' + second.id, { action: 'cancel' }, 'PATCH')).code, 200);
  for (const p of [a, b]) {
    const ws = (await p.s('workspace')).data;
    assert.equal(
      ws.notices.filter((n: { target: string }) => n.target.startsWith('/schedule/')).length,
      3,
    );
    assert.equal(ws.lessons[0].startsAt, '2035-09-11T10:00:00.000Z');
    assert.equal((await p.s('rooms/' + second.id)).code, 404);
  }
});
test('Группы · занятость последнего участника у другого преподавателя, гонка и перенос', async () => {
  const { t, pupils, pairIds } = await makeClass(2);
  const other = client();
  await other('register', account());
  const invite = await other('invites', {});
  assert.equal((await pupils[1].s('invites/accept', { token: invite.data.token })).code, 200);
  const pairId = (await other('workspace')).data.pairs[0].id;
  const results = await Promise.all([
    t('lessons', { ...groupPlan, pairIds }),
    other('lessons', { ...groupPlan, pairId }),
  ]);
  assert.deepEqual(results.map((r) => r.code).sort(), [200, 409]);
  const start = '2035-09-10T14:00';
  const extra = await t('lessons', { ...groupPlan, startsAt: start, pairIds });
  assert.equal(extra.code, 200);
  assert.equal((await other('lessons', { ...groupPlan, startsAt: start, pairId })).code, 409);
  assert.equal(
    (await other('lessons', { ...groupPlan, startsAt: '2035-09-10T17:00', pairId })).code,
    200,
  );
  assert.equal(
    (
      await t(
        'lessons/' + extra.data[0].id,
        { ...groupPlan, startsAt: '2035-09-10T17:15', action: 'move' },
        'PATCH',
      )
    ).code,
    409,
  );
});
test('Группы · общая доска, чат и картинки, раздельные ответы на общее задание', async (ctx) => {
  const { t, pupils, pairIds } = await makeClass(4);
  const [a, b, c, d] = pupils;
  const outsiders = await createPair();
  const result = await t('lessons', { ...groupPlan, pairIds });
  assert.equal(result.code, 200);
  const lessonId = result.data[0].id;
  const sessions = await Promise.all(
    [t, ...pupils.map((p) => p.s)].map(async (client) =>
      enter((await client('session')).cookie, lessonId),
    ),
  );
  ctx.after(() => sessions.forEach((x) => x.socket.close()));
  assert.ok(sessions.every((x) => x.snapshot.ok));
  const rect = (): Command => ({
    id: randomUUID(),
    key: randomUUID(),
    prev: null,
    next: { type: 'rect', x: 10, y: 15, w: 100, h: 55, color: '#212943', width: 2 },
  });
  const outcomes = await Promise.all(
    sessions.map((x) => x.socket.timeout(4000).emitWithAck('board', rect())),
  );
  assert.ok(outcomes.every((x) => x.ok));
  assert.ok(
    (
      await sessions[4].socket
        .timeout(4000)
        .emitWithAck('chat', { id: randomUUID(), text: 'Вопрос группы' })
    ).ok,
  );
  for (const p of pupils) {
    const info = await p.s('rooms/' + lessonId);
    assert.equal(info.data.messages[0].authorId, d.id);
  }
  const pad = await enter((await b.s('session')).cookie, {
    id: lessonId,
    mode: 'board',
    tab: randomUUID(),
  });
  ctx.after(() => pad.socket.close());
  assert.equal(pad.doc.getMap('shapes').size, 5);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const put = async (who: ReturnType<typeof client>) =>
    fetch(origin + '/api/files?name=plan.png&lesson=' + lessonId, {
      method: 'POST',
      headers: {
        cookie: (await who('session')).cookie,
        origin,
        'Content-Type': 'application/octet-stream',
      },
      body: png,
    });
  assert.equal((await put(outsiders.s)).status, 404);
  const image = await put(d.s);
  assert.equal(image.status, 200);
  const imageId = (await image.json()).id;
  assert.equal((await download(c.s, imageId)).status, 200);
  assert.equal((await download(outsiders.s, imageId)).status, 404);
  assert.equal((await t('lessons/' + lessonId, { action: 'finish' }, 'PATCH')).code, 200);
  for (const p of pupils) assert.equal((await p.s('workspace')).data.lessons[0].status, 'DONE');
  assert.equal((await sessions[2].socket.timeout(4000).emitWithAck('board', rect())).ok, false);
  const task = { lessonId, title: 'Производная', dueAt: '2040-01-15T21:00', text: 'Решите задачи' };
  const file = await uploadText(t, 'лист.txt', 'Задание');
  const bulk = { ...task, allStudents: true, files: [file.data.id] };
  assert.equal((await outsiders.t('tasks', bulk)).code, 404);
  assert.equal((await b.s('tasks', bulk)).code, 403);
  assert.equal((await t('tasks', bulk)).code, 200);
  const ids = new Set();
  for (const p of pupils) {
    const items = (await p.s('workspace')).data.tasks;
    assert.equal(items.length, 1);
    assert.equal(items[0].entries[0].files[0].id, file.data.id);
    assert.equal(await (await download(p.s, file.data.id)).text(), 'Задание');
    ids.add(items[0].id);
  }
  assert.equal(ids.size, 4);
  assert.equal((await download(outsiders.s, file.data.id)).status, 404);
  assert.equal((await t('materials', { assetId: file.data.id, title: 'Повтор' })).code, 403);
  const item = (await b.s('workspace')).data.tasks[0];
  const answer = await uploadText(b.s, 'ответ.txt', 'Решение');
  const entry = {
    status: 'SUBMITTED',
    text: 'Личный ответ',
    files: [answer.data.id],
    lastEntryId: item.entries[0].id,
  };
  assert.equal((await b.s('tasks/' + item.id + '/entries', entry)).code, 200);
  assert.equal((await download(a.s, answer.data.id)).status, 404);
  assert.equal((await a.s('workspace')).data.tasks[0].status, 'ASSIGNED');
  assert.equal((await t('tasks', { ...task, pairId: d.pairId })).code, 200);
  assert.equal((await d.s('workspace')).data.tasks.length, 2);
});

test('Группы · адресные звонки, согласие, разделение звука и безопасный выход из разговора', async (ctx) => {
  const { t, pupils, pairIds } = await makeClass(4);
  const lessonId = (await t('lessons', { ...groupPlan, pairIds })).data[0].id;
  const signed = await Promise.all([t, ...pupils.map((p) => p.s)].map((c) => c('session')));
  const sockets = await Promise.all(
    signed.map(async (data) => (await enter(data.cookie, lessonId)).socket),
  );
  const pad = (await enter(signed[0].cookie, { id: lessonId, mode: 'board', tab: randomUUID() })).socket;
  ctx.after(() => [...sockets, pad].forEach((s) => s.close()));
  const [teacher, pupil, other] = sockets;
  const groups = sockets.map(() => new Map<string, string>());
  const sides: (import('../lib/wire').SideState | undefined)[] = [];
  const relays = sockets.map(() => [] as string[]);
  let tabletMedia = 0;
  sockets.forEach((s, i) => {
    s.on('call', (id, _config, peer) => groups[i].set(id, peer.id));
    s.on('left', (id) => groups[i].delete(id));
    s.on('side', (data) => {
      sides[i] = data;
    });
    s.on('signal', (data) => relays[i].push(data.call));
    s.emit('ready');
  });
  pad.on('call', () => tabletMedia++);
  pad.on('side', () => tabletMedia++);
  const barrier = async (s: LinkSocket) => {
    const command: import('../lib/wire').SideCommand = { action: 'end', id: randomUUID() };
    assert.equal((await s.timeout(3500).emitWithAck('talk', command)).ok, false);
  };
  const sync = async () => {
    await Promise.all(sockets.filter((s) => s.connected).map(barrier));
  };
  const talk = async (s: LinkSocket, action: import('../lib/wire').SideCommand) =>
    (await s.timeout(3500).emitWithAck('talk', action)).ok;
  const send = (s: LinkSocket, call: string) =>
    s.emit('signal', { call, media: { mic: true, camera: true, screen: true } });
  await sync();
  assert.deepEqual(
    groups.map((g) => g.size),
    [4, 4, 4, 4, 4],
  );
  assert.equal(new Set(groups.flatMap((g) => [...g.keys()])).size, 10);
  for (const [i, g] of groups.entries())
    for (const [id, peer] of g) {
      const j = signed.findIndex((a) => a.data.me.id === peer);
      assert.notEqual(i, j);
      assert.equal(groups[j].get(id), signed[i].data.me.id);
    }
  const invite = { action: 'invite' as const, userId: pupils[0].id };
  const original = [...groups[0]].find(([, who]) => who === pupils[0].id)![0];
  const survive = [...groups[2]].find(([, who]) => who === pupils[2].id)![0];
  send(teacher, original);
  await barrier(teacher);
  await sync();
  assert.deepEqual(relays, [[], [original], [], [], []]);
  assert.equal(await talk(other, invite), false);
  assert.equal(await talk(pad, invite), false);
  assert.equal(await talk(teacher, invite), true);
  await sync();
  assert.equal(sides[0]?.phase, 'inviting');
  assert.equal(sides[1]?.phase, 'invited');
  assert.equal(sides[2], undefined);
  const refused = sides[1]!.id;
  assert.equal(await talk(other, { action: 'accept', id: refused }), false);
  assert.equal(await talk(pupil, { action: 'end', id: refused }), true);
  await sync();
  assert.ok(groups[0].has(original));
  assert.equal(await talk(teacher, invite), true);
  await sync();
  const id = sides[1]!.id;
  assert.notEqual(id, refused);
  assert.equal(await talk(teacher, { action: 'accept', id }), false);
  assert.equal(await talk(pupil, { action: 'accept', id }), true);
  await sync();
  assert.deepEqual(
    groups.map((g) => g.size),
    [0, 0, 2, 2, 2],
  );
  assert.equal(await talk(teacher, { action: 'isolated', id }), true);
  teacher.emit('ready');
  await sync();
  assert.equal(groups[0].size, 0);
  assert.equal(await talk(pupil, { action: 'isolated', id }), true);
  await sync();
  assert.deepEqual(
    groups.map((g) => g.size),
    [1, 1, 2, 2, 2],
  );
  const dedicated = [...groups[0].keys()][0];
  assert.notEqual(dedicated, original);
  assert.ok(groups[1].has(dedicated));
  send(teacher, original);
  send(teacher, dedicated);
  send(other, dedicated);
  send(pad, dedicated);
  await sync();
  await sync();
  assert.deepEqual(relays, [[], [original, dedicated], [], [], []]);
  assert.equal(await talk(other, { action: 'end', id }), false);
  assert.equal(await talk(teacher, { action: 'end', id }), true);
  await sync();
  teacher.emit('ready');
  await sync();
  assert.equal(groups[0].size, 0);
  assert.equal(await talk(teacher, { action: 'resume', id }), true);
  assert.equal(await talk(pupil, { action: 'resume', id }), true);
  await sync();
  assert.deepEqual(
    groups.map((g) => g.size),
    [4, 4, 4, 4, 4],
  );
  assert.ok(groups[2].has(survive));
  assert.equal(groups[1].has(dedicated), false);
  assert.equal(tabletMedia, 0);
  assert.equal(await talk(teacher, invite), true);
  await sync();
  const last = sides[1]!.id;
  assert.equal(await talk(pupil, { action: 'accept', id: last }), true);
  await sync();
  const returned = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Приватный разговор остался после отключения ученика')),
      3000,
    );
    teacher.once('side', (event) => {
      clearTimeout(timer);
      assert.equal(event.phase, 'returning');
      resolve();
    });
  });
  pupil.close();
  await returned;
  assert.equal(await talk(teacher, { action: 'resume', id: last }), true);
  await sync();
  assert.equal(groups[0].size, 3);
  assert.equal(tabletMedia, 0);
});
test('Telegram · одноразовая привязка в том же браузере, только личный чат и отзыв', async () => {
  const { t, s } = await createPair();
  const { handleBotMessage } = await import('../server/telegram');
  const sent: { to: string; body: string; action?: { path: string } }[] = [];
  const receive = (text: string, chat = 103, type = 'private') =>
    handleBotMessage(
      {
        chat: { id: chat, type },
        from: { id: chat, first_name: 'Лена' },
        text,
        date: Math.floor(Date.now() / 1000),
      },
      events,
      async (to, body, action) => {
        sent.push({ to, body, action });
      },
    );
  const connect = async () => {
    const { data } = await s('telegram/connect', {});
    assert.ok(data.url);
    return '/start ' + new URL(data.url).searchParams.get('start');
  };
  const old = await connect();
  const pending = await connect();
  await receive(old);
  await receive(pending, 103, 'group');
  assert.equal((await s('telegram')).data.pending, undefined);
  await receive(pending);
  const state = (await s('telegram')).data;
  assert.equal(state.pending.name, 'Лена');
  assert.equal(state.linked, false);
  assert.equal(state.chatId, undefined);
  const accept = { id: state.pending.id };
  assert.notEqual((await t('telegram/confirm', accept)).code, 200);
  await receive(pending, 104);
  assert.equal((await s('telegram/confirm', accept)).code, 200);
  assert.equal((await s('telegram')).data.linked, true);
  assert.equal((await t('telegram/test', { chatId: '104' })).code, 409);
  assert.equal((await s('telegram/test', { chatId: '104' })).code, 200);
  assert.deepEqual(recipients, ['103']);
  assert.notEqual((await s('telegram/confirm', accept)).code, 200);
  await receive('/next');
  assert.match(sent.at(-1)!.body, /нет|пока/i);
  await receive('/settings');
  assert.equal(sent.at(-1)!.action?.path, '/?notices=1');
  await receive('/stop', 104);
  assert.equal((await s('telegram')).data.linked, true);
  await receive('/stop');
  assert.equal((await s('telegram')).data.linked, false);
  const invalid = await connect();
  await s('logout', {});
  await receive(invalid);
  assert.match(sent.at(-1)!.body, /недействительна|устарела/i);
});

test('Напоминания · перенос, часовой пояс, параллельная проверка, повтор доставки и отмена', async () => {
  const { t, s, pairId } = await createPair();
  const { db } = await import('../server/database');
  const { remind, deliver } = await import('../server/reminders');
  const student = (await s('session')).data.me.id;
  const teacher = (await t('session')).data.me.id;
  const chatId = String(Date.now());
  await db.user.update({ where: { id: student }, data: { timezone: 'Asia/Yekaterinburg' } });
  await db.telegramAccount.create({ data: { userId: student, chatId } });
  const title = 'Уравнения ' + randomUUID();
  const input = { pairId, title, startsAt: '2040-01-03T19:00', duration: 60 };
  const { id } = (await t('lessons', input)).data[0];
  const sent: string[] = [];
  const send = async (target: string, body: string) => {
    assert.equal(target, chatId);
    sent.push(body);
  };
  const before = Date.parse('2040-01-03T15:45:00Z');
  const lookup = (userId: string) =>
    db.notice.findMany({ where: { lessonId: id, userId }, orderBy: { slot: 'asc' } });
  await deliver(send);
  assert.match(sent[0], /21:00/);
  await remind(events, before - 1);
  assert.equal((await lookup(teacher)).length, 0);
  await Promise.all([remind(events, before), remind(events, before)]);
  assert.equal((await lookup(teacher)).length, 1);
  assert.equal((await lookup(student)).length, 2);
  assert.equal(
    (await t('lessons/' + id, { ...input, action: 'move', startsAt: '2040-01-03T20:00' }, 'PATCH')).code,
    200,
  );
  assert.equal((await lookup(teacher)).length, 0);
  await deliver(send, before);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /22:00/);
  const later = before + 3600000;
  await remind(events, later);
  await deliver(async () => {
    throw new Error('Временный сбой');
  }, later);
  await deliver(send, later + 1);
  assert.equal(sent.length, 2);
  await Promise.all([deliver(send, later + 120000), deliver(send, later + 120000)]);
  assert.equal(sent.length, 3);
  assert.match(sent[2], /скоро|через|минут/i);
  await remind(events, later + 900000);
  await remind(events, later + 901000);
  assert.deepEqual((await lookup(teacher)).map((n) => n.event).sort(), ['before', 'start']);
  assert.equal((await t('lessons/' + id, { action: 'cancel' }, 'PATCH')).code, 200);
  await deliver(send, later + 910000);
  assert.equal(sent.length, 4);
  assert.match(sent[3], /отмен/i);
  await remind(events, later + 911000);
  assert.equal((await lookup(teacher)).length, 0);
  assert.ok((await s('workspace')).data.notices.every((n: object) => !('sendAt' in n || 'dedup' in n)));
  await db.telegramAccount.delete({ where: { userId: student } });
});

test('Разовый урок · конкурентный вход без аккаунта, изоляция одной доски и закрытие', async () => {
  const { t, s, pairId } = await createPair();
  const data = { title: 'Пробное занятие', seats: 1, hours: null };
  assert.equal((await s('quick', data)).code, 403);
  assert.equal((await t('quick', { ...data, seats: 5 })).code, 400);
  const added = await t('quick', data);
  assert.equal(added.code, 200);
  const { id, key, expiresAt } = added.data;
  assert.equal(expiresAt, null);
  assert.ok(key && id);
  const [a, b] = [client(), client()];
  assert.equal((await a('quick')).code, 401);
  assert.equal((await s('quick')).code, 403);
  assert.equal((await t('quick')).data[0].key, key);
  const original = await t('workspace');
  assert.equal(original.data.pairs.length, 1);
  assert.equal(original.data.lessons.length, 0);
  assert.ok(!JSON.stringify(original.data).includes(key));
  const entry = { key, name: 'Ирина' };
  for (const guest of [a, b]) {
    const preview = await guest('quick/preview', { key });
    assert.equal(preview.code, 200);
    assert.ok(!JSON.stringify(preview.data).includes(key));
    assert.equal(preview.data.title, data.title);
    assert.match(preview.header!, /HttpOnly/);
  }
  const joins = await Promise.all([a('quick/join', entry), b('quick/join', entry)]);
  assert.deepEqual(joins.map((v) => v.code).sort(), [200, 409]);
  const guest = joins[0].code === 200 ? a : b;
  const outsider = guest === a ? b : a;
  assert.notEqual((await outsider('rooms/' + id)).code, 200);
  assert.equal((await guest('quick/join', entry)).data.id, id);
  const info = (await guest('rooms/' + id)).data;
  assert.equal(info.guest.name, 'Ирина');
  assert.ok(!JSON.stringify(info).includes(key));
  assert.equal((await t('rooms/' + id)).data.peer.name, 'Ирина');
  assert.notEqual(
    (
      await t('lessons', {
        title: 'Нет',
        pairId: info.lesson.pairId,
        startsAt: '2039-10-10T12:00',
        duration: 60,
      })
    ).code,
    200,
  );
  assert.equal((await guest('workspace')).code, 401);
  assert.equal((await guest('session')).data.me, null);
  assert.equal((await guest('telegram')).code, 401);
  assert.equal((await guest('profile', { name: 'Другое' }, 'PATCH')).code, 401);
  assert.equal((await guest('lessons/' + id, { action: 'finish' }, 'PATCH')).code, 401);
  const other = (
    await t('lessons', { title: 'Личное', pairId, startsAt: '2037-01-01T10:00', duration: 60 })
  ).data[0];
  assert.notEqual((await guest('rooms/' + other.id)).code, 200);
  const cookie = (await guest('session')).cookie;
  const denied = await enter(cookie, other.id, id);
  assert.equal(denied.snapshot.ok, false);
  denied.socket.close();
  const live = await enter(cookie, id, id);
  try {
    assert.equal(live.snapshot.ok, true);
    assert.equal(
      (await live.socket.timeout(3000).emitWithAck('chat', { id: randomUUID(), text: 'Здравствуйте' }))
        .ok,
      true,
    );
    assert.equal((await t('rooms/' + id)).data.messages.length, 1);
    assert.equal((await t('lessons/' + id, { action: 'finish' }, 'PATCH')).code, 200);
    assert.equal((await guest('quick/join', entry)).code, 410);
    assert.notEqual((await guest('rooms/' + id)).code, 200);
    assert.equal((await t('quick')).data[0].key, null);
    assert.equal((await t('rooms/' + id)).data.lesson.status, 'DONE');
  } finally {
    live.socket.close();
  }
});

test('Разовая ссылка · четыре разных гостя, истечение и защита чужого урока', async () => {
  const { t } = await createPair();
  const second = client();
  await second('register', account());
  const { id, key, expiresAt } = (await t('quick', { title: 'Разбор', seats: 4, hours: 3 })).data;
  assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 3 * 3600000) < 60000);
  assert.equal((await second('quick')).data.length, 0);
  assert.notEqual((await second('lessons/' + id, { action: 'finish' }, 'PATCH')).code, 200);
  const visitors = Array.from({ length: 5 }, client);
  for (const guest of visitors) await guest('quick/preview', { key });
  const all = await Promise.all(
    visitors.map((p, i) => p('quick/join', { key, name: 'Гость ' + (i + 1) })),
  );
  assert.deepEqual(all.map((v) => v.code).sort(), [200, 200, 200, 200, 409]);
  const guest = visitors[all.findIndex((v) => v.code === 200)];
  const roster = (await guest('rooms/' + id)).data.lesson.students;
  assert.equal(new Set(roster.map((p: { id: string }) => p.id)).size, 4);
  const { db } = await import('../server/database');
  await db.quickLesson.update({
    where: { lessonId: id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await guest('quick/preview', { key })).code, 410);
  assert.notEqual((await guest('rooms/' + id)).code, 200);
  const { expireQuick } = await import('../server/quick');
  await expireQuick(events);
  assert.equal((await t('rooms/' + id)).data.lesson.status, 'DONE');
});

async function incomeOf(t: ReturnType<typeof client>) {
  const response = await t('income');
  assert.equal(response.code, 200);
  return response.data.lessons as import('../lib/types').IncomeLesson[];
}

const lessonPrice = (pairId: string, hourlyKopecks: number | null, minutes = 60) => ({
  pairId,
  hourlyKopecks,
  minutes,
  held: true,
  version: 0,
});

test('Доход · ставка видна только своему преподавателю и фиксируется при завершении', async () => {
  const { t, s, pairId } = await createPair();
  const other = client();
  await other('register', account());
  const path = 'income/rates/' + pairId;
  const rate = { minutes: 120, hourlyKopecks: 153045, version: 0 };
  assert.equal((await client()('income')).code, 401);
  assert.equal((await s('income')).code, 403);
  for (const invalid of [
    { minutes: 9 },
    { minutes: 301 },
    { hourlyKopecks: -1 },
    { hourlyKopecks: 1.1 },
    { hourlyKopecks: 1000000000 },
  ])
    assert.equal((await t(path, { ...rate, ...invalid }, 'PATCH')).code, 400);
  const writes = await Promise.all([t(path, rate, 'PATCH'), t(path, rate, 'PATCH')]);
  assert.deepEqual(writes.map((r) => r.code).sort(), [200, 409]);
  const saved = (await t('workspace')).data.pairs[0].rate;
  assert.deepEqual(saved, { ...rate, version: 1 });
  const planned = await t('lessons', {
    ...groupPlan,
    startsAt: '2099-01-10T12:00',
    duration: 90,
    pairId,
  });
  const id = planned.data[0].id;
  assert.deepEqual(await incomeOf(t), []);
  const finish = () => t('lessons/' + id, { action: 'finish' }, 'PATCH');
  const completed = await Promise.all([finish(), finish()]);
  assert.deepEqual(completed.map((r) => r.code).sort(), [200, 409]);
  const report = await incomeOf(t);
  assert.equal(report.length, 1);
  const [lesson] = report;
  assert.equal(lesson.id, id);
  assert.equal(lesson.startsAt, (await t('workspace')).data.lessons[0].finishedAt);
  const [seat] = lesson.seats;
  assert.equal(seat.pairId, pairId);
  assert.equal(seat.minutes, 90);
  assert.equal(seat.hourlyKopecks, rate.hourlyKopecks);
  assert.equal(seat.held, true);
  assert.ok(seat.version > 0);
  assert.deepEqual(await incomeOf(other), []);
  for (const [user, code] of [
    [s, 403],
    [other, 404],
  ] as const) {
    assert.equal((await user(path, { ...saved, hourlyKopecks: 0 }, 'PATCH')).code, code);
    const change = { ...lessonPrice(pairId, 0), version: seat.version };
    assert.equal(
      (await user('income/lessons/' + id, { revision: lesson.revision, seats: [change] }, 'PATCH')).code,
      code,
    );
  }
  for (const route of ['workspace', 'rooms/' + id]) {
    const response = await s(route);
    assert.equal(response.code, 200);
    assert.doesNotMatch(JSON.stringify(response.data), /"rate":|"hourlyKopecks":|"income":/);
  }
  assert.equal(
    (await t(path, { ...saved, hourlyKopecks: 250000, applyMissing: true }, 'PATCH')).code,
    200,
  );
  assert.deepEqual(await incomeOf(t), report);
});

test('Доход · истёкший урок ждёт отметки, будущие и отменённые исключены, пропуск можно исправить', async () => {
  const { t, pairId } = await createPair();
  const [past, cancelled] = (
    await t('lessons', { ...groupPlan, pairId, startsAt: '2020-01-10T12:00', count: 2 })
  ).data;
  const [future] = (await t('lessons', { ...groupPlan, pairId, startsAt: '2099-02-01T10:00' })).data;
  assert.equal((await t('lessons/' + cancelled.id, { action: 'cancel' }, 'PATCH')).code, 200);
  const rows = await incomeOf(t);
  assert.deepEqual(
    rows.map((l) => l.id),
    [past.id],
  );
  assert.equal(rows[0].seats[0].held, null);
  const seat = lessonPrice(pairId, 123400, 40);
  let revision = rows[0].revision;
  const mark = (id: string, entry = seat) =>
    t('income/lessons/' + id, { revision, seats: [entry] }, 'PATCH');
  for (const id of [future.id, cancelled.id]) assert.equal((await mark(id)).code, 409);
  for (const invalid of [{ minutes: 0 }, { minutes: 1441 }, { minutes: 60.5 }, { hourlyKopecks: -1 }])
    assert.equal((await mark(past.id, { ...seat, ...invalid })).code, 400);
  assert.equal((await mark(past.id, { ...seat, held: false })).code, 200);
  const [skipRow] = await incomeOf(t);
  const skipped = skipRow.seats[0];
  revision = skipRow.revision;
  assert.equal(skipped.held, false);
  assert.equal((await mark(past.id, { ...seat, version: skipped.version })).code, 200);
  const move = { action: 'move', ...groupPlan, startsAt: '2020-01-11T12:00' };
  for (const change of [move, { action: 'cancel' }])
    assert.equal((await t('lessons/' + past.id, change, 'PATCH')).code, 409);
  assert.equal((await t('lessons/' + past.id, { action: 'finish' }, 'PATCH')).code, 200);
  const [final] = await incomeOf(t);
  assert.equal(final.startsAt, past.startsAt);
  assert.equal(final.seats[0].held, true);
  assert.equal(final.seats[0].minutes, seat.minutes);
  assert.equal(final.seats[0].hourlyKopecks, seat.hourlyKopecks);
});

test('Доход · в группе цены и посещение индивидуальны, при конфликте весь урок остаётся без изменений', async () => {
  const {
    t,
    pairIds: [a, b, outsider],
  } = await makeClass();
  const rate = (pairId: string, hourlyKopecks: number, version = 0, applyMissing = false) =>
    t('income/rates/' + pairId, { minutes: 60, hourlyKopecks, version, applyMissing }, 'PATCH');
  assert.equal((await rate(a, 0)).code, 200);
  const [group] = (await t('lessons', { ...groupPlan, pairIds: [a, b] })).data;
  assert.equal((await t('lessons/' + group.id, { action: 'finish' }, 'PATCH')).code, 200);
  const prices = async () => (await incomeOf(t))[0].seats;
  const initial = await prices();
  assert.equal(initial.length, 2);
  assert.equal(initial.find((s) => s.pairId === a)?.hourlyKopecks, 0);
  assert.equal(initial.find((s) => s.pairId === b)?.hourlyKopecks, null);
  assert.ok(initial.every((s) => s.held === true));
  assert.equal((await rate(b, 85000)).code, 200);
  assert.deepEqual(await prices(), initial);
  assert.equal((await rate(b, 95000, 1, true)).code, 200);
  const priced = await prices();
  const one = {
    ...lessonPrice(a, 70000),
    version: priced.find((s) => s.pairId === a)!.version,
    held: false,
  };
  const two = { ...lessonPrice(b, 135000, 75), version: priced.find((s) => s.pairId === b)!.version };
  assert.equal(priced.find((s) => s.pairId === b)?.hourlyKopecks, 95000);
  const { revision } = (await incomeOf(t))[0];
  const save = (...seats: (typeof one)[]) =>
    t('income/lessons/' + group.id, { revision, seats }, 'PATCH');
  for (const invalid of [[one], [one, one], [one, lessonPrice(outsider, 0)]])
    assert.equal((await save(...invalid)).code, 400);
  assert.equal((await save(one, { ...two, version: two.version - 1 })).code, 409);
  assert.deepEqual(await prices(), priced);
  assert.equal((await save(one, two)).code, 200);
  const adjusted = await prices();
  assert.equal(adjusted.find((s) => s.pairId === a)?.held, false);
  assert.equal(adjusted.find((s) => s.pairId === b)?.hourlyKopecks, two.hourlyKopecks);
  assert.equal(adjusted.find((s) => s.pairId === b)?.minutes, two.minutes);
  const [next] = (await t('lessons', { ...groupPlan, pairIds: [a, b], startsAt: '2021-06-08T10:00' }))
    .data;
  assert.equal((await t('lessons/' + next.id, { action: 'finish' }, 'PATCH')).code, 200);
  const { seats } = (await incomeOf(t)).find((l) => l.id === next.id)!;
  assert.equal(seats.find((s) => s.pairId === a)?.hourlyKopecks, 0);
  assert.equal(seats.find((s) => s.pairId === b)?.hourlyKopecks, 95000);
  assert.ok(seats.every((s) => s.held === true && s.minutes === groupPlan.duration));
});

test('Доход · старая форма не отмечает урок после переноса или смены ставки', async () => {
  const { t, pairId } = await createPair();
  const [past] = (await t('lessons', { ...groupPlan, pairId, startsAt: '2021-08-03T19:00' })).data;
  const [first] = await incomeOf(t);
  const save = (revision: string) =>
    t('income/lessons/' + past.id, { revision, seats: [lessonPrice(pairId, 123456)] }, 'PATCH');
  assert.equal(
    (
      await t(
        'lessons/' + past.id,
        { ...groupPlan, action: 'move', startsAt: '2021-08-04T20:00', duration: 120 },
        'PATCH',
      )
    ).code,
    200,
  );
  assert.equal((await save(first.revision)).code, 409);
  const [second] = await incomeOf(t);
  assert.equal(
    (await t('income/rates/' + pairId, { version: 0, minutes: 120, hourlyKopecks: 250000 }, 'PATCH'))
      .code,
    200,
  );
  assert.equal((await save(second.revision)).code, 409);
  const [latest] = await incomeOf(t);
  assert.equal(latest.seats[0].held, null);
  assert.equal(latest.seats[0].minutes, 120);
  assert.equal(latest.seats[0].hourlyKopecks, 250000);
});

test('Доход · при одновременном завершении и заполнении цен учитывается только проведённый урок', async () => {
  const { t, pairId } = await createPair();
  const [missed, lesson] = (
    await t('lessons', { ...groupPlan, pairId, startsAt: '2021-10-10T12:00', count: 2 })
  ).data;
  const seats = [{ ...lessonPrice(pairId, null), held: false }];
  const { revision } = (await incomeOf(t)).find((l) => l.id === missed.id)!;
  assert.equal((await t('income/lessons/' + missed.id, { revision, seats }, 'PATCH')).code, 200);
  const rate = { minutes: 120, hourlyKopecks: 162500, version: 0, applyMissing: true };
  const writes = await Promise.all([
    t('lessons/' + lesson.id, { action: 'finish' }, 'PATCH'),
    t('income/rates/' + pairId, rate, 'PATCH'),
  ]);
  assert.deepEqual(
    writes.map((r) => r.code),
    [200, 200],
  );
  const report = await incomeOf(t);
  assert.equal(report.length, 2);
  assert.equal(report.find((l) => l.id === missed.id)?.seats[0].hourlyKopecks, null);
  const paid = report.find((l) => l.id === lesson.id)!.seats;
  assert.equal(paid.length, 1);
  assert.equal(paid[0].held, true);
  assert.equal(paid[0].minutes, lesson.duration);
  assert.equal(paid[0].hourlyKopecks, rate.hourlyKopecks);
});

test('Доход · в разовом уроке учитываются только вошедшие гости, истечение ссылки ждёт отметки', async () => {
  const t = client();
  await t('register', account());
  async function visit() {
    const guest = client();
    const { id, key } = (await t('quick', { title: 'Пробный урок', seats: 4, hours: 2 })).data;
    await guest('quick/preview', { key });
    assert.equal((await guest('quick/join', { key, name: 'Инна' })).code, 200);
    assert.equal((await guest('income')).code, 401);
    return id;
  }
  const empty = (await t('quick', { title: 'Пробный урок без гостей', seats: 2, hours: 2 })).data;
  assert.equal((await t('lessons/' + empty.id, { action: 'finish' }, 'PATCH')).data.hasIncome, false);
  const id = await visit();
  assert.deepEqual(await incomeOf(t), []);
  assert.equal((await t('lessons/' + id, { action: 'finish' }, 'PATCH')).code, 200);
  const [quick] = await incomeOf(t);
  assert.equal(quick.quick, true);
  assert.deepEqual(
    quick.seats.map((s) => s.person.name),
    ['Инна'],
  );
  const [visitor] = quick.seats;
  assert.equal(visitor.held, true);
  assert.equal(visitor.hourlyKopecks, null);
  const seat = { ...lessonPrice(visitor.pairId, 84000, 45), version: visitor.version };
  const rate = { minutes: 45, hourlyKopecks: 84000, version: 0 };
  assert.equal((await t('income/rates/' + visitor.pairId, rate, 'PATCH')).code, 404);
  assert.equal(
    (await t('income/lessons/' + id, { revision: quick.revision, seats: [seat] }, 'PATCH')).code,
    200,
  );
  assert.equal((await incomeOf(t))[0].seats[0].minutes, 45);
  assert.deepEqual((await t('workspace')).data.pairs, []);

  const expired = await visit();
  const { db } = await import('../server/database');
  const { expireQuick } = await import('../server/quick');
  await db.quickLesson.update({
    where: { lessonId: expired },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await expireQuick(events);
  const pending = (await incomeOf(t)).find((l) => l.id === expired)!;
  assert.equal(pending.seats.length, 1);
  assert.equal(pending.seats[0].held, null);
  assert.equal(pending.seats[0].version, 0);
});

const exerciseInput = {
  topic: 'Алгебра',
  title: 'Квадратные уравнения',
  text: 'Найдите корни\n\nx² − 4 = 0',
  assetId: null,
};

test('Библиотека · условия, приватность, редактирование и защита версий', async () => {
  const { t, s } = await createPair();
  const other = client();
  await other('register', account());
  assert.equal((await client()('exercises')).code, 401);
  assert.equal((await s('exercises')).code, 403);
  assert.equal((await s('exercises', exerciseInput)).code, 403);
  for (const invalid of [
    { topic: '  ' },
    { title: '' },
    { text: ' \n' },
    { topic: 'я'.repeat(81) },
    { title: 'a'.repeat(121) },
    { text: '0'.repeat(1401) },
  ])
    assert.equal((await t('exercises', { ...exerciseInput, ...invalid })).code, 400);
  const created = await t('exercises', exerciseInput);
  assert.equal(created.code, 200);
  const { id, version } = created.data;
  assert.equal(created.data.asset, null);
  assert.equal(created.data.pdfPage, null);
  assert.equal(created.data.text, exerciseInput.text);
  assert.ok(version > 0 && Date.parse(created.data.updatedAt));
  assert.deepEqual((await other('exercises')).data.exercises, []);
  const path = 'exercises/' + id;
  const edit = { ...exerciseInput, version, title: 'Корни' };
  for (const [user, code] of [
    [s, 403],
    [other, 404],
  ] as const) {
    assert.equal((await user(path, edit, 'PATCH')).code, code);
    assert.equal((await user(path, { version }, 'DELETE')).code, code);
  }
  const second = await t('exercises', { ...exerciseInput, text: 'a'.repeat(1400) });
  assert.equal(second.code, 200);
  const list = async () => (await t('exercises')).data.exercises;
  assert.deepEqual(await list(), [second.data, created.data]);
  const writes = await Promise.all([t(path, edit, 'PATCH'), t(path, edit, 'PATCH')]);
  assert.deepEqual(writes.map((v) => v.code).sort(), [200, 409]);
  const updated = writes.find((v) => v.code === 200)!.data;
  assert.equal(updated.version, version + 1);
  assert.equal(updated.title, edit.title);
  assert.deepEqual(await list(), [updated, second.data]);
  assert.equal((await t(path, { version }, 'DELETE')).code, 409);
  assert.deepEqual((await t(path, { version: updated.version }, 'DELETE')).data, { ok: true });
  assert.deepEqual(await list(), [second.data]);
});

async function exerciseImage(
  user: ReturnType<typeof client>,
  format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png',
  lesson?: string,
) {
  const { default: sharp } = await import('sharp');
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
    .toFormat(format)
    .toBuffer();
  const image = await fetch(
    origin + '/api/files?name=page.' + format + (lesson ? '&lesson=' + lesson : ''),
    {
      method: 'POST',
      headers: {
        origin,
        cookie: (await user('session')).cookie,
        'Content-Type': 'application/octet-stream',
      },
      body: new Uint8Array(bytes),
    },
  );
  assert.equal(image.status, 200);
  return image.json();
}

test('Библиотека · вложения остаются личными, копия на доске доступна после удаления', async () => {
  const { t, s, pairId } = await createPair();
  const other = client();
  await other('register', account());
  const [lesson, otherLesson] = (await t('lessons', { ...groupPlan, pairId, count: 2 })).data;
  const copy = await exerciseImage(t, 'png', lesson.id);
  const image = await exerciseImage(t);
  const unused = await download(t, image.id);
  assert.match(unused.headers.get('content-disposition')!, /^attachment/);
  const pdf = await uploadText(t, 'document.pdf', '%PDF-1.6\n%%EOF');
  const create = (assetId: string) => t('exercises', { ...exerciseInput, text: '', assetId });
  assert.equal((await create(pdf.data.id)).code, 415);
  assert.equal((await create(copy.id)).code, 403);
  assert.equal((await create((await exerciseImage(s)).id)).code, 403);
  const template = await create(image.id);
  assert.equal(template.code, 200);
  assert.deepEqual(template.data.asset, image);
  const room = await t('rooms/' + otherLesson.id);
  assert.equal(room.code, 200);
  const privateFile = await fetch(origin + '/api/files/' + image.id, {
    headers: { cookie: room.cookie, referer: origin + '/room/' + otherLesson.id },
  });
  assert.equal(privateFile.status, 200);
  assert.match(privateFile.headers.get('content-disposition')!, /^inline/);
  assert.deepEqual(await privateFile.arrayBuffer(), await (await download(s, copy.id)).arrayBuffer());
  assert.equal((await download(other, image.id)).status, 404);
  assert.equal((await download(s, image.id)).status, 404);
  assert.equal((await create(image.id)).code, 403);
  const material = { title: 'Копия', pairId, assetId: image.id };
  const task = { title: 'Задача', pairId, text: '', dueAt: '2099-01-15T16:00', files: [image.id] };
  assert.equal((await t('materials', material)).code, 403);
  assert.equal((await t('tasks', task)).code, 403);
  const path = 'exercises/' + template.data.id;
  let version = template.data.version;
  const badEdit = await t(path, { ...exerciseInput, assetId: copy.id, version }, 'PATCH');
  assert.equal(badEdit.code, 403);
  for (const file of [
    image,
    await exerciseImage(t, 'jpeg'),
    await exerciseImage(t, 'webp'),
    await exerciseImage(t, 'gif'),
  ]) {
    const change = await t(path, { ...exerciseInput, assetId: file.id, version }, 'PATCH');
    assert.equal(change.code, 200);
    assert.deepEqual(change.data.asset, file);
    version = change.data.version;
  }
  assert.equal((await t(path, { version }, 'DELETE')).code, 200);
  assert.equal((await t('materials', material)).code, 403);
  assert.equal((await download(s, copy.id)).status, 200);
  assert.equal((await download(s, image.id)).status, 404);
  assert.deepEqual((await s('workspace')).data.tasks, []);
});

test('Библиотека · одновременная публикация одного файла разрешает только одно назначение', async () => {
  const { t, s, pairId } = await createPair();
  const { id: assetId } = await exerciseImage(t);
  const [exercise, material] = await Promise.all([
    t('exercises', { ...exerciseInput, assetId }),
    t('materials', { title: 'Примеры', pairId, assetId }),
  ]);
  assert.deepEqual([exercise.code, material.code].sort(), [200, 403]);
  assert.equal((await download(s, assetId)).status, exercise.code === 200 ? 404 : 200);
});

test('Библиотека · номер страницы PDF относится только к текущей иллюстрации', async () => {
  const t = client();
  assert.equal((await t('register', account())).code, 200);
  const { id: assetId } = await exerciseImage(t);
  const create = (pdfPage: unknown) => t('exercises', { ...exerciseInput, assetId, pdfPage });
  for (const page of [0, -1, 1.5, 10_000_001, '2']) assert.equal((await create(page)).code, 400);
  assert.equal((await t('exercises', { ...exerciseInput, pdfPage: 1 })).code, 400);
  const created = await create(10_000_000);
  assert.equal(created.code, 200);
  assert.equal(created.data.pdfPage, 10_000_000);
  assert.deepEqual((await t('exercises')).data.exercises, [created.data]);
  const path = 'exercises/' + created.data.id;
  let version = created.data.version;
  const invalid = await t(path, { ...exerciseInput, pdfPage: 1, version }, 'PATCH');
  assert.equal(invalid.code, 400);
  async function change(assetId: string | null, pdfPage?: number | null) {
    const updated = await t(path, { ...exerciseInput, assetId, pdfPage, version }, 'PATCH');
    assert.equal(updated.code, 200);
    version = updated.data.version;
    return updated.data.pdfPage;
  }
  assert.equal(await change(assetId), 10_000_000);
  assert.equal(await change(assetId, null), null);
  assert.equal(await change(assetId, 1), 1);
  const other = await exerciseImage(t);
  assert.equal(await change(other.id), null);
  assert.equal(await change((await exerciseImage(t)).id, 3), 3);
  assert.equal(await change(null), null);
  assert.equal((await t('exercises')).data.exercises[0].pdfPage, null);
});
