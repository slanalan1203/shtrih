import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { apiPair, closePages, draw } from './helpers';

const objects = (p: Page) => p.locator('[data-drawings] [data-shape-id]');
const label = (p: Page, name: string) => p.getByLabel(name, { exact: true });
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function open(p: Page, id: string) {
  await p.goto('/room/' + id + '/board');
  await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
}
async function shot(p: Page, name: string) {
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
}
async function resize(p: Page, corner: string, dx: number, dy: number) {
  const grip = p.locator('[data-resize="' + corner + '"]');
  await expect(grip).toBeVisible({ timeout: 2600 });
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx, y + dy, { steps: 6 });
  await p.mouse.up();
}

test('В режиме «Только доска» доступен общий чат без запуска медиа', async ({ browser, baseURL }) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await t.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        get() {
          sessionStorage.setItem('test.media', 'yes');
          throw Error('media');
        },
      });
    });
    await Promise.all([open(t, id), s.goto('/room/' + id)]);
    await expect(button(t, 'Чат занятия')).toBeVisible({ timeout: 2500 });
    await button(s, 'Чат занятия').click();
    await label(s, 'Сообщение').fill('Можно вопрос?');
    await label(s, 'Сообщение').press('Enter');
    await expect(t.locator('.chat-toggle b')).toHaveText('1');
    await button(t, 'Чат занятия').click();
    await expect(t.getByRole('log')).toContainText('Можно вопрос?');
    await label(t, 'Сообщение').fill('Да, пишите здесь');
    await button(t, 'Отправить').click();
    await expect(s.getByRole('log')).toContainText('Да, пишите здесь');
    await shot(t, 'board-chat');
    await button(t, 'Скрыть чат').click();
    await expect(t.locator('.chat-toggle b,.video-stack,.call-controls,video,audio')).toHaveCount(0);
    expect(await t.evaluate(() => sessionStorage.getItem('test.media'))).toBeNull();
    await draw(t, 290, 245);
    await expect(objects(s)).toHaveCount(1);
  } finally {
    await closePages(t, s);
  }
});

test('Растягивание фигуры и масштабирование нескольких объектов с общей отменой', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await draw(t, 260, 260, 'Прямоугольник');
    await button(t, 'Выделить').click();
    await t.mouse.click(285, 280);
    const rect = objects(s).locator('rect');
    await expect(rect).toHaveAttribute('width', '105');
    await resize(t, 'se', 102, 36);
    await expect(rect).toHaveAttribute('width', '207');
    await expect(rect).toHaveAttribute('height', '88');
    await button(t, 'Отменить действие').click();
    await expect(rect).toHaveAttribute('width', '105');
    await draw(t, 422, 260);
    await button(t, 'Выделить').click();
    await t.mouse.move(225, 220);
    await t.mouse.down();
    await t.mouse.move(561, 365, { steps: 6 });
    await t.mouse.up();
    await expect(label(t, 'Удалить выделенные объекты')).toContainText('2');
    await shot(t, 'group-resize');
    await resize(t, 'se', 267, 52);
    await expect.poll(async () => Number(await rect.getAttribute('width'))).toBeCloseTo(210, 1);
    await expect(objects(s).last().locator('g')).toHaveAttribute('transform', 'translate(584 260)');
    await expect(s.locator('[data-resize]')).toHaveCount(0);
    await t.keyboard.press('Control+z');
    await expect(rect).toHaveAttribute('width', '105');
    await expect(objects(s).last().locator('g')).toHaveAttribute('transform', 'translate(422 260)');
    await t.keyboard.press('Control+Shift+z');
    await expect.poll(async () => Number(await rect.getAttribute('width'))).toBeCloseTo(210, 1);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await s.reload();
    await expect(objects(s).last().locator('g')).toHaveAttribute('transform', 'translate(584 260)');
  } finally {
    await closePages(t, s);
  }
});

