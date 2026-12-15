import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setupPair } from '../e2e/helpers';

type State = {
  lesson: string;
  session: string;
  enabled: boolean;
  revision: number;
  screen: number[];
  frame: number[];
  view: number[];
  holes: number[][];
  color: string;
  previewColor?: string;
  width: number;
  pressure: boolean;
};
type Line = { id: string; width: number; color: string; points: number[][] };
type Simulator = Window & {
  kitState?: State;
  __shtrihInkReceive?: (e: unknown) => Promise<string> | string;
};

const shapes = '[data-drawings] [data-shape-id]';
const state = (p: Page) => p.evaluate(() => (window as Simulator).kitState);
const stroke = (i: number): Line => ({
  id: randomUUID(),
  color: '#212943',
  width: 3,
  points: [
    [200 + i * 2, 320, 0.4],
    [207 + i * 2, 335, 0.68],
    [211 + i * 2, 345, 0.45],
  ],
});
async function post(p: Page, body: object) {
  return p.evaluate((body) => {
    const { kitState: kit, __shtrihInkReceive: receive } = window as Simulator;
    return receive?.({ session: kit!.session, lesson: kit!.lesson, ...body });
  }, body);
}

async function setup(p: Page, peer: Page, baseURL: string, themedInk = false) {
  const errors: string[] = [];
  for (const client of [p, peer]) client.on('pageerror', (err) => errors.push(err.message));
  // Simulate the WKScriptMessageHandler installed only by the iPad app.
  await p.addInitScript((themedInk) => {
    Object.defineProperties(window, {
      __shtrihPencil: { value: true },
      __shtrihPencilKit: { value: 1 },
      __shtrihThemedInk: { value: themedInk },
      webkit: {
        configurable: true,
        value: {
          messageHandlers: {
            shtrihInk: {
              postMessage(m: State & { kind: string }) {
                if (m.kind === 'layout') (window as Simulator).kitState = m;
              },
            },
          },
        },
      },
    });
  }, themedInk);
  const { id } = await setupPair(p, peer, baseURL);
  await Promise.all([p, peer].map((a) => a.goto('/room/' + id + '/board')));
  for (const a of [p, peer]) await expect(a.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
  await expect.poll(async () => (await state(p))?.enabled, { timeout: 3000 }).toBe(true);
  expect((await state(p))?.lesson).toBe(id);
  expect(await peer.evaluate(() => !!(window as Simulator).__shtrihInkReceive)).toBe(false);
  return errors;
}

test('PencilKit · в тёмной теме меняется только локальный цвет, у ученика остаётся исходный', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await peer.emulateMedia({ colorScheme: 'light' });
    const errors = await setup(page, peer, baseURL!, true);
    await expect.poll(async () => (await state(page))?.previewColor).toBe('#eff4f1');
    const sheet = randomUUID();
    await post(page, { kind: 'begin', sheet });
    await post(page, { kind: 'commit', sheet, line: stroke(1) });
    await post(page, { kind: 'retire', sheet });
    await expect(page.locator(shapes + ' [data-ink]')).toHaveCSS('fill', 'rgb(239, 244, 241)');
    await expect(peer.locator(shapes + ' [data-ink]')).toHaveCSS('fill', 'rgb(33, 41, 67)');
    await page.getByLabel('Цвет и толщина').tap();
    await page.getByLabel('Цвет #4659ed').tap();
    await page.getByLabel('Цвет и толщина').tap();
    await expect.poll(async () => (await state(page))?.previewColor).toBe('#8da7ff');
    expect((await state(page))?.color).toBe('#4659ed');
    await page.getByRole('button', { name: 'Только доска', exact: true }).tap();
    const settings = page.getByRole('dialog');
    const paper = settings.getByRole('checkbox', { name: 'Белый фон доски' });
    await paper.tap();
    await expect.poll(async () => (await state(page))?.previewColor).toBe('#4659ed');
    await paper.tap();
    await expect.poll(async () => (await state(page))?.previewColor).toBe('#8da7ff');
    await settings.getByRole('button', { name: 'Светлая', exact: true }).tap();
    await expect.poll(async () => (await state(page))?.previewColor).toBe('#4659ed');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await state(page))?.enabled).toBe(true);
    await expect(page.locator(shapes + ' [data-ink]')).toHaveCSS('fill', 'rgb(33, 41, 67)');
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('PencilKit · приложение предыдущей версии сохраняет белую бумагу и видимое перо', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await setup(page, peer, baseURL!);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('.board-surface')).toHaveCSS('background-color', 'rgb(252, 253, 251)');
    expect((await state(page))?.previewColor).toBeUndefined();
    await page.getByLabel('Настройки Apple Pencil').tap();
    await page.getByRole('switch', { name: 'Писать через PencilKit' }).tap();
    await expect(page.locator('.board-wrap.legacy-ink')).toHaveCount(0);
  } finally {
    await peer.close();
  }
});

