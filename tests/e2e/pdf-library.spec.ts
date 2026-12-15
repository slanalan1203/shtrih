import { expect, test, type Page, type Locator } from '@playwright/test';
import { resolve } from 'node:path';
import type { Exercise } from '../../lib/types';
import { apiPair, closePages } from './helpers';
import { audit } from './audit';
import { pdfAttachment } from './pdf-fixture';

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });
const saved = (p: Page) => expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
const sheet = (p: Page, n: number) => p.locator('[data-drawings] image[data-pdf-page="' + n + '"]');

async function shot(p: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
}

test('Страница из задачника в личной библиотеке, клавиша K и вставка в два шага с независимым редактированием', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.goto('/library');
    await button(t, 'Новое задание').click();
    const title = 'Построение графика';
    const prompt = 'Отметьте точки пересечения прямой с осями.';
    await t.getByLabel('Название', { exact: true }).fill(title);
    await t.getByLabel('Тема', { exact: true }).fill('Функции');
    await t.getByLabel('Условие', { exact: true }).fill(prompt);
    await t.getByLabel('Изображение или PDF', { exact: true }).setInputFiles(pdfAttachment());
    const picker = t.getByRole('dialog', { name: 'Страница PDF' });
    await button(picker, 'Страница 2').click();
    await expect(picker.locator('[aria-pressed=true]')).toHaveCount(1);
    await expect(picker.getByLabel('Номер страницы')).toHaveValue('2');
    await button(picker, 'Прикрепить страницу').click();
    await expect(picker).toHaveCount(0);
    await button(t, 'Сохранить').click();
    await expect(t.getByRole('dialog')).toHaveCount(0);
    const item: Exercise = (await (await t.request.get('/api/exercises')).json()).exercises[0];
    const original = '/api/files/' + item.asset!.id;
    const source = await t.request.get(original);
    expect(source.headers()['content-type']).toMatch(/^image\/(png|jpeg)/);
    expect((await s.request.get(original)).status()).toBe(404);

    await Promise.all(
      [t, s].map(async (p) => {
        await p.goto('/room/' + id + '/board');
        await saved(p);
      }),
    );
    await t.keyboard.press('k');
    await button(t, 'Вставить ' + title).click();
    await expect(s.locator('[data-drawings] text')).toHaveText(prompt);
    const image = s.locator('[data-drawings] image');
    await expect(image).toHaveCount(1);
    const href = (await image.getAttribute('href'))!;
    expect(href).not.toBe(original);
    expect((await s.request.get(href)).ok()).toBe(true);
    expect(
      Number(await image.getAttribute('width')) / Number(await image.getAttribute('height')),
    ).toBeCloseTo(4 / 3);
    expect(item.pdfPage).toBe(2);
    await expect(image).toHaveAttribute('data-pdf-page', '2');
    await expect(image).toHaveAttribute('data-locked', 'true');
    await expect(button(t, 'Карандаш')).toHaveAttribute('aria-pressed', 'true');
    await saved(t);
    await shot(t, 'library-board');
    await button(t, 'Отменить действие').click();
    await expect(s.locator('[data-drawings] [data-shape-id]')).toHaveCount(0);
    await button(t, 'Задания из библиотеки').click();
    await button(t, 'Вставить ' + title).click();
    await expect(image).toHaveCount(1);
    await saved(t);
    const card: Exercise = (await (await t.request.get('/api/exercises')).json()).exercises[0];
    expect(card).toEqual(item);
    await button(t, 'Библиотека заданий').click();
    await button(t, 'Вставить ' + title).click();
    await expect(image).toHaveCount(2);
    const [first, second] = await image.evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect()),
    );
    expect(second.x).toBeGreaterThan(first.x + first.width);
  } finally {
    await closePages(t, s);
  }
});

test('PDF · закрепление, рамка поверх страницы, удаление только пометок и переход между страницами в тёмной теме', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.emulateMedia({ colorScheme: 'dark' });
    await Promise.all(
      [t, s].map(async (p) => {
        await p.goto('/room/' + id + '/board');
        await saved(p);
      }),
    );
    await button(t, 'Добавить на доску').click();
    await audit(t, 'Меню добавления на доску');
    await shot(t, 'board-add');
    await t.getByLabel('Файл PDF', { exact: true }).setInputFiles(pdfAttachment(2));
    const picker = t.getByRole('dialog', { name: 'Страницы PDF' });
    await button(picker, 'Выбрать все').click();
    await button(picker, 'Добавить на доску').click();
    await expect(sheet(s, 1)).toHaveAttribute('data-locked', 'true');
    await expect(sheet(t, 1)).toHaveCSS('filter', /invert/);
    const page = (await sheet(t, 1).boundingBox())!;
    const x = page.x + page.width * 0.55,
      y = page.y + page.height * 0.58;
    async function drag(fromX: number, fromY: number, toX: number, toY: number) {
      await t.mouse.move(fromX, fromY);
      await t.mouse.down();
      await t.mouse.move(toX, toY, { steps: 10 });
      await t.mouse.up();
    }
    await drag(x, y, x + 60, y + 40);
    await expect(s.locator('[data-drawings] [data-shape-id]')).toHaveCount(3);
    await shot(t, 'pdf-night');
    await button(t, 'Выделить').click();
    await drag(x - 35, y - 30, x + 92, y + 75);
    await button(t, 'Удалить объект').click();
    await expect(s.locator('[data-drawings] [data-shape-id]')).toHaveCount(2);
    await t.mouse.click(x, y);
    await expect(button(t, 'Открепить страницу')).toBeVisible();
    await expect(t.locator('[data-resize]')).toHaveCount(0);
    await t.keyboard.press('Backspace');
    await expect(sheet(t, 1)).toHaveCount(1);
    await button(t, 'Открепить страницу').click();
    await expect(sheet(s, 1)).not.toHaveAttribute('data-locked', 'true');
    await expect(t.locator('[data-resize]')).toHaveCount(4);
    await drag(x, y, x - 30, y - 10);
    await expect.poll(async () => (await sheet(s, 1).boundingBox())?.x).toBeCloseTo(page.x - 30, 0);
    await button(t, 'Закрепить страницу').click();
    await expect(sheet(s, 1)).toHaveAttribute('data-locked', 'true');
    await saved(t);
    await button(t, 'Добавить на доску').click();
    await button(t, 'Перейти к странице 2').click();
    await expect(sheet(t, 2)).toBeInViewport({ ratio: 0.98 });
    await expect(sheet(t, 1)).not.toBeInViewport({ ratio: 0.5 });
  } finally {
    await closePages(t, s);
  }
});
