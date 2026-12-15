import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { setupPair } from '../e2e/helpers';
import { audit } from '../e2e/audit';
declare global {
  interface Window {
    mobileSources: { requests: string[]; lists: number; camera?: MediaStreamTrack; fail: boolean };
  }
}
test('Меню устройств в WebKit · размеры окна, камеры телефона и возврат при занятой камере', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await browser.newPage({ baseURL });
  try {
    const { id } = await setupPair(page, student, baseURL!);
    await page.addInitScript(() => {
      const log: Window['mobileSources'] = (window.mobileSources = {
        requests: [],
        lists: 0,
        fail: false,
      });
      const media = Object.assign(new EventTarget(), {
        getSupportedConstraints: () => ({ facingMode: true }),
        enumerateDevices: async () => {
          log.lists++;
          return [
            {
              kind: 'audioinput',
              label: 'Микрофон с очень длинным названием внешнего устройства',
              deviceId: 'audio1',
            },
            { kind: 'videoinput', label: 'Камера', deviceId: 'current' },
          ];
        },
        getUserMedia: async (constraints: MediaStreamConstraints) => {
          const stream = new MediaStream();
          const video = constraints.video;
          if (video) {
            const facing = (video !== true && (video.facingMode as { exact?: string })?.exact) || 'user';
            log.requests.push(facing);
            if (log.camera?.readyState === 'live')
              throw new DOMException('Already using a camera', 'NotReadableError');
            if (log.fail && facing === 'user') throw new DOMException('Missing', 'NotFoundError');
            const canvas = document.createElement('canvas');
            const g = canvas.getContext('2d')!;
            g.fillStyle = '#17402f';
            g.fillRect(0, 0, canvas.width, canvas.height);
            const track = canvas.captureStream(12).getVideoTracks()[0];
            const settings = track.getSettings.bind(track);
            Object.defineProperty(track, 'getSettings', {
              value: () => ({ ...settings(), deviceId: 'current', facingMode: facing }),
            });
            stream.addTrack(track);
            log.camera = track;
          }
          if (constraints.audio) {
            const context = new AudioContext();
            stream.addTrack(context.createMediaStreamDestination().stream.getAudioTracks()[0]);
          }
          return stream;
        },
      });
      Object.defineProperty(navigator, 'mediaDevices', { value: media });
    });
    const base = '/room/' + id;
    const settings = page.getByRole('button', { name: 'Камера и микрофон', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Камера и микрофон' });
    const camera = dialog.getByRole('combobox', { name: 'Камера', exact: true });
    await page.goto(base + '/board');
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect(settings).toHaveCount(0);
    expect(
      await page.evaluate(() => [window.mobileSources.lists, window.mobileSources.requests.length]),
    ).toEqual([0, 0]);
    await page.goto(base);
    await expect(page.getByLabel('Выключить камеру')).toBeVisible();
    await settings.tap();
    await expect(dialog).toBeVisible();
    await expect(camera.locator('option[value="facing:environment"]')).toHaveCount(1);
    await camera.selectOption('facing:environment');
    await expect(camera).toHaveValue('facing:environment');
    expect(await page.evaluate(() => window.mobileSources.requests)).toEqual([
      'user',
      'environment',
      'environment',
    ]);
    await expect(dialog.locator('video')).not.toHaveClass(/selfie/);
    await expect(page.getByTestId('local-video')).not.toHaveClass(/mirror/);
    await page.evaluate(() => {
      window.mobileSources.fail = true;
    });
    await camera.selectOption('facing:user');
    await expect(dialog.getByRole('alert')).toContainText('прежняя');
    await expect(camera).toHaveValue('facing:environment');
    await expect
      .poll(() => page.evaluate(() => window.mobileSources.camera?.getSettings().facingMode))
      .toBe('environment');
    await page.evaluate(() => {
      window.mobileSources.fail = false;
    });
    await camera.selectOption('facing:user');
    await expect(camera).toHaveValue('facing:user');
    await expect(dialog.locator('video')).toHaveClass(/selfie/);
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await audit(page, 'Выбор устройств в WebKit');
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [667, 375],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1194, 834],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(dialog).toBeVisible();
      const correct = await dialog.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const selects = [...el.querySelectorAll('select')];
        return (
          rect.left >= 0 &&
          rect.right <= innerWidth + 1 &&
          rect.top >= 0 &&
          rect.bottom <= innerHeight + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          selects.length === 2 &&
          selects.every((s) => s.clientWidth > 135 && s.offsetHeight >= 42)
        );
      });
      expect.soft(correct, 'Меню ' + width + '×' + height).toBe(true);
      if (process.env.VISUAL_DIR)
        await page.screenshot({
          path: resolve(process.env.VISUAL_DIR, 'sources-' + width + '.png'),
          animations: 'disabled',
          scale: 'css',
        });
    }
    await dialog.getByRole('button', { name: 'Готово' }).tap();
    await expect(dialog).toHaveCount(0);
  } finally {
    await student.close();
  }
});