test('Текст на месте, оформление, перенос, повторное редактирование и отмена', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await button(t, 'Текст').click();
    await t.mouse.click(460, 322);
    const input = label(t, 'Текст на доске');
    await expect(input).toBeFocused();
    await input.fill('  Система');
    await input.press('Shift+Enter');
    await t.keyboard.insertText('x² + 3 = 7');
    await button(t, 'Полужирный').click({ timeout: 2500 });
    await button(t, 'Курсив').click();
    await button(t, 'По центру').click();
    await button(t, 'Цвет текста').click();
    await button(t, 'Цвет текста #4659ed').click();
    const size = label(t, 'Размер текста');
    await size.fill('32');
    await size.press('Enter');
    await expect(input).toBeFocused();
    await shot(t, 'text-edit');
    await button(t, 'Готово').click();
    await expect(input).toHaveCount(0);
    const displayed = objects(s).locator('text');
    await expect(displayed).toHaveAttribute('font-size', '32');
    await expect(displayed).toHaveAttribute('font-weight', '700');
    await expect(displayed).toHaveAttribute('font-style', 'italic');
    await expect(displayed).toHaveAttribute('fill', '#4659ed');
    await expect(displayed).toHaveAttribute('text-anchor', 'middle');
    expect(await displayed.locator('tspan').allTextContents()).toEqual(['  Система', 'x² + 3 = 7']);
    await button(t, 'Выделить').click();
    await t.locator('tspan').last().click();
    await button(t, 'Редактировать текст').click();
    await expect(input).toHaveValue('  Система\nx² + 3 = 7');
    await input.fill('Не сохранять');
    await input.press('Escape');
    await expect(t.locator('tspan')).toHaveCount(2);
    await t.locator('tspan').last().dblclick();
    await input.fill('Решение');
    await input.press('Enter');
    await expect(displayed).toHaveText('Решение');
    await t.locator('tspan').click();
    await shot(t, 'text-select');
    await resize(t, 'se', 80, 35);
    await expect.poll(async () => Number(await displayed.getAttribute('font-size'))).toBeGreaterThan(32);
    await button(t, 'Отменить действие').click();
    await expect(displayed).toHaveAttribute('font-size', '32');
    await button(t, 'Текст').click();
    await t.locator('tspan').click();
    await expect(input).toHaveValue('Решение');
    await input.fill('');
    await input.press('Enter');
    await expect(objects(s)).toHaveCount(0);
    await button(t, 'Отменить действие').click();
    await expect(displayed).toHaveText('Решение');
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await s.reload();
    await expect(displayed).toHaveAttribute('font-weight', '700');
  } finally {
    await closePages(t, s);
  }
});

test('Позиция курсора, вставка, ширина блока и сохранение исходного текста', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const input = label(t, 'Текст на доске');
  const remote = objects(s).locator('tspan');
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await button(t, 'Текст').click();
    await t.mouse.click(266, 292);
    await input.fill('Широкая строка и ещё одна\n\n   Вторая часть');
    await t.mouse.click(912, 523);
    await expect(remote).toHaveCount(3);
    const original = await remote.allTextContents();
    expect(original).toEqual(['Широкая строка и ещё одна', '', '   Вторая часть']);
    await resize(t, 'e', -146, 0);
    await expect.poll(() => remote.count()).toBeGreaterThan(3);
    const wrapped = await remote.allTextContents();
    expect(wrapped.join('')).toEqual(original.join(''));
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await s.reload();
    await expect(remote).toHaveCount(wrapped.length);
    expect(await remote.allTextContents()).toEqual(wrapped);
    await t.keyboard.press('Enter');
    await expect(input).toHaveValue(original.join('\n'));
    await input.press('Escape');
    await button(t, 'Отменить действие').click();
    await expect(remote).toHaveCount(3);
    await button(t, 'Текст').click();
    const first = t.locator('tspan').first();
    const point = await first.evaluate((node) => {
      const text = node as SVGTextContentElement;
      const p = text.getStartPositionOfChar(4);
      const screen = new DOMPoint(p.x, p.y).matrixTransform(text.getScreenCTM()!);
      return { x: screen.x, y: screen.y - 10 };
    });
    await t.mouse.click(point.x, point.y);
    await expect(input).toBeFocused();
    expect(await input.evaluate((node: HTMLTextAreaElement) => node.selectionStart)).toBe(4);
    await t.keyboard.insertText('!');
    await input.press('Control+b');
    await input.press('Control+Enter');
    await expect(remote.first()).toHaveText('Широ!кая строка и ещё одна');
    await expect(objects(s).locator('text')).toHaveAttribute('font-weight', '700');
    await button(t, 'Текст').click();
    await t.mouse.click(403, 487);
    await input.fill('Не терять ввод');
    const interrupted = await input.evaluate((node) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Я'.repeat(1401));
      return !node.dispatchEvent(
        new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: data }),
      );
    });
    expect(interrupted).toBe(true);
    await expect(input).toHaveValue('Не терять ввод');
    await expect(t.locator('.text-count')).toContainText('1400');
    await input.press('Escape');
    const source = '  Домашняя работа\n\n' + 'Параграф 3, задание 24. '.repeat(9) + '\n';
    await t.getByTestId('canvas').evaluate((node, value) => {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      node.dispatchEvent(
        new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: data }),
      );
    }, source);
    await expect(objects(s)).toHaveCount(2);
    await expect.poll(() => objects(s).last().locator('tspan').count()).toBeGreaterThan(4);
    await button(t, 'Редактировать текст').click();
    await expect(input).toHaveValue(source);
    await shot(t, 'paste-long');
    await input.press('Escape');
  } finally {
    await closePages(t, s);
  }
});

