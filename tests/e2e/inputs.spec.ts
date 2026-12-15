import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { apiPair, checkMedia, closePages } from './helpers';
import { audit } from './audit';

declare global {
  interface Window {
    inputLab: {
      ids: string[];
      calls: string[];
      tracks: Map<MediaStreamTrack, string>;
      fail: string;
      paused: string;
      resume?: () => void;
    };
  }
}

// Only replace the device inventory and the capture constraints. Real test
// media travels between two independent browsers over the classroom's WebRTC.
async function devices(page: Page) {
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    const capture = media.getUserMedia.bind(media);
    const lab: Window['inputLab'] = (window.inputLab = {
      ids: ['audio-1', 'audio-2', 'video-1', 'video-2'],
      tracks: new Map(),
      calls: [],
      fail: '',
      paused: '',
    });
    const labels: Record<string, string> = {
      'audio-1': 'Микрофон ноутбука',
      'audio-2': 'Внешний микрофон',
      'video-1': 'Встроенная камера',
      'video-2': 'Камера на штативе',
    };
    media.enumerateDevices = async () =>
      [
        ...lab.ids.map((id) => ({
          kind: id.startsWith('audio') ? 'audioinput' : 'videoinput',
          deviceId: id,
          label: labels[id] || '',
        })),
        { kind: 'audiooutput', deviceId: 'out', label: 'Колонки' },
      ] as MediaDeviceInfo[];
    media.getUserMedia = async (constraints) => {
      const ids: Record<string, string> = {};
      for (const kind of ['video', 'audio'] as const) {
        const rule = constraints?.[kind];
        if (!rule) continue;
        const id = (rule !== true && (rule.deviceId as { exact?: string })?.exact) || kind + '-1';
        lab.calls.push(id);
        if (lab.paused === id)
          await new Promise<void>((done) => {
            lab.resume = done;
          });
        if (id === lab.fail) throw new DOMException('Denied', 'NotAllowedError');
        if (!lab.ids.includes(id)) throw new DOMException('Disconnected', 'NotFoundError');
        ids[kind] = id;
      }
      const stream = await capture({ audio: !!ids.audio, video: !!ids.video });
      for (const track of stream.getTracks()) {
        const id = ids[track.kind];
        const settings = track.getSettings.bind(track);
        Object.defineProperty(track, 'getSettings', { value: () => ({ ...settings(), deviceId: id }) });
        Object.defineProperty(track, 'label', { value: labels[id] || '' });
        lab.tracks.set(track, id);
      }
      return stream;
    };
    const replace = RTCRtpSender.prototype.replaceTrack;
    RTCRtpSender.prototype.replaceTrack = function (track) {
      if (track && 'replace:' + lab.tracks.get(track) === lab.fail)
        return Promise.reject(new DOMException('Cannot replace', 'InvalidModificationError'));
      return replace.call(this, track);
    };
  });
}
const panel = (p: Page) => p.getByRole('dialog', { name: 'Камера и микрофон' });
const choose = (p: Page, label: string) => panel(p).getByRole('combobox', { name: label, exact: true });
async function open(p: Page) {
  await p.getByRole('button', { name: 'Камера и микрофон', exact: true }).click({ timeout: 4000 });
  await expect(panel(p)).toBeVisible();
}
const done = (p: Page) => panel(p).getByRole('button', { name: 'Готово' }).click();
const active = (p: Page) =>
  p.evaluate(() =>
    [...window.inputLab.tracks]
      .filter(([track]) => track.readyState === 'live')
      .map(([, id]) => id)
      .sort(),
  );
const sent = (p: Page) =>
  p.evaluate(() =>
    window.testConnections
      .at(-1)!
      .getTransceivers()
      .filter(
        (t, i, all) =>
          t.receiver.track.kind === 'audio' ||
          t === all.find((x) => x.receiver.track.kind === 'video') ||
          !!t.sender.track,
      )
      .map((t) => t.sender)
      .map((s) => (s.track ? window.inputLab.tracks.get(s.track) || 'screen' : 'off'))
      .sort(),
  );
