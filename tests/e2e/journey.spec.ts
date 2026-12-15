import { test, expect, type Page } from '@playwright/test';
import { DateTime } from 'luxon';
import { randomBytes } from 'node:crypto';
const teacherCode = process.env.E2E_URL && process.env.E2E_TEACHER_CODE;
import { checkMedia, closePages, draw, independent, user } from './helpers';

const file = (name: string, text: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(text),
});
const dialog = (p: Page) => p.getByRole('dialog');
async function signup(p: Page, u: ReturnType<typeof user>, invite?: string) {
  await p.goto(invite || '/');
  if (!invite) {
    await p.getByRole('button', { name: 'Зарегистрироваться' }).click();
    if (teacherCode) await p.getByLabel('Код преподавателя').fill(teacherCode);
    else
      await p
        .getByRole('group', { name: 'Роль' })
        .getByRole('button', { name: u.role === 'TEACHER' ? 'Преподаватель' : 'Ученик' })
        .click();
  }
  await p.getByLabel('Имя и фамилия').fill(u.name);
  await p.getByLabel('Электронная почта').fill(u.email);
  await p
    .getByLabel('Пароль', { exact: true })
    .fill(teacherCode ? randomBytes(32).toString('base64url') : u.password);
  await p
    .getByRole('button', { name: invite ? 'Принять приглашение' : 'Зарегистрироваться', exact: true })
    .click();
  await expect(p.getByRole('heading', { level: 1 })).toContainText('Сегодня,');
  await expect(p.getByRole('button', { name: /Мой профиль/ })).toHaveAccessibleName(new RegExp(u.name));
}
const menu = (p: Page, title: string) =>
  p
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(title) })
    .click();

