import { test, expect, devices, type Browser, type Page } from '@playwright/test';
import { closePages } from '../e2e/helpers';
import { classPages, groupShot, lessonPage } from '../e2e/group-helpers';

const sizes = [
  [320, 568],
  [390, 844],
  [667, 375],
  [844, 390],
  [768, 1024],
  [834, 1194],
  [1194, 834],
];
async function touchPage(browser: Browser, baseURL: string) {
  const page = await browser.newPage({
    ...devices['iPad Pro 11'],
    baseURL,
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  await page.addInitScript(() => {
    // No access to real cameras or microphones. Signalling still uses the lesson server.
    const media = Object.assign(new EventTarget(), {
      getUserMedia: async (options: MediaStreamConstraints) => {
        const stream = new MediaStream();
        if (options.audio) {
          const context = new AudioContext();
          stream.addTrack(context.createMediaStreamDestination().stream.getAudioTracks()[0]);
        }
        return stream;
      },
      enumerateDevices: async () => [],
      getDisplayMedia: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 720;
        canvas.height = 405;
        const g = canvas.getContext('2d')!;
        const render = () => {
          g.fillStyle = '#153b2a';
          g.fillRect(0, 0, 720, 405);
          g.fillStyle = '#fcf1b1';
          g.font = '46px Georgia';
          g.fillText('x² − 5x + 4 = 0', 202, 213);
        };
        render();
        const stream = canvas.captureStream(5);
        const timer = window.setInterval(() => {
          if (!stream.active) window.clearInterval(timer);
          else render();
        }, 220);
        return stream;
      },
    });
    Object.defineProperty(navigator, 'mediaDevices', { value: media });
  });
  return page;
}

async function visibleControls(page: Page, phase: string) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const result = await page.evaluate(() => {
      const keys = [
        '.room-exit',
        '.people-action',
        '.hide-videos',
        '.talk-indicator button',
        '.call-controls button',
        '.is-spot > button',
      ];
      const faults: string[] = [];
      for (const css of keys) {
        for (const el of document.querySelectorAll(css)) {
          const rect = el.getBoundingClientRect();
          if (
            !rect.width ||
            rect.left < -1 ||
            rect.top < -1 ||
            rect.right > innerWidth + 1 ||
            rect.bottom > innerHeight + 1 ||
            !el.contains(
              document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
            )
          )
            faults.push(
              css +
                ' ' +
                (el.getAttribute('aria-label') || el.textContent) +
                ' ' +
                Math.round(rect.left) +
                ',' +
                Math.round(rect.top),
            );
        }
      }
      const videos = [...document.querySelectorAll('.video-tile')].map((n) => n.getBoundingClientRect());
      for (const [i, v] of videos.entries()) {
        if (v.width <= 0 || v.height <= 0) faults.push('Пустое видео ' + i);
        if (
          videos
            .slice(0, i)
            .some(
              (b) =>
                Math.min(v.right, b.right) - Math.max(v.left, b.left) > 1 &&
                Math.min(v.bottom, b.bottom) - Math.max(v.top, b.top) > 1,
            )
        )
          faults.push('Наложение видео ' + i);
        if (
          document.querySelector('.video-focus,.enlarged-deck') &&
          (v.left < -1 ||
            v.top < -1 ||
            v.right > innerWidth + 1 ||
            v.bottom > document.querySelector('.call-controls')!.getBoundingClientRect().top + 1)
        )
          faults.push('Видео за краем ' + i);
      }
      return faults;
    });
    expect.soft(result, phase + ' ' + width + '×' + height).toEqual([]);
    await groupShot(page, phase + '-' + width);
  }
}
test('Группа в WebKit · камеры отдельно от экрана, доступ к списку и кнопкам на iPad и телефоне', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(135000);
  const { t, pages, pupils, ids } = await classPages(browser, baseURL!, 4, touchPage);
  try {
    // Mix appearances in the same classroom. The presenter sees dark controls,
    // the viewer receives the original frame and keeps their own scheme.
    await t.emulateMedia({ colorScheme: 'dark' });
    const path = await lessonPage(t, baseURL!, ids);
    await Promise.all(pages.map((p, i) => p.goto(path + (i === 1 ? '?mode=call' : ''))));
    for (const p of pages) {
      await expect(p.getByLabel('Участники занятия')).toHaveText(/5 из 5/);
      await expect(p.locator('.video-tile')).toHaveCount(5);
    }
    await expect(t.locator('.classroom')).toHaveAttribute('data-connected', 'connected', {
      timeout: 26000,
    });
    await expect(t.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(pupils[0].locator('html')).toHaveAttribute('data-theme', 'light');
    await visibleControls(t, 'touch');
    await t.setViewportSize({ width: 320, height: 568 });
    await t.getByLabel('Участники занятия').tap();
    const modal = t.getByRole('dialog');
    await expect(modal.locator('.attendees li')).toHaveCount(5);
    expect(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await groupShot(t, 'roster-small');
    await modal.getByRole('button', { name: 'Готово' }).tap();
    await t.getByLabel('Показать экран', { exact: true }).tap();
    await expect(t.getByTestId('screen-video')).toBeVisible();
    await expect(t.locator('.video-tile')).toHaveCount(6);
    await visibleControls(t, 'demo');
    await t.locator('.is-screen button.btn-icon').tap();
    await visibleControls(t, 'larger');
    await t.locator('.is-screen button.btn-icon').tap();
    const s = pupils[0];
    await expect(s.getByTestId('screen-video')).toBeVisible();
    const play = s.getByRole('button', { name: 'Включить звук' });
    if (await play.isVisible()) await play.tap();
    await expect
      .poll(() => s.getByTestId('screen-video').evaluate((v) => (v as HTMLVideoElement).videoWidth), {
        timeout: 15000,
      })
      .toBeGreaterThan(10);
    await visibleControls(s, 'call');
    await s.getByRole('button', { name: 'Показать доску' }).tap();
    await expect(s.getByTestId('canvas')).toBeVisible();
    await t.getByLabel('Остановить показ').tap();
    await expect(s.getByTestId('screen-video')).toHaveCount(0);
    await t.setViewportSize({ width: 390, height: 844 });
    await s.setViewportSize({ width: 390, height: 844 });
    await t.getByLabel('Участники занятия').tap();
    await t.getByRole('button', { name: 'Наедине · Михаил Белов' }).tap();
    await expect(s.getByRole('dialog', { name: 'Поговорить наедине?' })).toBeVisible();
    await groupShot(s, 'consent');
    await s.getByRole('button', { name: 'Перейти наедине' }).tap();
    for (const page of [s, t]) {
      await expect(page.locator('.talk-indicator')).toContainText('Наедине ·', { timeout: 26000 });
      await expect(page.locator('.video-tile')).toHaveCount(2);
    }
    await groupShot(t, 'aside');
    await s.getByRole('button', { name: 'В группу', exact: true }).tap();
    for (const page of [s, t]) {
      await expect(page.getByLabel('Участники занятия')).toHaveText(/5 из 5/);
      await expect(page.getByLabel('Включить микрофон', { exact: true })).toBeVisible();
    }
  } finally {
    await closePages(...pages);
  }
});
