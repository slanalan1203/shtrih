import { resolve } from 'node:path';
import { expect, test, type Page, type Locator } from '@playwright/test';
import sharp from 'sharp';
import type { Exercise } from '../../lib/types';
import { audit } from './audit';
import { apiPair, closePages } from './helpers';

const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog');
const cards = (page: Page) => page.locator('.exercise-card');
const objects = (page: Page) => page.locator('[data-drawings] [data-shape-id]');
const search = (page: Page) => page.getByLabel('Поиск по заданиям');
const topic = (page: Page) => page.getByLabel('Тема заданий');
const field = (page: Page, name: string) => dialog(page).getByLabel(name, { exact: true });

async function diagram(graph = false) {
  const shape = graph
    ? '<path stroke="#647568" stroke-width="3" d="M20 120H583l-12-7m12 7-12 7M300 226V12l-7 12m7-12 7 12"/><path d="M95 10Q300 384 505 10" stroke="#22694b" stroke-width="6"/><circle cx="300" cy="197" r="8" fill="#22694b"/>'
    : '<path d="M96 35V205H506ZM96 179H122V205" stroke="#234a3b" stroke-width="5"/><path d="M96 205L156 60" stroke="#3672b7" stroke-width="4" stroke-dasharray="9 6"/>';
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="240" fill="none"><defs><pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="white" stroke="#d7e5df"/></pattern></defs><rect width="600" height="240" fill="url(#grid)"/>' +
    shape +
    '</svg>';
  return {
    name: 'Рисунок.png',
    mimeType: 'image/png',
    buffer: await sharp(Buffer.from(svg)).png().toBuffer(),
  };
}

async function seed(
  page: Page,
  origin: string,
  title: string,
  topic: string,
  text: string,
  image?: Buffer,
): Promise<Exercise> {
  const headers = { Origin: origin };
  let assetId = null;
  if (image) {
    const file = await page.request.post('/api/files?name=figure.png', {
      headers: { ...headers, 'Content-Type': 'application/octet-stream' },
      data: image,
    });
    expect(file.ok(), await file.text()).toBe(true);
    assetId = (await file.json()).id;
  }
  const created = await page.request.post('/api/exercises', {
    headers,
    data: { title, topic, text, assetId },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return created.json();
}
async function preview(root: Page | Locator, count = 1) {
  const images = root.locator('.exercise-image img');
  await expect(images).toHaveCount(count);
  await expect
    .poll(() =>
      images.evaluateAll(
        (nodes, count) =>
          nodes.length === count &&
          nodes.every(
            (img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth === 600,
          ),
        count,
      ),
    )
    .toBe(true);
}

async function layout(page: Page, name?: string) {
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const elements = document.querySelectorAll(
          '.exercise-tools,.exercise-grid,.exercise-card,.modal',
        );
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(elements).every((el) => el.scrollWidth <= el.clientWidth + 1)
        );
      }),
    )
    .toBe(true);
  if (name && process.env.VISUAL_DIR) {
    await page.mouse.move(5, 5);
    await page.screenshot({
      path: resolve(process.env.VISUAL_DIR, name + '.png'),
      animations: 'disabled',
      scale: 'css',
    });
  }
}

async function create(page: Page, title: string, topic: string, text = '') {
  await button(page, 'Новое задание').click();
  await field(page, 'Название').fill(title);
  await field(page, 'Тема').fill(topic);
  if (text) await field(page, 'Условие').fill(text);
}

async function save(page: Page, title: string) {
  await button(dialog(page), 'Сохранить').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, 'Изменить ' + title)).toBeVisible();
}

async function remove(page: Page, title: string) {
  await button(page, 'Удалить ' + title).click();
  await button(page.getByRole('dialog', { name: 'Удалить задание?' }), 'Удалить').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, 'Изменить ' + title)).toHaveCount(0);
}

