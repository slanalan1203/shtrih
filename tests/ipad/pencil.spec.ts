import { test, expect, devices, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';
import sharp from 'sharp';

type Input = [string, number, number, number, number?, number?];
async function input(page: Page, points: Input[]) {
  await page.getByTestId('canvas').evaluate((svg, events) => {
    const box = svg.getBoundingClientRect();
    for (const [phase, id, x, y, pressure = 0.5, size = 1] of events) {
      const hover = phase === 'hover';
      const up = phase === 'up' || phase === 'cancel' || hover;
      const e = new PointerEvent('pointer' + (hover ? 'move' : phase), {
        pointerId: id,
        pointerType: id < 10 ? 'pen' : 'touch',
        bubbles: true,
        cancelable: true,
        isPrimary: id === 1 || id === 10,
        buttons: up ? 0 : 1,
        button: phase === 'move' ? -1 : 0,
        clientX: box.left + x,
        clientY: box.top + y,
        width: size,
        height: size,
        pressure: up ? 0 : pressure,
        tiltX: id === 1 ? 18 : 0,
      });
      svg.dispatchEvent(e);
    }
  }, points);
}
const take = async (p: Page, name: string) => {
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      scale: 'css',
      animations: 'disabled',
    });
};
async function noDevices(p: Page) {
  // Board checks are independent of device permissions and never access local media.
  await p.addInitScript(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }));
}
async function ready(page: Page, id: string) {
  await noDevices(page);
  await page.goto('/room/' + id);
  await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
  await page.getByLabel('Скрыть предупреждение').tap();
}
async function bridge(page: Page, action: string) {
  await page.evaluate(
    (a) =>
      window.dispatchEvent(new CustomEvent('shtrih:pencil', { detail: { action: a, x: 0.36, y: 0.4 } })),
    action,
  );
}
test('iPhone ученика · широкое касание, короткий штрих, щипок и возврат к письму', async ({
  page: teacher,
  baseURL,
  browser,
}) => {
  const phone = await browser.newPage({ ...devices['iPhone 14'], baseURL });
  const errors: string[] = [];
  phone.on('pageerror', (err) => errors.push(err.message));
  try {
    const { id } = await setupPair(teacher, phone, baseURL!);
    await Promise.all([teacher, phone].map((p) => ready(p, id)));
    const saved = '[data-drawings] [data-shape-id]';
    await expect(phone.getByLabel('Карандаш', { exact: true })).toHaveAttribute('aria-pressed', 'true');
    const box = (await phone.getByTestId('canvas').boundingBox())!;
    // WebKit can deliver a quick tap without an intermediate pointermove.
    await phone.touchscreen.tap(box.x + 98, box.y + 238);
    await expect(teacher.locator(saved + ' circle')).toHaveCount(1);
    await input(phone, [
      ['down', 10, 95, 254, 0.5, 65],
      ['up', 10, 107, 268, 0, 60],
    ]);
    const ink = saved + ' path:not([stroke="transparent"])';
    await expect(teacher.locator(ink)).toHaveAttribute('d', 'M0 0 L12 14');
    await input(phone, [
      ['down', 10, 130, 270, 0.5, 24],
      ['move', 10, 138, 270, 0.5, 33],
      ['down', 11, 258, 270, 0.5, 66],
      ['move', 10, 108, 270, 0.5, 33],
      ['move', 11, 288, 270, 0.5, 66],
      ['up', 10, 108, 270],
      ['move', 11, 300, 290, 0.5, 66],
      ['up', 11, 300, 290],
    ]);
    await expect(phone.getByLabel('Масштаб 100%')).toHaveText('150%');
    await expect(phone.locator(saved)).toHaveCount(2);
    await input(phone, [
      ['down', 10, 128, 198, 0.5, 64],
      ['move', 10, 170, 223, 0.5, 48],
      ['move', 10, 185, 196, 0.5, 34],
      ['up', 10, 185, 196],
    ]);
    await expect(teacher.locator(ink)).toHaveCount(2);
    await expect(teacher.locator(saved)).toHaveCount(3);
    await phone.reload();
    await expect(phone.locator(saved)).toHaveCount(3);
    await expect(phone.locator(ink)).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    await phone.close();
  }
});

