import { expect, test, type Page } from '@playwright/test';
import { apiPair, closePages, independent } from './helpers';
import { pdfAttachment } from './pdf-fixture';

const sheet = (p: Page) => p.locator('[data-drawings] image[data-pdf-page][data-locked]');

test('PDF · гость добавляет страницу, после завершения доступ к ней остаётся у преподавателя', async ({
  browser,
  baseURL,
}) => {
  const { t, s } = await apiPair(browser, baseURL!);
  const guest = await independent(browser, baseURL!);
  const title = 'График функции на листе PDF';
  const headers = { Origin: baseURL! };
  try {
    const link = await t.request.post('/api/quick', {
      headers,
      data: { title, seats: 1, hours: 2 },
    });
    expect(link.ok()).toBe(true);
    const { id, key } = await link.json();
    await t.goto('/room/' + id + '/board');
    await guest.goto('/join#' + key);
    await guest.getByLabel('Ваше имя').fill('Марина');
    await guest.getByRole('button', { name: /Только доска/ }).click();
    for (const p of [t, guest]) {
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }

    await guest.getByRole('button', { name: 'Добавить на доску', exact: true }).click();
    const menu = guest.getByRole('dialog', { name: 'Добавить на доску' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Библиотека заданий' })).toHaveCount(0);
    expect((await guest.request.get('/api/exercises')).status()).toBe(401);
    await guest.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await guest.getByLabel('Файл PDF', { exact: true }).setInputFiles(pdfAttachment(1));
    const picker = guest.getByRole('dialog', { name: 'Страницы PDF' });
    await picker.getByRole('button', { name: 'Добавить на доску', exact: true }).click();
    await expect(picker).toHaveCount(0);
    await expect(sheet(t)).toBeVisible();
    await expect(sheet(t)).toHaveAttribute('data-pdf-page', '1');
    await expect(sheet(t)).toHaveAttribute('data-locked', 'true');
    await expect(guest.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    const path = (await sheet(t).getAttribute('href'))!;
    expect(path).toMatch(/^\/api\/files\/[a-f0-9-]+$/);
    await expect(sheet(guest)).toHaveAttribute('href', path);
    const page = await t.request.get(path);
    expect(page.status()).toBe(200);
    expect(page.headers()['content-type']).toMatch(/^image\/(?:png|jpeg)/);
    const bytes = await page.body();
    expect(bytes.length).toBeGreaterThan(0);
    expect(await (await guest.request.get(path)).body()).toEqual(bytes);
    // A regular pupil of this teacher has no seat in the one-off lesson.
    expect((await s.request.get(path)).status()).toBe(404);

    const finish = await t.request.patch('/api/lessons/' + id, {
      headers,
      data: { action: 'finish' },
    });
    expect(finish.ok()).toBe(true);
    await expect(guest.getByText('Занятие завершено')).toBeVisible();
    expect((await guest.request.get(path)).status()).toBe(401);

    await t.goto('/');
    await t.getByRole('button', { name: 'Разовый урок', exact: true }).click();
    await t.getByRole('button', { name: 'Мои разовые уроки' }).click();
    await t.getByRole('dialog').getByText(title, { exact: true }).click();
    await expect(t.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await expect(sheet(t)).toHaveAttribute('href', path);
    expect(await (await t.request.get(path)).body()).toEqual(bytes);
  } finally {
    await closePages(t, s, guest);
  }
});