const sameCall = async (p: Page) => {
  await checkMedia(p);
  expect(await p.evaluate(() => window.testConnections.length)).toBe(1);
};
const shot = async (p: Page, name: string) => {
  if (process.env.VISUAL_DIR)
    await p.screenshot({ path: resolve(process.env.VISUAL_DIR, name + '.png'), animations: 'disabled' });
};
test('Выбор источника в звонке меняет только нужную дорожку, сохраняет выбор и отключённый микрофон', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([devices(t), devices(s)]);
    const url = '/room/' + id;
    await Promise.all([t.goto(url), s.goto(url + '?mode=call')]);
    await Promise.all([t, s].map(checkMedia));
    await open(t);
    const mic = choose(t, 'Микрофон'),
      camera = choose(t, 'Камера');
    await expect(mic.locator('option[value="audio-2"]')).toHaveText('Внешний микрофон');
    await expect(mic).not.toContainText('Колонки');
    await panel(t).getByLabel('Обновить список устройств').click();
    await expect(panel(t).getByText('Список устройств обновлён.')).toBeVisible();
    await expect(camera).not.toContainText('микрофон');
    await expect(panel(t).locator('video')).toHaveJSProperty('muted', true);
    await mic.selectOption('audio-2');
    await expect.poll(() => sent(t)).toEqual(['audio-2', 'video-1']);
    await camera.selectOption('video-2');
    await expect.poll(() => sent(t)).toEqual(['audio-2', 'video-2']);
    await expect.poll(() => active(t)).toEqual(['audio-2', 'video-2']);
    await expect
      .poll(() =>
        panel(t)
          .locator('video')
          .evaluate((node: HTMLVideoElement) => node.videoWidth),
      )
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        panel(t)
          .locator('.mic-meter > span')
          .evaluate((meter) => meter.style.transform),
      )
      .toContain('scaleX');
    await expect(panel(t).locator('video')).toHaveCSS('object-fit', 'contain');
    await shot(t, 'inputs-desktop');
    await audit(t, 'Настройки камеры и микрофона');
    await done(t);
    await t.getByLabel('Выключить микрофон').click();
    await open(t);
    const count = await t.evaluate(() => window.inputLab.calls.length);
    await mic.selectOption('audio-1');
    await expect(mic).toHaveValue('audio-1');
    await expect.poll(() => sent(t)).toEqual(['off', 'video-2']);
    expect(await t.evaluate(() => window.inputLab.calls.length)).toBe(count);
    await done(t);
    await t.getByLabel('Включить микрофон').click();
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-2']);
    await open(s);
    await choose(s, 'Микрофон').selectOption('audio-2');
    await expect.poll(() => sent(s)).toEqual(['audio-2', 'video-1']);
    await done(s);
    await Promise.all([t, s].map(sameCall));
    await t.reload();
    await Promise.all([t, s].map(checkMedia));
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-2']);
    await open(t);
    await expect(choose(t, 'Камера')).toHaveValue('video-2');
  } finally {
    await closePages(t, s);
  }
});
test('Замена камеры во время показа экрана, смена выключенной камеры и возврат видео без переподключения', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await devices(t);
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await t.getByLabel('Показать экран', { exact: true }).click();
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'screen', 'video-1']);
    await expect(s.getByTestId('screen-video')).toBeVisible();
    await expect(s.getByTestId('remote-video')).toBeVisible();
    await open(t);
    await choose(t, 'Камера').selectOption('video-2');
    await expect.poll(() => active(t)).toEqual(['audio-1', 'video-2']);
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'screen', 'video-2']);
    await expect(s.locator('.video-tile:not(.is-local):not(.is-screen) video')).toBeVisible();
    await expect
      .poll(() => s.getByTestId('screen-video').evaluate((v) => (v as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(10);
    await expect
      .poll(() => s.getByTestId('remote-video').evaluate((v) => (v as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(10);
    await done(t);
    await t.getByLabel('Остановить показ').click();
    await expect(s.getByTestId('screen-video')).toHaveCount(0);
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-2']);
    await t.getByLabel('Выключить камеру').click();
    await open(t);
    await choose(t, 'Камера').selectOption('video-1');
    await expect(choose(t, 'Камера')).toHaveValue('video-1');
    await expect.poll(() => active(t)).toEqual(['audio-1']);
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'off']);
    await panel(t).getByLabel('Включить камеру').click();
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-1']);
    await Promise.all([t, s].map(sameCall));
  } finally {
    await closePages(t, s);
  }
});
test('Отказ камеры сохраняет рабочий источник, список реагирует на подключение и отключение устройств', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await devices(t);
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await open(t);
    const camera = choose(t, 'Камера');
    for (const fail of ['video-2', 'replace:video-2']) {
      const count = await t.evaluate((value) => {
        window.inputLab.fail = value;
        return window.inputLab.calls.length;
      }, fail);
      await camera.selectOption('video-2');
      await expect.poll(() => t.evaluate(() => window.inputLab.calls.length)).toBeGreaterThan(count);
      await expect(panel(t).getByRole('alert')).toBeVisible();
      await expect(camera).toBeEnabled();
      await expect(camera).not.toHaveValue('video-2');
      await expect.poll(() => active(t)).toEqual(['audio-1', 'video-1']);
      await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-1']);
    }
    await t.evaluate(() => {
      window.inputLab.fail = '';
      window.inputLab.ids.push('video-3');
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    });
    await expect(camera.locator('option[value="video-3"]')).toHaveText(/Камера 3/);
    await camera.selectOption('video-3');
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-3']);
    await expect(panel(t).getByRole('alert')).toHaveCount(0);
    await t.evaluate(() => {
      const lab = window.inputLab;
      lab.ids = lab.ids.filter((id) => id !== 'video-3');
      for (const [track, id] of lab.tracks)
        if (id === 'video-3') {
          track.stop();
          track.dispatchEvent(new Event('ended'));
        }
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    });
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'off']);
    await expect(camera.locator('option[value="video-3"]')).toHaveCount(0);
    await camera.selectOption('video-2');
    await panel(t).getByLabel('Включить камеру').click();
    await expect.poll(() => sent(t)).toEqual(['audio-1', 'video-2']);
    await Promise.all([t, s].map(sameCall));
  } finally {
    await closePages(t, s);
  }
});
test('Выключение микрофона во время разрешения и завершение урока не оставляют фонового захвата', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await devices(t);
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await open(t);
    const paused = (kind: string) =>
      t.evaluate((k) => {
        window.inputLab.paused = k + '-2';
        window.inputLab.resume = undefined;
      }, kind);
    const pending = () => t.waitForFunction(() => !!window.inputLab.resume);
    const resume = () => t.evaluate(() => window.inputLab.resume!());
    await paused('audio');
    await choose(t, 'Микрофон').selectOption('audio-2');
    await pending();
    await panel(t).getByLabel('Выключить микрофон').click();
    await resume();
    await expect(choose(t, 'Микрофон')).toBeEnabled();
    await expect.poll(() => active(t)).toEqual(['video-1']);
    await expect.poll(() => sent(t)).toEqual(['off', 'video-1']);
    await paused('video');
    await choose(t, 'Камера').selectOption('video-2');
    await pending();
    await done(t);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Завершить урок', exact: true }).click();
    await expect(t.locator('.classroom')).toHaveAttribute('data-layout', 'history');
    await resume();
    await expect
      .poll(() => t.evaluate(() => [...window.inputLab.tracks.values()].includes('video-2')))
      .toBe(true);
    await expect.poll(() => active(t)).toEqual([]);
    await expect(t.getByRole('button', { name: 'Камера и микрофон' })).toHaveCount(0);
  } finally {
    await closePages(t, s);
  }
});