test('Библиотека · личные задания, файл и буфер, редактор, темы и поиск на телефоне', async ({
  browser,
  baseURL,
}) => {
  const { t, s } = await apiPair(browser, baseURL!);
  try {
    await t.emulateMedia({ colorScheme: 'light' });
    await t.goto('/');
    await t.getByRole('navigation').getByRole('button', { name: 'Библиотека' }).click();
    await expect(t).toHaveURL(baseURL + '/library');
    await expect(t.getByRole('heading', { name: 'Библиотека заданий' })).toBeVisible();
    await expect(t.getByText('Библиотека пока пуста')).toBeVisible();

    const formula = 'Решите уравнение.\nx² − 5x + 6 = 0\n\n  Проверьте оба корня.';
    await create(t, 'Уравнение', 'Алгебра');
    await button(dialog(t), 'Сохранить').click();
    await expect(dialog(t).getByRole('alert')).toContainText('Добавьте условие');
    await field(t, 'Условие').fill(formula);
    await save(t, 'Уравнение');
    await t.reload();
    await button(t, 'Изменить Уравнение').click();
    await expect(field(t, 'Условие')).toHaveValue(formula);
    await field(t, 'Название').fill('Квадратное уравнение');
    await save(t, 'Квадратное уравнение');

    await seed(
      t,
      baseURL!,
      'Система уравнений',
      'Алгебра',
      'Найдите пару чисел x и y.\n\n2x + y = 11\nx − y = 1',
    );
    await seed(
      t,
      baseURL!,
      'Расчёт площади',
      'Планиметрия',
      'Радиус круга равен 6 см. Найдите площадь сектора с углом 60°.',
    );
    await seed(
      t,
      baseURL!,
      'Бросок кубика',
      'Вероятность',
      'Кубик бросают два раза. Какова вероятность, что сумма выпавших чисел равна семи?',
    );
    await t.reload();
    await expect(cards(t)).toHaveCount(4);

    const graphTitle = 'Ось симметрии параболы';
    await create(
      t,
      graphTitle,
      'Функции',
      'Отметьте вершину параболы и проведите ось симметрии.\nГде функция возрастает?',
    );
    await field(t, 'Изображение или PDF').setInputFiles(await diagram(true));
    await preview(dialog(t));
    await audit(t, 'Редактор задания с картинкой');
    await layout(t, 'library-create');
    await save(t, graphTitle);

    const triangleTitle = 'Высота прямоугольного треугольника';
    await create(t, triangleTitle, 'Планиметрия');
    // Exercise the real paste handler without touching the host clipboard.
    const handled = await field(t, 'Условие').evaluate(
      (node, bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([Uint8Array.from(bytes)], 'drawing.png', { type: 'image/png' }));
        return !node.dispatchEvent(
          new ClipboardEvent('paste', { cancelable: true, bubbles: true, clipboardData: transfer }),
        );
      },
      [...(await diagram()).buffer],
    );
    expect(handled).toBe(true);
    await preview(dialog(t));
    await expect(field(t, 'Условие')).toHaveValue('');
    await save(t, triangleTitle);
    await t.reload();
    await expect(cards(t)).toHaveCount(6);
    await preview(t, 2);
    await audit(t, 'Библиотека заданий');
    await layout(t, 'library-overview');

    await s.goto('/library');
    await expect(s.getByText('Раздел не найден')).toBeVisible();
    await expect(s.getByRole('navigation').getByRole('button', { name: 'Библиотека' })).toHaveCount(0);
    await expect(s.locator('body')).not.toContainText(graphTitle);
    expect((await s.request.get('/api/exercises')).status()).toBe(403);
    const original = await cards(t)
      .filter({ has: button(t, 'Изменить ' + graphTitle) })
      .locator('img')
      .getAttribute('src');
    const library = await t.request.get('/api/exercises');
    expect(library.ok()).toBe(true);
    const { exercises }: { exercises: Exercise[] } = await library.json();
    const asset = exercises.find((item) => item.title === graphTitle)?.asset;
    expect(asset).toBeTruthy();
    const previewUrl = new URL(original ?? '', baseURL!);
    expect(previewUrl.origin).toBe(new URL(baseURL!).origin);
    expect(previewUrl.href).toBe(new URL('/api/files/' + asset!.id, baseURL!).href);
    expect((await s.request.get(previewUrl.href)).status()).toBe(404);

    await search(t).fill('РАСЧЕТ');
    await expect(cards(t)).toHaveCount(1);
    await expect(cards(t)).toContainText('Расчёт площади');
    await topic(t).selectOption('Алгебра');
    await expect(t.getByText('Заданий не найдено')).toBeVisible();
    await button(t, 'Сбросить фильтры').click();
    await expect(cards(t)).toHaveCount(6);
    await topic(t).selectOption('Алгебра');
    await expect(cards(t)).toHaveCount(2);
    await search(t).fill('оба корня');
    await expect(cards(t)).toHaveCount(1);
    await expect(cards(t)).toContainText('Квадратное уравнение');
    await search(t).clear();
    await topic(t).selectOption({ index: 0 });
    await button(t, 'Включить тёмную тему').click();
    await expect(t.locator('html')).toHaveAttribute('data-theme', 'dark');
    await t.setViewportSize({ width: 390, height: 844 });
    await audit(t, 'Библиотека с телефона в тёмной теме');
    await layout(t, 'library-mobile');
    await t.setViewportSize({ width: 320, height: 680 });
    await layout(t);
    await button(t, 'Изменить ' + triangleTitle).click();
    await preview(dialog(t));
    await layout(t);
    await button(dialog(t), 'Убрать изображение').click();
    await button(dialog(t), 'Сохранить').click();
    await expect(dialog(t).getByRole('alert')).toContainText('Добавьте условие');
    await field(t, 'Условие').fill('Проведите высоту к гипотенузе.');
    await save(t, triangleTitle);
    await expect(
      cards(t)
        .filter({ has: button(t, 'Изменить ' + triangleTitle) })
        .locator('img'),
    ).toHaveCount(0);
    await button(t, 'Удалить ' + triangleTitle).click();
    await button(dialog(t), 'Отмена').click();
    await expect(cards(t)).toHaveCount(6);
    await remove(t, triangleTitle);
    await t.reload();
    await expect(cards(t)).toHaveCount(5);
    await expect(t.locator('body')).not.toContainText(triangleTitle);
  } finally {
    await closePages(t, s);
  }
});

