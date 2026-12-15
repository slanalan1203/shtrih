import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { setupPair } from '../e2e/helpers';

test('Письмо на iPad · группировка 600 измерений, непрерывная линия и совпадение контура до и после сохранения', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await page.setViewportSize({ width: 1194, height: 834 });
    await Promise.all([page, peer].map((p) => p.goto('/room/' + id + '/board')));
    for (const p of [page, peer])
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.getByLabel('Цвет и толщина').tap();
    await page.getByLabel('Толщина 6').tap();
    await page.getByLabel('Цвет и толщина').tap();
    const result = await page.getByTestId('canvas').evaluate(async (svg) => {
      const x = 214,
        y = 330;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const make = (phase: string, i: number) =>
        new PointerEvent('pointer' + phase, {
          pointerId: 5,
          pointerType: 'pen',
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          buttons: phase === 'up' ? 0 : 1,
          button: phase === 'move' ? -1 : 0,
          clientX: x + i,
          clientY: y + Math.round(Math.sin(i / 15) * 44) + 0.26 * Math.sin(i),
          pressure: phase === 'up' ? 0 : 0.54 + 0.22 * Math.sin(i / 28),
          tiltX: 18,
          tiltY: 4,
        });
      const path = svg.querySelector('[data-live-ink]')!;
      await frame();
      let paintCount = 0,
        layerChanges = 0;
      const live = new MutationObserver((records) => {
        paintCount += records.length;
      });
      live.observe(path, { attributes: true, attributeFilter: ['d'] });
      const saved = new MutationObserver((records) => {
        layerChanges += records.length;
      });
      saved.observe(svg.querySelector('[data-drawings]')!, {
        subtree: true,
        attributes: true,
        childList: true,
      });
      const heights: number[] = [];
      const times: number[] = [];
      let previous = performance.now();
      svg.dispatchEvent(make('down', 0));
      for (let f = 0; f < 40; f++) {
        // Each event is a summary. Replaying a summary after its samples would backtrack.
        for (let e = 0; e < 3; e++) {
          const start = f * 15 + e * 5;
          const event = make('move', start + 2);
          const samples = Array.from({ length: 5 }, (_, i) => make('move', start + i + 1));
          Object.defineProperty(event, 'getCoalescedEvents', { value: () => samples });
          svg.dispatchEvent(event);
        }
        await frame();
        const now = performance.now();
        times.push(now - previous);
        previous = now;
        heights.push(path.getAttribute('d')?.length ?? 0);
      }
      const d = path.getAttribute('d')!;
      saved.disconnect();
      live.disconnect();
      svg.dispatchEvent(make('up', 600));
      return { d, paintCount, heights, layerChanges, times };
    });
    expect(result.layerChanges).toBe(0);
    expect(result.heights.every((n, i, a) => n > 0 && (!i || n > a[i - 1]))).toBe(true);
    expect(result.paintCount).toBeGreaterThanOrEqual(40);
    expect(result.paintCount).toBeLessThanOrEqual(41);
    expect(result.d.match(/Q/g)?.length).toBe(1198);
    expect(result.d.match(/M/g)?.length).toBe(1);
    const path = '[data-drawings] path[data-ink="pressure"]';
    for (const p of [page, peer]) await expect(p.locator(path)).toHaveAttribute('d', result.d);
    await expect(page.locator('[data-live-ink][d]')).toHaveCount(0);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    // Count raster columns with visible ink in the original browser rendering.
    const picture = await page.screenshot({
      clip: { x: 214, y: 270, width: 600, height: 120 },
      scale: 'css',
    });
    const { data, info } = await sharp(picture)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const empty: number[] = [];
    for (let i = 0; i < info.width; i++) {
      let hit = false;
      for (let j = 0; j < info.height; j++)
        if (data[(j * info.width + i) * info.channels] < 120) {
          hit = true;
          break;
        }
      if (!hit) empty.push(i);
    }
    expect(empty).toEqual([]);
    if (process.env.VISUAL_DIR)
      await page.screenshot({
        path: resolve(process.env.VISUAL_DIR, 'continuous-pencil.png'),
        scale: 'css',
      });
    console.log(
      'Перо · 600 измерений,',
      result.paintCount,
      'отрисовок, пустых колонок',
      empty.length,
      'из',
      info.width,
      '· медиана интервала кадров, мс',
      Math.round(result.times.sort((a, b) => a - b)[20] * 10) / 10,
    );
    await page.reload();
    await expect(page.locator(path)).toHaveAttribute('d', result.d);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});
