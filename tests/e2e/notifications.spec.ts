import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { apiPair, closePages } from './helpers';
import { audit } from './audit';
import { groupShot } from './group-helpers';

test('Колокольчик · Telegram с подтверждением, отменой и отключением', async ({ browser, baseURL }) => {
  const { s, t } = await apiPair(browser, baseURL!);
  const popup = s.getByRole('dialog', { name: 'Уведомления' });
  try {
    let linked = false,
      pending = false;
    const url = 'https://t.me/test_bot?start=test';
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    await s.route('**/api/telegram**', async (route) => {
      const req = route.request();
      const method = new URL(req.url()).pathname.split('/').pop();
      if (method === 'connect') return route.fulfill({ json: { url, expiresAt } });
      if (method === 'confirm') {
        expect(req.postDataJSON().id).toBe('confirmed-id');
        pending = false;
        linked = true;
      }
      if (method === 'disconnect') linked = false;
      return route.fulfill({
        json: {
          available: true,
          linked,
          ...(pending ? { expiresAt, pending: { name: 'Мария', id: 'confirmed-id' } } : {}),
        },
      });
    });
    await s.goto('/?notices=1');
    await expect(popup).toBeVisible();
    await expect(popup.getByText('Подключить Telegram')).toBeVisible();
    await audit(s, 'Настройка напоминаний');
    await groupShot(s, 'telegram');
    await popup.getByText('Подключить Telegram').click();
    await expect(popup.getByRole('link', { name: 'Открыть Telegram' })).toHaveAttribute('href', url);
    pending = true;
    await s.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(popup).toContainText('Мария');
    await popup.getByText('Подтвердить', { exact: true }).click();
    await expect(popup).toContainText('Telegram подключён');
    await popup.getByText('Проверить отправку').click();
    await expect(popup.getByText('Отправлено')).toBeVisible();
    await popup.getByText('Отключить Telegram').click();
    await popup.getByText('Отмена').click();
    await expect(popup).toContainText('Telegram подключён');
    await popup.getByText('Отключить Telegram').click();
    await popup.getByText('Подтвердить отключение').click();
    await expect(popup.getByText('Подключить Telegram')).toBeVisible();
  } finally {
    await closePages(t, s);
  }
});

test('Открытый кабинет получает одно напоминание без перезагрузки и убирает его при отмене', async ({
  browser,
  baseURL,
}) => {
  const { s, t, id } = await apiPair(browser, baseURL!);
  try {
    await s.goto('/');
    await expect(s.locator('.next-card')).toBeVisible();
    const startsAt = DateTime.now()
      .setZone('Europe/Moscow')
      .plus({ minutes: 14 })
      .toFormat("yyyy-MM-dd'T'HH:mm");
    const patch = (data: object) =>
      t.request.patch('/api/lessons/' + id, { headers: { Origin: baseURL! }, data });
    await expect(
      await patch({ action: 'move', startsAt, duration: 60, title: 'Уравнения и системы' }),
    ).toBeOK();
    const alert = s.locator('.lesson-reminder');
    await expect(alert).toContainText('Скоро занятие', { timeout: 24000 });
    await expect(alert).toContainText('Уравнения и системы');
    await s.getByRole('button', { name: 'Уведомления', exact: true }).click();
    await expect(s.locator('.notice-list button').filter({ hasText: 'Скоро занятие' })).toHaveCount(1);
    await s.keyboard.press('Escape');
    await expect(await patch({ action: 'cancel' })).toBeOK();
    await expect(alert).toHaveCount(0);
    await s.getByRole('button', { name: 'Уведомления', exact: true }).click();
    await expect(s.locator('.notice-list')).toContainText('Отменено занятие');
    await expect(s.locator('.notice-list')).not.toContainText('Скоро занятие');
  } finally {
    await closePages(t, s);
  }
});
