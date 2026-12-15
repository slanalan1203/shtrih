import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const edit = (p: Page) => p.getByLabel('Текст на доске', { exact: true });
async function shot(p: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
}
async function ready(page: Page, id: string) {
  await page.goto('/room/' + id + '/board');
  await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
}
async function usable(page: Page) {
  return page.locator('.text-composer').evaluate((root) => {
    const bar = root.querySelector('.text-format')!.getBoundingClientRect();
    const input = root.querySelector('textarea')!.getBoundingClientRect();
    const inside = (b: DOMRect) =>
      b.left > 0 && b.top > 0 && b.right <= innerWidth && b.bottom <= innerHeight;
    return (
      inside(bar) &&
      inside(input) &&
      (bar.bottom <= input.top || bar.top >= input.bottom) &&
      [...root.querySelectorAll('button,input,textarea')].every((e) => {
        const r = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      })
    );
  });
}
test('Планшет и телефон · клавиатура, перенос, цвет и повторное открытие надписи касанием', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    await page.setViewportSize({ width: 834, height: 1194 });
    await button(page, 'Текст').tap();
    await page.touchscreen.tap(244, 310);
    const input = edit(page);
    await expect(input).toBeFocused();
    await input.fill('Пример');
    await input.press('Enter');
    await page.keyboard.insertText('x² = 16');
    await expect(input).toHaveValue('Пример\nx² = 16');
    await button(page, 'Полужирный').tap();
    await expect(input).toBeFocused();
    await button(page, 'Увеличить текст').tap();
    await button(page, 'Цвет текста').tap();
    await button(page, 'Цвет текста #009e86').tap();
    await expect(input).toBeFocused();
    await expect.poll(() => usable(page)).toBe(true);
    await shot(page, 'ipad-editor');
    await button(page, 'Готово').tap();
    const rows = peer.locator('[data-shape-id] tspan');
    await expect(rows).toHaveCount(2);
    await expect(rows.last()).toHaveText('x² = 16');
    await expect(peer.locator('[data-shape-id] text')).toHaveAttribute('fill', '#009e86');
    await expect(peer.locator('[data-shape-id] text')).toHaveAttribute('font-size', '26');
    const line = page.locator('tspan').last();
    await line.tap();
    await line.tap();
    await expect(input).toHaveValue('Пример\nx² = 16');
    await input.fill('Не сохраняем');
    await button(page, 'Отменить ввод').tap();
    await expect(rows).toHaveCount(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, 'Текст').tap();
    await page.touchscreen.tap(318, 641);
    await expect(input).toBeFocused();
    await input.fill('Ответы\nx₁ = −4\nx₂ = 4');
    for (const [width, height] of [
      [390, 844],
      [390, 420],
      [320, 320],
      [568, 320],
      [768, 470],
      [1194, 510],
    ]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => usable(page), { message: width + '×' + height, timeout: 3000 }).toBe(true);
      await shot(page, 'writing-' + width + 'x' + height);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await audit(page, 'Текст на телефоне');
    await button(page, 'Готово').tap();
    await expect(rows).toHaveCount(5);
    await expect(rows.last()).toHaveText('x₂ = 4');
    await expect
      .poll(
        async () =>
          page.locator('.selection-frame').evaluate((frame) => {
            const r = frame.getBoundingClientRect();
            return (
              r.right <= innerWidth - 5 &&
              r.bottom <= innerHeight - 5 &&
              [...document.querySelectorAll('[data-resize]')].every((e) => {
                const box = e.getBoundingClientRect();
                return e.contains(
                  document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
                );
              })
            );
          }),
        { timeout: 2000 },
      )
      .toBe(true);
    await shot(page, 'phone-edge-text');
    await expect(page.locator('.room-warning,.call-controls')).toHaveCount(0);
  } finally {
    await peer.close();
  }
});

test('Ручки на iPad · палец, короткий контакт пера и отменённый жест', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await Promise.all([page, peer].map((p) => ready(p, id)));
    await button(page, 'Текст').tap();
    await page.touchscreen.tap(256, 316);
    await edit(page).fill('Теорема Пифагора');
    await button(page, 'Готово').tap();
    const text = peer.locator('[data-shape-id] text');
    await expect(text).toHaveAttribute('font-size', '24');
    for (const [pointerType, release] of [
      ['touch', 'up'],
      ['pen', 'cancel'],
      ['pen', 'up'],
    ]) {
      await page.locator('[data-resize="se"]').evaluate(
        (handle, { pointerType, release }) => {
          const box = handle.getBoundingClientRect();
          function dispatch(action: string, distance: number) {
            handle.dispatchEvent(
              new PointerEvent('pointer' + action, {
                bubbles: true,
                cancelable: true,
                isPrimary: true,
                button: 0,
                pointerId: pointerType === 'pen' ? 2 : 38,
                pointerType,
                clientX: box.left + box.width / 2 + distance,
                clientY: box.top + box.height / 2 + distance / 4,
                buttons: action === 'up' || action === 'cancel' ? 0 : 1,
                pressure: 0.6,
              }),
            );
          }
          dispatch('down', 0);
          if (release === 'cancel') dispatch('move', 128);
          dispatch(release, 144);
        },
        { pointerType, release },
      );
      if (release === 'cancel') {
        await expect(page.locator('[data-shape-id] text')).toHaveAttribute('font-size', '24');
        await expect(text).toHaveAttribute('font-size', '24');
      } else {
        await expect.poll(async () => Number(await text.getAttribute('font-size'))).toBeGreaterThan(24);
        await button(page, 'Отменить действие').tap();
        await expect(text).toHaveAttribute('font-size', '24');
        await page.locator('tspan').tap();
      }
    }
  } finally {
    await peer.close();
  }
});
