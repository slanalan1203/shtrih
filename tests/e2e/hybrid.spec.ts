import { test, expect, type Page, type Browser } from '@playwright/test';
import { resolve } from 'node:path';
import { apiPair, checkMedia, closePages, draw } from './helpers';
import { audit } from './audit';

const marks = '[data-drawings] [data-shape-id]';

async function pad(browser: Browser, baseURL: string) {
  const page = await browser.newPage({
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    hasTouch: true,
    viewport: { width: 1194, height: 834 },
  });
  await page.addInitScript(() => {
    const forbidden = () => {
      sessionStorage.setItem('test.media.attempt', 'yes');
      throw new Error('Включение медиа на планшете');
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: forbidden, getDisplayMedia: forbidden },
    });
    Object.defineProperty(window, 'RTCPeerConnection', {
      value: class {
        constructor() {
          forbidden();
        }
      },
    });
  });
  return page;
}
async function silent(page: Page) {
  const main = page.locator('.classroom');
  await expect(main).toHaveAttribute('data-device', 'board');
  await expect(main).toHaveAttribute('data-sync', 'saved');
  await expect(page.locator('.video-stack,video,audio,.call-controls')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('test.media.attempt'))).toBeNull();
}
async function login(page: Page, profile: { email: string; password: string }) {
  await page.getByLabel('Электронная почта').fill(profile.email);
  await page.getByLabel('Пароль', { exact: true }).fill(profile.password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}
const snap = async (p: Page, name: string) => {
  if (process.env.VISUAL_DIR)
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
};
async function assertContinuous(page: Page) {
  await checkMedia(page);
  expect(await page.evaluate(() => window.testConnections.length)).toBe(1);
  expect(await page.evaluate(() => window.testConnections[0].connectionState)).toBe('connected');
}
test('Ноутбук + iPad · вход через ссылку после авторизации, четыре устройства, один звонок и общая доска', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id, teacherProfile, pupilProfile } = await apiPair(browser, baseURL!);
  const a = await pad(browser, baseURL!),
    b = await pad(browser, baseURL!);
  const url = '/room/' + id;
  const shared: number[] = [];
  t.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string' && payload.startsWith('42["tabletArea",'))
        shared.push(JSON.parse(payload.slice(2))[1].x);
    }),
  );
  try {
    await Promise.all([t, s].map((p) => p.goto(url)));
    await Promise.all([t, s].map(assertContinuous));
    await modeMenu(t).click();
    await choose(t, 'Подключить планшет').click();
    await expect(t.getByRole('dialog', { name: 'Ноутбук + планшет' })).toBeVisible();
    await snap(t, 'connect-laptop');
    await a.goto(url + '/board');
    await login(a, teacherProfile);
    await silent(a);
    await expect(a).toHaveURL(baseURL + url + '/board');
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    await expect(t.getByRole('dialog')).toHaveCount(0);
    await layoutOf(t, 'mixed');
    await expect(t.getByTestId('canvas')).toBeVisible();
    await expect(s.getByTestId('canvas')).toBeVisible();
    await snap(t, 'paired-mixed');
    await snap(a, 'paired-board');
    await audit(a, 'Планшет, только доска');
    await audit(t, 'Ноутбук, доска и звонок');
    await t.getByLabel('Чат занятия').click();
    await t.getByLabel('Сообщение', { exact: true }).fill('Пишу с планшета');
    await t.getByLabel('Отправить', { exact: true }).click();
    await s.getByLabel('Чат занятия').click();
    await expect(s.getByText('Пишу с планшета')).toBeVisible();
    await t.getByLabel('Скрыть чат').click();
    await s.getByLabel('Скрыть чат').click();
    await expect(t.getByTestId('canvas')).toBeVisible();
    await a.mouse.move(260, 300);
    await a.mouse.down();
    await a.mouse.move(410, 320, { steps: 10 });
    await expect(s.getByTestId('peer-cursor')).toContainText('Анна');
    await expect(t.getByTestId('peer-cursor')).toHaveCount(0);
    await expect(t.locator('[data-preview] path').first()).toBeVisible();
    await a.mouse.up();
    await Promise.all([t, s, a].map((p) => expect(p.locator(marks)).toHaveCount(1)));
    await expect(t.locator('[data-preview] path')).toHaveCount(0);
    await b.goto('/login');
    await login(b, pupilProfile);
    await b.locator('.next-card').getByRole('button', { name: 'Только доска' }).click();
    await silent(b);
    await expect(s.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    await Promise.all([draw(a, 300, 450), draw(b, 180, 215)]);
    for (const p of [t, s, a, b]) await expect(p.locator(marks)).toHaveCount(3);
    await a.reload();
    await silent(a);
    await expect(a.locator(marks)).toHaveCount(3);
    await expect(t.getByTestId('canvas')).toBeVisible();
    await modeMenu(t).click();
    await choose(t, 'Только звонок').click();
    await expect(t.getByTestId('canvas')).toHaveCount(0);
    await snap(t, 'paired-call');
    // The tablet pans away. The laptop should show that area on demand. The
    // student's independent viewport must never move when the teacher pans.
    const transform = (p: Page) =>
      p.locator('[data-drawings]').evaluate((el) => (el as SVGGElement).getCTM()!.e);
    const peerBefore = await transform(s);
    await a.mouse.move(380, 350);
    await a.mouse.wheel(3400, 0);
    await expect.poll(() => shared.at(-1)).toBeGreaterThan(1400);
    await t.getByRole('button', { name: 'Показать доску' }).click();
    await expect.poll(() => transform(t)).toBeLessThan(-1300);
    expect(await transform(s)).toBe(peerBefore);
    await expect(s.getByRole('button', { name: 'Подозвать к себе' })).toHaveCount(0);
    await modeMenu(t).click();
    await snap(t, 'paired-follow');
    await t.getByRole('switch', { name: 'Следить за планшетом' }).click();
    await expect(t.getByRole('dialog')).toHaveCount(0);
    const previous = await transform(t);
    await a.mouse.wheel(1900, 0);
    await expect.poll(() => transform(t)).toBeLessThan(previous - 900);
    expect(await transform(s)).toBe(peerBefore);
    // Teacher controls both student views only on an explicit request.
    const studentPad = await transform(b);
    await a.getByRole('button', { name: 'Подозвать к себе' }).click();
    await expect.poll(() => transform(s)).toBeLessThan(-1700);
    await expect.poll(() => transform(b)).toBeLessThan(studentPad - 2500);
    await expect(s.getByText('Преподаватель показал область доски')).toBeVisible();
    const moved = await transform(s);
    await t.mouse.move(380, 350);
    await t.mouse.wheel(-500, 0);
    await expect(t.getByLabel('Перестать следить за планшетом')).toHaveCount(0);
    const stopped = await transform(t);
    const tabletBefore = shared.at(-1)!;
    await a.mouse.move(380, 350);
    await a.mouse.wheel(1000, 0);
    await expect.poll(() => shared.at(-1)).toBeGreaterThan(tabletBefore + 500);
    expect(await transform(t)).toBeCloseTo(stopped, 1);
    expect(await transform(s)).toBeCloseTo(moved, 1);
    await modeMenu(t).click();
    await expect(t.getByRole('switch', { name: 'Следить за планшетом' })).not.toBeChecked();
    await choose(t, 'Показать область планшета').click();
    await expect.poll(() => transform(t)).toBeLessThan(stopped - 500);
    await b.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(b.locator('.next-card')).toBeVisible();
    await expect(s.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    await a.getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(a.locator('.next-card')).toBeVisible();
    await expect(t.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    for (const p of [t, s]) await assertContinuous(p);
    // A user entering via the normal link a second time must not displace the camera.
    await a.goto(url);
    await silent(a);
    await expect(a).toHaveURL(baseURL + url + '/board');
    await a.context().setOffline(true);
    await expect(a.locator('.classroom')).toHaveAttribute('data-sync', 'offline');
    await draw(a, 310, 380);
    await a.context().setOffline(false);
    await silent(a);
    await expect(s.locator(marks)).toHaveCount(4);
    for (const p of [t, s]) await assertContinuous(p);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок', exact: true }).click();
    for (const p of [a, s]) await expect(p.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await expect(a.getByLabel('Карандаш', { exact: true })).toHaveCount(0);
    await expect(a.locator('video')).toHaveCount(0);
    await expect(a.locator(marks)).toHaveCount(4);
  } finally {
    await closePages(t, s, a, b);
  }
});
test('Доска открыта первой · подготовка без эфира, подключение ноутбука и выход без завершения урока', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id, teacherProfile } = await apiPair(browser, baseURL!);
  const a = await pad(browser, baseURL!);
  try {
    await a.goto('/login');
    await login(a, teacherProfile);
    await a.locator('.next-card').getByRole('button', { name: 'Только доска' }).click();
    await silent(a);
    const presence = async () =>
      (await (await s.request.get('/api/workspace')).json()).lessons[0].teacherPresent;
    expect(await presence()).toBe(false);
    await draw(a, 210, 310);
    await expect(a.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(assertContinuous));
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    await expect(s.locator(marks)).toHaveCount(1);
    expect(await presence()).toBe(true);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Выйти в кабинет' }).click();
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    await expect.poll(presence).toBe(false);
    await a.reload();
    await silent(a);
    await draw(a, 230, 340);
    await expect(s.locator(marks)).toHaveCount(2);
    await a.getByLabel('Только доска').click();
    await expect(choose(a, 'Звонок и доска')).toBeEnabled();
    await choose(a, 'Закрыть').click();
    await silent(a);
  } finally {
    await closePages(a, t, s);
  }
});

