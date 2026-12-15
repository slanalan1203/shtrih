import { test, expect, type Page } from '@playwright/test';
import { apiPair, checkMedia, closePages, draw } from './helpers';
import { audit } from './audit';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const theme = (page: Page, expected: 'light' | 'dark') =>
  expect(page.locator('html')).toHaveAttribute('data-theme', expected);
const choice = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Тема оформления' }).getByRole('button', { name, exact: true });

test('Тема · система, явный выбор, перезагрузка, соседняя вкладка и возврат к системе', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /hydration|hydrate|react error/i.test(m.text())) errors.push(m.text());
  });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/');
  await theme(page, 'dark');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await theme(page, 'light');
  await page.reload();
  await theme(page, 'light');
  const second = await page.context().newPage();
  await second.emulateMedia({ colorScheme: 'light' });
  await second.goto('/');
  await theme(second, 'light');
  await page.bringToFront();
  await page.getByRole('button', { name: 'Преподаватель', exact: true }).click();
  await expect(page.locator('.next-card')).toBeVisible();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await theme(second, 'dark');
  await page.getByRole('button', { name: /Мой профиль/ }).click();
  await expect(choice(page, 'Тёмная')).toHaveAttribute('aria-pressed', 'true');
  await choice(page, 'Как на устройстве').click();
  await theme(second, 'light');
  await second.close();
  await theme(page, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await theme(page, 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await theme(page, 'dark');
  await expect(choice(page, 'Как на устройстве')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.next-card')).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: 'Расписание' }).click();
  await expect(page.locator('.calendar-grid')).toBeVisible();
  await page.locator('.primary-new').click();
  await page.getByRole('button', { name: 'Группа', exact: true }).click();
  await audit(page, 'Групповое занятие');
  expect(errors).toEqual([]);
});

test('Тема · нет доступа к постоянному хранилищу и узкий экран', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Unavailable', 'SecurityError');
      },
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await theme(page, 'dark');
  await audit(page, 'Вход с телефона');
  await page.getByRole('button', { name: 'Ученик', exact: true }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await theme(page, 'dark');
  await expect(page.getByRole('button', { name: /Мой профиль/ })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const width of [390, 968, 969, 1071, 1151]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole('button', { name: /Мой профиль/ })).toBeInViewport({ ratio: 1 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await theme(page, 'light');
});

test('Тема · общая доска с разным фоном, живым пером, сохранением цветов и звонка', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.emulateMedia({ colorScheme: 'dark' });
    await s.emulateMedia({ colorScheme: 'light' });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([checkMedia(t), checkMedia(s)]);
    const connections = () => t.evaluate(() => window.testConnections.length);
    const count = await connections();
    const item = (p: Page) => p.locator('[data-drawings] [data-shape-id]');
    await theme(t, 'dark');
    await theme(s, 'light');
    await draw(t, 250, 310);
    await expect(item(s)).toHaveCount(1);
    await expect(item(t)).toHaveCSS('stroke', 'rgb(239, 244, 241)');
    await expect(item(s)).toHaveCSS('stroke', 'rgb(33, 41, 67)');
    expect(await item(t).evaluate((e) => e.outerHTML)).toBe(await item(s).evaluate((e) => e.outerHTML));
    const prior = await item(t).getAttribute('data-shape-id');
    await t.getByRole('button', { name: 'Режим занятия', exact: true }).click();
    await choice(t, 'Светлая').click();
    await theme(t, 'light');
    await expect(item(t)).toHaveCSS('stroke', 'rgb(33, 41, 67)');
    await choice(t, 'Тёмная').click();
    const sheet = t.getByRole('checkbox', { name: 'Белый фон доски' });
    await sheet.check();
    await theme(t, 'dark');
    await expect(item(t)).toHaveCSS('stroke', 'rgb(33, 41, 67)');
    await expect(t.getByTestId('canvas')).toHaveCSS('background-color', 'rgb(252, 253, 251)');
    await sheet.uncheck();
    await expect(item(t)).toHaveCSS('stroke', 'rgb(239, 244, 241)');
    await t.keyboard.press('Escape');
    await expect(item(t)).toHaveAttribute('data-shape-id', prior!);
    await theme(s, 'light');
    await expect(item(s)).toHaveCount(1);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await checkMedia(t);
    expect(await connections()).toBe(count);
    await t.mouse.move(350, 480);
    await t.mouse.down();
    await t.mouse.move(410, 440, { steps: 5 });
    await expect(t.locator('[data-live-ink]')).toHaveCSS('stroke', 'rgb(239, 244, 241)');
    await t.mouse.up();
    await expect(item(s)).toHaveCount(2);
  } finally {
    await closePages(t, s);
  }
});

test('Тема · история и PNG одинаковы при смене темы, исходные чернила на белой бумаге', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ученик', exact: true }).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.goto('/history');
  await page.getByRole('button', { name: 'Доска', exact: true }).first().click();
  const shape = page.locator('[data-drawings] [data-shape-id][stroke="#212943"]').first();
  const bitmap = async () => {
    const wait = page.waitForEvent('download');
    await page.getByLabel('Скачать доску в PNG').click();
    return readFile(await (await wait).path());
  };
  await expect(shape).toHaveCSS('stroke', 'rgb(239, 244, 241)');
  const dark = await bitmap();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(shape).toHaveCSS('stroke', 'rgb(33, 41, 67)');
  const light = await bitmap();
  expect(dark.equals(light)).toBe(true);
  const { data, info } = await sharp(dark).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(Array.from(data.subarray(0, 3))).toEqual([255, 255, 255]);
  let original = 0;
  for (let i = 0; i < data.length; i += info.channels)
    if (data[i] === 33 && data[i + 1] === 41 && data[i + 2] === 67) original++;
  expect(original).toBeGreaterThan(50);
});

test('Тема · тёмное оформление до загрузки приложения, неизвестное значение следует системе', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() =>
    localStorage.setItem('shtrih.theme', location.pathname === '/login' ? 'dark' : 'unexpected'),
  );
  await page.route('**/_next/static/**/*.js*', (route) => route.abort());
  await page.goto('/login');
  await theme(page, 'dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(17, 21, 19)');
  await page.goto('/register');
  await theme(page, 'light');
});
