import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { audit } from './audit';
import { apiPair, closePages } from './helpers';
import { pdfAttachment } from './pdf-fixture';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const picker = (page: Page) => page.getByRole('dialog', { name: 'Страницы PDF' });
const sheets = (page: Page) => page.locator('[data-drawings] image[data-pdf-page]');
const ink = (page: Page) =>
  page.locator('[data-drawings] [data-shape-id] path:not([stroke="transparent"])');
const saved = (page: Page) => expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');

async function open(page: Page, id: string) {
  await page.goto('/room/' + id + '/board');
  await saved(page);
}
async function capture(page: Page, name: string) {
  if (process.env.VISUAL_DIR) {
    await page.mouse.move(8, 8);
    await page.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      scale: 'css',
      animations: 'disabled',
    });
  }
}
const positions = (p: Page) =>
  sheets(p).evaluateAll((images) =>
    images
      .map((el) => ({
        page: Number(el.getAttribute('data-pdf-page')),
        href: el.getAttribute('href'),
        top: Number(el.getAttribute('y')),
        left: Number(el.getAttribute('x')),
        w: Number(el.getAttribute('width')),
        h: Number(el.getAttribute('height')),
      }))
      .sort((a, b) => a.top - b.top),
  );

test('PDF · выбор страниц, общая отмена, записи поверх листов и экспорт с пометками', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    const uploads: string[] = [];
    t.on('request', (req) => {
      const url = new URL(req.url());
      if (req.method() === 'POST' && url.pathname === '/api/files')
        uploads.push(url.searchParams.get('name') ?? '');
    });
    await button(t, 'Добавить на доску').click();
    const choose = t.waitForEvent('filechooser');
    await t.getByRole('button', { name: /^PDF(?:\s|$)/ }).click();
    await (await choose).setFiles(pdfAttachment(6));
    const dialog = picker(t);
    await expect(dialog.locator('.pdf-thumbnail[style*="blob:"]')).toHaveCount(6);
    await dialog.getByLabel('Номера страниц').fill('6, 1-2, 6');
    await expect(dialog.locator('.pdf-page[aria-pressed=true]')).toHaveCount(3);
    await button(t, 'Страница 6').click();
    await expect(dialog.getByLabel('Номера страниц')).toHaveValue('1–2');
    await button(t, 'Страница 6').click();
    await expect(dialog.getByLabel('Номера страниц')).toHaveValue('1–2, 6');
    await audit(t, 'Выбор страниц PDF');
    await capture(t, 'pdf-choose');
    expect(uploads).toEqual([]);
    await dialog.getByRole('button', { name: 'Добавить на доску' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(sheets(s)).toHaveCount(3);
    await saved(t);
    expect(uploads).toHaveLength(3);
    for (const name of uploads) expect(name).toMatch(/\.(png|jpe?g)$/i);
    await expect(button(t, 'Карандаш')).toHaveAttribute('aria-pressed', 'true');
    const placed = await positions(t);
    expect(placed.map((p) => p.page)).toEqual([1, 2, 6]);
    expect(await positions(s)).toEqual(placed);
    for (const [i, page] of placed.entries()) {
      expect(page.w / page.h).toBeCloseTo(page.page % 2 ? 3 / 4 : 4 / 3, 3);
      expect(page.href).toMatch(/^\/api\/files\//);
      const response = await s.request.get(page.href!);
      expect(response.headers()['content-type']).toMatch(/^image\/(png|jpeg)/);
      if (i) {
        const previous = placed[i - 1];
        expect(page.top).toBeGreaterThanOrEqual(previous.top + previous.h);
        expect(Math.max(page.left, previous.left)).toBeLessThan(
          Math.min(page.left + page.w, previous.left + previous.w),
        );
      }
    }
    await button(t, 'Отменить действие').click();
    await expect(sheets(s)).toHaveCount(0);
    await button(t, 'Повторить действие').click();
    await expect.poll(() => positions(s)).toEqual(placed);
    await saved(t);
    const first = t.locator('image[data-pdf-page="1"]');
    const page = (await first.boundingBox())!;
    await button(t, 'Ластик').click();
    await t.mouse.click(page.x + page.width * 0.74, page.y + page.height * 0.62);
    await expect(sheets(t)).toHaveCount(3);
    await button(t, 'Карандаш').click();
    await button(t, 'Цвет и толщина').click();
    await button(t, 'Цвет #4659ed').click();
    await button(t, 'Толщина 6').click();
    await button(t, 'Цвет и толщина').click();
    // Trace y = x² − 4 through the first page's coordinate grid.
    for (let i = -28; i <= 28; i++) {
      const x = i / 10;
      await t.mouse.move(
        page.x + ((180 + x * 22) * page.width) / 360,
        page.y + ((182 - (x * x - 4) * 22) * page.height) / 480,
      );
      if (i === -28) await t.mouse.down();
    }
    await t.mouse.up();
    await expect(ink(s)).toHaveCount(1);
    await saved(t);
    await capture(t, 'pdf-ink');
    await s.reload();
    await saved(s);
    await expect(ink(s)).toHaveCount(1);
    expect(await positions(s)).toEqual(placed);
    const finish = await t.request.patch('/api/lessons/' + id, {
      data: { action: 'finish' },
      headers: { Origin: baseURL! },
    });
    expect(finish.ok()).toBe(true);
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    const downloading = s.waitForEvent('download');
    await button(s, 'Скачать доску в PNG').click();
    const file = await downloading;
    expect(file.suggestedFilename()).toMatch(/\.png$/);
    // A green page marker and blue ink must both survive the SVG to PNG export.
    const { data } = await sharp(await file.path())
      .resize({ height: 1000 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let green = 0,
      blue = 0;
    for (let i = 0; i < data.length; i += 3) {
      if (data[i + 1] > data[i] + 30 && data[i + 1] > data[i + 2] + 10) green++;
      if (data[i + 2] > data[i] + 85 && data[i + 2] > data[i + 1] + 55) blue++;
    }
    expect(green).toBeGreaterThan(50);
    expect(blue).toBeGreaterThan(20);
  } finally {
    await closePages(t, s);
  }
});

test('PDF · ученик перетаскивает повреждённый файл, затем выбирает страницу большого документа', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    const board = s.locator('.board-wrap');
    const dialog = picker(s);
    await board.drop({ files: { ...pdfAttachment(), buffer: Buffer.from('not a PDF') } });
    await expect(dialog.getByRole('alert')).toContainText('Не удалось прочитать PDF');
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(sheets(s)).toHaveCount(0);
    await board.drop({ files: pdfAttachment(24) });
    const submit = dialog.getByRole('button', { name: 'Добавить на доску' });
    const field = dialog.getByLabel('Номера страниц');
    await field.fill('1–21');
    await expect(submit).toBeDisabled();
    await expect(dialog.getByRole('alert')).toContainText('20');
    await field.fill('24');
    await expect(button(s, 'Страница 24')).toHaveAttribute('aria-pressed', 'true');
    await submit.click();
    await expect(sheets(t)).toHaveCount(1);
    await expect(sheets(t)).toHaveAttribute('data-pdf-page', '24');
    await saved(s);
    await expect(button(s, 'Карандаш')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await closePages(t, s);
  }
});
