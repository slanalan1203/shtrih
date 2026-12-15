import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { localPeer, portNumber, privateAddress } from '../scripts/ipad/network';

test('Подключение iPad только из той же приватной IPv4-подсети', () => {
  const wifi = { address: '192.168.10.5', netmask: '255.255.255.0' };
  assert.equal(localPeer('192.168.10.11', wifi), true);
  assert.equal(localPeer('192.168.11.11', wifi), false);
  for (const a of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.1'])
    assert.ok(privateAddress(a));
  for (const a of [
    '172.15.0.1',
    '172.32.0.1',
    '192.169.1.2',
    '127.0.0.1',
    '169.254.1.1',
    '0.0.0.0',
    '::1',
    '::ffff:192.168.10.11',
    '192.168.10.300',
  ]) {
    assert.equal(privateAddress(a), false);
    assert.equal(localPeer(a, wifi), false);
  }
  assert.equal(portNumber('8443'), 8443);
  for (const x of ['443', '0', '65536', '80.44', '5e3', '']) assert.throws(() => portNumber(x));
});
