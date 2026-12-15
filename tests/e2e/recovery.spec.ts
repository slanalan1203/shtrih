import { expect, test } from '@playwright/test';
import { testServer } from '../../scripts/test-server';
import { apiPair, checkMedia, closePages, draw } from './helpers';

test('Открытая комната восстанавливает доску, чат и звонок после остановки сервера и PostgreSQL', async ({
  browser,
}) => {
  test.setTimeout(135000);
  const server = testServer({
    port: '3212',
    databasePort: '55438',
    name: 'live-recovery',
    turnPort: '53483',
  });
  try {
    const first = await server.launch();
    const { t, s, id } = await apiPair(browser, server.origin);
    try {
      await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
      await Promise.all([t, s].map(checkMedia));
      await draw(t, 200, 290);
      await expect(s.locator('[data-shape-id]')).toHaveCount(1);
      await t.getByRole('button', { name: 'Чат занятия' }).click();
      await t.getByLabel('Сообщение', { exact: true }).fill('Условие остаётся в чате');
      await t.getByLabel('Сообщение', { exact: true }).press('Enter');
      await expect(s.locator('.chat-toggle b')).toHaveText('1');
      await server.stop();
      for (const page of [t, s])
        await expect(page.getByRole('status').filter({ hasText: 'Нет сети' })).toContainText('Нет сети');
      await draw(s, 320, 350, 'Линия');
      await expect(s.locator('[data-shape-id]')).toHaveCount(2);
      const second = await server.launch();
      expect(second).not.toBe(first);
      await expect(t.locator('[data-shape-id]')).toHaveCount(2, { timeout: 25000 });
      await expect(s.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
      await Promise.all([t, s].map(checkMedia));
      for (const page of [t, s]) {
        expect(await page.evaluate(() => window.testConnections.length)).toBeGreaterThan(1);
        expect(
          await page.evaluate(
            () => window.testConnections.at(-1)?.getConfiguration().iceTransportPolicy,
          ),
        ).toBe('relay');
      }
      await s.getByRole('button', { name: 'Чат занятия' }).click();
      await expect(s.getByText('Условие остаётся в чате')).toBeVisible();
      await s.getByLabel('Сообщение', { exact: true }).fill('Снова на связи');
      await s.getByLabel('Сообщение', { exact: true }).press('Enter');
      await expect(t.getByText('Снова на связи')).toBeVisible();
    } finally {
      await closePages(t, s);
    }
  } finally {
    await server.stop();
  }
});