const modeMenu = (p: Page) => p.getByRole('button', { name: 'Режим занятия', exact: true });
const choose = (p: Page, label: string) =>
  p.getByRole('dialog').getByRole('button', { name: new RegExp('^' + label + '( |$)') });
const layoutOf = (p: Page, mode: string) =>
  expect(p.locator('.classroom')).toHaveAttribute('data-layout', mode);

test('Три режима · звонок с главной, смешанный со строки, переключение без разрыва звонка и общая доска', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id, teacherProfile } = await apiPair(browser, baseURL!);
  const a = await pad(browser, baseURL!);
  const url = '/room/' + id;
  try {
    await Promise.all([t.goto('/'), s.goto('/')]);
    for (const p of [t, s]) {
      for (const label of ['Звонок и доска', 'Только доска', 'Только звонок'])
        await expect(
          p.locator('.next-card').getByRole('button', { name: label, exact: true }),
        ).toBeVisible({ timeout: 3500 });
    }
    await snap(t, 'mode-home');
    await t.locator('.next-card').getByRole('button', { name: 'Только звонок', exact: true }).click();
    await s
      .getByRole('button', { name: /Войти в урок «/ })
      .first()
      .click();
    await expect(s.getByRole('dialog')).toBeVisible();
    await snap(s, 'mode-picker');
    await audit(s, 'Выбор режима участия');
    await choose(s, 'Звонок и доска').click();
    await Promise.all([t, s].map(assertContinuous));
    await layoutOf(t, 'call');
    await layoutOf(s, 'mixed');
    await expect(t).toHaveURL(baseURL + url + '?mode=call');
    await expect(t.getByTestId('canvas')).toHaveCount(0);
    await expect(t.getByLabel('Карандаш', { exact: true })).toHaveCount(0);
    await expect(t.locator('.video-stack video')).toHaveCount(2);
    await snap(t, 'mode-call');
    await audit(t, 'Только звонок');
    await t.getByLabel('Чат занятия').click();
    const chat = t.locator('.room-chat');
    await expect(chat).toBeVisible();
    const box = await t.getByTestId('remote-video').boundingBox();
    expect((await chat.boundingBox())!.x).toBeGreaterThanOrEqual(box!.x + box!.width);
    await t.getByLabel('Сообщение', { exact: true }).fill('Покажите решение');
    await t.getByLabel('Отправить', { exact: true }).click();
    await t.getByLabel('Скрыть чат').click();
    await s.getByLabel('Чат занятия').click();
    await expect(s.getByText('Покажите решение')).toBeVisible();
    await s.getByLabel('Скрыть чат').click();
    await a.goto(url + '/board');
    await login(a, teacherProfile);
    await silent(a);
    await layoutOf(a, 'board');
    await expect(t.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    await layoutOf(t, 'call');
    await draw(a, 230, 225);
    await expect(s.locator(marks)).toHaveCount(1);
    await t.getByRole('button', { name: 'Показать доску' }).click();
    await layoutOf(t, 'mixed');
    await expect(t).toHaveURL(baseURL + url);
    await expect(t.locator(marks)).toHaveCount(1);
    await Promise.all([draw(t, 480, 330), draw(a, 270, 440), draw(s, 620, 450)]);
    const snapshot = (p: Page) =>
      p
        .locator(marks)
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-shape-id') + ':' + el.innerHTML));
    for (const p of [t, s, a]) {
      await expect(p.locator(marks)).toHaveCount(4);
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }
    const all = await snapshot(t);
    expect(await snapshot(a)).toEqual(all);
    expect(await snapshot(s)).toEqual(all);
    await snap(t, 'mode-mixed');
    await modeMenu(t).click();
    await snap(t, 'mode-switch');
    await audit(t, 'Переключение режима');
    await expect(choose(t, 'Звонок и доска')).toHaveAttribute('aria-pressed', 'true');
    await choose(t, 'Только звонок').click();
    await expect(t.getByTestId('canvas')).toHaveCount(0);
    await expect(t).toHaveURL(baseURL + url + '?mode=call');
    await t.keyboard.press('Control+z');
    await a.reload();
    await silent(a);
    await layoutOf(t, 'call');
    expect(await snapshot(a)).toEqual(all);
    await Promise.all([t, s].map(assertContinuous));
    await t.reload();
    await layoutOf(t, 'call');
    await checkMedia(t);
    await checkMedia(s);
    await t.getByRole('button', { name: 'Показать доску' }).click();
    await expect(t.locator(marks)).toHaveCount(4);
    expect(await snapshot(t)).toEqual(all);
    await modeMenu(t).click();
    await choose(t, 'Только звонок').click();
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок', exact: true }).click();
    for (const p of [t, s, a]) {
      await layoutOf(p, 'history');
      await expect(p.locator(marks)).toHaveCount(4);
      await expect(p.locator('.call-controls video,.video-stack')).toHaveCount(0);
    }
  } finally {
    await closePages(t, s, a);
  }
});

