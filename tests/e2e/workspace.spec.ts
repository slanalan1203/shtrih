import { test, expect } from '@playwright/test';
import { apiPair, closePages, independent, user } from './helpers';

test('Профиль, пояс, повторение, перенос, уведомления и отмена', async ({ browser, baseURL }) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t.goto('/schedule/' + id), s.goto('/')]);
    const dialog = t.getByRole('dialog');
    await s.getByRole('button', { name: /Мой профиль/ }).click();
    await s.getByRole('button', { name: 'Чёлка' }).click();
    await s.getByRole('button', { name: 'Круглые очки' }).click();
    await s.getByRole('combobox', { name: /Часовой пояс/ }).selectOption('Asia/Yekaterinburg');
    await s.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(s.locator('.next-time')).toContainText('21:00');
    await expect(s.locator('.account-link [data-portrait="2"]')).toBeVisible();
    await expect(dialog.locator('[data-portrait="2"]')).toBeVisible();
    await s.reload();
    await expect(s.locator('.account-link [data-portrait="2"]')).toBeVisible();
    await dialog.getByRole('button', { name: 'Перенести' }).click();
    await dialog.getByLabel('Дата', { exact: true }).fill('2030-01-05');
    await dialog.getByLabel('Время', { exact: true }).fill('18:15');
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(t).toHaveURL(/\/schedule\/2030-01-05$/);
    await expect(t.locator('.agenda')).toContainText('18:15');
    await expect(s.locator('.next-time')).toContainText('20:15');
    await s.getByLabel('Уведомления').click();
    await expect(s.getByRole('dialog')).toContainText('Изменено занятие');
    await s.getByRole('button', { name: 'Прочитать все' }).click();
    await expect(s.locator('.notice-list button.unread')).toHaveCount(0);
    await s.getByLabel('Закрыть', { exact: true }).click();
    await t.getByRole('button', { name: 'Новое занятие', exact: true }).click();
    await dialog.getByLabel('Тема занятия').fill('Серия по геометрии');
    await dialog.getByLabel('Дата', { exact: true }).fill('2030-01-08');
    await dialog.getByLabel('Время', { exact: true }).fill('11:00');
    await dialog.getByLabel('Повторять каждую неделю').check();
    await dialog.getByLabel(/Всего занятий/).fill('3');
    await dialog.getByRole('button', { name: 'Создать серию' }).click();
    await expect(t.locator('.agenda')).toContainText('Серия по геометрии');
    await expect(t.locator('.calendar-grid .cell-event').filter({ hasText: '11:00' })).toHaveCount(3);
    await t.getByRole('button', { name: 'Неделя', exact: true }).click();
    await expect(t.locator('.calendar-cell')).toHaveCount(7);
    await t.locator('.lesson-open').first().click();
    await dialog.getByRole('button', { name: 'Отменить занятие' }).click();
    await dialog.getByRole('button', { name: 'Подтвердить отмену' }).click();
    await expect(t.locator('.agenda')).toContainText('Отменено');
    await s.getByLabel('Уведомления').click();
    await s.getByRole('button', { name: /Отменено занятие/ }).click();
    await expect(s).toHaveURL(/\/schedule\/[a-f0-9-]{36}$/);
    await expect(s.getByRole('dialog', { name: 'Занятие', exact: true })).toContainText('Отменено');
    await expect(
      s.getByRole('dialog').getByRole('button', { name: /Звонок и доска|Только доска|Только звонок/ }),
    ).toHaveCount(0);
    await s.reload();
    await expect(s.getByRole('dialog')).toContainText('Asia/Yekaterinburg');
  } finally {
    await closePages(t, s);
  }
});

test('Возврат и повторная сдача, фильтр, поиск и сохранение истории', async ({ browser, baseURL }) => {
  const { t, s } = await apiPair(browser, baseURL!);
  try {
    await Promise.all([t.goto('/homework'), s.goto('/homework')]);
    await t.getByRole('button', { name: 'Задать работу', exact: true }).click();
    await t.getByLabel('Название', { exact: true }).fill('Два уравнения');
    await t.getByLabel('Описание').fill('Покажите ход решения');
    await t.getByRole('button', { name: 'Назначить задание' }).click();
    await s.getByRole('button', { name: /Два уравнения/ }).click();
    await s.getByLabel('Ваше решение').fill('Первая попытка');
    await s.getByRole('button', { name: 'Отправить решение' }).click();
    await t.getByRole('button', { name: 'На доработку', exact: true }).click();
    await expect(t.getByRole('main').getByRole('alert')).toContainText('что нужно доработать');
    await t.getByLabel('Комментарий').fill('Добавьте второй корень');
    await t.getByRole('button', { name: 'На доработку', exact: true }).click();
    await expect(s.locator('.task-log')).toContainText('Добавьте второй корень');
    await s.getByLabel('Ваше решение').fill('Теперь оба корня');
    await s.getByRole('button', { name: 'Отправить решение' }).click();
    await expect(t.locator('.task-log')).toContainText('Теперь оба корня');
    await t.getByLabel('Комментарий').fill('Зачтено после исправления');
    await t.getByRole('button', { name: 'Принять работу' }).click();
    await expect(s.locator('.result-card')).toContainText('Зачтено после исправления');
    await s.getByRole('button', { name: 'К заданиям' }).click();
    await s
      .locator('.tabs')
      .getByRole('button', { name: /Принято/ })
      .click();
    await expect(s.locator('.task-row')).toHaveCount(1);
    await s.getByLabel('Поиск', { exact: true }).click();
    await s.getByLabel('Что найти').fill('два уравнения');
    await s
      .getByRole('dialog')
      .getByRole('button', { name: /Два уравнения/ })
      .click();
    await s.reload();
    await expect(s.locator('.log-item')).toHaveCount(5);
    await expect(s.locator('.task-log')).toContainText('Первая попытка');
  } finally {
    await closePages(t, s);
  }
});
test('Вход по приглашению для уже зарегистрированного ученика', async ({ browser, baseURL }) => {
  const t = await independent(browser, baseURL!),
    s = await independent(browser, baseURL!);
  try {
    const headers = { Origin: baseURL! };
    const student = user('STUDENT');
    await expect(await t.request.post('/api/register', { data: user('TEACHER'), headers })).toBeOK();
    await expect(await s.request.post('/api/register', { data: student, headers })).toBeOK();
    const invite = await (
      await t.request.post('/api/invites', { headers, data: { email: student.email } })
    ).json();
    await s.goto('/invite/' + invite.token);
    await s.getByRole('button', { name: 'Принять приглашение' }).click();
    await expect(s.locator('.next-card')).toContainText('Здесь появится урок');
    await s.getByRole('button', { name: /Мой профиль/ }).click();
    await s.getByRole('button', { name: 'Выйти', exact: true }).click();
    await s.getByLabel('Электронная почта').fill(student.email);
    await s.getByLabel('Пароль', { exact: true }).fill(student.password);
    await s.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(s.getByRole('button', { name: /Мой профиль, Илья Громов/ })).toBeVisible();
    await t.goto('/students');
    await expect(t.locator('.student-table-row')).toHaveCount(1);
  } finally {
    await closePages(t, s);
  }
});
