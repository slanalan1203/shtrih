import { test, expect } from '@playwright/test';
import { setupPair } from '../e2e/helpers';

type Counts = {
  input: number;
  frames: number;
  live: number;
  max: number;
  finished: number;
  writes: number;
};
declare global {
  interface Window {
    dispatchingInk: boolean;
    strokeNetwork: Counts;
  }
}
const marks = '[data-drawings] [data-shape-id]';

test('Онлайн · сеть не сериализует штрихи в обработчике пера, длинный предпросмотр ограничен, оригинал точный', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  const errors: string[] = [];
  try {
    for (const p of [page, peer]) p.on('pageerror', (e) => errors.push(e.message));
    const { id } = await setupPair(page, peer, baseURL!);
    await page.addInitScript(() => {
      const m = (window.strokeNetwork = {
        input: 0,
        frames: 0,
        live: 0,
        max: 0,
        finished: 0,
        writes: 0,
      });
      const encoder = JSON.stringify;
      JSON.stringify = function (...args: Parameters<typeof encoder>) {
        const [value] = args;
        if (window.dispatchingInk && Array.isArray(value) && ['cursor', 'board'].includes(value[0]))
          m.input++;
        return encoder(...args);
      } as typeof encoder;
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === 'string') {
          const match = /^42\d*(\["(?:board|cursor)",.*)$/.exec(data);
          if (match) {
            const [type, body] = JSON.parse(match[1]);
            m.frames++;
            if (type === 'board') m.writes++;
            else if (body?.inkId) m.finished++;
            else if (body?.preview?.type === 'pen') {
              m.live++;
              m.max = Math.max(m.max, body.preview.points.length);
            }
          }
        }
        return send.call(this, data);
      };
    });
    const waiting: Array<() => void> = [];
    let blocked = true;
    await page.routeWebSocket(/socket\.io\//, (socket) => {
      const upstream = socket.connectToServer();
      socket.onMessage((frame) => {
        if (blocked && typeof frame === 'string' && frame.includes('["board",'))
          waiting.push(() => upstream.send(frame));
        else upstream.send(frame);
      });
    });
    await Promise.all([page, peer].map((p) => p.goto('/room/' + id + '/board')));
    for (const p of [page, peer])
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const result = await page.getByTestId('canvas').evaluate(async (svg) => {
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      function pen(phase: string, x: number, y: number) {
        window.dispatchingInk = true;
        try {
          svg.dispatchEvent(
            new PointerEvent('pointer' + phase, {
              bubbles: true,
              cancelable: true,
              pointerType: 'pen',
              pointerId: 3,
              isPrimary: true,
              button: phase === 'move' ? -1 : 0,
              buttons: phase === 'up' ? 0 : 1,
              pressure: phase === 'up' ? 0 : 0.5,
              clientX: x,
              clientY: y,
            }),
          );
        } finally {
          window.dispatchingInk = false;
        }
      }
      pen('down', 150, 340);
      for (let i = 1; i <= 640; i++) {
        pen('move', 150 + i, 340 + Math.sin(i / 25) * 65);
        if (i % 20 === 0) await frame();
      }
      pen('up', 790, 340 + Math.sin(640 / 25) * 65);
      for (let i = 0; i < 20; i++) {
        const x = 184 + (i % 10) * 49,
          y = 501 + Math.floor(i / 10) * 70;
        pen('down', x, y);
        pen('up', x + 30, y + 34);
        pen('down', x + 30, y);
        pen('up', x, y + 34);
        await frame();
      }
      return window.strokeNetwork.input;
    });
    await expect(page.locator(marks)).toHaveCount(41);
    await expect.poll(() => waiting.length).toBe(1);
    await expect(peer.locator('[data-preview] [data-ink="pressure"]')).toHaveCount(41);
    const stats = await page.evaluate(() => window.strokeNetwork);
    console.log('Перо и сеть', JSON.stringify(stats));
    const full = await page
      .locator(marks + ' path[stroke="transparent"]')
      .first()
      .getAttribute('d');
    expect(full!.split('Q').length).toBeGreaterThan(600);
    expect(await peer.locator('[data-preview] [data-ink="pressure"]').first().getAttribute('d')).toBe(
      await page
        .locator(marks + ' [data-ink="pressure"]')
        .first()
        .getAttribute('d'),
    );
    blocked = false;
    for (const release of waiting) release();
    await expect(peer.locator(marks)).toHaveCount(41);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await peer.reload();
    await expect(peer.locator(marks)).toHaveCount(41);
    expect(
      await peer
        .locator(marks + ' path[stroke="transparent"]')
        .first()
        .getAttribute('d'),
    ).toEqual(full);
    expect(stats.finished).toBe(41);
    expect(stats.live).toBeGreaterThan(0);
    expect(result).toBe(0);
    expect(stats.max).toBeLessThanOrEqual(96);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Одна и та же доска · быстрые Х при потере сети, одновременной правке ученика и возврате связи', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  let offline = false;
  let cut: (() => Promise<void>) | undefined;
  const errors: string[] = [];
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    for (const p of [page, peer]) p.on('pageerror', (err) => errors.push(err.message));
    await page.routeWebSocket(/socket\.io\//, (socket) => {
      cut = () => socket.close({ code: 1001 });
      if (offline) return cut();
      socket.connectToServer();
    });
    await Promise.all([page, peer].map((p) => p.goto('/room/' + id + '/board')));
    const status = page.locator('.classroom');
    for (const p of [page, peer])
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const write = (tab: typeof page, row: number, count: number) =>
      tab.getByTestId('canvas').evaluate(
        async (svg, { row, count }) => {
          function draw(x: number, y: number, dx: number) {
            for (const end of [false, true])
              svg.dispatchEvent(
                new PointerEvent(end ? 'pointerup' : 'pointerdown', {
                  pointerType: 'pen',
                  pointerId: 5,
                  isPrimary: true,
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                  buttons: end ? 0 : 1,
                  pressure: end ? 0 : 0.6,
                  clientX: x + (end ? dx : 0),
                  clientY: y + (end ? 25 : 0),
                }),
              );
          }
          for (let i = 0; i < count; i++) {
            const x = 152 + (i % 12) * 44,
              y = 180 + row * 90 + Math.floor(i / 12) * 36;
            draw(x, y, 25);
            draw(x + 25, y, -25);
            if (i % 3 === 0)
              await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          }
        },
        { row, count },
      );
    await write(page, 0, 8);
    await expect(page.locator(marks)).toHaveCount(16);
    await expect(status).toHaveAttribute('data-sync', 'saved');
    offline = true;
    await cut!();
    await page.context().setOffline(true);
    await expect(status).toHaveAttribute('data-sync', 'offline');
    await Promise.all([write(page, 1, 24), write(peer, 2, 1)]);
    await expect(page.locator(marks)).toHaveCount(64);
    await expect(peer.locator(marks)).toHaveCount(18);
    offline = false;
    await page.context().setOffline(false);
    await write(page, 3, 8);
    await expect(status).toHaveAttribute('data-sync', 'saved', { timeout: 20000 });
    await write(page, 4, 10);
    await expect(status).toHaveAttribute('data-sync', 'saved');
    const records = (tab: typeof page) =>
      tab
        .locator(marks)
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute('data-shape-id') + ':' + el.innerHTML).sort(),
        );
    for (const p of [page, peer]) await expect(p.locator(marks)).toHaveCount(102);
    const full = await records(page);
    expect(new Set(full).size).toBe(102);
    expect(await records(peer)).toEqual(full);
    await peer.reload();
    await expect(peer.locator(marks)).toHaveCount(102);
    expect(await records(peer)).toEqual(full);
    expect(errors).toEqual([]);
  } finally {
    await page.context().setOffline(false);
    await peer.close();
  }
});
