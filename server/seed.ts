import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { nowIn } from '../lib/time';
import { demo, type TaskStatus } from '../lib/types';
import type { Shape, BoardRecord } from '../lib/board';
import { db, demoEnabled } from './database';
import { makePassword, token } from './security';
import { persist } from './files';

const seedKey = 'demo-v1';
const zone = 'Europe/Moscow';
const sampleLessons = [
  [0, 'График квадратичной функции', 'parabola', 2],
  [1, 'Линейная функция и её график', 'line', 1],
  [2, 'Площадь прямоугольного треугольника', 'triangle', 1],
  [0, 'Разность квадратов', 'parabola', 3],
  [4, 'Угловой коэффициент прямой', 'line', 2],
  [0, 'Теорема Пифагора', 'triangle', 2],
  [3, 'Площадь треугольника', 'triangle', 3],
  [2, 'Нули функции', 'parabola', 1],
  [1, 'Корни квадратного уравнения', 'parabola', 4],
  [0, 'Линейные уравнения', 'line', 3],
] as const;
function savedBoard([, title, kind, k]: (typeof sampleLessons)[number]) {
  const doc = new Y.Doc();
  const map = doc.getMap<BoardRecord>('shapes');
  const ink = { color: '#212943' as const, width: 3 };
  const blue = { color: '#4659ed' as const, width: 4 };
  function add(value: Shape) {
    map.set(randomUUID(), { v: randomUUID(), order: map.size, value });
  }
  const label = (x: number, y: number, text: string, size = 20) =>
    add({ ...ink, x, y, type: 'text', size, text });
  const dot = (x: number, y: number) =>
    add({ ...ink, color: '#f06b39', x, y, type: 'pen', points: [[0, 0]], width: 11 });
  let question, answer, check;
  label(140, 72, title, 30);
  add({ ...blue, x: 142, y: 127, type: 'line', w: 305, h: 0 });
  if (kind === 'triangle') {
    const a = 4 * k,
      b = 3 * k,
      c = 5 * k;
    label(142, 188, 'a = ' + a + ' см,  b = ' + b + ' см\n\nc² = a² + b²\nc = ' + c + ' см', 23);
    add({
      ...blue,
      x: 525,
      y: 410,
      type: 'pen',
      points: [
        [0, 0],
        [0, -195],
        [260, 0],
        [0, 0],
      ],
    });
    add({ ...ink, x: 525, y: 390, type: 'rect', w: 20, h: 20 });
    label(635, 419, a + ' см');
    label(462, 300, b + ' см');
    label(672, 263, c + ' см');
    check = 'S = a · b / 2 = ' + (a * b) / 2 + ' см²';
    question = 'Какие стороны можно взять за основание и высоту?';
    answer = 'Катеты перпендикулярны. Беру ' + a + ' см и ' + b + ' см.';
  } else {
    add({ ...ink, x: 422, y: 302, type: 'arrow', w: 394, h: 0 });
    add({ ...ink, x: 610, y: 444, type: 'arrow', w: 0, h: -285 });
    label(815, 310, 'x');
    label(625, 151, 'y');
    if (kind === 'parabola') {
      label(142, 188, 'y = x² − ' + k * k + '\n\nx² = ' + k * k + '\nx₁ = −' + k + ',   x₂ = ' + k, 23);
      add({
        ...blue,
        x: 610,
        y: 380,
        type: 'pen',
        points: Array.from({ length: 61 }, (_, i) => [
          (i - 30) * 5,
          Math.round(-78 * ((i - 30) / 19) ** 2),
        ]),
      });
      label(492, 316, '−' + k, 19);
      label(705, 316, String(k), 19);
      dot(515, 302);
      dot(705, 302);
      check = 'Проверка    ' + k + '² − ' + k * k + ' = 0    ✓';
      question = 'Где график пересекает ось x?';
      answer = 'В точках (−' + k + ', 0) и (' + k + ', 0). Оба корня подходят!';
    } else {
      const coeff = k === 1 ? '' : String(k);
      label(
        142,
        188,
        'y = ' + coeff + 'x + ' + 2 * k + '\n\n' + coeff + 'x = −' + 2 * k + '\nx = −2',
        23,
      );
      add({ ...blue, x: 440, y: 350, type: 'line', w: 308, h: -192 });
      label(479, 317, '−2', 19);
      label(579, 209, String(2 * k), 19);
      dot(517, 302);
      dot(610, 244);
      check = 'Подстановка    ' + k + ' · (−2) + ' + 2 * k + ' = 0    ✓';
      question = 'В какой точке прямая пересекает ось y?';
      answer = 'При x = 0 получаем y = ' + 2 * k + '.';
    }
  }
  add({ ...ink, color: '#009e86', x: 142, y: 489, type: 'text', size: 21, text: check });
  const state = new Uint8Array(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return { state, question, answer };
}

export async function seed() {
  if (!demoEnabled || (await db.seed.findUnique({ where: { key: seedKey } }))) return;
  const [password, unavailable] = await Promise.all([
    makePassword(demo.password),
    makePassword(token()),
  ]);
  const people = [
    ['Михаил Соколов', demo.student, 2, 'Готовлюсь к ОГЭ по математике'],
    ['Софья Миронова', 'sofia@shtrih.test', 3, 'Алгебра, 10 класс'],
    ['Артём Кузнецов', 'artem@shtrih.test', 4, 'Подготовка к ЕГЭ'],
    ['Вера Фомина', 'vera@shtrih.test', 1, 'Геометрия, 8 класс'],
    ['Никита Левин', 'nikita@shtrih.test', 5, 'Профильная математика'],
  ] as const;
  const origin = nowIn(zone);
  const next = origin.plus({ minutes: 30 - (origin.minute % 15) }).startOf('minute');
  const past = origin.minus({ days: 1 }).set({ hour: 15, minute: 0, second: 0, millisecond: 0 });
  await db.$transaction(
    async (tx) => {
      await tx.seed.create({ data: { key: seedKey } });
      const teacher = await tx.user.create({
        data: {
          name: 'Анна Орлова',
          email: demo.teacher,
          password,
          role: 'TEACHER',
          timezone: zone,
          color: 0,
          bio: 'Преподаватель математики и геометрии',
        },
      });
      const pairs = [];
      for (const [name, email, color, bio] of people) {
        const student = await tx.user.create({
          data: {
            name,
            email,
            color,
            bio,
            role: 'STUDENT',
            timezone: zone,
            password: email === demo.student ? password : unavailable,
          },
        });
        pairs.push(
          await tx.pair.create({
            data: {
              teacherId: teacher.id,
              studentId: student.id,
              notes:
                email === demo.student
                  ? 'Хорошо решает задачи по графикам. Повторить знаки при раскрытии скобок и разобрать формулу дискриминанта.'
                  : '',
            },
          }),
        );
      }
      const titles = [
        'Квадратные уравнения',
        'Производная функции',
        'Стереометрия',
        'Подобие треугольников',
        'Теория вероятностей',
      ];
      const firstSeries = randomUUID();
      for (let i = 0; i < 16; i++) {
        const n = i % 5;
        const start =
          i === 9 || i === 14
            ? next.plus({ weeks: i === 9 ? 1 : 2 })
            : i < 4
              ? next.plus({ minutes: [0, 90, 175, 270][i] })
              : next
                  .plus({ days: [1, 2, 3, 4, 5, 7, 8, 9, 10, 12, 14, 16][i - 4] })
                  .set({ hour: 15 + (i % 4), minute: 0 });
        const index = i === 9 || i === 14 ? 0 : i === 5 ? 4 : n;
        const row = await tx.lesson.create({
          data: {
            pairId: pairs[index].id,
            title: titles[index],
            startsAt: start.toJSDate(),
            duration: n === 1 ? 45 : 60,
            seriesId: [0, 9, 14].includes(i) ? firstSeries : null,
          },
        });
        if (i === 0)
          await tx.notice.create({
            data: {
              userId: pairs[0].studentId,
              text: 'Новое занятие «Квадратные уравнения»',
              target: '/schedule/' + row.id,
            },
          });
      }
      let saved = '';
      for (const [i, sample] of sampleLessons.entries()) {
        const [n, title] = sample;
        const { state, question, answer } = savedBoard(sample);
        const start = past.minus({ days: i * 2 });
        const row = await tx.lesson.create({
          data: {
            pairId: pairs[n].id,
            title,
            startsAt: start.toJSDate(),
            duration: 60,
            status: 'DONE',
            income: { create: { pairId: pairs[n].id, minutes: 60 } },
            finishedAt: start.plus({ hours: 1 }).toJSDate(),
            board: { create: { state } },
            messages: {
              create: [
                {
                  authorId: teacher.id,
                  text: question,
                  createdAt: start.plus({ minutes: 12 }).toJSDate(),
                },
                {
                  authorId: pairs[n].studentId,
                  text: answer,
                  createdAt: start.plus({ minutes: 18 }).toJSDate(),
                },
              ],
            },
          },
        });
        if (!i) saved = row.id;
      }
      const tasks: [number, string, string, TaskStatus, string][] = [
        [
          0,
          'Графики функций',
          'Найдите точки пересечения параболы y = x² − 4 с осями координат. Приложите график.',
          'ACCEPTED',
          'Миша, верно! Особенно хорошо, что ты проверил обе точки подстановкой.',
        ],
        [
          0,
          'Разложение на множители',
          'Разложите выражение x² − 7x + 12 на множители.',
          'REVISION',
          'Обрати внимание на знаки в скобках. Раскрой скобки и сверь коэффициент при x.',
        ],
        [
          0,
          'Теорема Виета',
          'Решите уравнения x² − 5x + 6 = 0 и x² + 2x − 8 = 0. Для каждого проверьте сумму корней.',
          'ASSIGNED',
          '',
        ],
        [
          1,
          'Правила дифференцирования',
          'Найдите производную функции y = 5x² − 4x.',
          'SUBMITTED',
          '10x − 4',
        ],
        [
          3,
          'Площадь треугольника',
          'Основание равно 8 см, высота равна 5 см. Найдите площадь.',
          'SUBMITTED',
          '8 × 5 ÷ 2 = 20 см²',
        ],
        [
          0,
          'Квадратные корни',
          'Вычислите √144 и √169.',
          'SUBMITTED',
          '√144 = 12, √169 = 13. Проверка 12² = 144, 13² = 169.',
        ],
      ];
      for (const [i, [n, title, text, status, reply]] of tasks.entries()) {
        const p = pairs[n],
          created = origin.minus({ days: 7 - i });
        const lessonId = i === 2 ? saved : null;
        const task = await tx.task.create({
          data: {
            pairId: p.id,
            title,
            lessonId,
            status,
            createdAt: created.toJSDate(),
            dueAt: origin
              .plus({ days: 1 + (i % 3) })
              .set({ hour: 19, minute: 0 })
              .toJSDate(),
            updatedAt: origin.minus({ minutes: (6 - i) * 31 }).toJSDate(),
          },
        });
        await tx.entry.create({
          data: {
            taskId: task.id,
            status: 'ASSIGNED',
            authorId: teacher.id,
            text,
            createdAt: created.toJSDate(),
          },
        });
        if (status !== 'ASSIGNED')
          await tx.entry.create({
            data: {
              taskId: task.id,
              status: 'SUBMITTED',
              authorId: p.studentId,
              text:
                status === 'SUBMITTED'
                  ? reply
                  : i === 1
                    ? '(x + 3)(x + 4)'
                    : 'Точки (−2, 0), (2, 0) и (0, −4).',
              createdAt: created.plus({ hours: 3 }).toJSDate(),
            },
          });
        if (status === 'REVISION' || status === 'ACCEPTED')
          await tx.entry.create({
            data: {
              taskId: task.id,
              status,
              authorId: teacher.id,
              text: reply,
              createdAt: created.plus({ hours: 6 }).toJSDate(),
            },
          });
        await tx.notice.create({
          data: {
            userId: status === 'SUBMITTED' ? teacher.id : p.studentId,
            text:
              (status === 'SUBMITTED'
                ? 'Новое решение · '
                : status === 'ASSIGNED'
                  ? 'Новое задание · '
                  : status === 'ACCEPTED'
                    ? 'Работа принята · '
                    : 'Нужна доработка · ') + title,
            target: '/homework/' + task.id,
            createdAt: origin.minus({ minutes: (6 - i) * 31 }).toJSDate(),
          },
        });
      }
      for (const [n, title, text] of [
        [
          0,
          'Формулы по алгебре',
          'Квадратное уравнение ax² + bx + c = 0\nD = b² − 4ac\nx₁,₂ = (−b ± √D) / (2a)\n\nТеорема Виета\nx₁ + x₂ = −b/a\nx₁ · x₂ = c/a',
        ],
        [
          3,
          'Памятка по геометрии',
          'Площадь треугольника S = a · h / 2\nПлощадь круга S = πr²\nСумма внутренних углов треугольника 180°',
        ],
        [
          -1,
          'План подготовки к ОГЭ',
          '1. Входное тестирование\n2. Арифметика и проценты\n3. Уравнения и функции\n4. Геометрия\n5. Пробный экзамен',
        ],
      ] as const) {
        const fileId = randomUUID(),
          bytes = Buffer.from(text),
          mime = 'text/plain';
        const backend = await persist(fileId, mime, bytes);
        await tx.asset.create({
          data: {
            id: fileId,
            ownerId: teacher.id,
            name: title + '.txt',
            size: bytes.length,
            mime,
            backend,
          },
        });
        await tx.material.create({
          data: { assetId: fileId, title, ownerId: teacher.id, pairId: pairs[n]?.id },
        });
      }
    },
    { timeout: 30000 },
  );
}
