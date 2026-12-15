import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export type Interface = { address: string; netmask: string };
export function privateAddress(address: string) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
export function localPeer(peer: string | undefined, link: Interface) {
  if (link.address === '127.0.0.1') return peer === link.address;
  if (!peer || !privateAddress(peer) || !privateAddress(link.address) || !isIPv4(link.netmask))
    return false;
  const bytes = peer.split('.').map(Number),
    device = link.address.split('.').map(Number);
  return link.netmask
    .split('.')
    .map(Number)
    .every((m, i) => (bytes[i] & m) === (device[i] & m));
}
export function chooseInterface(selected?: string) {
  const links = Object.entries(networkInterfaces()).flatMap(([name, items]) =>
    (items || [])
      .filter(
        (i) =>
          !i.internal &&
          privateAddress(i.address) &&
          (selected ? i.address === selected : /^(en\d+|eth\d+|wlan\d+|wl[px]\w+)$/.test(name)),
      )
      .map((i) => ({ address: i.address, netmask: i.netmask })),
  );
  if (links.length !== 1) {
    throw new Error(
      links.length
        ? 'Несколько локальных адресов. Укажите адрес Wi‑Fi в IPAD_ADDRESS в .env.'
        : 'Не найден частный IPv4-адрес. Проверьте подключение к Wi‑Fi и IPAD_ADDRESS.',
    );
  }
  return links[0];
}
export function portNumber(value: string) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(n) || n < 1024 || n > 65535)
    throw new Error('Проверьте номер порта.');
  return n;
}
