import { test, expect, type Page } from '@playwright/test';
import { closePages, draw } from './helpers';
import { classPages, lessonPage, groupShot } from './group-helpers';
import { audit } from './audit';

const live = (p: Page) =>
  p.evaluate(() => window.testConnections.filter((pc) => pc.connectionState === 'connected').length);
const senders = (p: Page) =>
  p.evaluate(() =>
    window.testConnections
      .filter((pc) => pc.connectionState !== 'closed')
      .map((pc) =>
        pc
          .getSenders()
          .filter((s) => s.track?.readyState === 'live')
          .map((s) => s.track!.kind)
          .sort(),
      ),
  );
const count = (p: Page, n: number) => expect.poll(() => live(p), { timeout: 30000 }).toBe(n);
async function streams(p: Page, n: number) {
  await count(p, n);
  await expect
    .poll(
      () =>
        p.evaluate(async () => {
          const ready = window.testConnections.filter((pc) => pc.connectionState === 'connected');
          return Promise.all(
            ready.map(async (pc) => {
              const stats = await pc.getStats();
              let audio = false,
                video = false;
              stats.forEach((r) => {
                if (r.type === 'inbound-rtp' && r.packetsReceived > 1) {
                  if (r.kind === 'audio') audio = true;
                  if (r.kind === 'video' && r.framesDecoded > 1) video = true;
                }
              });
              return audio && video;
            }),
          );
        }),
      { timeout: 25000 },
    )
    .toEqual(Array(n).fill(true));
  await expect(p.getByTestId('remote-video')).toHaveCount(n);
}
async function invite(t: Page, name: string) {
  await t.getByLabel('Участники занятия').click();
  await t.getByRole('button', { name: 'Наедине · ' + name }).click();
  await expect(t.getByRole('dialog', { name: 'Ждём ответа' })).toBeVisible();
}
test('Камера в группе · до входа учеников, вдвоём и после выхода собеседника кадр виден целиком', async ({
  browser,
  baseURL,
}) => {
  const { t, pages, pupils, ids } = await classPages(browser, baseURL!, 3);
  const s = pupils[0];
  const local = t.getByTestId('local-video');
  const solo = async () => {
    await expect(t.getByLabel('Участники занятия')).toHaveText('1 из 4');
    await expect(local).toBeVisible();
    await expect(local).toHaveCSS('object-fit', 'contain');
    const box = await local.boundingBox();
    expect(box!.width / box!.height).toBeCloseTo(16 / 9, 1);
    expect(box!.width).toBeLessThanOrEqual(260);
  };
  try {
    await t.setViewportSize({ width: 1728, height: 1080 });
    const path = await lessonPage(t, baseURL!, ids);
    await t.goto(path);
    await expect
      .poll(() => local.evaluate((v) => (v as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(0);
    await solo();
    await t.getByLabel('Развернуть видео').click();
    await expect(local).toHaveCSS('object-fit', 'contain');
    await expect(t.locator('.video-deck')).toHaveCount(1);
    const deck = await t.locator('.video-deck').boundingBox();
    expect((await local.boundingBox())!.height).toBeGreaterThan(deck!.height * 0.9);
    await t.getByLabel('Свернуть видео').click();
    await s.goto(path);
    await expect(t.locator('.room-events')).toContainText('Вход в звонок · Михаил');
    await Promise.all([streams(t, 1), streams(s, 1)]);
    for (const p of [t, s]) {
      await expect(p.getByTestId('local-video')).toHaveCSS('object-fit', 'contain');
      await expect(p.getByTestId('remote-video')).toHaveCSS('object-fit', 'contain');
    }
    await s.close();
    await solo();
    await expect(t.locator('.room-events')).toContainText('Выход из звонка · Михаил');
  } finally {
    await closePages(...pages);
  }
});

test('Пять участников · каждый видит и слышит остальных, ещё одна доска без камеры, чат и два указателя', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(155000);
  const { t, pages, pupils, ids, names } = await classPages(browser, baseURL!, 4);
  const pad = await t.context().newPage();
  try {
    const path = await lessonPage(t, baseURL!, ids);
    await Promise.all(pages.map((p, i) => p.goto(path + (i === 2 ? '?mode=call' : ''))));
    await Promise.all(pages.map((p) => streams(p, 4)));
    await pad.goto(path + '/board');
    await expect(pad.locator('.classroom')).toHaveAttribute('data-paired', 'true');
    expect(await pad.evaluate(() => window.testConnections.length)).toBe(0);
    await groupShot(t, 'five');
    await groupShot(pupils[1], 'five-video');
    await expect(t.getByLabel('Участники занятия')).toHaveText(/5 из 5/);
    await t.getByLabel('Участники занятия').click();
    for (const name of names.slice(0, 4)) await expect(t.getByText(name, { exact: true })).toBeVisible();
    await groupShot(t, 'roster');
    await audit(t, 'Участники группы');
    await t.getByRole('button', { name: 'Готово' }).click();
    await Promise.all([draw(pad, 222, 341), draw(pupils[0], 430, 544)]);
    await expect(t.locator('[data-drawings] [data-shape-id]')).toHaveCount(2);
    await expect(pupils[3].locator('[data-drawings] [data-shape-id]')).toHaveCount(2);
    await Promise.all([pupils[0].mouse.move(370, 230), pupils[2].mouse.move(524, 430)]);
    await expect(t.getByTestId('peer-cursor').filter({ hasText: 'Михаил' })).toBeVisible();
    await expect(t.getByTestId('peer-cursor').filter({ hasText: 'Артём' })).toBeVisible();
    await pupils[3].getByLabel('Чат занятия').click();
    await pupils[3].getByLabel('Сообщение', { exact: true }).fill('Корни 1 и 4');
    await pupils[3].getByLabel('Отправить', { exact: true }).click();
    await t.getByLabel('Чат занятия').click();
    await expect(t.locator('.chat-feed .bubble').filter({ hasText: 'Корни 1 и 4' })).toContainText(
      'Вера Зайцева',
    );
    await t.getByLabel('Скрыть чат').click();
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect
      .poll(() => senders(t))
      .toEqual(Array.from({ length: 4 }, () => ['audio', 'video', 'video']));
    await Promise.all(
      pupils.map((p) =>
        expect
          .poll(() => p.getByTestId('screen-video').evaluate((e) => (e as HTMLVideoElement).videoWidth))
          .toBeGreaterThan(10),
      ),
    );
    await groupShot(t, 'five-screen');
    await groupShot(pupils[1], 'presentation');
    await t.getByLabel('Остановить показ').click();
    await expect(pupils[1].getByTestId('screen-video')).toHaveCount(0);
    await Promise.all(
      pages.map((p) => expect.poll(() => p.evaluate(() => window.testConnections.length)).toBe(4)),
    );
    await pupils[3].close();
    await Promise.all(pages.slice(0, 4).map((p) => streams(p, 3)));
  } finally {
    await closePages(...pages);
  }
});

test('Наедине · приглашение, отказ, согласие, отключение общей демонстрации, возврат без микрофона и камеры', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(130000);
  const { t, pages, pupils, ids, names } = await classPages(browser, baseURL!, 3);
  const [s, a, b] = pupils;
  try {
    const path = await lessonPage(t, baseURL!, ids);
    await Promise.all(pages.map((p) => p.goto(path)));
    await Promise.all(pages.map((p) => streams(p, 3)));
    await invite(t, names[0]);
    await expect(a.getByRole('dialog')).toHaveCount(0);
    await groupShot(s, 'invite');
    await s.getByRole('button', { name: 'Остаться в группе' }).click();
    await expect(t.getByRole('dialog')).toHaveCount(0);
    expect(await live(t)).toBe(3);
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect(a.getByTestId('screen-video')).toBeVisible();
    await invite(t, names[0]);
    await s.getByRole('button', { name: 'Перейти наедине' }).click();
    await Promise.all(pages.map((p) => streams(p, 1)));
    for (const p of [t, s]) {
      await expect(p.locator('.talk-indicator')).toContainText('Наедине');
      await expect(p.locator('.talk-indicator')).toContainText('Доска и чат общие');
      expect(
        await p.evaluate(() =>
          window.testConnections.slice(0, 3).every((c) => c.connectionState === 'closed'),
        ),
      ).toBe(true);
      expect(await senders(p)).toEqual([['audio', 'video']]);
    }
    for (const p of [a, b]) {
      expect(await p.evaluate(() => window.testConnections.length)).toBe(3);
      await expect(p.getByTestId('screen-video')).toHaveCount(0);
      await expect(p.locator('.talk-indicator')).toHaveCount(0);
    }
    await groupShot(t, 'private');
    await draw(s, 320, 350);
    await expect(a.locator('[data-drawings] [data-shape-id]')).toHaveCount(1);
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect(s.getByTestId('screen-video')).toBeVisible();
    await expect(a.getByTestId('screen-video')).toHaveCount(0);
    await t.getByRole('button', { name: 'В группу', exact: true }).click();
    await Promise.all(pages.map((p) => count(p, 3)));
    for (const p of [t, s]) {
      expect(await senders(p)).toEqual([[], [], []]);
      await expect(p.getByLabel('Включить камеру', { exact: true })).toBeVisible();
      await expect(p.getByLabel('Включить микрофон', { exact: true })).toBeVisible();
      await expect(p.locator('.talk-indicator')).toHaveCount(0);
      await p.getByLabel('Включить камеру', { exact: true }).click();
      await expect(p.getByLabel('Выключить камеру', { exact: true })).toBeVisible();
      await p.getByLabel('Включить микрофон', { exact: true }).click();
    }
    await Promise.all(pages.map((p) => streams(p, 3)));
    await invite(t, names[0]);
    await s.getByRole('button', { name: 'Перейти наедине' }).click();
    await Promise.all(pages.map((p) => streams(p, 1)));
    await s.reload();
    await Promise.all(pages.map((p) => count(p, 3)));
    for (const p of [t, s]) expect(await senders(p)).toEqual([[], [], []]);
  } finally {
    await closePages(...pages);
  }
});

const videoLimits = (page: Page) =>
  page.evaluate(() =>
    window.testConnections
      .filter((pc) => pc.connectionState === 'connected')
      .map((pc) =>
        pc
          .getTransceivers()
          .filter((x) => x.receiver.track.kind === 'video')
          .map((t) => t.sender.getParameters().encodings?.[0]?.maxBitrate ?? null),
      ),
  );
test('Вдвоём после группового звонка · снимаются лимиты видео, даже если на время выключить камеру и показ', async ({
  browser,
  baseURL,
}) => {
  const { t, pages, pupils, ids } = await classPages(browser, baseURL!, 2);
  const [s, a] = pupils;
  try {
    const path = await lessonPage(t, baseURL!, ids);
    await Promise.all([t, s].map((p) => p.goto(path)));
    await Promise.all([t, s].map((p) => streams(p, 1)));
    expect(await videoLimits(t)).toEqual([[null, null]]);
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect(s.getByTestId('screen-video')).toBeVisible();
    await a.goto(path);
    await Promise.all(pages.map((p) => streams(p, 2)));
    await expect(a.getByTestId('screen-video')).toBeVisible();
    await expect
      .poll(() => videoLimits(t))
      .toEqual([
        [720000, 1200000],
        [720000, 1200000],
      ]);
    await t.getByLabel('Выключить камеру', { exact: true }).click();
    await expect
      .poll(() => senders(t))
      .toEqual([
        ['audio', 'video'],
        ['audio', 'video'],
      ]);
    for (const p of [s, a]) {
      await expect(p.getByTestId('screen-video')).toBeVisible();
      await expect(p.locator('.video-tile:not(.is-screen):not(.is-local) video.no-video')).toHaveCount(
        1,
      );
    }
    await t.getByLabel('Остановить показ').click();
    await expect.poll(() => senders(t)).toEqual([['audio'], ['audio']]);
    await a.close();
    await count(t, 1);
    await t.getByLabel('Включить камеру', { exact: true }).click();
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect(s.getByTestId('screen-video')).toBeVisible();
    await expect.poll(() => senders(t)).toEqual([['audio', 'video', 'video']]);
    await expect.poll(() => videoLimits(t)).toEqual([[null, null]]);
    expect(await t.evaluate(() => window.testConnections.length)).toBe(2);
  } finally {
    await closePages(...pages);
  }
});

declare global {
  interface Window {
    pendingShare?: { grant: () => void; track: MediaStreamTrack };
  }
}

test('Приватный разговор с телефона · настройки у ученика, позднее разрешение на показ и выход ученика', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(110000);
  const { t, pages, pupils, ids, names } = await classPages(browser, baseURL!, 2);
  const [s, a] = pupils;
  try {
    const path = await lessonPage(t, baseURL!, ids);
    await t.setViewportSize({ width: 390, height: 844 });
    await s.setViewportSize({ width: 320, height: 568 });
    await t.addInitScript(() => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas');
        const stream = canvas.captureStream();
        await new Promise<void>((grant) => {
          window.pendingShare = { grant, track: stream.getVideoTracks()[0] };
        });
        return stream;
      };
    });
    await Promise.all(pages.map((p, i) => p.goto(path + (i === 1 ? '?mode=call' : ''))));
    await Promise.all(pages.map((p) => streams(p, 2)));
    await s.getByLabel('Камера и микрофон', { exact: true }).click();
    await expect(s.getByRole('dialog', { name: 'Камера и микрофон' })).toBeVisible();
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect.poll(() => t.evaluate(() => !!window.pendingShare)).toBe(true);
    await invite(t, names[0]);
    await expect(s.getByRole('dialog', { name: 'Поговорить наедине?' })).toBeVisible();
    await groupShot(s, 'invite-phone');
    await expect(s.locator('[role="dialog"]')).toHaveCount(1);
    await s.getByRole('button', { name: 'Перейти наедине' }).click();
    await Promise.all([t, s].map((p) => streams(p, 1)));
    await count(a, 0);
    await t.evaluate(() => window.pendingShare!.grant());
    await expect.poll(() => t.evaluate(() => window.pendingShare!.track.readyState)).toBe('ended');
    for (const p of pages) await expect(p.getByTestId('screen-video')).toHaveCount(0);
    for (const p of [s, t]) {
      await expect(p.getByRole('dialog')).toHaveCount(0);
      await expect(p.locator('.talk-indicator')).toContainText('Наедине');
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [667, 375],
        [844, 390],
        [834, 1194],
        [1194, 834],
      ]) {
        await p.setViewportSize({ width, height });
        const buttons = await p.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.talk-indicator button, .room-exit, .hide-videos, .call-controls button',
            ),
          ]
            .filter((e) => {
              const v = e.getBoundingClientRect();
              return !e.contains(document.elementFromPoint(v.left + v.width / 2, v.top + v.height / 2));
            })
            .map((e) => e.getAttribute('aria-label') || e.textContent),
        );
        expect.soft(buttons, 'Доступ к кнопкам ' + width).toEqual([]);
        const clear = await p.evaluate(() => {
          const note = document.querySelector('.talk-indicator')!.getBoundingClientRect();
          const [a, b] = [...document.querySelectorAll('.video-tile')].map((e) =>
            e.getBoundingClientRect(),
          );
          return (
            [a, b].every(
              (v) =>
                v.bottom <= note.top + 1 ||
                v.top >= note.bottom - 1 ||
                v.right <= note.left ||
                v.left >= note.right,
            ) &&
            (!document.querySelector('.video-focus') ||
              innerHeight <= innerWidth ||
              a.bottom <= b.top + 1)
          );
        });
        expect.soft(clear, 'Лица и подпись ' + width).toBe(true);
        await groupShot(p, 'private-' + (p === s ? 'call-' : 'mixed-') + width);
      }
    }
    await s.setViewportSize({ width: 390, height: 844 });
    await s.getByLabel('Чат занятия').click();
    await expect(s.locator('.chat-title')).toContainText('Общий чат');
    await expect(s.getByPlaceholder('Сообщение всей группе…')).toBeVisible();
    await s.getByLabel('Скрыть чат').click();
    await s.getByRole('button', { name: 'В группу', exact: true }).click();
    await Promise.all(pages.map((p) => count(p, 2)));
    for (const p of [t, s]) expect(await senders(p)).toEqual([[], []]);
    await invite(t, names[0]);
    await t.getByRole('button', { name: 'Отменить приглашение' }).click();
    await expect(s.getByRole('dialog')).toHaveCount(0);
    await count(t, 2);
  } finally {
    await closePages(...pages);
  }
});