test('Библиотека · обновление с другого устройства оставляет черновик до явного выбора', async ({
  browser,
  baseURL,
}) => {
  const { t, s } = await apiPair(browser, baseURL!);
  try {
    const item = await seed(t, baseURL!, 'Степени', 'Алгебра', 'Вычислите 2³.');
    await t.goto('/library');
    await button(t, 'Изменить ' + item.title).click();
    const text = field(t, 'Условие');
    await text.fill('Мой черновик');
    const changed = await t.request.patch('/api/exercises/' + item.id, {
      headers: { Origin: baseURL! },
      data: {
        version: item.version,
        topic: item.topic,
        title: item.title,
        text: 'Вычислите 5³.',
        assetId: null,
      },
    });
    expect(changed.ok(), await changed.text()).toBe(true);
    await t.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(button(dialog(t), 'Загрузить изменения')).toBeVisible();
    await expect(text).toHaveValue('Мой черновик');
    await expect(button(dialog(t), 'Сохранить')).toBeDisabled();
    await button(dialog(t), 'Загрузить изменения').click();
    await expect(text).toHaveValue('Вычислите 5³.');
    await field(t, 'Тема').fill('Степени и корни');
    await save(t, item.title);
    await expect(cards(t)).toContainText('Степени и корни');
  } finally {
    await closePages(t, s);
  }
});

