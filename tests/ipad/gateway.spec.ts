import { test, expect } from '@playwright/test';
import jsQR from 'jsqr';
import sharp from 'sharp';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { X509Certificate } from 'node:crypto';
import { get } from 'node:https';
import { localIdentity } from '../../scripts/ipad/identity';
import { gateway } from '../../scripts/ipad/gateway';
import { setupPair, draw } from '../e2e/helpers';

test('Вход по PIN через локальный HTTPS, защищённая сессия и общая доска через WSS', async ({
  browser,
  baseURL,
  page,
}) => {
  const identity = localIdentity('.data/ipad-gateway-test', '127.0.0.1');
  const { server, pin, origin, stop } = gateway({
    identity,
    link: { address: '127.0.0.1', netmask: '255.0.0.0' },
    host: '127.0.0.1:3456',
    upstreamHost: '127.0.0.1',
    upstreamPort: Number(new URL(baseURL!).port),
  });
  const peer = await browser.newPage({ baseURL, hasTouch: true, ignoreHTTPSErrors: true });
  const guest = await browser.newPage({ baseURL: origin, hasTouch: true, ignoreHTTPSErrors: true });
  try {
    server.listen(3456, '127.0.0.1');
    await once(server, 'listening');
    const read = (headers: Record<string, string>) =>
      new Promise<number | undefined>((resolve, reject) => {
        get(
          origin + '/api/session',
          { ca: new X509Certificate(identity.ca!).toString(), headers },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        ).once('error', reject);
      });
    expect(await read({})).toBe(403);
    expect(await read({ accept: 'text/html', host: '127.0.0.1:53456' })).toBe(403);
    expect(await read({ accept: 'text/html', origin: 'https://example.org' })).toBe(403);
    expect(await read({ accept: 'text/html' })).toBe(200);
    await guest.goto('/');
    const unlock = async (p: typeof page, code: string) => {
      await p.getByLabel('Код доступа').fill(code);
      await p.getByRole('button', { name: 'Продолжить' }).tap();
    };
    await unlock(guest, pin === '10000000' ? '20000000' : '10000000');
    await expect(guest.getByRole('alert')).toContainText('Код не подошёл');
    await unlock(guest, pin);
    await guest.getByRole('button', { name: 'Ученик', exact: true }).tap();
    await expect(guest.getByRole('heading', { level: 1 })).toContainText('Сегодня');
    const cookies = await guest.context().cookies(origin);
    for (const name of ['shtrih.sid', '__Host-shtrih-device']) {
      const c = cookies.find((v) => v.name === name);
      expect(c?.httpOnly).toBe(true);
      expect(c?.secure).toBe(true);
    }
    const { id, pupilProfile } = await setupPair(page, peer, baseURL!);
    for (const p of [page, peer])
      await p.addInitScript(() =>
        Object.defineProperty(navigator, 'mediaDevices', { value: undefined }),
      );
    await page.goto('/room/' + id);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const roomUrl = origin + '/room/' + id;
    const sockets: string[] = [];
    peer.on('websocket', (ws) => sockets.push(ws.url()));
    await peer.goto(roomUrl);
    await unlock(peer, pin);
    await expect(peer.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    expect(peer.url()).toBe(roomUrl);
    expect(sockets.some((u) => u.startsWith('wss://127.0.0.1:3456/socket.io/'))).toBe(true);
    await peer.getByLabel('Режим занятия').tap();
    await peer.getByRole('button', { name: 'Подключить планшет' }).tap();
    const qr = peer.getByRole('img', { name: 'QR-код доски занятия' });
    await expect(qr).toBeVisible();
    if (process.env.VISUAL_DIR)
      await peer.screenshot({
        path: resolve(process.env.VISUAL_DIR, 'connect-qr.png'),
        scale: 'css',
        animations: 'disabled',
      });
    const { data, info } = await sharp(await qr.screenshot())
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const scanned = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    expect(scanned?.data).toBe(roomUrl + '/board');
    // A code does not grant access and never contains a session or the local PIN.
    await guest.goto(scanned!.data);
    await expect(guest.getByText('Занятие недоступно')).toBeVisible();
    const tablet = await browser.newPage({ baseURL: origin, hasTouch: true, ignoreHTTPSErrors: true });
    try {
      await tablet.addInitScript(() =>
        Object.defineProperty(navigator, 'mediaDevices', { value: undefined }),
      );
      await tablet.goto(scanned!.data);
      await unlock(tablet, pin);
      await tablet.getByLabel('Электронная почта').fill(pupilProfile.email);
      await tablet.getByLabel('Пароль', { exact: true }).fill(pupilProfile.password);
      await tablet.getByRole('button', { name: 'Войти', exact: true }).tap();
      await expect(tablet.locator('.classroom')).toHaveAttribute('data-paired', 'true');
      await expect(tablet.locator('.classroom')).toHaveAttribute('data-device', 'board');
      await expect(tablet.locator('.video-stack,video,audio,.room-warning')).toHaveCount(0);
      await expect(peer.getByRole('dialog')).toHaveCount(0);
      await expect(peer.locator('.classroom')).toHaveAttribute('data-layout', 'mixed');
      await expect(peer.getByTestId('canvas')).toBeVisible();
      await draw(tablet, 280, 250, 'Карандаш');
      await expect(peer.locator('[data-shape-id]')).toHaveCount(1);
      await expect(page.locator('[data-shape-id]')).toHaveCount(1);
      await tablet.getByLabel('Отменить действие').tap();
      await expect(page.locator('[data-shape-id]')).toHaveCount(0);
    } finally {
      await tablet.close();
    }
    await expect(peer.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    await draw(page, 180, 230, 'Эллипс');
    await expect(peer.locator('[data-shape-id]')).toHaveCount(1);
    await draw(peer, 320, 350, 'Линия');
    await expect(page.locator('[data-shape-id]')).toHaveCount(2);
    await peer.reload();
    await expect(peer.locator('[data-shape-id]')).toHaveCount(2);
    expect(
      (
        await peer.request.get(origin + '/api/workspace', { headers: { Origin: 'https://example.org' } })
      ).status(),
    ).toBe(403);
    expect((await peer.request.get(origin + '/api/workspace')).status()).toBe(200);
  } finally {
    await Promise.all([peer.close(), guest.close()]);
    stop();
  }
});
