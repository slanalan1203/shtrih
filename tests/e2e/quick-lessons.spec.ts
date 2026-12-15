import { test, expect, type Page } from '@playwright/test';
import { independent, checkMedia, apiPair, closePages, draw } from './helpers';
import { groupShot } from './group-helpers';
import { audit } from './audit';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
test('Разовое занятие · ссылка, гость без логина, возврат, общий звонок, доска и закрытие', async ({
  browser,
  baseURL,
}) => {
  const { t, s } = await apiPair(browser, baseURL!);
  const a = await independent(browser, baseURL!);
  const dialog = t.getByRole('dialog');
  try {
    await t.emulateMedia({ colorScheme: 'dark' });
    await t.goto('/');
    await button(t, 'Разовый урок').click();
    await dialog.getByLabel('Тема занятия').fill('Линейные функции');
    await dialog.getByLabel('Срок действия ссылки').selectOption({ label: 'Бессрочно' });
    await expect(button(t, '1 ученик')).toHaveAttribute('aria-pressed', 'true');
    await audit(t, 'Создание разового урока');
    await groupShot(t, 'quick-create');
    await button(t, 'Создать ссылку').click();
    await expect(dialog).toContainText('Бессрочно');
    const link = await dialog.getByLabel('Ссылка для учеников').inputValue();
    expect(link).toMatch(/\/join#[A-Za-z0-9_-]{43}$/);
    await button(t, 'Показать QR-код').click();
    await expect(t.locator('.guest-qr svg')).toBeVisible();
    await groupShot(t, 'quick-share');
    await dialog.getByRole('button', { name: 'Войти в урок', exact: true }).click();
    await dialog.getByRole('button', { name: /Звонок и доска/ }).click();
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await a.setViewportSize({ width: 390, height: 844 });
    await a.goto(link);
    await expect(a.getByRole('heading', { name: 'Линейные функции' })).toBeVisible();
    expect(await a.evaluate(() => window.testConnections.length)).toBe(0);
    await audit(a, 'Приглашение гостя');
    await groupShot(a, 'quick-entry');
    await a.getByLabel('Ваше имя').fill('Марина');
    await a.getByRole('button', { name: /Звонок и доска/ }).click();
    await expect(t.locator('.room-events')).toContainText('Вход в звонок · Марина');
    await Promise.all([checkMedia(t), checkMedia(a)]);
    await expect(t.locator('.video-stack')).toContainText('Марина');
    expect((await (await a.request.get('/api/session')).json()).me).toBeNull();
    await draw(a, 145, 414);
    await expect(t.locator('[data-drawings] [data-shape-id]')).toHaveCount(1);
    await a.reload();
    await expect(a.locator('[data-drawings] [data-shape-id]')).toHaveCount(1);
    await button(a, 'Выйти').click();
    await expect(a.getByText('Продолжить как Марина')).toBeVisible();
    await a.getByRole('button', { name: /Только доска/ }).click();
    await expect(a.locator('.classroom')).toHaveAttribute('data-device', 'board');
    await s.goto(link);
    await expect(s.getByText('Все места заняты')).toBeVisible();
    await button(t, 'Выйти').click();
    await button(t, 'Завершить урок').click();
    await expect(a.getByText('Занятие завершено')).toBeVisible();
    await button(t, 'К разовым урокам').click();
    await button(t, 'Мои разовые уроки').click();
    await expect(dialog).toContainText('Сохранённые доски');
    await dialog.getByText('Линейные функции').click();
    await expect(t.locator('[data-drawings] [data-shape-id]')).toHaveCount(1);
    await a.goto(link);
    await expect(a.getByText('Урок недоступен')).toBeVisible();
  } finally {
    await closePages(t, s, a);
  }
});

test('Гостевая группа · два места, только доска, повторное открытие и отзыв из кабинета', async ({
  browser,
  baseURL,
}) => {
  const { t, s, pupilProfile } = await apiPair(browser, baseURL!);
  const a = await independent(browser, baseURL!);
  const dialog = t.getByRole('dialog');
  try {
    await t.setViewportSize({ width: 375, height: 760 });
    await t.goto('/schedule');
    await button(t, 'Разовый урок').click();
    await button(t, '2 ученика').click();
    await dialog.getByLabel('Срок действия ссылки').selectOption('3');
    await button(t, 'Создать ссылку').click();
    const link = await dialog.getByLabel('Ссылка для учеников').inputValue();
    await button(t, 'Закрыть').click();
    await t.reload();
    await button(t, 'Разовый урок').click();
    await button(t, 'Мои разовые уроки').click();
    await dialog.locator('.quick-row').click();
    expect(await dialog.getByLabel('Ссылка для учеников').inputValue()).toBe(link);
    for (const [p, name] of [
      [a, 'Диана'],
      [s, 'Аня'],
    ] as const) {
      await p.goto(link);
      await p.getByLabel('Ваше имя').fill(name);
      await p.getByRole('button', { name: /Только доска/ }).click();
      await expect(p.locator('.classroom')).toHaveAttribute('data-device', 'board');
      await expect(p.locator('.video-stack')).toHaveCount(0);
    }
    await draw(s, 310, 410);
    await expect(a.locator('[data-drawings] [data-shape-id]')).toHaveCount(1);
    await button(t, 'Завершить урок').click();
    await button(t, 'Завершить для всех').click();
    for (const p of [a, s]) await expect(p.getByText('Занятие завершено')).toBeVisible();
    expect((await (await s.request.get('/api/session')).json()).me.email).toBe(pupilProfile.email);
  } finally {
    await closePages(t, s, a);
  }
});