const obj = '[data-shape-id]';
const pen = '[data-drawings] [data-ink=pressure]';
test('Быстрые Х без промежуточного move · обе диагонали видны у ученика и после перезагрузки', async ({
  page,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    const strokes: Input[] = [];
    for (let i = 0; i < 20; i++) {
      const x = 138 + (i % 5) * 62,
        y = 302 + Math.floor(i / 5) * 54;
      strokes.push(
        ['down', 1, x, y, 0.27],
        ['move', 1, x + 13, y + 15, 0.68],
        ['up', 1, x + 26, y + 30],
        ['down', 1, x + 26, y, 0.44],
        ['up', 1, x, y + 30],
      );
    }
    await input(page, strokes);
    for (const p of [page, peer]) {
      await expect(p.locator(obj)).toHaveCount(40);
      await expect(p.locator(pen)).toHaveCount(40, { timeout: 3000 });
      const boxes = await p.locator(pen).evaluateAll((paths) =>
        paths.map((path) => {
          const { x, width, height } = (path as SVGPathElement).getBBox();
          return [x, width, height];
        }),
      );
      for (const [index, [x, width, height]] of boxes.entries()) {
        expect(width).toBeGreaterThanOrEqual(26);
        expect(height).toBeGreaterThanOrEqual(30);
        expect(x < -20).toBe(index % 2 === 1);
      }
    }
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.reload();
    await expect(page.locator(pen)).toHaveCount(40);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Перо с нажимом, защита от ладони, совместный штрих, восстановление и экспорт', async ({
  page,
  context,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await input(page, [['hover', 1, 220, 220]]);
    await expect(page.locator('.pen-tip')).toBeVisible();
    await expect(page.locator(obj)).toHaveCount(0);
    await input(page, [
      ['down', 1, 160, 300, 0.12],
      ['move', 1, 195, 280, 0.3],
      ['down', 11, 390, 500, 0.3, 61],
      ['move', 11, 490, 535, 0.4, 61],
      ['move', 1, 224, 288, 0.7],
      ['down', 12, 420, 810],
      ['move', 1, 245, 323, 0.83],
      ['up', 11, 490, 535],
      ['move', 1, 278, 326, 0.92],
      ['up', 12, 420, 810],
      ['move', 1, 340, 270, 0.38],
      ['up', 1, 340, 270],
    ]);
    await expect(peer.locator(pen)).toHaveCount(1);
    const shape = await page.locator(pen).getAttribute('d');
    expect(shape).toContain('Q');
    await expect(peer.locator(pen)).toHaveAttribute('d', shape!);
    await expect(peer.getByTestId('peer-cursor')).toHaveCount(0, { timeout: 2000 });
    await expect(page.locator(obj)).toHaveCount(1);
    await input(page, [
      ['down', 10, 300, 545],
      ['move', 10, 360, 575],
      ['up', 10, 360, 575],
    ]);
    await expect(page.locator(obj)).toHaveCount(1);
    const position = await page
      .locator('[data-drawings]')
      .evaluate((el) => (el as SVGGElement).getCTM()!.e);
    expect(position).toBe(60);
    await input(page, [
      ['down', 10, 230, 500],
      ['down', 11, 430, 500],
      ['move', 10, 180, 500],
      ['move', 11, 480, 500],
      ['up', 10, 180, 500],
      ['up', 11, 480, 500],
    ]);
    await expect(page.getByLabel('Масштаб 100%')).toHaveText('150%');
    await expect(page.locator(obj)).toHaveCount(1);
    await input(page, [
      ['down', 10, 100, 400],
      ['down', 11, 200, 400],
      ['up', 10, 100, 400],
      ['up', 11, 200, 400],
    ]);
    await expect(peer.locator(obj)).toHaveCount(0);
    await input(page, [
      ['down', 10, 100, 400],
      ['down', 11, 200, 400],
      ['down', 12, 300, 400],
      ['up', 10, 100, 400],
      ['up', 11, 200, 400],
      ['up', 12, 300, 400],
    ]);
    await expect(peer.locator(obj)).toHaveCount(1);
    await page.reload();
    await expect(page.locator(pen)).toHaveAttribute('d', shape!);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.getByRole('button', { name: 'Выйти', exact: true }).tap();
    await page.getByRole('button', { name: 'Завершить урок' }).tap();
    await expect(peer.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await bridge(peer, 'tools');
    await expect(peer.locator('.quick-palette')).toHaveCount(0);
    const started = peer.waitForEvent('download');
    await peer.getByLabel('Скачать доску в PNG').tap();
    const png = await readFile(await (await started).path());
    const stats = await sharp(png).stats();
    expect(stats.channels[0].min).toBeLessThan(110);
    expect(context.pages().length).toBe(1);
  } finally {
    await peer.close();
  }
});

test('Удержание стилуса открывает палитру со всех инструментов и не стирает линию до выбора', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await ready(page, id);
    await page.setViewportSize({ width: 1194, height: 834 });
    await input(page, [
      ['down', 1, 280, 400],
      ['up', 1, 440, 400],
    ]);
    const stroke = page.locator('[data-drawings] [data-shape-id]');
    await expect(stroke).toHaveCount(1);
    const tools = [
      'Ластик',
      'Текст',
      'Перемещение',
      'Выделить',
      'Прямоугольник',
      'Эллипс',
      'Линия',
      'Стрелка',
    ];
    const down = () =>
      stroke.evaluate((node) => {
        const r = node.getBoundingClientRect();
        node.dispatchEvent(
          new PointerEvent('pointerdown', {
            pointerType: 'pen',
            pointerId: 1,
            buttons: 1,
            button: 0,
            pressure: 0.6,
            bubbles: true,
            cancelable: true,
            clientX: r.x + r.width / 2,
            clientY: r.y + r.height / 2,
          }),
        );
      });
    const palette = page.locator('.quick-palette');
    for (const tool of tools) {
      await page.getByLabel(tool, { exact: true }).tap();
      await down();
      await input(page, [['move', 1, 361, 401]]);
      await expect(palette, tool).toBeVisible({ timeout: 2400 });
      await input(page, [['up', 1, 361, 401]]);
      await expect(stroke).toHaveCount(1);
      await expect(page.locator('.board-editor')).toHaveCount(0);
      await page.getByLabel('Быстро выбрать · Карандаш').tap();
      await expect(page.getByLabel('Карандаш', { exact: true })).toHaveAttribute('aria-pressed', 'true');
    }
    await page.getByLabel('Ластик', { exact: true }).tap();
    await down();
    await input(page, [['up', 1, 360, 400]]);
    await expect(stroke).toHaveCount(0);
    await page.getByLabel('Отменить действие', { exact: true }).tap();
    await expect(stroke).toHaveCount(1);
    await down();
    await input(page, [['move', 1, 465, 470]]);
    await expect(stroke).toHaveCount(0);
    await input(page, [['up', 1, 465, 470]]);
    await expect(palette).toHaveCount(0);
  } finally {
    await peer.close();
  }
});