test('PencilKit · штрихи попадают ровно один раз в общий урок, показаны после передачи и переживают отмену и повтор', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await setup(page, peer, baseURL!);
    const sheet = randomUUID();
    // Set PK_FIXTURE to the JSON generated by ipad/InkCheck.swift for an
    // end-to-end pass with the actual PKDrawing spline and one-point dot.
    const lines: Line[] = process.env.PK_FIXTURE
      ? JSON.parse(await readFile(process.env.PK_FIXTURE, 'utf8'))
      : [stroke(1), stroke(2), { ...stroke(3), points: [[44, 84, 0.42]] }, stroke(4)];
    expect(await post(page, { kind: 'begin', sheet })).toBe('ok');
    await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeDisabled();
    for (const line of lines) {
      expect(await post(page, { kind: 'commit', sheet, line })).toBe('ok');
      expect(await post(page, { kind: 'commit', sheet, line })).toBe('ok');
    }
    await expect(page.locator(shapes)).toHaveCount(4);
    await expect(page.locator('[data-native-ink]')).toHaveCount(4);
    await expect(peer.locator(shapes)).toHaveCount(4);
    await expect(peer.locator('[data-native-ink]')).toHaveCount(0);
    expect(await post(page, { kind: 'retire', sheet })).toBe('ok');
    await expect(page.locator('[data-native-ink]')).toHaveCount(0);
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    for (const p of [page, peer]) {
      await expect(p.locator(shapes + ' circle')).toHaveCount(1);
      expect(
        await p.locator(shapes).evaluateAll((els) => els.map((el) => el.getAttribute('data-shape-id'))),
      ).toEqual(lines.map((l) => l.id));
    }
    const geometry = (p: Page) => p.locator(shapes).evaluateAll((els) => els.map((el) => el.innerHTML));
    const local = await geometry(page);
    expect(await geometry(peer)).toEqual(local);
    await page.getByLabel('Отменить действие').tap();
    await expect(peer.locator(shapes)).toHaveCount(3);
    await page.getByLabel('Повторить действие').tap();
    await expect(peer.locator(shapes)).toHaveCount(4);
    await peer.reload();
    await expect(peer.locator(shapes)).toHaveCount(4);
    expect(await geometry(peer)).toEqual(local);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('PencilKit · окно доски, инструменты, цвет, масштаб, поворот, выключатель и жесты пальцами', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await setup(page, peer, baseURL!);
    const initial = (await state(page))!;
    const toolbar = await page.locator('.board-tools').boundingBox();
    expect(
      initial.holes.some(
        ([x, y, w, h]) =>
          x <= toolbar!.x + 5 &&
          y <= toolbar!.y + 5 &&
          w >= toolbar!.width - 1 &&
          h >= toolbar!.height - 1,
      ),
    ).toBeTruthy();
    await page.getByLabel('Цвет и толщина').tap();
    await page.getByLabel('Цвет #4659ed').tap();
    await page.getByLabel('Толщина 6').tap();
    await page.getByLabel('Цвет и толщина').tap();
    await expect
      .poll(async () => [(await state(page))?.color, (await state(page))?.width])
      .toEqual(['#4659ed', 6]);
    await page.getByLabel('Увеличить', { exact: true }).tap();
    await expect.poll(async () => (await state(page))?.view[2]).toBeCloseTo(initial.view[2] * 1.2);
    await page.setViewportSize({ width: 1194, height: 834 });
    await expect.poll(async () => (await state(page))?.screen).toEqual([1194, 834]);
    const old = (await state(page))!.view;
    const touch = (phase: string, x: number) =>
      post(page, { kind: 'touch', contacts: [{ id: 1, phase, x, y: 420 }] });
    await touch('down', 410);
    await touch('move', 490);
    await touch('up', 490);
    await expect.poll(async () => (await state(page))?.view[0]).toBeCloseTo(old[0] + 80);
    await expect(page.locator(shapes)).toHaveCount(0);
    const shortcut = () =>
      page.evaluate(() =>
        window.dispatchEvent(new CustomEvent('shtrih:pencil', { detail: { action: 'eraser' } })),
      );
    await shortcut();
    await expect.poll(async () => (await state(page))?.enabled).toBe(false);
    await shortcut();
    await expect.poll(async () => (await state(page))?.enabled).toBe(true);
    await page.getByLabel('Настройки Apple Pencil').tap();
    const kit = page.getByRole('switch', { name: 'Писать через PencilKit' });
    await expect(kit).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('switch', { name: 'Учитывать нажим и наклон' }).tap();
    await expect.poll(async () => (await state(page))?.pressure).toBe(false);
    await kit.tap();
    await expect.poll(async () => (await state(page))?.enabled).toBe(false);
    await page.reload();
    await expect.poll(async () => (await state(page))?.enabled).toBe(false);
    await peer.getByTestId('canvas').evaluate((svg) =>
      svg.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerId: 6,
          pointerType: 'pen',
          bubbles: true,
          button: 0,
          buttons: 1,
        }),
      ),
    );
    await expect(peer.getByLabel('Настройки Apple Pencil')).toBeVisible();
    await peer.getByLabel('Настройки Apple Pencil').click();
    await expect(peer.getByRole('switch', { name: 'Писать через PencilKit' })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('PencilKit · старое окно, другой урок и испорченные данные не могут записать штрих, длинный росчерк отменяется за один шаг', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await setup(page, peer, baseURL!);
    const sheet = randomUUID(),
      line = stroke(1);
    const valid = { kind: 'commit', sheet, line };
    expect(await post(page, { ...valid, lesson: randomUUID() })).toBe('stale');
    expect(await post(page, { ...valid, session: randomUUID() })).toBe('stale');
    for (const invalid of [
      { ...line, points: [] },
      { ...line, id: 'bogus' },
      { ...line, points: [[3, 3, 2]] },
      { ...line, color: 'red' },
      { ...line, width: 0 },
      {
        ...line,
        points: [
          [20, 10],
          [null, 42],
        ],
      },
    ]) {
      expect(await post(page, { ...valid, line: invalid })).toBe('invalid');
    }
    await expect(page.locator(shapes)).toHaveCount(0);
    const long = {
      ...line,
      points: Array.from({ length: 3003 }, (_, i) => [160 + i * 0.2, 400 + 5 * Math.sin(i / 50)]),
    };
    expect(await post(page, { ...valid, line: long })).toBe('ok');
    expect(await post(page, { kind: 'retire', sheet })).toBe('ok');
    await expect(peer.locator(shapes)).toHaveCount(2);
    await page.getByLabel('Отменить действие').tap();
    await expect(peer.locator(shapes)).toHaveCount(0);
    await page.getByLabel('Повторить действие').tap();
    await expect(peer.locator(shapes)).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('PencilKit · поворот или ластик не скрывают переданный штрих, потерянный ответ не отменяет удаление', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await setup(page, peer, baseURL!);
    const sheet = randomUUID(),
      line = stroke(1);
    const commit = { kind: 'commit', sheet, line };
    expect(await post(page, { kind: 'begin', sheet })).toBe('ok');
    expect(await post(page, commit)).toBe('ok');
    await expect(page.locator('[data-native-ink]')).toHaveCount(1);
    await page.getByLabel('Увеличить', { exact: true }).tap();
    await expect.poll(async () => (await state(page))!.view[2]).toBeGreaterThan(1);
    await expect(page.locator('[data-native-ink]')).toHaveCount(0, { timeout: 1400 });
    await expect(page.locator(shapes)).toHaveCount(1);
    await page.getByLabel('Отменить действие').tap();
    await expect(page.locator(shapes)).toHaveCount(0);
    expect(await post(page, commit)).toBe('ok');
    expect(await post(page, { kind: 'retire', sheet })).toBe('ok');
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(page.locator(shapes)).toHaveCount(0);
    await expect(peer.locator(shapes)).toHaveCount(0);
    await page.getByLabel('Повторить действие').tap();
    await expect(peer.locator(shapes)).toHaveCount(1);
    const next = randomUUID();
    expect(await post(page, { kind: 'begin', sheet: next })).toBe('ok');
    expect(await post(page, { kind: 'commit', sheet: next, line: stroke(5) })).toBe('ok');
    await expect(page.locator('[data-native-ink]')).toHaveCount(1);
    await page.getByLabel('Ластик', { exact: true }).tap();
    await expect.poll(async () => (await state(page))!.enabled).toBe(false);
    await expect(page.locator('[data-native-ink]')).toHaveCount(0, { timeout: 1400 });
    expect(await post(page, { kind: 'retire', sheet: next })).toBe('ok');
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(peer.locator(shapes)).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});
