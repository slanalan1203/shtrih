import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { audit } from './audit';
import { apiPair, closePages } from './helpers';
import { classPages } from './group-helpers';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const dialog = (p: Page) => p.getByRole('dialog');
const amount = (p: Page) => p.locator('.income-total');
const lesson = (p: Page, id: string) => p.locator('.income-row[data-lesson-id="' + id + '"]');
async function snapshot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.VISUAL_DIR) {
    await page.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
  }
}

test('Доход · настройка ученика и планирование, завершение с доски, исправление и конфиденциальность', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    const pair = (await (await t.request.get('/api/workspace')).json()).pairs[0];
    await t.goto('/students/' + pair.id);
    await t.locator('.tuition-settings').getByRole('button', { name: 'Настроить' }).click();
    await dialog(t).getByLabel('Ставка, ₽/ч').fill('1 500,50');
    await button(t, '1 ч 30 мин').click();
    await expect(t.locator('.rate-preview')).toContainText('2 250,75 ₽');
    await audit(t, 'Условия занятий');
    await snapshot(t, 'income-rate');
    await button(t, 'Сохранить').click();
    await expect(t.locator('.tuition-settings')).toContainText('1 500,50 ₽/ч');
    await button(t, 'Новое занятие').click();
    await expect(dialog(t).getByLabel('Продолжительность, мин')).toHaveValue('90');
    await t.keyboard.press('Escape');
    await t.goto('/room/' + id);
    await button(t, 'Выйти').click();
    await dialog(t).getByRole('button', { name: 'Завершить урок' }).click({ timeout: 12000 });
    await button(t, 'Проверить доход за урок').click();
    await expect(dialog(t).getByLabel('Время, мин')).toHaveValue('60');
    await expect(dialog(t).getByLabel('Ставка, ₽/ч')).toHaveValue('1500,50');
    await dialog(t).getByLabel('Время, мин').fill('90');
    await button(t, 'Сохранить').click();
    await expect(amount(t)).toHaveText('2 250,75 ₽');
    await t.reload();
    await expect(amount(t)).toHaveText('2 250,75 ₽');
    await lesson(t, id).click();
    await button(t, 'Пропуск').click();
    await button(t, 'Сохранить').click();
    await expect(amount(t)).toHaveText('0 ₽');
    await lesson(t, id).click();
    await button(t, 'Проведено').click();
    await button(t, 'Сохранить').click();
    await expect(amount(t)).toHaveText('2 250,75 ₽');
    await s.goto('/income/' + id);
    await expect(s.getByText('Раздел не найден')).toBeVisible();
    await expect(button(s, 'Доход')).toHaveCount(0);
    await expect(s.locator('body')).not.toContainText('1 500');
    expect((await s.request.get('/api/income')).status()).toBe(403);
  } finally {
    await closePages(t, s);
  }
});

test('Доход · группа, пропуск, цена для старого урока, период и фильтр ученика', async ({
  browser,
  baseURL,
}) => {
  const { t, names, ids, pages, post } = await classPages(browser, baseURL!, 3);
  try {
    const patch = async (path: string, data: object) => {
      const result = await t.request.patch('/api/' + path, { data, headers: { Origin: baseURL! } });
      expect(result.ok(), await result.text()).toBe(true);
    };
    for (const [index, minutes, hourlyKopecks] of [
      [0, 90, 120000],
      [1, 60, 150000],
    ]) {
      await patch('income/rates/' + ids[index], { minutes, hourlyKopecks, version: 0 });
    }
    const plan = async (
      day: number,
      title: string,
      duration: number,
      student: number | null,
      finish = true,
    ) => {
      const [row] = await post(t, 'lessons', {
        ...(student === null ? { pairIds: ids } : { pairId: ids[student] }),
        title,
        startsAt: '2024-12-' + day + 'T17:00',
        duration,
      });
      if (finish) await patch('lessons/' + row.id, { action: 'finish' });
      return row.id as string;
    };
    const group = await plan(18, 'Подготовка к экзамену', 90, null);
    await plan(17, 'Линейные уравнения', 60, 1);
    await plan(16, 'Свойства функций', 90, 0);
    const solo = await plan(15, 'Теорема Пифагора', 60, 2);
    const past = await plan(14, 'Площадь трапеции', 60, 0, false);
    await t.goto('/');
    await button(t, 'Доход').click();
    await button(t, 'Всё время').click();
    await expect(amount(t)).toHaveText('7 350 ₽');
    await expect(lesson(t, past)).toContainText('Отметить');
    await lesson(t, group).click();
    const attendee = (index: number) => dialog(t).locator('[data-pair-id="' + ids[index] + '"]');
    await attendee(1).getByRole('button', { name: 'Пропуск' }).click();
    await attendee(0).getByLabel('Время, мин').fill('75');
    await attendee(2).getByLabel('Ставка, ₽/ч').fill('1000');
    await audit(t, 'Участие в группе');
    await snapshot(t, 'income-attendance');
    await button(t, 'Сохранить').click();
    await expect(amount(t)).toHaveText('6 300 ₽');
    await button(t, 'Ставки учеников').click();
    await dialog(t)
      .getByRole('button', { name: new RegExp(names[2]) })
      .click();
    await dialog(t).getByLabel('Ставка, ₽/ч').fill('1700');
    const apply = dialog(t).getByRole('checkbox');
    await expect(apply).not.toBeChecked();
    await apply.check();
    await button(t, 'Сохранить').click();
    await expect(dialog(t)).toContainText('Ставки учеников');
    await t.keyboard.press('Escape');
    await expect(amount(t)).toHaveText('8 000 ₽');
    await expect(lesson(t, solo)).toContainText('1 700 ₽');
    await expect(lesson(t, group)).toContainText('3 000 ₽');
    await audit(t, 'Доход за всё время');
    await expect(t.locator('.toast')).toHaveCount(0);
    await t.mouse.move(8, 8);
    await snapshot(t, 'income-overview');
    await t.getByLabel('Ученик', { exact: true }).selectOption(ids[2]);
    await expect(amount(t)).toHaveText('3 200 ₽');
    await expect(t.locator('.income-row')).toHaveCount(2);
    await t.getByLabel('Ученик', { exact: true }).selectOption({ index: 0 });
    await button(t, 'Включить тёмную тему').click();
    await audit(t, 'Доход в тёмной теме');
    for (const width of [1211, 1061, 1024, 969, 834, 390, 320]) {
      await t.setViewportSize({ width, height: 844 });
      await snapshot(t, 'income-' + width);
      const overflow = await t.evaluate(() =>
        Array.from(document.querySelectorAll('.top-inner, .income-row, .main-nav')).some(
          (el) => el.scrollWidth > el.clientWidth + 1,
        ),
      );
      expect(overflow, 'Ширина ' + width).toBe(false);
    }
    await lesson(t, past).click();
    await button(t, 'Проведено').click();
    await button(t, 'Сохранить').click();
    await expect(amount(t)).toHaveText('9 200 ₽');
  } finally {
    await closePages(...pages);
  }
});
