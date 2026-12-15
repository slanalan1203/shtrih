import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { apiPair, closePages } from './helpers';
import type { Workspace } from '../../lib/types';

test('Подготовка будущего урока без эфира и уведомления, перенос и реальное начало', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const workspace = async (): Promise<Workspace> => (await s.request.get('/api/workspace')).json();
  const patch = (data: object) =>
    t.request.patch('/api/lessons/' + id, { headers: { Origin: baseURL! }, data });
  const starts = async () =>
    (await workspace()).notices.filter((n) => n.text.startsWith('Началось занятие'));
  try {
    await s.goto('/');
    await t.goto('/room/' + id);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await expect.poll(async () => (await workspace()).lessons[0]?.teacherPresent).toBe(true);
    await expect(s.locator('.next-label')).toContainText('Ближайшее занятие');
    await expect(s.getByText('В эфире')).toHaveCount(0);
    await expect(await patch({ action: 'start' })).toBeOK();
    expect((await workspace()).lessons[0].status).toBe('PLANNED');
    expect(await starts()).toHaveLength(0);
    await t.getByRole('button', { name: 'Выйти', exact: true }).click();
    await t.getByRole('button', { name: 'Выйти в кабинет' }).click();
    await expect(t.locator('.next-label')).toContainText('Ближайшее занятие');
    await expect.poll(async () => (await workspace()).lessons[0].teacherPresent).toBe(false);
    await t.goto('/schedule/' + id);
    await expect(t.getByRole('button', { name: 'Перенести' })).toBeVisible();
    const startsAt = DateTime.now()
      .setZone('Europe/Moscow')
      .minus({ minutes: 3 })
      .toFormat("yyyy-MM-dd'T'HH:mm");
    await expect(await patch({ action: 'move', startsAt, duration: 60, title: 'Урок сейчас' })).toBeOK();
    await expect(s.locator('.next-label')).toContainText('Сейчас по расписанию');
    await t.goto('/room/' + id);
    await expect(s.locator('.next-label')).toContainText('Занятие сейчас');
    await expect(s.locator('.agenda')).toContainText('В эфире');
    await expect.poll(starts).toHaveLength(1);
    await t.reload();
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await t.goto('/');
    await expect(s.locator('.next-label')).toContainText('Сейчас по расписанию');
    await expect(s.getByText('В эфире')).toHaveCount(0);
    expect(await starts()).toHaveLength(1);
  } finally {
    await closePages(t, s);
  }
});
