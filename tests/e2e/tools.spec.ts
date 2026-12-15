import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { apiPair, independent, checkMedia, closePages, draw, user } from './helpers';

test('Инструменты доски, вставка, перемещение, ластик и доступ к картинке', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const third = await independent(browser, baseURL!);
  try {
    await third.request.post('/api/register', { data: user('STUDENT'), headers: { Origin: baseURL! } });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await t.getByLabel('Цвет и толщина').click();
    await t.getByLabel('Цвет #4659ed').click();
    await t.getByLabel('Толщина 6', { exact: true }).click();
    await draw(t, 255, 255, 'Стрелка');
    await expect(s.locator('[data-shape-id]')).toHaveAttribute('stroke', '#4659ed');
    await expect(s.locator('[data-shape-id]')).toHaveAttribute('stroke-width', '6');
    await s.getByRole('button', { name: 'Текст', exact: true }).click();
    await s.getByTestId('canvas').click({ position: { x: 430, y: 150 } });
    const writer = s.getByLabel('Текст на доске');
    await writer.fill('Прямая y = 2x + 1');
    await writer.press('Enter');
    await expect(t.locator('tspan')).toHaveText('Прямая y = 2x + 1');
    const before = await s.locator('tspan').boundingBox();
    await t.getByLabel('Выделить', { exact: true }).click();
    await t.locator('tspan').dblclick();
    await t.getByLabel('Текст на доске').fill('Одновременная правка');
    await s.getByLabel('Выделить', { exact: true }).click();
    await s.mouse.move(before!.x + 6, before!.y + before!.height / 2);
    await s.mouse.down();
    await s.mouse.move(before!.x + 65, before!.y + 45, { steps: 10 });
    await s.mouse.up();
    await expect(s.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    // A round trip through chat ensures the other browser received the move before submitting its draft.
    await s.getByRole('button', { name: 'Чат занятия' }).click();
    await s.getByLabel('Сообщение', { exact: true }).fill('Формулу передвинул');
    await s.getByLabel('Сообщение', { exact: true }).press('Enter');
    await expect(t.locator('.chat-toggle b')).toHaveText('1');
    await s.getByLabel('Скрыть чат').click();
    await t.getByLabel('Текст на доске').press('Enter');
    await expect(t.getByText('Собеседник изменил объект.', { exact: false })).toBeVisible();
    await t.getByLabel('Скрыть предупреждение').click();
    await expect(t.locator('tspan')).toHaveText('Прямая y = 2x + 1');
    await expect
      .poll(async () => (await t.locator('tspan').boundingBox())!.x)
      .toBeGreaterThan(before!.x + 20);
    await t.getByLabel('Увеличить', { exact: true }).click();
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('120%');
    await t.getByLabel('Масштаб 100%').click();
    const png = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#90eab9' } })
      .png()
      .toBuffer();
    await t
      .getByLabel('Файл изображения')
      .setInputFiles({ name: 'график.png', mimeType: 'image/png', buffer: png });
    const img = s.locator('[data-shape-id] image');
    await expect(img).toBeVisible();
    const href = (await img.getAttribute('href'))!;
    const response = await s.request.get(href);
    expect(response.headers()['content-type']).toContain('image/png');
    expect(await response.body()).toEqual(png);
    expect((await third.request.get(href)).status()).toBe(404);
    await s.getByRole('button', { name: 'Ластик' }).click();
    await img.click();
    await expect(t.locator('[data-shape-id] image')).toHaveCount(0);
    await s.getByLabel('Отменить действие').click();
    await expect(t.locator('[data-shape-id] image')).toHaveCount(1);
    await t.getByLabel('Показать всю доску').click();
    const drawing = await t.locator('[data-drawings]').boundingBox();
    const video = await t.locator('.video-stack').boundingBox();
    expect(drawing!.x + drawing!.width).toBeLessThan(video!.x);
    if (process.env.VISUAL_DIR)
      await t.screenshot({ path: resolve(process.env.VISUAL_DIR, 'room.png') });
    await s.setViewportSize({ width: 390, height: 844 });
    await s.getByLabel('Показать всю доску').click();
    await expect(s.getByTestId('canvas')).toBeVisible();
    expect(await s.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const phone = await s.locator('[data-drawings]').boundingBox();
    const tiles = await s.locator('.video-stack').boundingBox();
    expect(phone!.y).toBeGreaterThan(tiles!.y + tiles!.height);
    expect(phone!.x).toBeGreaterThan(0);
    expect(phone!.x + phone!.width).toBeLessThan(390);
    if (process.env.VISUAL_DIR)
      await s.screenshot({ path: resolve(process.env.VISUAL_DIR, 'mobile-room.png') });
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок' }).click();
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await s.reload();
    await expect(s.locator('[data-shape-id]')).toHaveCount(3);
    await expect
      .poll(async () => (await s.locator('[data-drawings]').boundingBox())!.width)
      .toBeLessThan(390);
    expect(await s.evaluate(() => window.testConnections.length)).toBe(0);
    const filePromise = s.waitForEvent('download');
    await s.getByLabel('Скачать доску в PNG').click();
    const download = await filePromise;
    expect(download.suggestedFilename()).toContain('Квадратные уравнения.png');
    const bitmap = sharp(await readFile(await download.path()));
    expect((await bitmap.metadata()).format).toBe('png');
    const { data, info } = await bitmap.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    // A solid pixel at the centre of the embedded lesson image must survive export.
    const offset =
      (Math.floor(info.height * 0.68) * info.width + Math.floor(info.width * 0.7)) * info.channels;
    expect([...data.subarray(offset, offset + 3)]).toEqual([144, 234, 185]);
  } finally {
    await closePages(t, s, third);
  }
});

test('Демонстрация и камера одновременно · разные кадры, раскрытие и сворачивание на телефоне', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    const frames = (kind: 'screen' | 'remote') =>
      s
        .getByTestId(kind + '-video')
        .evaluate((v) => (v as HTMLVideoElement).getVideoPlaybackQuality().totalVideoFrames);
    const separate = () =>
      s.evaluate(() => {
        const camera = document.querySelector<HTMLVideoElement>('[data-testid="remote-video"]')!;
        const screen = document.querySelector<HTMLVideoElement>('[data-testid="screen-video"]')!;
        const c = camera.getBoundingClientRect();
        const p = screen.getBoundingClientRect();
        const videoId = (el: HTMLVideoElement) => (el.srcObject as MediaStream)?.getVideoTracks()[0]?.id;
        return (
          camera.videoWidth > 0 &&
          screen.videoWidth > 0 &&
          videoId(camera) !== videoId(screen) &&
          [c, p].every(
            (r) =>
              r.width > 55 &&
              r.height > 52 &&
              r.left >= 0 &&
              r.right <= innerWidth + 1 &&
              r.top >= 0 &&
              r.bottom <= innerHeight + 1,
          ) &&
          (Math.min(p.right, c.right) <= Math.max(p.left, c.left) ||
            Math.min(p.bottom, c.bottom) <= Math.max(p.top, c.top))
        );
      });
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect(t.getByLabel('Остановить показ')).toBeVisible();
    await expect(s.locator('.video-tile.is-screen')).toBeVisible();
    await expect.poll(separate).toBe(true);
    const camera = await frames('remote'),
      screen = await frames('screen');
    await expect.poll(() => frames('remote')).toBeGreaterThan(camera + 2);
    await expect.poll(() => frames('screen')).toBeGreaterThan(screen + 2);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [834, 1194],
      [1280, 780],
    ]) {
      await s.setViewportSize({ width, height });
      await expect.poll(separate, { message: 'Два видео ' + width }).toBe(true);
      await s.getByLabel('Развернуть демонстрацию').click();
      await expect(s.locator('.is-expanded.is-screen')).toBeVisible();
      await expect.poll(separate, { message: 'Развёрнуто ' + width }).toBe(true);
      await s.getByLabel('Свернуть демонстрацию').click();
    }
    await t.getByLabel('Остановить показ').click();
    await expect(s.locator('.video-tile.is-screen')).toHaveCount(0);
    const after = await frames('remote');
    await expect.poll(() => frames('remote')).toBeGreaterThan(after + 2);
    expect(await s.evaluate(() => window.testConnections.length)).toBe(1);
  } finally {
    await closePages(t, s);
  }
});