test('Несколько досок одного преподавателя · выход из звонка не выкидывает iPad и не запускает его микрофон', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id, teacherProfile } = await apiPair(browser, baseURL!);
  const a = await pad(browser, baseURL!);
  const url = '/room/' + id;
  try {
    await a.goto(url + '/board');
    await login(a, teacherProfile);
    await silent(a);
    await Promise.all([t.goto(url + '/board'), s.goto(url)]);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(a.getByTestId('canvas')).toBeVisible({ timeout: 2200 });
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    await Promise.all([a.mouse.move(350, 310), t.mouse.move(520, 260)]);
    await expect(s.getByTestId('peer-cursor')).toHaveCount(2);
    for (const p of [a, t]) await expect(p.getByTestId('peer-cursor')).toHaveCount(0);
    await t.locator('.room-exit').hover();
    await expect(s.getByTestId('peer-cursor')).toHaveCount(1);
    await Promise.all([draw(a, 320, 460), draw(t, 470, 240)]);
    for (const p of [t, s, a]) await expect(p.locator(marks)).toHaveCount(2);
    await t.getByLabel('Только доска', { exact: true }).click();
    await choose(t, 'Только звонок').click();
    await layoutOf(t, 'call');
    await Promise.all([t, s].map(checkMedia));
    await a.getByLabel('Только доска', { exact: true }).click();
    for (const name of ['Звонок и доска', 'Только звонок']) await expect(choose(a, name)).toBeDisabled();
    await a.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await modeMenu(t).click();
    await choose(t, 'Только доска').click();
    await expect(t).toHaveURL(baseURL + url + '/board');
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await layoutOf(t, 'board');
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'false');
    await silent(a);
    await draw(a, 410, 460);
    for (const p of [t, s, a]) await expect(p.locator(marks)).toHaveCount(3);
    await t.getByLabel('Только доска', { exact: true }).click();
    await choose(t, 'Звонок и доска').click();
    await layoutOf(t, 'mixed');
    await Promise.all([t, s].map(checkMedia));
    await expect(t.locator(marks)).toHaveCount(3);
    await silent(a);
  } finally {
    await closePages(t, s, a);
  }
});

