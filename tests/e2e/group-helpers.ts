import type { Browser, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { independent, user } from './helpers';
import { resolve } from 'node:path';

export async function classPages(
  browser: Browser,
  baseURL: string,
  count: number,
  create = independent,
) {
  const t = await create(browser, baseURL);
  const pupils = await Promise.all(Array.from({ length: count }, () => create(browser, baseURL)));
  const post = async (p: Page, path: string, data: object) => {
    const response = await p.request.post('/api/' + path, { data, headers: { Origin: baseURL } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  };
  const names = ['Михаил Белов', 'Полина Ким', 'Артём Орлов', 'Вера Зайцева', 'Никита Марков'];
  const teacher = user('TEACHER');
  await post(t, 'register', {
    ...teacher,
    teacherCode: process.env.E2E_URL ? process.env.E2E_TEACHER_CODE : undefined,
    ...(process.env.E2E_URL ? { password: randomUUID() + randomUUID() } : {}),
  });
  const members = await Promise.all(
    pupils.map(async (p, i) => {
      const { token } = await post(t, 'invites', {});
      await post(p, 'register', {
        ...user('STUDENT'),
        name: names[i],
        invite: token,
        ...(process.env.E2E_URL ? { password: randomUUID() + randomUUID() } : {}),
      });
      const ws = await (await p.request.get('/api/workspace')).json();
      return { id: ws.me.id as string, pairId: ws.pairs[0].id as string };
    }),
  );
  return { t, pupils, names, pages: [t, ...pupils], post, members, ids: members.map((p) => p.pairId) };
}
export async function lessonPage(p: Page, baseURL: string, pairIds: string[]) {
  const response = await p.request.post('/api/lessons', {
    data: { title: 'Квадратные уравнения', startsAt: '2034-05-10T18:00', duration: 60, pairIds },
    headers: { Origin: baseURL },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const [item] = await response.json();
  return '/room/' + item.id;
}
export async function groupShot(p: Page, name: string) {
  if (process.env.VISUAL_DIR) {
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({
      path: resolve(process.env.VISUAL_DIR, 'group-' + name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
  }
}
