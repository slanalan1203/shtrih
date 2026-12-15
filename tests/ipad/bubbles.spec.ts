import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';
async function noCollision(page: Page, phase: string) {
  const issues = await page.evaluate(() => {
    const list = [
      ...document.querySelectorAll<HTMLElement>(
        '.room-header,.board-tools,.video-tile,.hide-videos,.call-controls,.board-history,.board-zoom,.board-palette,.shape-options,.image-shortcuts,.pencil-settings,.board-context',
      ),
    ].filter((e) => e.offsetWidth && getComputedStyle(e).visibility === 'visible');
    const issues: string[] = [];
    for (const [index, el] of list.entries()) {
      const a = el.getBoundingClientRect();
      if (a.top < -0.5 || a.left < -0.5 || a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5)
        issues.push(el.className + ' за краем ' + JSON.stringify(a));
      if (
        el.classList.contains('board-tools') &&
        (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      )
        issues.push(
          'обрезаны инструменты ' +
            [el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight].join('/'),
        );
      for (const bNode of list.slice(index + 1)) {
        const b = bNode.getBoundingClientRect();
        if (
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5 &&
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5
        )
          issues.push(el.className + ' / ' + bNode.className);
      }
    }
    return issues;
  });
  const screen = page.viewportSize()!;
  expect.soft(issues, screen.width + '×' + screen.height + ' · ' + phase).toEqual([]);
}
async function shot(page: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await page.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      scale: 'css',
      animations: 'disabled',
    });
}
test('Плавающие инструменты, видео и палитра не перекрываются на телефонах и iPad. Выделение защищено', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined }),
    );
    await page.goto('/room/' + id);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.getByLabel('Скрыть предупреждение').tap();
    await expect(page.locator('.room-header button')).toHaveCount(1);
    await expect(page.locator('.room-header button')).toHaveText('Выйти');
    await expect(page.getByText('Сохранено', { exact: true })).toHaveCount(0);
    const protectedUi = await page.evaluate(() => {
      const ui = [
        ...document.querySelectorAll(
          '.board-tools button, .board-tools svg, .board-tools svg *, .board-surface, .room-header, .room-header h1, .call-controls button, .board-zoom, .video-stack, .board-history button',
        ),
      ];
      return (
        ui.length > 30 &&
        ui.every((el) => {
          const style = getComputedStyle(el);
          return (
            (style.userSelect === 'none' || style.getPropertyValue('-webkit-user-select') === 'none') &&
            !el.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true })) &&
            !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
          );
        })
      );
    });
    expect(protectedUi).toBe(true);
    const palette = page.getByLabel('Цвет и толщина');
    const prefs = page.getByLabel('Настройки Apple Pencil');
    for (const [width, height] of [
      [393, 852],
      [320, 568],
      [360, 740],
      [430, 932],
      [568, 320],
      [667, 375],
      [844, 390],
      [932, 430],
      [740, 640],
      [768, 1024],
      [834, 1194],
      [1194, 834],
      [1366, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await noCollision(page, 'основной вид');
      await palette.tap();
      await expect(page.getByRole('group', { name: 'Палитра рисования' })).toBeVisible();
      await noCollision(page, 'цвет и толщина');
      if ([393, 320, 844, 834].includes(width)) await shot(page, 'palette-' + width);
      if (width === 393) {
        await audit(page, 'Видимая палитра на iPhone');
        await page.getByLabel('Цвет #4659ed').tap();
        await page.getByLabel('Толщина 6').tap();
      }
      await palette.tap();
      const shapes = page.getByLabel('Фигуры и линии');
      if (await shapes.isVisible()) {
        await shapes.tap();
        await noCollision(page, 'фигуры');
        await page.getByRole('button', { name: 'Стрелка', exact: true }).tap();
        await expect(page.getByTestId('canvas')).toHaveClass(/tool-arrow/);
        await page.getByLabel('Карандаш', { exact: true }).tap();
      }
      await prefs.tap();
      await noCollision(page, 'настройки');
      await page.getByLabel('Закрыть настройки стилуса').tap();
    }
    await page.setViewportSize({ width: 393, height: 852 });
    await page.getByRole('button', { name: 'Свернуть', exact: true }).tap();
    await palette.tap();
    await noCollision(page, 'палитра при свёрнутом видео');
    await palette.tap();
    await page.getByLabel('Чат занятия', { exact: true }).tap();
    const box = page.getByLabel('Сообщение', { exact: true });
    await expect(box).toHaveCSS('user-select', 'text');
    expect(
      await box.evaluate((el) =>
        el.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true })),
      ),
    ).toBe(true);
    await box.fill('Текст можно копировать');
    await page.getByLabel('Отправить', { exact: true }).tap();
    // The echoed message can arrive before the send acknowledgement clears the composer.
    await expect(box).toHaveValue('');
    const message = page.getByRole('paragraph').filter({ hasText: 'Текст можно копировать' });
    await expect(message).toHaveCount(1);
    await expect(message).toHaveCSS('user-select', 'text');
    expect(
      await message.evaluate((el) =>
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
      ),
    ).toBe(true);
    await page.getByLabel('Скрыть чат').tap();
  } finally {
    await peer.close();
  }
});
