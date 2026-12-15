import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { paired, mediaConfig } from '../server/local-turn';
import { createHmac, randomUUID } from 'node:crypto';

test('Внешний TURN получает подписанные временные данные без имени или секрета', () => {
  const saved = { ...process.env };
  try {
    const secret = randomUUID();
    Object.assign(process.env, {
      TURN_SECRET: secret,
      TURN_URL: 'turn:example.org:3478?transport=udp, turn:example.org:3478?transport=tcp',
      TURN_ONLY: 'true',
      STUN_URL: '',
    });
    const end = Date.now() + 240000;
    const conf = () => mediaConfig('lesson', 'teacher', 'socket', end);
    const c = conf();
    assert.equal(c.iceTransportPolicy, 'relay');
    const ice = c.iceServers![0];
    assert.deepEqual(ice.urls, process.env.TURN_URL!.split(', '));
    assert.equal(Number(ice.username!.split(':')[0]), Math.floor(end / 1000));
    assert.equal(ice.credential, createHmac('sha1', secret).update(ice.username!).digest('base64'));
    assert.notEqual(ice.username, conf().iceServers![0].username);
    for (const key of [secret, 'teacher', 'socket', 'lesson'])
      assert.ok(!JSON.stringify(c).includes(key));
  } finally {
    for (const k of ['TURN_SECRET', 'TURN_URL', 'TURN_ONLY', 'STUN_URL']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('Локальный TURN соединяет разных участников одного урока на срок разрешения', () => {
  const teacher = { lesson: 'one', user: 'anna', session: 'session1', expiresAt: 110 };
  const student = { ...teacher, user: 'misha', session: 'session2', expiresAt: 115 };
  assert.ok(paired(teacher, student, 109));
  assert.equal(paired(teacher, student, 110), false);
  assert.equal(paired(teacher, { ...student, lesson: 'other' }, 109), false);
  assert.equal(paired(teacher, { ...student, user: 'anna' }, 109), false);
  assert.equal(paired(undefined, student, 109), false);
  assert.equal(paired({ ...teacher, link: 'direct' }, { ...student, link: 'class' }, 109), false);
  assert.equal(paired({ ...teacher, link: 'class' }, { ...student, link: 'class' }, 109), true);
  assert.equal(paired(teacher, undefined, 109), false);
});
