import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { audit } from './audit';

for (const colorScheme of ['light', 'dark'] as const)
  test('Доступность входа, кабинетов, расписания и диалога · ' + colorScheme, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme });
    await page.goto('/');
    await expect(page.locator('.auth-body')).toBeVisible();
    await audit(page, 'Вход');
    await page.getByRole('button', { name: 'Преподаватель', exact: true }).click();
    await expect(page.locator('.next-card')).toBeVisible();
    await audit(page, 'Преподаватель');
    await page.getByRole('navigation').getByRole('button', { name: 'Расписание' }).click();
    await expect(page.locator('.calendar-grid')).toBeVisible();
    const filter = page.getByLabel('Фильтр участников');
    await expect(filter).toHaveCSS('appearance', 'none');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 940 });
      await filter.focus();
      // A responsive reflow may land between two browser calls. Measure the
      // arrow and its input in the same frame at the requested width.
      await expect(async () => {
        const { frame, icon, viewport } = await filter.evaluate((element) => ({
          frame: element.getBoundingClientRect().toJSON(),
          icon: element.parentElement!.querySelector('svg')!.getBoundingClientRect().toJSON(),
          viewport: window.innerWidth,
        }));
        expect(viewport).toBe(width);
        expect(icon.width).toBeGreaterThan(0);
        expect(Math.abs(icon.y + icon.height / 2 - frame.y - frame.height / 2)).toBeLessThan(1);
        expect(frame.x + frame.width - icon.x - icon.width).toBeGreaterThanOrEqual(10);
        expect(frame.x + frame.width).toBeLessThanOrEqual(width);
      }).toPass({ timeout: 2500 });
      if (process.env.VISUAL_DIR)
        await page.locator('.calendar-actions').screenshot({
          path: resolve(process.env.VISUAL_DIR, 'filter-' + colorScheme + '-' + width + '.png'),
          animations: 'disabled',
          scale: 'css',
        });
    }
    await page.setViewportSize({ width: 1440, height: 940 });
    await audit(page, 'Расписание');
    await page.locator('.primary-new').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await audit(page, 'Новое занятие');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.primary-new')).toBeFocused();
    await page.getByRole('button', { name: /Мой профиль/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await audit(page, 'Профиль');
    await page.getByRole('button', { name: 'Выйти', exact: true }).click();
    await page.getByRole('button', { name: 'Ученик', exact: true }).click();
    await expect(page.locator('.feedback')).toBeVisible();
    await audit(page, 'Ученик');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /Домашние задания/ })
      .click();
    await expect(page.locator('.tabs')).toBeVisible();
    await audit(page, 'Задания');
    await page.locator('.task-row').first().click();
    await expect(page.locator('.task-brief')).toBeVisible();
    await audit(page, 'Просмотр задания');
    await page.getByRole('navigation').getByRole('button', { name: 'Материалы' }).click();
    await expect(page.locator('.materials')).toBeVisible();
    await audit(page, 'Материалы');
    await page.getByRole('navigation').getByRole('button', { name: 'Мой прогресс' }).click();
    await expect(page.locator('.metrics')).toBeVisible();
    await audit(page, 'Прогресс');
    await page
      .getByRole('navigation')
      .getByRole('button', { name: /История и доски/ })
      .click();
    await page.getByRole('button', { name: 'Доска', exact: true }).first().click();
    await expect(page.locator('[data-shape-id]').first()).toBeVisible();
    await page.getByRole('button', { name: 'Чат занятия' }).click();
    await expect(page.locator('.bubble').first()).toBeVisible();
    await audit(page, 'Сохранённая доска и чат');
  });