test('Полный путь нового преподавателя и ученика от приглашения до результата', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(150000);
  const t = await independent(browser, baseURL!),
    s = await independent(browser, baseURL!),
    third = await independent(browser, baseURL!);
  const teacher = user('TEACHER'),
    student = user('STUDENT');
  const title = 'Уравнения и корни',
    hw = 'Практикум по уравнениям',
    comment = 'Корни и проверка верны. Отличная работа!';
  try {
    await test.step('Регистрация и персональная ссылка', async () => {
      await signup(t, teacher);
      await t.getByRole('button', { name: 'Создать ссылку', exact: true }).click();
      await dialog(t)
        .getByLabel(/Почта ученика/)
        .fill(student.email);
      await dialog(t).getByRole('button', { name: 'Создать ссылку' }).click();
      const url = await t.getByLabel('Персональная ссылка').inputValue();
      expect(url).toContain(baseURL + '/invite/');
      await dialog(t).getByRole('button', { name: 'Готово' }).click();
      await signup(s, student, url);
      await expect(t.locator('.primary-new')).toHaveAccessibleName('Новое занятие');
      await expect(s.locator('.next-card')).toContainText('Здесь появится урок');
      await signup(third, user(teacherCode ? 'TEACHER' : 'STUDENT'));
      await third.goto(url);
      await expect(third.getByText('Ссылка недоступна')).toBeVisible();
    });
    await test.step('Создание занятия и материалы', async () => {
      await menu(t, 'Ученики');
      await t.getByRole('button', { name: /Илья Громов/ }).click();
      await t.getByLabel('Личные заметки').fill('Личное наблюдение преподавателя');
      await menu(t, 'Главная');
      await menu(t, 'Ученики');
      await t.getByRole('button', { name: /Илья Громов/ }).click();
      await expect(t.getByLabel('Личные заметки')).toHaveValue('Личное наблюдение преподавателя');
      await t.getByRole('button', { name: 'Сохранить заметки' }).click();
      await expect(t.getByText('Заметки сохранены')).toBeVisible();
      const ws = await (await s.request.get('/api/workspace')).text();
      expect(ws).not.toContain('Личное наблюдение');
      await menu(t, 'Материалы');
      await t.locator('.primary-new').click();
      await t.getByLabel('Название', { exact: true }).fill('Памятка по решению');
      await t.getByLabel('Кому доступен').selectOption({ label: student.name });
      await t.getByLabel('Выбрать файл').setInputFiles(file('памятка.txt', 'Дискриминант'));
      await dialog(t).getByRole('button', { name: 'Добавить', exact: true }).click();
      await expect(t.getByRole('link', { name: /Памятка по решению/ })).toBeVisible();
      await menu(s, 'Материалы');
      const href = await s.getByRole('link', { name: /Памятка по решению/ }).getAttribute('href');
      expect(await (await s.request.get(href!)).text()).toBe('Дискриминант');
      expect((await third.request.get(href!)).status()).toBe(404);
      await menu(t, 'Главная');
      await t.locator('.primary-new').click();
      await dialog(t).getByLabel('Тема занятия').fill(title);
      await dialog(t)
        .getByLabel('Дата', { exact: true })
        .fill(DateTime.now().setZone('Europe/Moscow').plus({ days: 1 }).toISODate()!);
      await dialog(t).getByLabel('Время', { exact: true }).fill('17:00');
      await dialog(t).getByRole('button', { name: 'Создать занятие' }).click();
      await expect(t.locator('.agenda')).toContainText(title);
      await menu(s, 'Главная');
      await menu(t, 'Главная');
      await expect(s.locator('.next-card')).toContainText(title);
      await expect(t.locator('.next-card')).toContainText(title);
    });
    await test.step('Два входа, звук, видео, доска, перезагрузка, отказ третьему', async () => {
      await Promise.all(
        [t, s].map((p) => p.getByRole('button', { name: 'Звонок и доска', exact: true }).click()),
      );
      await Promise.all([checkMedia(t), checkMedia(s)]);
      expect(s.url()).toEqual(t.url());
      const roomId = new URL(s.url()).pathname.split('/').at(-1);
      expect((await third.request.get('/api/rooms/' + roomId)).status()).toBe(404);
      await third.goto(s.url());
      await expect(third.getByText('Занятие недоступно')).toBeVisible();
      await Promise.all([draw(t, 230, 200, 'Эллипс'), draw(s, 500, 310, 'Линия')]);
      for (const p of [t, s]) await expect(p.locator('[data-shape-id]')).toHaveCount(2);
      await t.reload();
      await Promise.all([checkMedia(t), checkMedia(s)]);
      await expect(t.locator('[data-shape-id]')).toHaveCount(2);
    });
    await test.step('Завершение и работа с файлом', async () => {
      await t.getByRole('button', { name: 'Выйти', exact: true }).click();
      await dialog(t).getByRole('button', { name: 'Завершить урок' }).click();
      await dialog(t).getByRole('button', { name: 'Задать работу' }).click();
      const selected = (name: string) =>
        dialog(t)
          .getByRole('combobox', { name, exact: true })
          .evaluate((el: HTMLSelectElement) => el.selectedOptions.item(0)?.textContent);
      expect(await selected('Ученик')).toBe(student.name);
      expect(await selected('Занятие')).toContain(title);
      await dialog(t).getByLabel('Название', { exact: true }).fill(hw);
      await dialog(t).getByLabel('Описание').fill('Вычислите корни квадратного уравнения.');
      await dialog(t)
        .getByLabel('Прикрепить файлы')
        .setInputFiles(file('условие.txt', 'x² − 5x + 6 = 0'));
      await dialog(t).getByRole('button', { name: 'Назначить задание' }).click();
      await expect(t.getByRole('heading', { name: hw })).toBeVisible();
      await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
      await s.getByRole('button', { name: 'Выйти', exact: true }).click();
      await expect(s.getByRole('heading', { name: /Сохранённые доски/ })).toBeVisible();
      await menu(s, 'Домашние задания');
      await s.getByRole('button', { name: new RegExp(hw) }).click();
      const taskFile = await s.getByRole('link', { name: /условие.txt/ }).getAttribute('href');
      expect((await third.request.get(taskFile!)).status()).toBe(404);
    });
    await test.step('Отправка, проверка и комментарий в кабинете', async () => {
      await s.getByLabel('Ваше решение').fill('Два корня, 2 и 3. Проверка прилагается.');
      await s.getByLabel('Прикрепить файлы').setInputFiles(file('решение.txt', '(x − 2)(x − 3) = 0'));
      await s.getByRole('button', { name: 'Отправить решение' }).click();
      await expect(t.getByText(/Два корня/)).toBeVisible();
      const answer = await t.getByRole('link', { name: /решение.txt/ }).getAttribute('href');
      expect(await (await t.request.get(answer!)).text()).toContain('(x − 2)');
      expect((await third.request.get(answer!)).status()).toBe(404);
      await t.getByLabel('Комментарий').fill(comment);
      await t.getByRole('button', { name: 'Принять работу' }).click();
      await expect(s.locator('.result-card')).toContainText(comment);
      await menu(s, 'Главная');
      await expect(s.locator('.feedback')).toContainText(comment);
      await s.reload();
      await expect(s.locator('.feedback')).toContainText(comment);
      await menu(s, 'Мой прогресс');
      await expect(s.locator('.metrics')).toContainText('1 из 1');
    });
  } finally {
    await closePages(t, s, third);
  }
});