test('Палитра при удержании, события нативного приложения, смена ориентации и настройки', async ({
  page,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await ready(page, id);
    const btn = page.getByLabel('Настройки Apple Pencil');
    await expect(btn).toBeVisible();
    await input(page, [['down', 1, 330, 410]]);
    await expect(page.locator('.quick-palette')).toBeVisible();
    await input(page, [['up', 1, 330, 410]]);
    await expect(page.locator(obj)).toHaveCount(0);
    await page.getByLabel('Быстро выбрать · Ластик').tap();
    await expect(page.getByLabel('Ластик', { exact: true })).toHaveAttribute('aria-pressed', 'true');
    await bridge(page, 'eraser');
    await expect(page.getByLabel('Карандаш', { exact: true })).toHaveAttribute('aria-pressed', 'true');
    await bridge(page, 'previous');
    await expect(page.getByLabel('Ластик', { exact: true })).toHaveAttribute('aria-pressed', 'true');
    await bridge(page, 'tools');
    await expect(page.locator('.quick-palette')).toBeVisible();
    await page.getByLabel('Быстро выбрать · Карандаш').tap();
    await btn.tap();
    await expect(page.getByRole('switch', { name: 'Рисовать только стилусом' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await take(page, 'ipad-settings');
    await audit(page, 'Настройки пера на iPad');
    await page.getByRole('switch', { name: 'Рисовать только стилусом' }).tap();
    await page.getByRole('switch', { name: 'Учитывать нажим и наклон' }).tap();
    await page.getByLabel('Закрыть настройки стилуса').tap();
    await input(page, [
      ['down', 10, 320, 480],
      ['move', 10, 470, 500],
      ['up', 10, 470, 500],
      ['down', 1, 310, 510],
      ['move', 1, 415, 515],
      ['up', 1, 415, 515],
    ]);
    await expect(page.locator(obj)).toHaveCount(2);
    await expect(page.locator(pen)).toHaveCount(0);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.setViewportSize({ width: 1194, height: 834 });
    await page.getByLabel('Показать всю доску').tap();
    await bridge(page, 'colors');
    await expect(page.locator('.quick-palette')).toBeVisible();
    const controls = page.locator('.quick-tools button');
    await expect(controls).toHaveCount(5);
    const visibleIcons = await controls.evaluateAll((buttons) =>
      buttons.every((button) => {
        const color = getComputedStyle(button.querySelector('svg')!).color;
        const fill = getComputedStyle(button).backgroundColor;
        const background =
          fill === 'rgba(0, 0, 0, 0)' || fill === 'transparent'
            ? getComputedStyle(button.closest('.board-palette')!).backgroundColor
            : fill;
        return color !== background;
      }),
    );
    expect(visibleIcons).toBe(true);
    await take(page, 'ipad-landscape');
    await expect(page.locator('.board-tools')).toBeInViewport({ ratio: 0.98 });
    await expect(btn).toBeInViewport({ ratio: 0.98 });
    await page.reload();
    await btn.tap();
    await expect(page.getByRole('switch', { name: 'Рисовать только стилусом' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(page.getByRole('switch', { name: 'Учитывать нажим и наклон' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  } finally {
    await peer.close();
  }
});

test('Фото HEIC с iPad преобразуется в совместимый JPG до отправки и открывается у собеседника', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await browser.newPage({ baseURL, hasTouch: true });
  try {
    const { id } = await setupPair(page, student, baseURL!);
    await Promise.all([page, student].map((p) => ready(p, id)));
    const file = page.locator('input[aria-label="Файл изображения"]');
    await expect(file).toHaveAttribute('accept', /image\/heic/);
    await file.setInputFiles({
      name: 'Лист.heic',
      mimeType: 'image/heic',
      buffer: Buffer.from('повреждённое фото'),
    });
    await expect(page.getByText(/Не удалось открыть HEIC/)).toBeVisible();
    await expect(student.locator(obj)).toHaveCount(0);
    const fixture = await readFile(resolve('tests/fixtures/photo.heic'));
    await file.setInputFiles({ name: 'Лист.heic', mimeType: 'image/heic', buffer: fixture });
    const image = student.locator('[data-shape-id] image');
    await expect(image).toHaveCount(1);
    const path = (await image.getAttribute('href'))!;
    const asset = await student.request.get(path);
    await expect(asset).toBeOK();
    expect(asset.headers()['content-type']).toContain('image/jpeg');
    const meta = await sharp(await asset.body()).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 320, 192]);
    // WebKit can add its own EXIF block with colour space and dimensions.
    const [red, green, blue] = await sharp(await asset.body())
      .resize(1, 1)
      .removeAlpha()
      .raw()
      .toBuffer();
    expect(Math.abs(red - 18) + Math.abs(green - 71) + Math.abs(blue - 47)).toBeLessThan(16);
    await page.reload();
    await expect(page.locator('[data-shape-id] image')).toHaveAttribute('href', path);
  } finally {
    await student.close();
  }
});

test('Двойное касание пальцем в режиме пера возвращает инструмент и не портит быстрые записи', async ({
  page,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    const pencil = page.getByLabel('Карандаш', { exact: true }),
      eraser = page.getByLabel('Ластик', { exact: true });
    await input(page, [
      ['down', 1, 200, 270],
      ['up', 1, 245, 324],
      ['down', 1, 245, 270],
      ['up', 1, 200, 324],
    ]);
    await expect(peer.locator(pen)).toHaveCount(2);
    const double: Input[] = [
      ['down', 10, 360, 360],
      ['up', 10, 360, 360],
      ['down', 11, 362, 363],
      ['up', 11, 362, 363],
    ];
    await input(page, double);
    await expect(eraser).toHaveAttribute('aria-pressed', 'true');
    await input(page, double);
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    // Simulate two genuine short touch contacts in WebKit as well.
    await page.touchscreen.tap(343, 451);
    await page.touchscreen.tap(345, 450);
    await expect(eraser).toHaveAttribute('aria-pressed', 'true');
    await input(page, [['down', 10, 230, 430]]);
    await bridge(page, 'eraser');
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    await input(page, [['up', 10, 230, 430]]);
    await input(page, [
      ['down', 1, 295, 280],
      ['move', 1, 316, 301],
      ['cancel', 1, 0, 0],
    ]);
    await expect(peer.locator(pen)).toHaveCount(3);
    await input(page, [
      ['down', 1, 335, 280],
      ['move', 1, 355, 301],
      ['down', 1, 355, 280],
      ['up', 1, 335, 301],
    ]);
    await expect(peer.locator(pen)).toHaveCount(5);
    await page.getByLabel('Настройки Apple Pencil').tap();
    await page.getByRole('switch', { name: 'Ластик двойным касанием пальца' }).tap();
    await page.getByLabel('Закрыть настройки стилуса').tap();
    await input(page, double);
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(obj)).toHaveCount(5);
    await page.reload();
    await expect(page.locator(pen)).toHaveCount(5);
    await page.getByLabel('Настройки Apple Pencil').tap();
    await expect(page.getByRole('switch', { name: 'Ластик двойным касанием пальца' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  } finally {
    await peer.close();
  }
});

test('Удержание на холсте · текст или фото в месте касания, без точек и чтения буфера до команды', async ({
  page,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    const menu = page.getByRole('group', { name: 'Вставка на доску' });
    const hold = async (x: number, y: number) => {
      await input(page, [['down', 10, x, y]]);
      await expect(menu).toBeVisible();
      await input(page, [['up', 10, x, y]]);
      await expect(menu).toBeVisible();
    };
    const png = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#262445' } })
      .png()
      .toBuffer();
    await page.evaluate(
      (bytes) => {
        let n = 0;
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            read: async () => {
              n++;
              document.documentElement.dataset.reads = String(n);
              if (n === 3) throw new DOMException('Denied', 'NotAllowedError');
              const type = n === 1 ? 'text/plain' : 'image/png';
              return [
                {
                  types: [type],
                  getType: async () =>
                    new Blob([n === 1 ? 'x² + 10 = 26' : Uint8Array.from(bytes)], { type }),
                },
              ];
            },
          },
        });
      },
      [...png],
    );
    await hold(280, 311);
    await expect(page.locator('html')).not.toHaveAttribute('data-reads', /.+/);
    await expect(page.locator(obj)).toHaveCount(0);
    await take(page, 'ipad-paste');
    await menu.getByRole('button', { name: 'Вставить', exact: true }).tap();
    const text = peer.locator('[data-shape-id] text');
    await expect(text).toHaveText('x² + 10 = 26');
    await expect(text).toHaveAttribute('x', '280');
    await expect(text).toHaveAttribute('y', '311');
    await hold(310, 650);
    await menu.getByRole('button', { name: 'Вставить', exact: true }).tap();
    const photo = peer.locator('[data-shape-id] image');
    await expect(photo).toHaveCount(1);
    const bounds = await photo.boundingBox();
    expect(bounds!.x + bounds!.width / 2).toBeCloseTo(310, 0);
    expect(bounds!.y + bounds!.height / 2).toBeCloseTo(650, 0);
    await hold(140, 365);
    await menu.getByRole('button', { name: 'Вставить', exact: true }).tap();
    const fallback = menu.getByLabel('Вставить через меню устройства');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveCSS('user-select', 'text');
    await fallback.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Решение');
      node.dispatchEvent(
        new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: data }),
      );
    });
    await expect(peer.locator('[data-shape-id] text')).toHaveCount(2);
    await expect(peer.locator(obj)).toHaveCount(3);
    await expect(menu).toHaveCount(0);
    await input(page, [
      ['down', 10, 110, 220],
      ['down', 11, 230, 240],
      ['move', 10, 82, 220],
      ['move', 11, 302, 240],
    ]);
    await expect(page.getByLabel('Масштаб 100%')).not.toHaveText('100%');
    await page.waitForTimeout(565);
    await expect(menu).toHaveCount(0);
    await input(page, [
      ['up', 10, 82, 220],
      ['up', 11, 302, 240],
    ]);
    await expect(page.locator(obj)).toHaveCount(3);
  } finally {
    await peer.close();
  }
});

test('Выделение пальцем и пером · рамка и одна отмена на всю группу', async ({
  page,
  baseURL,
  browser,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    await input(page, [
      ['down', 10, 173, 350],
      ['up', 10, 208, 388],
      ['down', 10, 208, 350],
      ['up', 10, 173, 388],
    ]);
    await expect(peer.locator(obj)).toHaveCount(2);
    await page.getByLabel('Выделить', { exact: true }).tap();
    for (const device of [10, 1]) {
      await input(page, [
        ['down', device, 140, 318],
        ['move', device, 221, 390],
      ]);
      await expect(page.locator('.board-marquee')).toHaveCount(1);
      await input(page, [['up', device, 228, 401]]);
      const del = page.getByLabel('Удалить выделенные объекты');
      await expect(del).toBeVisible();
      await del.tap();
      await expect(peer.locator(obj)).toHaveCount(0);
      await page.getByLabel('Отменить действие').tap();
      await expect(peer.locator(obj)).toHaveCount(2);
    }
    await page.getByLabel('Карандаш', { exact: true }).tap();
    await input(page, [
      ['down', 1, 230, 350],
      ['up', 1, 260, 388],
    ]);
    await expect(peer.locator(obj)).toHaveCount(3);
  } finally {
    await peer.close();
  }
});
