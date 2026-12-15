import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';

async function capture(p: Page, name: string) {
  await p.evaluate(() => document.fonts.ready);
  await p.mouse.move(1, 1);
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      fullPage: true,
    });
  const excess = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(excess, 'Горизонтальный выход за экран на ' + name).toBeLessThanOrEqual(1);
}
test('Демо и основные разделы на широком и узком экранах', async ({ page }) => {
  const clientErrors: string[] = [];
  page.on('pageerror', (e) => clientErrors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'С возвращением!' })).toBeVisible();
  await capture(page, 'login');
  await page.getByRole('button', { name: 'Преподаватель', exact: true }).click();
  await expect(page.locator('.next-card')).toBeVisible();
  await expect(page.getByRole('button', { name: /Мой профиль, Анна Орлова/ })).toBeVisible();
  await capture(page, 'teacher');
  if (!process.env.ONLY_HOME) {
    for (const [title, key] of [
      ['Расписание', 'schedule'],
      ['Ученики', 'students'],
      ['Домашние задания', 'homework'],
      ['Материалы', 'materials'],
      ['История занятий', 'history'],
    ]) {
      await page
        .getByRole('navigation')
        .getByRole('button', { name: new RegExp(title) })
        .click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await capture(page, key);
    }
    await page.goto('/students');
    await page
      .getByRole('button', { name: /Михаил Соколов/ })
      .first()
      .click();
    await expect(page.getByLabel('Личные заметки')).toBeVisible();
    await capture(page, 'student-card');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /Главная/ })
      .click();
    await page.getByRole('button', { name: 'Мой профиль' }).click();
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await page.getByRole('button', { name: 'Ученик', exact: true }).click();
    await expect(page.getByRole('button', { name: /Мой профиль, Михаил Соколов/ })).toBeVisible();
    await capture(page, 'student');
    await page.getByRole('navigation').getByRole('button', { name: 'Мой прогресс' }).click();
    await expect(page.locator('.metrics')).toBeVisible();
    await capture(page, 'progress');
  }
  expect(clientErrors).toEqual([]);
});
test('Мобильная навигация и календарь', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.auth-body')).toBeVisible();
  await capture(page, 'mobile-login');
  await page.getByRole('button', { name: 'Преподаватель', exact: true }).click();
  await expect(page.locator('.next-card')).toBeVisible();
  await capture(page, 'mobile-home');
  for (const [key, section] of [
    ['schedule', 'Расписание'],
    ['students', 'Ученики'],
    ['homework', 'Домашние задания'],
    ['materials', 'Материалы'],
    ['history', 'История занятий'],
  ]) {
    await page.getByRole('button', { name: 'Меню', exact: true }).click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: new RegExp(section) })
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(section);
    await capture(page, 'mobile-' + key);
  }
  await page.setViewportSize({ width: 320, height: 710 });
  await capture(page, 'small-history');
});
