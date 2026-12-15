import { test, expect, type Page } from '@playwright/test';
import { apiPair, checkMedia, closePages } from './helpers';
import { resolve } from 'node:path';

declare global {
  interface Window {
    voiceGain: GainNode;
  }
}
// Send a controllable audio stream over the actual peer connection, never a real microphone.
async function mockVoice(page: Page) {
  await page.addInitScript(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = constraints?.video
        ? await capture({ video: constraints.video })
        : new MediaStream();
      if (constraints?.audio) {
        const ctx = new AudioContext();
        const tone = ctx.createOscillator(),
          gain = ctx.createGain(),
          output = ctx.createMediaStreamDestination();
        window.voiceGain = gain;
        tone.frequency.value = 391;
        gain.gain.value = 0;
        tone.connect(gain).connect(output);
        tone.start();
        await ctx.resume();
        stream.addTrack(output.stream.getAudioTracks()[0]);
      }
      return stream;
    };
  });
}
const voice = (page: Page, volume: number) =>
  page.evaluate((value) => {
    window.voiceGain.gain.value = value;
  }, volume);
test('Обводка говорящего с двух сторон WebRTC · тишина, голос, камера и выключение микрофона', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all(
      [t, s].map(async (p) => {
        await mockVoice(p);
        await p.goto('/room/' + id);
      }),
    );
    await Promise.all([checkMedia(t), checkMedia(s)]);
    const check = async (talker: Page, listener: Page, enabled: boolean) => {
      for (const tile of [
        talker.locator('.video-tile.is-local'),
        listener.locator('.video-tile:not(.is-local)'),
      ]) {
        if (enabled) {
          await expect(tile).toHaveClass(/is-speaking/);
          await expect(tile).toHaveCSS('outline-color', 'rgb(33, 189, 102)');
        } else await expect(tile).not.toHaveClass(/is-speaking/);
      }
    };
    await check(t, s, false);
    await check(s, t, false);
    await voice(t, 0.16);
    await check(t, s, true);
    await check(s, t, false);
    await t.getByLabel('Выключить камеру').click();
    await expect(s.getByTestId('remote-video')).toHaveClass(/no-video/);
    await check(t, s, true);
    if (process.env.VISUAL_DIR)
      await s.screenshot({
        path: resolve(process.env.VISUAL_DIR, 'speaker.png'),
        animations: 'disabled',
      });
    await t.getByLabel('Выключить микрофон').click();
    await check(t, s, false);
    await voice(s, 0.18);
    await check(s, t, true);
    await voice(s, 0);
    await check(s, t, false);
    await t.getByLabel('Включить микрофон').click();
    await expect(t.getByLabel('Выключить микрофон')).toBeVisible();
    await voice(t, 0.16);
    await check(t, s, true);
    await voice(t, 0);
    await check(t, s, false);
  } finally {
    await closePages(t, s);
  }
});
