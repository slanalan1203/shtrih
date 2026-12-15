import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { classPages } from './group-helpers';
import { closePages } from './helpers';

test('В плане уроков видны портреты, имена учеников и групп выровнены', async ({ browser, baseURL }) => {
  const { t, ids, post, pages } = await classPages(browser, baseURL!, 3);
  try {
    for (const [i, title] of ['Алгебра', 'Разбор задач', 'Уравнения'].entries())
      await post(t, 'lessons', {
        title,
        startsAt: '2034-05-10T1' + i + ':00',
        duration: 60,
        ...(i === 1 ? { pairIds: ids } : { pairId: ids[i] }),
      });
    await t.goto('/');
    const list = t.locator('.agenda').first();
    await expect(list.locator('.lesson-open')).toHaveCount(3);
    const shot = async (label: string) => {
      if (process.env.VISUAL_DIR)
        await list.screenshot({
          path: resolve(process.env.VISUAL_DIR, 'agenda-' + label + '.png'),
          animations: 'disabled',
          scale: 'css',
        });
    };
    for (const colorScheme of ['light', 'dark'] as const) {
      await t.emulateMedia({ colorScheme });
      for (const width of [1440, 768, 390, 320]) {
        await t.setViewportSize({ width, height: 900 });
        await t.evaluate(() => document.fonts.ready);
        const icons = list.locator('.lesson-open .avatar');
        await expect(icons).toHaveCount(4);
        for (const icon of await icons.all()) await expect(icon).toBeVisible();
        const x = await list
          .locator('.lesson-open .row-body')
          .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().left));
        expect(Math.max(...x) - Math.min(...x)).toBeLessThan(1);
        await shot(colorScheme + '-' + width);
      }
    }
  } finally {
    await closePages(...pages);
  }
});

test('План на день · завершённые уроки и группа, доска открывается с узкого экрана', async ({
  browser,
  baseURL,
}) => {
  const { t, ids, post, pages } = await classPages(browser, baseURL!, 3);
  try {
    const lessons: string[] = [];
    for (const [i, title] of [
      'Подготовка к ЕГЭ',
      'Теорема Пифагора',
      'Решение неравенств',
      'Разбор задач',
    ].entries()) {
      const [lesson] = await post(t, 'lessons', {
        title,
        startsAt: '2034-05-10T' + [10, 14, 16, 18][i] + ':00',
        duration: 60,
        ...(i === 3 ? { pairIds: ids } : { pairId: ids[i] }),
      });
      if (i === 3) break;
      lessons.push(lesson.id);
      const finish = await t.request.patch('/api/lessons/' + lesson.id, {
        data: { action: 'finish' },
        headers: { Origin: baseURL! },
      });
      expect(finish.ok()).toBeTruthy();
    }
    await t.clock.setFixedTime(new Date('2034-05-10T17:10:00+03:00'));
    await t.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await t.goto('/');
    const list = t.locator('.agenda').first();
    await expect(list.getByRole('heading', { name: 'План на день' })).toBeVisible();
    const boards = list.getByRole('button', { name: 'Доска', exact: true });
    await expect(boards).toHaveCount(3);
    await expect(list.locator('.lesson-open .avatar')).toHaveCount(5);
    await t.evaluate(() => document.fonts.ready);
    for (const width of [1440, 834, 390, 375, 320]) {
      await t.setViewportSize({ width, height: 900 });
      if (process.env.VISUAL_DIR)
        await list.screenshot({
          path: resolve(process.env.VISUAL_DIR, 'today-' + width + '.png'),
          animations: 'disabled',
          scale: 'css',
        });
      for (const action of await boards.all()) {
        const size = (await action.boundingBox())!;
        expect(size.width).toBeGreaterThanOrEqual(width <= 425 ? 40 : 35);
        expect(size.height).toBeGreaterThanOrEqual(width <= 425 ? 40 : 35);
        await expect(action.locator('svg')).toBeVisible();
      }
      const left = await list
        .locator('.lesson-open .row-body')
        .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().left));
      expect(Math.max(...left) - Math.min(...left)).toBeLessThan(1);
      expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    }
    await boards.first().click();
    await expect(t).toHaveURL(baseURL + '/room/' + lessons[0]);
    await expect(t.getByTestId('canvas')).toBeVisible();
  } finally {
    await closePages(...pages);
  }
});
