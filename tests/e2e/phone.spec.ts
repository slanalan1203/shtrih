import { test, expect, devices, type Page } from '@playwright/test';
import { setupPair } from './helpers';

const shapes = '[data-drawings] [data-shape-id]';
const penPath = shapes + ' path:not([stroke="transparent"])';

async function phoneInput(phone: Page) {
  const box = (await phone.getByTestId('canvas').boundingBox())!;
  const client = await phone.context().newCDPSession(phone);
  // Chromium dispatches trusted pointer events, including capture and actual hit testing.
  type Finger = [number, number, number, number];
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...points: Finger[]) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([id, x, y, radius]) => ({
        id,
        x: box.x + x,
        y: box.y + y,
        radiusX: radius,
        radiusY: radius,
        force: 0.6,
      })),
    });
  const draw = async (radius: number, x = 70, y = 273) => {
    await touch('touchStart', [1, x, y, radius]);
    for (let i = 1; i <= 10; i++)
      await touch('touchMove', [1, x + 12 * i, y + 4 * Math.min(i, 10 - i), radius]);
    await touch('touchEnd');
  };
  return { touch, draw };
}

async function classroom(teacher: Page, phone: Page, baseURL: string) {
  const { id } = await setupPair(teacher, phone, baseURL);
  await Promise.all(
    [teacher, phone].map(async (p) => {
      await p.goto('/room/' + id);
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }),
  );
  await expect(phone.getByLabel('Карандаш', { exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(phone.getByTestId('canvas')).toHaveCSS('touch-action', 'none');
  return phoneInput(phone);
}

test('Телефон ученика · короткое и широкое касания пишут, преподаватель видит штрихи после перезагрузки', async ({
  page: teacher,
  browser,
  baseURL,
}) => {
  const phone = await browser.newPage({ ...devices['Pixel 7'], baseURL });
  try {
    const { draw, touch } = await classroom(teacher, phone, baseURL!);
    await draw(8);
    await expect(teacher.locator(penPath)).toHaveCount(1);
    await draw(34, 96, 330);
    await expect(phone.locator(penPath)).toHaveCount(2, { timeout: 3500 });
    await expect(teacher.locator(penPath)).toHaveCount(2);
    const path = await phone.locator(penPath).last().getAttribute('d');
    expect(path).toContain('L120 0');
    await expect(teacher.locator(penPath).last()).toHaveAttribute('d', path!);
    await touch('touchStart', [1, 200, 320, 32]);
    await touch('touchEnd');
    await expect(teacher.locator(shapes + ' circle')).toHaveCount(1);
    await phone.getByLabel('Отменить действие').tap();
    await expect(teacher.locator(shapes)).toHaveCount(2);
    await phone.getByLabel('Повторить действие').tap();
    await expect(teacher.locator(shapes)).toHaveCount(3);
    await phone.reload();
    await expect(phone.locator(penPath).last()).toHaveAttribute('d', path!);
    await expect(phone.locator(shapes)).toHaveCount(3);
  } finally {
    await phone.close();
  }
});

test('Телефон ученика · щипок с разной площадью касаний и перемещение не оставляют линий', async ({
  page: teacher,
  browser,
  baseURL,
}) => {
  const phone = await browser.newPage({ ...devices['Pixel 7'], baseURL });
  try {
    const { touch, draw } = await classroom(teacher, phone, baseURL!);
    await touch('touchStart', [1, 100, 285, 35]);
    await touch('touchStart', [1, 100, 285, 35], [2, 300, 285, 8]);
    await touch('touchMove', [1, 50, 285, 35], [2, 350, 285, 8]);
    await touch('touchEnd');
    await expect(phone.locator(shapes)).toHaveCount(0, { timeout: 3500 });
    await expect(phone.getByLabel('Масштаб 100%')).toHaveText('150%');
    const shift = () =>
      phone.locator('[data-drawings]').evaluate((el) => (el as SVGGElement).getCTM()!.e);
    const before = await shift();
    await touch('touchStart', [1, 110, 321, 27], [2, 270, 321, 36]);
    await touch('touchMove', [1, 155, 340, 27], [2, 315, 340, 36]);
    await touch('touchEnd');
    await expect.poll(shift).toBeCloseTo(before + 45, 1);
    await expect(phone.getByLabel('Масштаб 100%')).toHaveText('150%');
    await expect(teacher.getByLabel('Масштаб 100%')).toHaveText('100%');
    await expect(teacher.locator(shapes)).toHaveCount(0);
    await touch('touchStart', [1, 93, 310, 9]);
    await touch('touchMove', [1, 180, 310, 9]);
    await touch('touchCancel');
    await draw(31);
    await expect(teacher.locator(shapes)).toHaveCount(1);
    await expect(teacher.locator(penPath)).toHaveCount(1);
    expect(
      await phone.evaluate(() => [window.visualViewport?.scale, window.scrollX, window.scrollY]),
    ).toEqual([1, 0, 0]);
  } finally {
    await phone.close();
  }
});
