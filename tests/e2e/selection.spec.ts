import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { apiPair, closePages, draw } from './helpers';

async function drag(page: Page, from: number[], to: number[]) {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 10 });
  await page.mouse.up();
}
const objects = (p: Page) => p.locator('[data-drawings] [data-shape-id]');
test('Рамка, перенос группы и удаление одним действием с отменой и повтором у собеседника', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all(
      [t, s].map(async (p) => {
        await p.goto('/room/' + id);
        await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
      }),
    );
    await draw(t, 240, 240);
    await draw(t, 388, 246);
    await draw(t, 610, 288);
    await expect(objects(s)).toHaveCount(3);
    await t.getByLabel('Выделить', { exact: true }).click();
    await drag(t, [528, 339], [203, 193]);
    const del = t.getByLabel('Удалить выделенные объекты');
    await expect(del).toContainText('2');
    await expect(t.locator('.selection-frame')).toHaveCount(1);
    await expect(s.locator('.selection-frame')).toHaveCount(0);
    if (process.env.VISUAL_DIR)
      await t.screenshot({
        path: resolve(process.env.VISUAL_DIR, 'selected.png'),
        animations: 'disabled',
      });
    const before1 = (await objects(s).first().boundingBox())!;
    const before2 = (await objects(s).nth(1).boundingBox())!;
    await drag(t, [242, 241], [312, 321]);
    await expect
      .poll(async () => (await objects(s).nth(1).boundingBox())!.x)
      .toBeCloseTo(before2.x + 70, 1);
    expect((await objects(s).first().boundingBox())!.y).toBeCloseTo(before1.y + 80, 1);
    await del.click();
    await expect(objects(s)).toHaveCount(1);
    await t.getByLabel('Отменить действие').click();
    await expect(objects(s)).toHaveCount(3);
    await t.getByLabel('Отменить действие').click();
    await expect.poll(async () => (await objects(s).nth(1).boundingBox())!.x).toBeCloseTo(before2.x, 1);
    await t.keyboard.press('Control+Shift+z');
    await expect
      .poll(async () => (await objects(s).nth(1).boundingBox())!.x)
      .toBeCloseTo(before2.x + 70, 1);
    await t.getByLabel('Повторить действие').click();
    await expect(objects(s)).toHaveCount(1);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await s.reload();
    await expect(objects(s)).toHaveCount(1);
    await t.mouse.click(612, 289);
    await expect(t.getByLabel('Удалить объект', { exact: true })).toBeVisible();
    await t.keyboard.press('Delete');
    await expect(objects(s)).toHaveCount(0);
    await t.keyboard.press('Control+z');
    await expect(objects(s)).toHaveCount(1);
    await t.keyboard.press('Control+z');
    await expect(objects(s)).toHaveCount(3);
    await t.mouse.click(612, 289);
    await t.keyboard.down('Shift');
    await t.mouse.click(312, 321);
    await t.keyboard.up('Shift');
    await expect(del).toContainText('2');
    await t.keyboard.press('Escape');
    await expect(del).toHaveCount(0);
    await expect(objects(t)).toHaveCount(3);
  } finally {
    await closePages(t, s);
  }
});
test('Отмена группового удаления сохраняет более свежую правку второго участника', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all(
      [t, s].map(async (p) => {
        await p.goto('/room/' + id);
        await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
      }),
    );
    await draw(t, 210, 220);
    await draw(t, 370, 221);
    await expect(objects(s)).toHaveCount(2);
    await t.getByLabel('Выделить', { exact: true }).click();
    await drag(t, [184, 186], [500, 302]);
    await t.keyboard.press('Backspace');
    await expect(objects(s)).toHaveCount(0);
    await t.keyboard.press('Control+z');
    await expect(objects(s)).toHaveCount(2);
    await s.getByLabel('Выделить', { exact: true }).click();
    await drag(s, [210, 220], [280, 330]);
    await expect.poll(async () => (await objects(t).first().boundingBox())!.y).toBeGreaterThan(310);
    await t.keyboard.press('Control+Shift+z');
    await expect(objects(s)).toHaveCount(1);
    await expect(t.locator('.room-warning[role=alert]')).toContainText('Собеседник изменил объект');
    expect((await objects(s).first().boundingBox())!.y).toBeGreaterThan(310);
    await t.keyboard.press('Control+z');
    await expect(objects(s)).toHaveCount(2);
    expect((await objects(s).first().boundingBox())!.y).toBeGreaterThan(310);
  } finally {
    await closePages(t, s);
  }
});
