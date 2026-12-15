import { expect, test, type Locator, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { audit } from './audit';
import sharp from 'sharp';
import { apiPair, checkMedia, closePages } from './helpers';

async function fixture(background: string, width = 320, height = 180) {
  const buffer = await sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
  return { name: 'График.png', mimeType: 'image/png', buffer };
}

// Use a dedicated test event, leaving the computer's clipboard untouched.
function paste(target: Locator, bytes: Buffer) {
  return target.evaluate(
    (el, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(data)], 'image', { type: 'image/png' }));
      const event = new ClipboardEvent('paste', {
        cancelable: true,
        bubbles: true,
        clipboardData: transfer,
      });
      return el.dispatchEvent(event);
    },
    [...bytes],
  );
}
async function capture(p: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await p.screenshot({ path: resolve(process.env.VISUAL_DIR, name + '.png'), animations: 'disabled' });
}
const pictures = (page: Page) => page.locator('[data-shape-id] image');

test('Перетаскивание и вставка изображения, изменение размеров, отмена и сохранение', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    const canvas = t.getByTestId('canvas');
    const file = await fixture('#8fe0c8');
    const box = (await canvas.boundingBox())!;
    await expect(t.getByRole('button', { name: 'Добавить изображение', exact: true })).toBeVisible();
    await capture(t, 'empty-board');
    await audit(t, 'Быстрое добавление изображений');
    await t.mouse.move(box.x + 400, box.y + 300);
    await t.mouse.wheel(60, -55);
    await t.getByLabel('Увеличить', { exact: true }).click();
    await expect(t.getByLabel('Масштаб 100%')).toHaveText('120%');

    const pause = Promise.withResolvers<void>();
    await t.route(
      '**/api/files?*',
      async (route) => {
        await pause.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await canvas.drop({ files: file }, { position: { x: 490, y: 315 } });
      await expect(t.getByRole('button', { name: 'Выйти', exact: true })).toBeDisabled();
      await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'uploading');
    } finally {
      pause.resolve();
    }
    await expect(pictures(s)).toHaveCount(1);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const inserted = (await pictures(t).boundingBox())!;
    expect(inserted.x + inserted.width / 2).toBeCloseTo(box.x + 490, 1);
    expect(inserted.y + inserted.height / 2).toBeCloseTo(box.y + 315, 1);
    await expect(t.locator('[data-resize]')).toHaveCount(4);
    await capture(t, 'image-selection');

    const corner = (await t.locator('[data-resize=se]').boundingBox())!;
    const startX = corner.x + corner.width / 2;
    const startY = corner.y + corner.height / 2;
    await t.mouse.move(startX, startY);
    await t.mouse.down();
    await t.mouse.move(startX + 96, startY + 54, { steps: 8 });
    await t.mouse.up();
    const resized = (await pictures(t).boundingBox())!;
    expect(resized.x).toBeCloseTo(inserted.x, 1);
    expect(resized.y).toBeCloseTo(inserted.y, 1);
    expect(resized.width).toBeCloseTo(inserted.width + 96, 1);
    expect(resized.width / resized.height).toBeCloseTo(16 / 9, 3);
    const width = () => pictures(s).evaluate((el) => Number(el.getAttribute('width')));
    await expect.poll(width).toBeCloseTo(resized.width / 1.2, 1);
    await t.getByLabel('Отменить действие').click();
    await expect.poll(width).toBeCloseTo(inserted.width / 1.2, 1);
    await t.getByLabel('Повторить действие').click();
    await expect.poll(width).toBeCloseTo(resized.width / 1.2, 1);
    const bytes = await fixture('#abbbff', 220, 350);
    await s.getByRole('button', { name: 'Чат занятия' }).click();
    const input = s.getByLabel('Сообщение', { exact: true });
    await input.fill('Не отправляю картинку');
    expect(await paste(input, bytes.buffer)).toBe(true);
    await expect(input).toHaveValue('Не отправляю картинку');
    await s.getByLabel('Скрыть чат').click();
    await s.getByLabel('Текст', { exact: true }).click();
    await s.getByTestId('canvas').click({ position: { x: 500, y: 160 } });
    const editor = s.getByLabel('Текст на доске');
    expect(await paste(editor, bytes.buffer)).toBe(true);
    await editor.press('Escape');
    await expect(pictures(t)).toHaveCount(1);
    expect(await paste(s.getByTestId('canvas'), bytes.buffer)).toBe(false);
    await expect(pictures(t)).toHaveCount(2);
    const path = (await pictures(t).last().getAttribute('href'))!;
    expect(await (await t.request.get(path)).body()).toEqual(bytes.buffer);
    await expect(s.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await s.reload();
    await expect(pictures(s)).toHaveCount(2);
    await expect(pictures(s).last()).toHaveAttribute('href', path);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок' }).click();
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    expect(await paste(s.getByTestId('canvas'), file.buffer)).toBe(true);
    await expect(s.getByLabel('Загрузить изображение')).toHaveCount(0);
    await expect(pictures(s)).toHaveCount(2);
  } finally {
    await closePages(t, s);
  }
});

