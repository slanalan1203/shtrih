import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { audit } from '../e2e/audit';
import { setupPair } from '../e2e/helpers';
import { pdfAttachment } from '../e2e/pdf-fixture';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const saved = (page: Page) => expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
const sheet = '[data-drawings] image[data-pdf-page="1"]';

test('PDF · выбор касанием, лист по размеру экрана и штрих поверх него на планшете', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all(
      [page, peer].map(async (p) => {
        await p.goto('/room/' + id + '/board');
        await saved(p);
      }),
    );
    await button(page, 'Добавить на доску').tap();
    await page.getByLabel('Файл PDF', { exact: true }).setInputFiles(pdfAttachment(6));
    const dialog = page.getByRole('dialog', { name: 'Страницы PDF' });
    await expect(dialog.locator('.pdf-thumbnail[style*="blob:"]')).toHaveCount(6);
    for (const [width, height] of [
      [390, 844],
      [834, 1194],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          dialog.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return (
              box.left >= -1 &&
              box.top >= -1 &&
              box.right <= innerWidth + 1 &&
              box.bottom <= innerHeight + 1 &&
              el.scrollWidth <= el.clientWidth + 1
            );
          }),
        )
        .toBe(true);
    }
    await button(page, 'Страница 1').tap();
    await expect(button(page, 'Страница 1')).toHaveAttribute('aria-pressed', 'true');
    await audit(page, 'Выбор страниц PDF на планшете');
    await dialog.getByRole('button', { name: 'Добавить на доску' }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(peer.locator(sheet)).toHaveCount(1);
    await expect(button(page, 'Карандаш')).toHaveAttribute('aria-pressed', 'true');
    const first = page.locator(sheet);
    const box = (await first.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(3 / 4, 2);
    expect(box.width).toBeGreaterThan(300);
    await expect(first).toBeInViewport({ ratio: 0.99 });

    // Touch the left root, then draw the curve with simulated pen events.
    await page.touchscreen.tap(box.x + (box.width * 136) / 360, box.y + (box.height * 182) / 480);
    await expect(peer.locator('[data-drawings] [data-shape-id] circle')).toHaveCount(1);
    await first.evaluate((image) => {
      const box = image.getBoundingClientRect();
      for (let i = -28; i <= 28; i++) {
        const x = i / 10;
        const phase = i === -28 ? 'down' : i === 28 ? 'up' : 'move';
        image.dispatchEvent(
          new PointerEvent('pointer' + phase, {
            pointerId: 1,
            pointerType: 'pen',
            bubbles: true,
            cancelable: true,
            isPrimary: true,
            button: phase === 'move' ? -1 : 0,
            buttons: phase === 'up' ? 0 : 1,
            width: 1,
            height: 1,
            pressure: phase === 'up' ? 0 : 0.65,
            tiltX: 18,
            clientX: box.left + ((180 + x * 22) * box.width) / 360,
            clientY: box.top + ((182 - (x * x - 4) * 22) * box.height) / 480,
          }),
        );
      }
    });
    const pen = peer.locator('[data-drawings] [data-ink=pressure]');
    await expect(pen).toHaveCount(1);
    await saved(page);
    if (process.env.VISUAL_DIR)
      await page.screenshot({
        path: resolve(process.env.VISUAL_DIR, 'ipad-pdf.png'),
        scale: 'css',
        animations: 'disabled',
      });
    await button(page, 'Отменить действие').tap();
    await expect(pen).toHaveCount(0);
    await expect(peer.locator(sheet)).toHaveCount(1);
  } finally {
    await peer.close();
  }
});
