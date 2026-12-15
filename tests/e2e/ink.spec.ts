import { test, expect } from '@playwright/test';
import { apiPair, checkMedia, closePages, draw } from './helpers';

test('При задержке сохранения штрих остаётся видимым у собеседника до подтверждения сервера', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const gate: (() => void)[] = [];
  try {
    await t.routeWebSocket(/socket\.io\//, (connection) => {
      const server = connection.connectToServer();
      connection.onMessage((frame) => {
        if (typeof frame === 'string' && frame.includes('["board",'))
          gate.push(() => server.send(frame));
        else server.send(frame);
      });
    });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id + '/board')));
    for (const p of [t, s]) await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const ink = '[data-drawings] [data-shape-id] path:first-of-type';
    const provisional = '[data-preview] path:first-of-type';
    await t.mouse.move(275, 230);
    await t.mouse.down();
    await t.mouse.move(422, 310, { steps: 10 });
    await expect(s.locator(provisional)).toHaveCount(1);
    await t.mouse.up();
    await expect.poll(() => gate.length).toBe(1);
    const shape = await t.locator(ink).getAttribute('d');
    await expect(s.locator(provisional)).toHaveAttribute('d', shape!);
    await expect(s.locator(ink)).toHaveCount(0);
    await expect(s.getByTestId('peer-cursor')).toHaveCount(0);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saving');
    await t.mouse.move(280, 330);
    await t.mouse.down();
    await t.mouse.move(420, 211, { steps: 8 });
    await t.mouse.up();
    await expect(s.locator(provisional)).toHaveCount(2);
    gate.shift()!();
    await expect.poll(() => gate.length).toBe(1);
    await expect(s.locator(ink)).toHaveCount(1);
    await expect(s.locator(provisional)).toHaveCount(1);
    gate.shift()!();
    await expect(s.locator(ink)).toHaveCount(2);
    await expect(s.locator(provisional)).toHaveCount(0);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(s.locator(ink).first()).toHaveAttribute('d', shape!);
  } finally {
    for (const send of gate) send();
    await closePages(t, s);
  }
});

test('Повтор после перегрузки хранилища сохраняет обе черты по порядку, без разрыва звонка и дубликатов', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const sent: string[] = [];
  let release = false;
  const marks = '[data-drawings] [data-shape-id]';
  try {
    await t.routeWebSocket(/socket\.io\//, (connection) => {
      const server = connection.connectToServer();
      connection.onMessage((frame) => {
        if (typeof frame === 'string') {
          const match = /^42(\d+)(\["board",.*)$/.exec(frame);
          if (match) {
            const [, command] = JSON.parse(match[2]);
            sent.push(command.id);
            if (!release) {
              connection.send('43' + match[1] + '[{"ok":false,"retryable":true}]');
              return;
            }
          }
        }
        server.send(frame);
      });
    });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await draw(t, 295, 280);
    await t.mouse.move(400, 280);
    await t.mouse.down();
    await t.mouse.move(295, 332, { steps: 5 });
    await t.mouse.up();
    await expect.poll(() => sent.length).toBeGreaterThanOrEqual(2);
    await expect(t.locator(marks)).toHaveCount(2);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saving');
    await expect(t.getByText('Сохранение задерживается.', { exact: false })).toBeVisible();
    await expect(s.locator('[data-preview] path:first-of-type')).toHaveCount(2);
    release = true;
    await expect(s.locator(marks)).toHaveCount(2, { timeout: 10000 });
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(t.getByText('Сохранение задерживается.', { exact: false })).toHaveCount(0);
    expect(new Set(sent.slice(0, -1)).size).toBe(1);
    expect(new Set(sent).size).toBe(2);
    for (const p of [t, s]) {
      await checkMedia(p);
      expect(await p.evaluate(() => window.testConnections.length)).toBe(1);
    }
    await s.reload();
    await expect(s.locator(marks)).toHaveCount(2);
  } finally {
    await closePages(t, s);
  }
});