test('Выбранный звонок сохраняется через вход с паролем, страница занятия предлагает все режимы', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id, teacherProfile } = await apiPair(browser, baseURL!);
  try {
    await s.goto('/schedule/' + id);
    await expect(choose(s, 'Только звонок')).toBeVisible();
    await snap(s, 'mode-details');
    await choose(s, 'Звонок и доска').click();
    await t.context().clearCookies();
    const call = '/room/' + id + '?mode=call';
    await t.goto(call);
    await login(t, teacherProfile);
    await expect(t).toHaveURL(baseURL + call);
    await layoutOf(t, 'call');
    await Promise.all([t, s].map(checkMedia));
    await expect(t.getByTestId('canvas')).toHaveCount(0);
    await expect(s.getByTestId('canvas')).toBeVisible();
  } finally {
    await closePages(t, s);
  }
});

test('Возврат из крупного видео сохраняет место, инструмент, настройки пера и исходный звонок', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(assertContinuous));
    const media = await t.getByTestId('remote-video').elementHandle();
    await draw(t, 400, 310);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await t.getByLabel('Выключить микрофон').click();
    await t.getByLabel('Цвет и толщина').click();
    await t.getByLabel('Цвет #4659ed').click();
    await t.getByLabel('Толщина 6').click();
    await t.getByLabel('Цвет и толщина').click();
    await t.getByRole('button', { name: 'Линия', exact: true }).click();
    await t.getByRole('button', { name: 'Увеличить', exact: true }).click();
    const view = () =>
      t.locator('[data-drawings]').evaluate((el) => {
        const v = (el as SVGGElement).getCTM()!;
        return [v.a, v.e, v.f];
      });
    const before = await view();
    expect(before[0]).toBeGreaterThan(1);
    await modeMenu(t).click();
    await choose(t, 'Только звонок').click();
    await expect(t.getByTestId('canvas')).toHaveCount(0);
    await t.getByRole('button', { name: 'Показать доску' }).click();
    await expect(t.getByTestId('canvas')).toBeVisible();
    expect(await view()).toEqual(before);
    await expect(t.getByRole('button', { name: 'Линия', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await t.getByLabel('Цвет и толщина').click();
    for (const name of ['Цвет #4659ed', 'Толщина 6'])
      await expect(t.getByLabel(name)).toHaveAttribute('aria-pressed', 'true');
    await t.getByLabel('Цвет и толщина').click();
    await t.getByLabel('Отменить действие').click();
    await expect(s.locator(marks)).toHaveCount(0);
    await t.getByLabel('Включить микрофон').click();
    expect(
      await media!.evaluate((el) => el === document.querySelector('[data-testid=remote-video]')),
    ).toBe(true);
    await Promise.all([t, s].map(assertContinuous));
  } finally {
    await closePages(t, s);
  }
});

