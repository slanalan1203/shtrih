import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function fits(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  expect(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        ![
          ...document.querySelectorAll(
            '[role=dialog],.tuition-settings,.income-controls,.income-row,.income-fields,.income-summary',
          ),
        ].some((el) => el.clientWidth + 1 < el.scrollWidth),
    ),
  ).toBe(true);
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
}

test('Телефон и iPad · стоимость в карточке, отметка из расписания и месяц по часовому поясу', async ({
  page,
  browser,
  baseURL,
}) => {
  const s = await browser.newPage({ baseURL });
  try {
    await setupPair(page, s, baseURL!);
    const pairId = (await (await page.request.get('/api/workspace')).json()).pairs[0].id;
    const planned = await page.request.post('/api/lessons', {
      headers: { Origin: baseURL! },
      data: { pairId, startsAt: '2024-06-01T00:15', duration: 45, title: 'Треугольники' },
    });
    expect(planned.ok()).toBe(true);
    const [{ id }] = await planned.json();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/students/' + pairId);
    await page.locator('.tuition-settings').getByRole('button', { name: 'Настроить' }).tap();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Ставка, ₽/ч').fill('2400');
    await button(page, '2 ч').tap();
    await expect(dialog.locator('.rate-preview')).toContainText('4 800 ₽');
    await fits(page, 'phone-rate');
    await button(page, 'Сохранить').tap();
    await expect(page.locator('.tuition-settings')).toContainText('2 400 ₽/ч');
    await page.goto('/schedule/' + id);
    await button(page, 'Учёт занятия').tap();
    await expect(dialog.getByLabel('Время, мин')).toHaveValue('45');
    await button(page, 'Проведено').tap();
    await dialog.getByLabel('Время, мин').fill('50');
    await expect(dialog.locator('.income-preview')).toContainText('2 000 ₽');
    await fits(page, 'phone-adjustment');
    await button(page, 'Сохранить').tap();
    await expect(page.locator('.income-total')).toHaveText('2 000 ₽');
    await expect(page.locator('.income-month')).toContainText('Июнь 2024');
    await expect(page.locator('.toast')).toHaveCount(0);
    await fits(page, 'phone-june');
    await button(page, 'Предыдущий месяц').tap();
    await expect(page.locator('.income-total')).toHaveText('0 ₽');
    await page.setViewportSize({ width: 834, height: 1194 });
    await button(page, 'Следующий месяц').tap();
    await expect(page.locator('.income-total')).toHaveText('2 000 ₽');
    await audit(page, 'Доход на iPad');
    await fits(page, 'ipad-june');
    await button(page, 'Меню').tap();
    await expect(button(page, 'Доход')).toHaveAttribute('aria-current', 'page');
  } finally {
    await s.close();
  }
});
