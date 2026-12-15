import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';

async function shot(page: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await page.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
}
test('Три режима на телефоне и iPad помещаются на экране, тихий вход обходится без микрофона', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, student, baseURL!);
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined }),
    );
    await page.goto('/');
    const hero = page.locator('.next-card');
    const options = ['Звонок и доска', 'Только доска', 'Только звонок'];
    for (const name of options)
      await expect(hero.getByRole('button', { name, exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
      [834, 1194],
      [1024, 768],
      [1194, 834],
    ]) {
      await page.setViewportSize({ width, height });
      const checking = await hero.evaluate((el) => {
        const card = el.getBoundingClientRect();
        return [...el.querySelectorAll('.join-modes button')].map((btn) => {
          const r = btn.getBoundingClientRect();
          return (
            r.right <= card.right &&
            r.left >= card.left &&
            r.bottom <= card.bottom &&
            r.height >= 38 &&
            btn.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
          );
        });
      });
      expect.soft(checking, String(width)).toEqual([true, true, true]);
      await shot(page, 'modes-home-' + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await hero.getByRole('button', { name: 'Только доска', exact: true }).tap();
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(page.locator('.classroom')).toHaveAttribute('data-layout', 'board');
    await expect(page.locator('.video-stack,video,audio,.room-warning')).toHaveCount(0);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [834, 1194],
      [1194, 834],
    ]) {
      await page.setViewportSize({ width, height });
      expect(
        await page.locator('.tablet-actions').evaluate((el) => {
          const title = document.querySelector('.room-header')!.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          return (
            r.left >= title.right + 3 &&
            r.right <= innerWidth &&
            [...el.querySelectorAll('button')].every((b) => {
              const box = b.getBoundingClientRect();
              return b.contains(
                document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
              );
            })
          );
        }),
        String(width),
      ).toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'phone-board-chat-button');
    await page.getByLabel('Чат занятия').tap();
    const message = page.getByLabel('Сообщение', { exact: true });
    await message.fill('Можно задать вопрос с телефона?');
    await page.getByLabel('Отправить', { exact: true }).tap();
    await expect(page.getByRole('log')).toContainText('Можно задать вопрос с телефона?');
    await page.getByLabel('Скрыть чат').tap();
    await expect(page.locator('.video-stack,video,audio,.room-warning')).toHaveCount(0);
    await page.getByLabel('Только доска', { exact: true }).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCount(1);
    await shot(page, 'mobile-modes');
    await audit(page, 'Выбор режима на телефоне');
    await dialog.getByRole('button', { name: /^Только звонок/ }).tap();
    await expect(page).toHaveURL(baseURL + '/room/' + id + '?mode=call');
    await expect(page.locator('.classroom')).toHaveAttribute('data-layout', 'call');
    await page.getByLabel('Скрыть предупреждение').tap();
    await expect(page.getByTestId('canvas')).toHaveCount(0);
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [834, 1194],
      [1194, 834],
    ]) {
      await page.setViewportSize({ width, height });
      const overlap = await page.evaluate(() => {
        const rect = (css: string) => document.querySelector(css)!.getBoundingClientRect();
        const exit = rect('.room-header'),
          show = rect('.return-board'),
          controls = rect('.call-controls'),
          video = rect('.video-tile:not(.is-local)');
        return (
          exit.right > show.left ||
          controls.top < video.bottom - 1 ||
          show.bottom > video.top ||
          exit.bottom > video.top ||
          controls.left < 0 ||
          controls.right > innerWidth
        );
      });
      expect.soft(overlap, 'звонок ' + width).toBe(false);
      await shot(page, 'mobile-call-' + width);
    }
    await page.getByRole('button', { name: 'Показать доску' }).tap();
    await expect(page.locator('.classroom')).toHaveAttribute('data-layout', 'mixed');
    await expect(page.getByTestId('canvas')).toBeVisible();
    await expect(page).toHaveURL(baseURL + '/room/' + id);
  } finally {
    await student.close();
  }
});