test('Несколько изображений, отказ буфера обмена, вставка кнопкой и выбор файлов на телефоне', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.goto('/room/' + id);
    const file = await fixture('#b0e8ce');
    const portrait = await fixture('#ffe2a9', 180, 320);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await t.evaluate(
      (data) => {
        let first = true;
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            read: async () => {
              if (first) {
                first = false;
                throw new DOMException('Denied', 'NotAllowedError');
              }
              return [
                new ClipboardItem({
                  'image/png': new Blob([Uint8Array.from(data)], { type: 'image/png' }),
                }),
              ];
            },
          },
        });
      },
      [...file.buffer],
    );
    await t.getByRole('button', { name: 'Вставить', exact: false }).click();
    await expect(t.getByText('Браузер не дал доступ', { exact: false })).toBeVisible();
    await t.getByRole('button', { name: 'Вставить', exact: false }).click();
    await expect(pictures(t)).toHaveCount(1);
    await t.getByLabel('Отменить действие').click();
    await expect(pictures(t)).toHaveCount(0);
    await t.setViewportSize({ width: 390, height: 844 });
    await capture(t, 'mobile-add');
    const picker = t.waitForEvent('filechooser');
    await t.getByRole('button', { name: 'Добавить изображение', exact: true }).click();
    const chooser = await picker;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([file, portrait]);
    await expect(pictures(t)).toHaveCount(2);
    const a = (await pictures(t).first().boundingBox())!;
    const b = (await pictures(t).last().boundingBox())!;
    expect(a.x + a.width <= b.x || a.y + a.height <= b.y).toBe(true);
    expect(a.x).toBeGreaterThan(0);
    expect(b.x + b.width).toBeLessThan(390);
    expect(a.y).toBeGreaterThan(
      await t.locator('.video-stack').evaluate((el) => el.getBoundingClientRect().bottom),
    );
    expect(b.y + b.height).toBeLessThan(
      await t.locator('.board-zoom').evaluate((el) => el.getBoundingClientRect().top),
    );
    await capture(t, 'mobile-images');
    await audit(t, 'Изображения в мобильной комнате');
    await t
      .getByTestId('canvas')
      .drop({ files: { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') } });
    await expect(t.getByText('Выберите изображение PNG', { exact: false })).toBeVisible();
    await expect(pictures(t)).toHaveCount(2);
    // A link without an embedded file is never requested or uploaded.
    let fetchedLink = false;
    await t.route('**/untrusted-image.png', async (route) => {
      fetchedLink = true;
      await route.abort();
    });
    await t.getByTestId('canvas').evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/html', '<img src="/untrusted-image.png">');
      el.dispatchEvent(
        new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: data }),
      );
    });
    await expect(t.getByText('В буфере только ссылка.', { exact: false })).toBeVisible();
    const keyboardPicker = t.waitForEvent('filechooser');
    await t.keyboard.press('i');
    await (await keyboardPicker).setFiles({ ...file, name: 'Снимок.jpg' });
    await expect(pictures(t)).toHaveCount(3);
    const copy = await t.request.get((await pictures(t).last().getAttribute('href'))!);
    expect(copy.headers()['content-type']).toContain('image/png');
    expect(await copy.body()).toEqual(file.buffer);
    expect(fetchedLink).toBe(false);
  } finally {
    await closePages(t, s);
  }
});
