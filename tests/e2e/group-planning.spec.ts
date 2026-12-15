import { test, expect, type Page } from '@playwright/test';
import { closePages } from './helpers';
import { classPages, groupShot } from './group-helpers';
import { audit } from './audit';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (p: Page) => p.getByRole('dialog');
async function plan(t: Page, date: string, title: string) {
  await dialog(t).getByLabel('Тема занятия').fill(title);
  await dialog(t).getByLabel('Дата', { exact: true }).fill(date);
  await dialog(t).getByLabel('Время', { exact: true }).fill('18:00');
  await button(t, 'Создать занятие').click();
  await expect(dialog(t)).toHaveCount(0);
  await expect(t.locator('.agenda')).toContainText(title);
}

test('Сохранить группу, назначить урок, изменить список на будущее и выдать личные копии работы', async ({
  browser,
  baseURL,
}) => {
  const { t, pupils, names, pages } = await classPages(browser, baseURL!, 4);
  try {
    await t.goto('/students');
    await button(t, 'Создать группу').click();
    await dialog(t).getByLabel('Название группы').fill('ОГЭ · вторник');
    for (const name of names.slice(0, 3)) await dialog(t).getByLabel(name, { exact: true }).check();
    await audit(t, 'Создание группы');
    await groupShot(t, 'editor');
    await dialog(t).getByRole('button', { name: 'Сохранить группу' }).click();
    await expect(t.locator('.group-card')).toContainText('ОГЭ · вторник');
    await groupShot(t, 'saved');
    await button(t, 'Запланировать занятие для группы ОГЭ · вторник').click();
    await expect(dialog(t).getByLabel('Состав группы')).toContainText('ОГЭ · вторник');
    await audit(t, 'Выбор сохранённой группы');
    await plan(t, '2034-05-09', 'Решение уравнений');
    await expect(t.locator('.agenda')).toContainText('ОГЭ · вторник');
    await t.locator('.agenda .lesson-open').first().click();
    await expect(dialog(t)).toContainText(names[2]);
    await groupShot(t, 'detail');
    const ws = await (await t.request.get('/api/workspace')).json();
    const id = ws.lessons[0].id;
    await t.goto('/students');
    await button(t, 'Изменить группу ОГЭ · вторник').click();
    await dialog(t).getByLabel(names[2]).uncheck();
    await dialog(t).getByLabel(names[3]).check();
    await button(t, 'Сохранить группу').click();
    await expect(dialog(t)).toHaveCount(0);
    await pupils[2].goto('/schedule/' + id);
    await expect(dialog(pupils[2])).toContainText(names[2]);
    await expect(dialog(pupils[2])).not.toContainText(names[3]);
    expect((await pupils[3].request.get('/api/rooms/' + id)).status()).toBe(404);
    await button(t, 'Изменить группу ОГЭ · вторник').click();
    await button(t, 'Удалить группу').click();
    await button(t, 'Подтвердить удаление').click();
    await expect(t.locator('.group-card')).toHaveCount(0);
    const completed = await t.request.patch('/api/lessons/' + id, {
      headers: { Origin: baseURL! },
      data: { action: 'finish' },
    });
    expect(completed.ok()).toBeTruthy();
    await t.goto('/homework/new/' + id);
    await expect(dialog(t).getByRole('combobox').first()).toHaveValue('class');
    await dialog(t).getByLabel('Название').fill('Проверочная');
    await dialog(t).locator('textarea').fill('Решить пример');
    await dialog(t).getByRole('button', { name: 'Назначить задание' }).click();
    await expect(dialog(t)).toHaveCount(0);
    await expect
      .poll(async () => (await (await t.request.get('/api/workspace')).json()).tasks.length)
      .toBe(3);
    for (const [i, p] of pupils.entries()) {
      const w = await (await p.request.get('/api/workspace')).json();
      expect(w.tasks).toHaveLength(i < 3 ? 1 : 0);
    }
  } finally {
    await closePages(...pages);
  }
});
test('Разовое занятие на телефоне · от двух до четырёх учеников, индивидуально по умолчанию', async ({
  browser,
  baseURL,
}) => {
  const { t, pages, names } = await classPages(browser, baseURL!, 5);
  try {
    await t.setViewportSize({ width: 390, height: 844 });
    await t.goto('/schedule');
    await t.locator('.primary-new').click();
    await expect(button(t, 'Индивидуально')).toHaveAttribute('aria-pressed', 'true');
    await button(t, 'Группа').click();
    await expect(button(t, 'Создать занятие')).toBeDisabled();
    for (const name of names.slice(0, 4)) await dialog(t).getByLabel(name, { exact: true }).check();
    await expect(dialog(t).getByLabel(names[4], { exact: true })).toBeDisabled();
    await expect
      .poll(() => dialog(t).evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await groupShot(t, 'one-off');
    await plan(t, '2034-05-11', 'Алгебра');
    await t.goto('/students');
    await expect(t.locator('.group-card')).toHaveCount(0);
    await expect(t.locator('.student-table-row').filter({ hasText: 'Алгебра' })).toHaveCount(4);
    const ws = await (await t.request.get('/api/workspace')).json();
    expect(ws.groups.length).toBe(0);
    expect(ws.lessons).toHaveLength(1);
    expect(ws.lessons[0].students).toHaveLength(4);
    await t.goto('/schedule');
    await t.locator('.primary-new').click();
    await expect(button(t, 'Индивидуально')).toHaveAttribute('aria-pressed', 'true');
    await dialog(t).locator('select[name="pairId"]').selectOption(ws.pairs[0].id);
    await plan(t, '2034-05-13', 'Геометрия');
    const lessons = (await (await t.request.get('/api/workspace')).json()).lessons;
    expect(lessons).toHaveLength(2);
    expect(lessons[1].students).toBeUndefined();
  } finally {
    await closePages(...pages);
  }
});
