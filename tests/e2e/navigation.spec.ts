import { expect, test, type Page } from '@playwright/test';
import { apiPair, checkMedia, closePages, draw } from './helpers';

async function viewport(page: Page) {
  return page.locator('[data-drawings]').evaluate((layer) => {
    const matrix = (layer as SVGGElement).getCTM()!;
    return { x: matrix.e, y: matrix.f, scale: matrix.a };
  });
}

test('Тачпад перемещает холст по двум осям, щипок меняет масштаб под курсором', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await draw(t, 330, 205, 'Прямоугольник');
    await expect(s.locator('[data-shape-id]')).toHaveCount(1);
    const original = await viewport(s);
    const canvas = t.getByTestId('canvas');
    const box = (await canvas.boundingBox())!;
    const anchor = { x: box.x + 450, y: box.y + 335 };
    await t.mouse.move(anchor.x, anchor.y);
    await t.mouse.wheel(84, -56);
    await expect.poll(() => viewport(t)).toEqual({ x: -84, y: 56, scale: 1 });
    await t.mouse.wheel(0, 100);
    await expect.poll(() => viewport(t)).toEqual({ x: -84, y: -44, scale: 1 });
    await t.mouse.wheel(-40, 0);
    await expect.poll(() => viewport(t)).toEqual({ x: -44, y: -44, scale: 1 });
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('100%');

    // Chromium generates a real stream of pinch wheel events from the trackpad gesture.
    const session = await t.context().newCDPSession(t);
    const pinch = (scaleFactor: number) =>
      session.send('Input.synthesizePinchGesture', {
        ...anchor,
        scaleFactor,
        gestureSourceType: 'mouse',
      });
    await pinch(1.5);
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('150%');
    const zoomed = await viewport(t);
    expect((450 - zoomed.x) / zoomed.scale).toBeCloseTo(494, 2);
    expect((335 - zoomed.y) / zoomed.scale).toBeCloseTo(379, 2);
    await t.mouse.wheel(70, 35);
    await expect.poll(async () => (await viewport(t)).x).toBeCloseTo(zoomed.x - 70, 2);
    expect((await viewport(t)).y).toBeCloseTo(zoomed.y - 35, 2);
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('150%');
    await pinch(2 / 3);
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('100%');
    expect(
      await t.evaluate(() => [window.visualViewport?.scale, window.scrollX, window.scrollY]),
    ).toEqual([1, 0, 0]);
    expect(await viewport(s)).toEqual(original);
    await expect(t.locator('[data-shape-id]')).toHaveCount(1);
    await expect(t.getByLabel('Прямоугольник', { exact: true })).toHaveAttribute('aria-pressed', 'true');

    // WebKit exposes a cumulative GestureEvent scale. Simulate that sequence over the SVG.
    await canvas.evaluate((el, point) => {
      for (const [type, scale] of [
        ['gesturestart', 1],
        ['gesturechange', 1.25],
        ['gesturechange', 1.75],
        ['gestureend', 1.75],
      ] as const) {
        const e = Object.assign(new Event(type, { cancelable: true, bubbles: true }), {
          clientX: point.x,
          clientY: point.y,
          scale,
        });
        if (el.dispatchEvent(e)) throw new Error('Браузер перехватил жест');
      }
    }, anchor);
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('175%');
    await t.getByLabel('Отменить действие').click();
    await expect(s.locator('[data-shape-id]')).toHaveCount(0);
  } finally {
    await closePages(t, s);
  }
});
