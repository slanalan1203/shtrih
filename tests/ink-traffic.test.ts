import assert from 'node:assert/strict';
import test from 'node:test';
import { InkTraffic } from '../components/room/ink-traffic';

test('Полученные изменения попадают в историю до закрытия урока, старые не переживают разрыв', (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const calls: string[] = [];
  const queue = new InkTraffic(
    () => calls.push('cursor'),
    () => calls.push('write'),
  );
  queue.writing();
  queue.receive(() => calls.push('board'));
  queue.receive(() => calls.push('ack'));
  assert.equal(calls.length, 0);
  queue.flushReceived();
  queue.flushReceived();
  assert.deepEqual(calls, ['board', 'ack']);
  queue.writing();
  queue.receive(() => calls.push('stale'));
  queue.reset();
  queue.flushReceived();
  queue.receive(() => calls.push('fresh'));
  assert.deepEqual(calls, ['board', 'ack', 'fresh']);
});
