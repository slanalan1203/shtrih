import { test, expect, type Page } from '@playwright/test';
import { setupPair } from '../e2e/helpers';

const shapes = '[data-drawings] [data-shape-id]';

async function crosses(page: Page, count: number) {
  await page.getByTestId('canvas').evaluate((svg, count) => {
    function pen(x: number, y: number, down: boolean) {
      svg.dispatchEvent(
        new PointerEvent(down ? 'pointerdown' : 'pointerup', {
          pointerId: 23,
          pointerType: 'pen',
          button: 0,
          buttons: down ? 1 : 0,
          pressure: down ? 0.5 : 0,
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        }),
      );
    }
    for (let i = 0; i < count; i++) {
      const x = 175 + (i % 10) * 46,
        y = 202 + Math.floor(i / 10) * 47;
      pen(x, y, true);
      pen(x + 25, y + 27, false);
      pen(x + 25, y, true);
      pen(x, y + 27, false);
    }
  }, count);
}
const ids = (page: Page) =>
  page.locator(shapes).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-shape-id')));

test('После перезагрузки до первого ответа все 70 быстрых штрихов сохраняются один раз', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  const { id } = await setupPair(page, peer, baseURL!);
  const sent: number[] = [];
  let hold = true;
  try {
    await page.routeWebSocket(/socket\.io\//, (connection) => {
      const server = connection.connectToServer();
      connection.onMessage((frame) => {
        if (typeof frame === 'string' && frame.includes('["board",')) {
          const [, packet] = JSON.parse(frame.slice(frame.indexOf('[')));
          sent.push(Array.isArray(packet) ? packet.length : 1);
          if (hold) return;
        }
        server.send(frame);
      });
    });
    for (const p of [page, peer]) {
      await p.goto('/room/' + id + '/board');
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }
    await crosses(page, 35);
    await expect(page.locator(shapes)).toHaveCount(70);
    const original = await ids(page);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saving');
    await expect(peer.locator('[data-preview] path:first-of-type')).toHaveCount(70);
    expect(sent).toEqual([1]);
    hold = false;
    page.on('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(peer.locator(shapes)).toHaveCount(70);
    await expect(peer.locator('[data-preview] path')).toHaveCount(0);
    expect(sent).toEqual([1, 32, 32, 6]);
    expect(await ids(page)).toEqual(original);
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith('shtrih.board.')),
      ),
    ).toEqual([]);
    await peer.reload();
    await expect(peer.locator(shapes)).toHaveCount(70);
    expect(await ids(peer)).toEqual(original);
  } finally {
    await peer.close();
  }
});

test('Отказ в пакетной записи не теряет остальные линии и не меняет порядок отмены', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  const { id } = await setupPair(page, peer, baseURL!);
  const sent: number[] = [];
  const gate: (() => void)[] = [];
  try {
    await page.routeWebSocket(/socket\.io\//, (connection) => {
      const server = connection.connectToServer();
      connection.onMessage((frame) => {
        const match = typeof frame === 'string' && /^42(\d+)(\["board",.*)$/.exec(frame);
        if (match) {
          const [, packet] = JSON.parse(match[2]);
          sent.push(Array.isArray(packet) ? packet.length : 1);
          if (sent.length === 1) {
            gate.push(() => server.send(frame));
            return;
          }
          if (sent.length === 2 || sent.length === 4) {
            connection.send('43' + match[1] + '[{"ok":false,"error":"Конфликт версий"}]');
            return;
          }
        }
        server.send(frame);
      });
    });
    for (const p of [page, peer]) {
      await p.goto('/room/' + id + '/board');
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }
    await crosses(page, 3);
    await expect(page.locator(shapes)).toHaveCount(6);
    const original = await ids(page);
    await expect.poll(() => gate.length).toBe(1);
    gate.shift()!();
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(peer.locator(shapes)).toHaveCount(5);
    expect(sent).toEqual([1, 5, 1, 1, 1, 1, 1]);
    await expect(peer.locator('[data-preview] path')).toHaveCount(0);
    original.splice(2, 1);
    expect(await ids(page)).toEqual(original);
    expect(await ids(peer)).toEqual(original);
    await page.keyboard.press('Control+z');
    await expect(peer.locator(shapes)).toHaveCount(4);
    expect(await ids(peer)).toEqual(original.slice(0, -1));
  } finally {
    await peer.close();
  }
});