test('Библиотека · выбор на доске, общая отмена и независимая копия для ученика в истории', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    const plain = await seed(t, baseURL!, 'Линейное уравнение', 'Алгебра', 'Найдите x.\n2x + 5 = 11');
    const chart = await seed(
      t,
      baseURL!,
      'Свойства параболы',
      'Функции',
      '',
      (await diagram(true)).buffer,
    );
    const triangle = await diagram();
    const both = await seed(
      t,
      baseURL!,
      'Прямоугольный треугольник',
      'Планиметрия',
      'Найдите высоту.\nКатеты 6 и 8 см.',
      triangle.buffer,
    );
    const original = '/api/files/' + both.asset!.id;
    const pages = [t, s];
    await Promise.all(
      pages.map(async (page) => {
        await page.goto('/room/' + id + '/board');
        await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
      }),
    );
    expect((await s.request.get(original)).status()).toBe(404);

    const add = 'Добавить на доску';
    const catalog = 'Библиотека заданий';
    const open = async () => {
      await button(t, add).click();
      await dialog(t).getByRole('button', { name: catalog }).click();
      const picker = t.getByRole('dialog', { name: catalog });
      await expect(picker.locator('.exercise-choice')).toHaveCount(3);
      return picker;
    };
    const insert = async (item: Exercise) => {
      await button(dialog(t), 'Вставить ' + item.title).click();
      await expect(dialog(t)).toHaveCount(0);
      for (const page of pages) {
        const shapes = objects(page);
        await expect(shapes).toHaveCount(Number(!!item.asset) + Number(!!item.text));
        await expect(shapes.locator('text')).toHaveCount(item.text ? 1 : 0);
        await expect(shapes.locator('image')).toHaveCount(item.asset ? 1 : 0);
        if (item.text) await expect(shapes.locator('tspan')).toHaveText(item.text.split('\n'));
      }
      await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    };
    const undo = async () => {
      await button(t, 'Отменить действие').click();
      for (const page of pages) await expect(objects(page)).toHaveCount(0);
    };

    await button(s, add).click();
    await expect(dialog(s)).toBeVisible();
    await expect(dialog(s).getByRole('button', { name: catalog })).toHaveCount(0);
    await s.keyboard.press('Escape');
    await expect(dialog(s)).toHaveCount(0);

    const picker = await open();
    await preview(picker, 2);
    await audit(t, 'Быстрый выбор из библиотеки');
    await layout(t, 'library-picker');
    await search(t).fill('найдите x');
    await expect(picker.locator('.exercise-choice')).toHaveCount(1);
    await insert(plain);
    await undo();

    await open();
    await topic(t).selectOption(chart.topic);
    await expect(picker.locator('.exercise-choice')).toHaveCount(1);
    await insert(chart);
    await undo();

    await open();
    await insert(both);
    const picture = objects(s).locator('image');
    const copy = (await picture.getAttribute('href'))!;
    expect(copy).toMatch(/^\/api\/files\//);
    expect(copy).not.toBe(original);
    expect((await s.request.get(original)).status()).toBe(404);
    const labelBounds = await objects(s).locator('text').boundingBox();
    const imageBounds = await picture.boundingBox();
    expect(labelBounds!.y + labelBounds!.height).toBeLessThanOrEqual(imageBounds!.y);
    expect(await (await s.request.get(copy)).body()).toEqual(triangle.buffer);
    await undo();
    await button(t, 'Повторить действие').click();
    await expect(objects(s)).toHaveCount(2);
    await expect(picture).toHaveAttribute('href', copy);
    await expect(t.locator('.classroom')).toHaveAttribute('data-sync', 'saved');

    // The board companion has no Finish button. Close the same lesson as its teacher.
    const finished = await t.request.patch('/api/lessons/' + id, {
      headers: { Origin: baseURL! },
      data: { action: 'finish' },
    });
    expect(finished.ok(), await finished.text()).toBe(true);
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await t.goto('/library');
    await remove(t, both.title);
    await expect(cards(t)).toHaveCount(2);

    await s.goto('/history');
    await button(s, 'Доска').click();
    await expect(s.locator('.classroom')).toHaveAttribute('data-mode', 'saved');
    await expect(button(s, add)).toHaveCount(0);
    await expect(objects(s)).toHaveCount(2);
    await expect(objects(s).locator('tspan')).toHaveText(both.text.split('\n'));
    await expect(picture).toHaveAttribute('href', copy);
    expect(await (await s.request.get(copy)).body()).toEqual(triangle.buffer);
    expect((await s.request.get(original)).status()).toBe(404);
  } finally {
    await closePages(t, s);
  }
});

test('Меню преподавателя · библиотека и счётчик заданий помещаются рядом с профилем', async ({
  page,
}) => {
  await page.goto('/');
  await button(page, 'Преподаватель').click();
  const navigation = page.getByRole('navigation');
  await navigation.getByRole('button', { name: 'Библиотека' }).click();
  await expect(page.getByRole('heading', { name: 'Библиотека заданий' })).toBeVisible();
  await expect(navigation.getByRole('button', { name: /Домашние задания/ }).locator('b')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1321, 1291, 1211, 1081, 1061, 1024, 969]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(button(navigation, 'Библиотека')).toHaveAttribute('aria-current', 'page');
    await expect
      .poll(() => page.locator('.top-inner').evaluate((bar) => bar.scrollWidth - bar.clientWidth), {
        message: 'Ширина меню при ' + width + ' px',
      })
      .toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 968, height: 450 });
  await button(page, 'Меню').click();
  await expect(button(navigation, 'Библиотека')).toHaveAttribute('aria-current', 'page');
  await button(navigation, 'Доход').click();
  await expect(page.getByRole('heading', { name: 'Доход', level: 1 })).toBeVisible();
  await expect(navigation).toBeHidden();
});