test('Конец линии, ручка высоты, пропорции, Escape и масштаб доски', async ({ browser, baseURL }) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await draw(t, 224, 225, 'Стрелка');
    await button(t, 'Выделить').click();
    await t.mouse.click(277, 251);
    await resize(t, 'end', 0, -52);
    const path = objects(s).first().locator('path').first();
    await expect(path).toHaveAttribute('d', 'M224 225 L329 225');
    await resize(t, 'start', 105, 99);
    await expect(path).toHaveAttribute('d', 'M329 324 L329 225');
    await draw(t, 490, 325, 'Эллипс');
    await button(t, 'Увеличить').click();
    await button(t, 'Выделить').click();
    const ellipse = objects(t).last().locator('ellipse');
    await ellipse.click();
    await resize(t, 's', 0, 60);
    const remote = objects(s).last().locator('ellipse');
    await expect(remote).toHaveAttribute('ry', '51');
    await t.keyboard.down('Shift');
    await resize(t, 'se', 126, 122.4);
    await t.keyboard.up('Shift');
    const radius = async (key: string) => Number(await remote.getAttribute(key));
    await expect.poll(() => radius('rx')).toBeCloseTo(105, 0);
    expect((await radius('rx')) / (await radius('ry'))).toBeCloseTo(105 / 102, 3);
    const before = await radius('rx');
    const grip = (await t.locator('[data-resize="se"]').boundingBox())!;
    await t.mouse.move(grip.x + 14, grip.y + 14);
    await t.mouse.down();
    await t.mouse.move(grip.x + 100, grip.y + 50);
    await t.keyboard.press('Escape');
    await t.mouse.up();
    await expect(t.locator('[data-resize]')).toHaveCount(0);
    expect(await radius('rx')).toBe(before);
    await button(t, 'Отменить действие').click();
    await expect(remote).toHaveAttribute('ry', '51');
  } finally {
    await closePages(t, s);
  }
});

test('Растягивание при создании задаёт колонку, повторное открытие без изменений не расходует отмену', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await button(t, 'Текст').click();
    await t.mouse.move(493, 305);
    await t.mouse.down();
    await t.mouse.move(292, 313, { steps: 5 });
    await expect(t.locator('.board-marquee')).toBeVisible({ timeout: 2500 });
    await t.mouse.up();
    const input = label(t, 'Текст на доске');
    await input.fill('Первая строка в столбце');
    await input.press('Enter');
    const box = objects(s).locator('.text-hit');
    await expect(box).toHaveAttribute('width', '201');
    await expect(box).toHaveAttribute('x', '292');
    await expect(objects(s).locator('tspan')).toHaveCount(2);
    await button(t, 'Редактировать текст').click();
    await input.press('Enter');
    await button(t, 'Отменить действие').click();
    await expect(objects(s)).toHaveCount(0);
    await button(t, 'Повторить действие').click();
    await expect(box).toHaveAttribute('width', '201');
  } finally {
    await closePages(t, s);
  }
});

test('При конфликте автор может забрать свой черновик, не меняя чужой текст', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([open(t, id), open(s, id)]);
    await button(t, 'Текст').click();
    await t.mouse.click(344, 324);
    const input = label(t, 'Текст на доске');
    await input.fill('Шаг 1');
    await input.press('Enter');
    await expect(objects(s).locator('tspan')).toHaveText('Шаг 1');
    await button(t, 'Редактировать текст').click();
    await input.fill('Шаг 2');
    await button(s, 'Текст').click();
    await s.locator('tspan').click();
    const other = label(s, 'Текст на доске');
    await other.fill('Правка ученика');
    await other.press('Enter');
    await button(s, 'Чат занятия').click();
    await label(s, 'Сообщение').fill('Готово');
    await button(s, 'Отправить').click();
    await expect(t.locator('.chat-toggle b')).toHaveText('1');
    await input.press('Enter');
    await expect(t.locator('tspan')).toHaveText('Правка ученика');
    await button(t, 'Скрыть предупреждение').click();
    await button(t, 'Добавить мой текст копией').click({ timeout: 2000 });
    await expect(objects(s).locator('tspan')).toHaveText(['Правка ученика', 'Шаг 2']);
    await button(t, 'Отменить действие').click();
    await expect(objects(s).locator('tspan')).toHaveText(['Правка ученика']);
  } finally {
    await closePages(t, s);
  }
});