test('Переход к преподавателю ждёт конца штриха, не переключает звонок и не включает слежение', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const position = (page: Page) =>
    page.locator('[data-drawings]').evaluate((el) => (el as SVGGElement).getCTM()!.e);
  try {
    await Promise.all([t, s].map((p) => p.goto('/room/' + id + '/board')));
    await Promise.all(
      [t, s].map((p) => expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved')),
    );
    await t.mouse.move(350, 330);
    await t.mouse.wheel(3700, 0);
    await expect.poll(() => position(t)).toBeLessThan(-3000);
    const original = await position(s);
    await s.mouse.move(390, 404);
    await s.mouse.down();
    await s.mouse.move(426, 409);
    await t.getByLabel('Подозвать к себе').click();
    await expect(t.locator('.room-events')).toContainText('Область доски отправлена');
    await s.mouse.move(490, 454, { steps: 10 });
    expect(await position(s)).toEqual(original);
    await s.mouse.up();
    await expect.poll(() => position(s)).toBeLessThan(-3000);
    await expect(t.locator(marks)).toHaveCount(1);
    const box = await t.locator(marks).evaluate((el) => (el as SVGGraphicsElement).getBBox().width);
    expect(box).toBeLessThan(130);
    expect(box).toBeGreaterThan(80);
    await s.goto('/room/' + id + '?mode=call');
    await expect(s.locator('.classroom')).toHaveAttribute('data-layout', 'call');
    await expect(s.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await t.mouse.move(360, 320);
    await t.mouse.wheel(900, 0);
    await expect.poll(() => position(t)).toBeLessThan(-4300);
    await t.getByLabel('Подозвать к себе').click();
    await expect(s.getByTestId('canvas')).toHaveCount(0);
    await s.getByRole('button', { name: 'Перейти к преподавателю' }).click();
    await expect.poll(() => position(s)).toBeLessThan(-2200);
    const there = await position(s);
    await t.mouse.move(360, 320);
    await t.mouse.wheel(1000, 0);
    await expect.poll(() => position(t)).toBeLessThan(-5300);
    expect(await position(s)).toBeCloseTo(there, 1);
  } finally {
    await closePages(t, s);
  }
});
