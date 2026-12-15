import { expect, test } from '@playwright/test';
import { apiPair, checkMedia, closePages, draw } from './helpers';

test('Двусторонний WebRTC, совместная доска, чат, обрыв и восстановление', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t.goto('/room/' + id), s.goto('/room/' + id)]);
    await Promise.all([checkMedia(t), checkMedia(s)]);
    const shapes = '[data-shape-id]';
    await Promise.all([draw(t, 250, 260), draw(s, 460, 340, 'Прямоугольник')]);
    for (const p of [t, s]) await expect(p.locator(shapes)).toHaveCount(2);
    await t.mouse.move(400, 200, { steps: 6 });
    await expect(s.getByTestId('peer-cursor')).toBeVisible();
    await t.getByLabel('Отменить действие').click();
    await expect(s.locator(shapes)).toHaveCount(1);
    await t.getByLabel('Повторить действие').click();
    await expect(s.locator(shapes)).toHaveCount(2);
    await t.getByLabel('Выключить микрофон').click();
    await expect(t.getByLabel('Включить микрофон')).toBeVisible();
    await t.getByLabel('Включить микрофон').click();
    await s.getByLabel('Выключить камеру').click();
    await expect(t.getByTestId('remote-video')).toHaveClass(/no-video/);
    await s.getByLabel('Включить камеру').click();
    await expect(t.getByTestId('remote-video')).not.toHaveClass(/no-video/);
    await t.getByRole('button', { name: 'Чат занятия' }).click();
    await s.getByRole('button', { name: 'Чат занятия' }).click();
    await t.getByLabel('Сообщение', { exact: true }).fill('Проверь второй корень');
    await t.getByLabel('Сообщение', { exact: true }).press('Enter');
    await expect(s.getByText('Проверь второй корень')).toBeVisible();
    await t.getByLabel('Скрыть чат').click();
    await s.reload();
    await Promise.all([checkMedia(t), checkMedia(s)]);
    await expect(s.locator(shapes)).toHaveCount(2);
    await s.getByRole('button', { name: 'Чат занятия' }).click();
    await expect(s.getByText('Проверь второй корень')).toBeVisible();
    await s.getByLabel('Скрыть чат').click();
    await t.getByLabel('Переподключиться').click();
    await Promise.all([checkMedia(t), checkMedia(s)]);
    await t.context().setOffline(true);
    await expect(t.getByRole('status').filter({ hasText: 'Нет сети' })).toContainText('Нет сети', {
      timeout: 12000,
    });
    await draw(t, 380, 170, 'Эллипс');
    await t.context().setOffline(false);
    await expect(s.locator(shapes)).toHaveCount(3, { timeout: 20000 });
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await Promise.all([checkMedia(t), checkMedia(s)]);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок' }).click();
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await expect(s.getByLabel('Карандаш')).toHaveCount(0);
    await expect(s.locator(shapes)).toHaveCount(3);
  } finally {
    await closePages(t, s);
  }
});

test('Отказ в доступе к устройствам не блокирует урок. Звук и видео можно включить позже', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.addInitScript(() => {
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      let remaining = 3;
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (remaining-- > 0) throw new DOMException('Permission denied', 'NotAllowedError');
        return real(constraints);
      };
    });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await expect(t.getByText('Не все устройства доступны.', { exact: false })).toBeVisible();
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await draw(t, 240, 240);
    await expect(s.locator('[data-shape-id]')).toHaveCount(1);
    await t.getByLabel('Включить микрофон').click();
    await expect(t.getByLabel('Выключить микрофон')).toBeVisible();
    await t.getByLabel('Включить камеру').click();
    await Promise.all([t, s].map(checkMedia));
    await expect(t.getByTestId('remote-video')).toBeVisible();
  } finally {
    await closePages(t, s);
  }
});
