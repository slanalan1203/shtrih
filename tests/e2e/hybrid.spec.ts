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
    await t.getByLabel('Подключить планшет').click();
    await expect(t.getByRole('dialog', { name: 'Ноутбук + планшет' })).toBeVisible();
    await snap(t, 'connect-laptop');
    await a.goto(url + '/board');
    await login(a, teacherProfile);
    await silent(a);
    await expect(a).toHaveURL(baseURL + url + '/board');
    await expect(a.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    await expect(t.getByRole('dialog')).toHaveCount(0);
    await expect(t.getByRole('button', { name: 'Показать доску' })).toBeVisible();
    await expect(t.getByTestId('canvas')).not.toBeVisible();
    await expect(s.getByTestId('canvas')).toBeVisible();
    await snap(t, 'paired-call');
    await snap(a, 'paired-board');
    await audit(a, 'Планшет, только доска');
    await audit(t, 'Ноутбук, крупный звонок');
    await t.getByLabel('Чат занятия').click();
    await t.getByLabel('Сообщение', { exact: true }).fill('Пишу с планшета');
    await t.getByLabel('Отправить', { exact: true }).click();
    await s.getByLabel('Чат занятия').click();
    await expect(s.getByText('Пишу с планшета')).toBeVisible();
    await t.getByLabel('Скрыть чат').click();
    await s.getByLabel('Скрыть чат').click();
    await t.getByRole('button', { name: 'Показать доску' }).click();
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
    await t.getByLabel('Развернуть звонок').click();
    await expect(t.getByTestId('canvas')).not.toBeVisible();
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
    await expect(a.getByRole('button', { name: 'Войти со звонком здесь' })).toBeVisible();
    await a.getByRole('button', { name: 'К доске' }).click();
    await silent(a);
  } finally {
    await closePages(a, t, s);
  }
});
