import { test, expect } from '@playwright/test';
import { apiPair, closePages } from './helpers';

test('Поток событий пера через Chromium, переменный нажим, захват и снятие указателя', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    for (const p of [t, s]) await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const canvas = t.getByTestId('canvas');
    const box = (await canvas.boundingBox())!;
    const client = await t.context().newCDPSession(t);
    const pen = (
      type: 'mouseMoved' | 'mousePressed' | 'mouseReleased',
      x: number,
      force: number,
      y = 215,
    ) =>
      client.send('Input.dispatchMouseEvent', {
        pointerType: 'pen',
        type,
        x: box.x + x,
        y: box.y + y,
        button: type === 'mouseMoved' ? 'none' : 'left',
        buttons: type === 'mouseReleased' || force === 0 ? 0 : 1,
        clickCount: 1,
        force,
        tiltX: 15,
        tiltY: 5,
      });
    await pen('mouseMoved', 238, 0);
    await expect(t.locator('.pen-tip')).toBeVisible();
    await pen('mousePressed', 240, 0.06);
    for (let i = 1; i <= 12; i++) await pen('mouseMoved', 240 + i * 10, i / 12);
    await pen('mouseReleased', 360, 0);
    await expect(t.getByLabel('Настройки Apple Pencil')).toBeVisible();
    const path = '[data-drawings] [data-ink=pressure]';
    await expect(s.locator(path)).toHaveCount(1);
    const outline = await t.locator(path).getAttribute('d');
    await expect(s.locator(path)).toHaveAttribute('d', outline!);
    const radii = Array.from(outline!.matchAll(/ A([0-9.]+) /g), (m) => Number(m[1]));
    expect(radii).toHaveLength(2);
    expect(radii[0]).toBeGreaterThan(radii[1] * 2);
    await expect(s.getByTestId('peer-cursor')).toHaveCount(0, { timeout: 2000 });
    await pen('mousePressed', 440, 0.6);
    // A very fast second stroke has no intermediate movement event.
    await pen('mouseReleased', 480, 0, 249);
    await expect(s.locator(path)).toHaveCount(2, { timeout: 3000 });
    const bounds = await s.locator(path).last().boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(40);
    expect(bounds?.height).toBeGreaterThanOrEqual(34);
    await t.getByLabel('Отменить действие').click();
    await expect(s.locator(path)).toHaveCount(1);
    await s.reload();
    await expect(s.locator(path)).toHaveAttribute('d', outline!);
  } finally {
    await closePages(t, s);
  }
});
