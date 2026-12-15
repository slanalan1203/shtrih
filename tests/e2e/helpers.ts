import { randomUUID } from 'node:crypto';
import { expect, type Page, type Browser, type BrowserContext } from '@playwright/test';

export const user = (role: 'TEACHER' | 'STUDENT') => ({
  role,
  name: role === 'TEACHER' ? 'Анна Егорова' : 'Илья Громов',
  email: randomUUID() + '@local.test',
  timezone: 'Europe/Moscow',
  password: 'Urok!2026-test',
});
declare global {
  interface Window {
    testConnections: RTCPeerConnection[];
  }
}
export async function independent(browser: Browser, baseURL: string) {
  const context = await browser.newContext({
    baseURL,
    permissions: ['camera', 'microphone'],
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    viewport: { width: 1440, height: 900 },
  });
  const forceRelay = !!process.env.E2E_URL && process.env.E2E_RELAY === 'true';
  await context.addInitScript((relay) => {
    window.testConnections = [];
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Original {
      constructor(options?: RTCConfiguration) {
        super(relay ? { ...options, iceTransportPolicy: 'relay' } : options);
        window.testConnections.push(this);
      }
    };
  }, forceRelay);
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error('Ошибка страницы', err.message));
  return page;
}
export async function apiPair(browser: Browser, baseURL: string) {
  const t = await independent(browser, baseURL),
    s = await independent(browser, baseURL);
  return setupPair(t, s, baseURL);
}
export async function setupPair(t: Page, s: Page, baseURL: string) {
  async function post(p: Page, path: string, data: object) {
    const res = await p.request.post('/api/' + path, { data, headers: { Origin: baseURL } });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  }
  const teacherCode = process.env.E2E_URL ? process.env.E2E_TEACHER_CODE : undefined;
  const makeUser = (role: 'TEACHER' | 'STUDENT') => ({
    ...user(role),
    ...(teacherCode ? { password: randomUUID() + randomUUID() } : {}),
  });
  const teacherProfile = makeUser('TEACHER');
  const pupilProfile = makeUser('STUDENT');
  await post(t, 'register', { ...teacherProfile, teacherCode });
  const { token } = await post(t, 'invites', {});
  await post(s, 'register', { ...pupilProfile, invite: token });
  const pairId = (await (await t.request.get('/api/workspace')).json()).pairs[0].id;
  const [lesson] = await post(t, 'lessons', {
    pairId,
    startsAt: '2030-01-03T19:00',
    duration: 60,
    title: 'Квадратные уравнения',
  });
  return { t, s, id: lesson.id, teacherProfile, pupilProfile };
}
export async function checkMedia(p: Page) {
  await expect(p.locator('.classroom')).toHaveAttribute('data-connected', 'connected', {
    timeout: 25000,
  });
  await expect
    .poll(
      () =>
        p.evaluate(async () => {
          const pc = window.testConnections.at(-1);
          const video = document.querySelector<HTMLVideoElement>('[data-testid=remote-video]');
          if (!pc || !video || video.videoWidth < 10 || video.paused) return false;
          const reports = await pc.getStats();
          let audio = false,
            frames = false;
          reports.forEach((r) => {
            if (r.type === 'inbound-rtp' && r.bytesReceived > 0) {
              if (r.kind === 'video' && r.framesDecoded > 1) frames = true;
              if (r.kind === 'audio' && r.packetsReceived > 1) audio = true;
            }
          });
          return audio && frames;
        }),
      { message: 'Получены звук и декодированные видеокадры от собеседника', timeout: 20000 },
    )
    .toBe(true);
}
export async function draw(p: Page, x: number, y: number, tool = 'Карандаш') {
  await p.getByRole('button', { name: tool, exact: true }).click();
  const box = await p.getByTestId('canvas').boundingBox();
  await p.mouse.move(box!.x + x, box!.y + y);
  await p.mouse.down();
  await p.mouse.move(box!.x + x + 105, box!.y + y + 52, { steps: 10 });
  await p.mouse.up();
}
export async function closePages(...pages: Page[]) {
  const contexts = new Set<BrowserContext>(pages.map((p) => p.context()));
  await Promise.all([...contexts].map((c) => c.close()));
}
