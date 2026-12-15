import { test, expect, type Page } from '@playwright/test';
import { setupPair } from '../e2e/helpers';

const shapes = '[data-drawings] [data-shape-id]';
const tracks = shapes + ' path[stroke="transparent"]';
type Sample = [string, number, number, number?, number?];

// In iPad Safari the two event families refer to the same contact. Touch
// identifiers are deliberately unrelated to pointer IDs. The WebKit desktop
// test runner lacks a hardware stylus, so supply just the browser inputs.
async function write(page: Page, samples: Sample[]) {
  return page.getByTestId('canvas').evaluate((svg, samples) => {
    const cancelled: string[] = [];
    const live: string[] = [];
    const target = svg.querySelector(':scope > rect')!;
    for (const [name, x, y, id = 5, pressure = 0.6] of samples) {
      const [source, phase] = name.split(':');
      const release = phase === 'up' || phase === 'cancel';
      if (source === 'unspecified' || source === 't' || source === 'finger' || source === 'ui') {
        const owner = source === 'ui' ? document.querySelector('.board-tools button')! : target;
        const touch = {
          identifier: id + 200,
          clientX: x,
          clientY: y,
          force: release ? 0 : pressure,
          altitudeAngle: Math.PI / 2,
          azimuthAngle: 0,
          touchType: source === 'unspecified' ? undefined : source === 'finger' ? 'direct' : 'stylus',
          target: owner,
        };
        const type = phase === 'down' ? 'touchstart' : phase === 'up' ? 'touchend' : 'touch' + phase;
        const event = new Event(type, { bubbles: true, cancelable: phase !== 'cancel' });
        Object.defineProperties(event, {
          changedTouches: { value: [touch] },
          touches: { value: release ? [] : [touch] },
          targetTouches: { value: release ? [] : [touch] },
        });
        if (!owner.dispatchEvent(event)) cancelled.push(name);
      } else {
        const owner = source === 'outside' ? document.querySelector('.board-tools button')! : target;
        const event = new PointerEvent('pointer' + phase, {
          bubbles: true,
          cancelable: true,
          isPrimary: true,
          pointerId: id,
          pointerType: 'pen',
          button: phase === 'move' ? -1 : 0,
          buttons: release || source === 'hover' ? 0 : 1,
          pressure: release || source === 'hover' ? 0 : pressure,
          clientX: x,
          clientY: y,
        });
        if (source === 'broken') {
          const unsupported = () => {
            throw new DOMException('Unavailable', 'NotSupportedError');
          };
          Object.defineProperties(event, {
            getPredictedEvents: { value: unsupported },
            getCoalescedEvents: { value: unsupported },
          });
        }
        if (source === 'packed') {
          const batch = [x - 20, x - 10, x].map(
            (clientX) =>
              new PointerEvent('pointermove', {
                pointerId: id,
                pointerType: 'pen',
                clientX,
                clientY: y,
                buttons: 1,
                pressure: 0.53,
              }),
          );
          Object.defineProperty(event, 'getCoalescedEvents', { value: () => batch });
        }
        owner.dispatchEvent(event);
      }
      if (svg.querySelector('[data-live-ink][d]')) live.push(name);
    }
    return { cancelled, live };
  }, samples);
}
async function pair(page: Page, peer: Page, baseURL: string) {
  const errors: string[] = [];
  for (const p of [page, peer]) p.on('pageerror', (err) => errors.push(err.message));
  const { id } = await setupPair(page, peer, baseURL);
  await Promise.all([page, peer].map((p) => p.goto('/room/' + id + '/board')));
  for (const p of [page, peer])
    await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
  return errors;
}
async function lines(page: Page) {
  return page.locator(tracks).evaluateAll((els) => els.map((el) => el.getAttribute('d')));
}

test('Safari · системные жесты отключаются для пера на холсте, кнопки остаются рабочими', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    const { cancelled } = await write(page, [
      ['ui:down', 10, 10],
      ['ui:up', 10, 10],
      ['p:down', 250, 270],
      ['t:down', 250, 270],
      ['p:move', 258, 278],
      ['t:move', 258, 278],
      ['p:up', 266, 286],
      ['t:up', 266, 286],
    ]);
    expect(cancelled).toEqual(['t:down', 't:move', 't:up']);
    await expect(peer.locator(shapes)).toHaveCount(1);
    await page.getByLabel('Ластик', { exact: true }).tap();
    const down = await write(page, [['t:down', 250, 265]]);
    expect(down.cancelled).toEqual(['t:down']);
    await expect(page.locator('.quick-palette')).toBeVisible({ timeout: 2400 });
    await write(page, [['t:up', 250, 265]]);
    await page.getByLabel('Быстро выбрать · Карандаш').tap();
    await expect(peer.locator(shapes)).toHaveCount(1);
    await page.getByLabel('Настройки Apple Pencil').tap();
    await expect(page.getByRole('switch', { name: 'Рисовать только стилусом' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · диагональ и точка только из TouchEvent видны на обоих устройствах', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    const input = await write(page, [
      ['p:down', 210, 284],
      ['t:down', 210, 284],
      ['p:up', 234, 312],
      ['t:up', 234, 312],
      ['t:down', 234, 284],
      ['finger:down', 344, 400, 12],
      ['t:up', 210, 312],
      ['finger:up', 344, 400, 12],
      ['t:down', 242, 284],
      ['t:up', 242, 284],
    ]);
    expect(input.live).toEqual(['p:down', 't:down', 't:down', 'finger:down', 't:down']);
    for (const p of [page, peer]) {
      await expect(p.locator(shapes)).toHaveCount(3, { timeout: 3000 });
      expect(await lines(p)).toEqual(['M0 0 L24 28', 'M0 0 L-24 28']);
      await expect(p.locator(shapes + ' circle')).toHaveCount(1);
    }
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.reload();
    await expect(page.locator(shapes)).toHaveCount(3);
    expect(await lines(page)).toEqual(['M0 0 L24 28', 'M0 0 L-24 28']);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · при пропуске pointerdown линия начинается с первого измеренного контакта, наведение и выход из меню не рисуют', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['hover:move', 150, 260],
      ['hover:move', 160, 270],
      ['outside:down', 50, 50, 12],
      ['p:move', 270, 360, 12],
      ['p:up', 280, 370, 12],
      ['p:move', 221, 283, 3],
      ['p:up', 238, 305, 3],
      ['packed:move', 260, 310, 4],
      ['p:up', 270, 310, 4],
      ['hover:move', 246, 298, 4],
      ['hover:move', 280, 330, 4],
      ['p:up', 230, 310, 4],
    ]);
    expect(await lines(page)).toEqual(['M0 0 L17 22', 'M0 0 L5 0 Q10 0 15 0 Q20 0 25 0 L30 0']);
    await expect(peer.locator(shapes)).toHaveCount(2);
    expect(await lines(peer)).toEqual(await lines(page));
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · неполные и парные потоки в разном порядке дают по одной линии, повторное касание в той же точке не отбрасывается', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['t:down', 220, 260, 32],
      ['p:down', 220, 260],
      ['p:move', 232, 272],
      ['t:move', 232, 272, 32],
      ['t:up', 240, 280, 32],
      ['p:up', 240, 280],
      ['p:down', 220, 260],
      ['t:down', 220, 260, 33],
      ['t:move', 230, 250, 33],
      ['p:move', 230, 250],
      ['t:up', 240, 240, 33],
      ['t:down', 260, 260, 34],
      ['p:move', 270, 270],
      ['p:up', 280, 280],
      ['t:up', 280, 280, 34],
      ['t:down', 282, 266, 35],
      ['t:move', 284, 270, 35],
      ['t:move', 286, 274, 35],
      ['t:cancel', 0, 0, 35],
      ['t:down', 260, 260, 36],
      ['t:cancel', 0, 0, 36],
      ['p:down', 220, 260],
      ['t:down', 220, 260, 37],
      ['p:up', 240, 280],
      ['t:up', 240, 280, 37],
    ]);
    const expected = [
      'M0 0 L6 6 Q12 12 16 16 L20 20',
      'M0 0 L5 -5 Q10 -10 15 -15 L20 -20',
      'M0 0 L5 5 Q10 10 15 15 L20 20',
      'M0 0 L1 2 Q2 4 3 6 L4 8',
      'M0 0 L20 20',
    ];
    expect(await lines(page)).toEqual(expected);
    await expect(peer.locator(shapes)).toHaveCount(5);
    expect(await lines(peer)).toEqual(expected);
    await page.keyboard.press('Control+z');
    await expect(peer.locator(shapes)).toHaveCount(4);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · движения между сообщениями указателя сохраняют изгиб и не дублируют точки', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['p:down', 200, 300],
      ['t:down', 200, 300, 17],
      ['p:move', 210, 300],
      ['t:move', 210, 300, 17],
      ['t:move', 210, 310, 17],
      ['t:move', 210, 320, 17],
      ['p:up', 210, 330],
      ['t:up', 210, 330, 17],
      ['t:down', 300, 300, 18],
      ['p:down', 300, 300],
      ['t:move', 330, 300, 18],
      ['packed:move', 330, 300],
      ['p:up', 340, 300],
      ['t:up', 340, 300, 18],
    ]);
    const rendered = await lines(page);
    expect(rendered).toHaveLength(2);
    expect(rendered[0]).toMatch(/ Q.* Q.* Q.* L10 30$/);
    expect(rendered[1]).toBe('M0 0 L5 0 Q10 0 15 0 Q20 0 25 0 Q30 0 35 0 L40 0');
    await expect(peer.locator(shapes)).toHaveCount(2);
    expect(await lines(peer)).toEqual(rendered);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · отмена одного из парных потоков не теряет выход пера и не создаёт лишний штрих', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['p:down', 200, 300],
      ['t:down', 200, 300, 15],
      ['p:cancel', 0, 0],
      ['t:up', 225, 325, 15],
      ['p:down', 225, 300],
      ['t:down', 225, 300, 16],
      ['p:move', 215, 310],
      ['t:cancel', 0, 0, 16],
      ['p:up', 200, 325],
      ['t:down', 250, 300, 17],
      ['p:down', 250, 300],
      ['p:cancel', 0, 0],
      ['t:cancel', 0, 0, 17],
      ['t:down', 260, 320, 18],
      ['unspecified:up', 270, 330, 18],
    ]);
    const expected = ['M0 0 L25 25', 'M0 0 L-5 5 Q-10 10 -17.5 17.5 L-25 25', 'M0 0 L10 10'];
    expect(await lines(page)).toEqual(expected);
    await expect(peer.locator(shapes)).toHaveCount(3);
    expect(await lines(peer)).toEqual(expected);
    await expect(page.locator('[data-live-ink][d]')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · основной ход остаётся видимым при сбое расширенных API пера', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['p:down', 180, 280],
      ['broken:move', 190, 290],
      ['p:up', 200, 300],
    ]);
    expect(errors).toEqual([]);
    expect(await lines(page)).toEqual(['M0 0 L5 5 Q10 10 15 15 L20 20']);
    await expect(peer.locator(shapes)).toHaveCount(1);
    expect(await lines(peer)).toEqual(await lines(page));
  } finally {
    await peer.close();
  }
});

test('Safari · прогноз смещает только живой кончик на один кадр и никогда не дописывает линию за пользователя', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    const widths = await page.getByTestId('canvas').evaluate(async (svg) => {
      const point = (type: string, x: number) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerType: 'pen',
          pointerId: 6,
          buttons: type === 'pointerup' ? 0 : 1,
          button: type === 'pointermove' ? -1 : 0,
          clientX: x,
          clientY: 320,
          pressure: 0.5,
        });
      const measure = () => (svg.querySelector('[data-live-ink]') as SVGPathElement).getBBox().width;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const predicted = (base: number, dx: number) => {
        const move = point('pointermove', base);
        const next = point('pointermove', base + dx);
        Object.defineProperty(next, 'timeStamp', { value: move.timeStamp + 8 });
        Object.defineProperty(move, 'getPredictedEvents', { value: () => [next] });
        svg.dispatchEvent(move);
      };
      svg.dispatchEvent(point('pointerdown', 210));
      svg.dispatchEvent(point('pointermove', 220));
      predicted(230, 4);
      await frame();
      const first = measure();
      await frame();
      await frame();
      const rested = measure();
      predicted(240, -24);
      await frame();
      const backward = measure();
      predicted(250, 40);
      await frame();
      const capped = measure();
      svg.dispatchEvent(point('pointerup', 250));
      return { first, rested, backward, capped };
    });
    expect(widths.first).toBeGreaterThan(widths.rested + 1);
    expect(widths.rested).toBeCloseTo(23, 1);
    expect(widths.backward).toBeCloseTo(33, 1);
    expect(widths.capped).toBeLessThanOrEqual(49.1);
    await expect(page.locator('[data-live-ink][d]')).toHaveCount(0);
    await expect(peer.locator(shapes)).toHaveCount(1);
    const expected = ['M0 0 L5 0 Q10 0 15 0 Q20 0 25 0 Q30 0 35 0 L40 0'];
    expect(await lines(page)).toEqual(expected);
    expect(await lines(peer)).toEqual(expected);
    await page.reload();
    await expect(page.locator(shapes)).toHaveCount(1);
    expect(await lines(page)).toEqual(expected);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · запоздалый конец первого штриха не завершает второй и не начинает третьего', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['p:down', 210, 305],
      ['t:down', 210, 305, 41],
      ['p:up', 234, 329],
      ['p:down', 234, 305],
      ['t:up', 234, 329, 41],
      ['p:up', 210, 329],
      ['t:down', 270, 305, 42],
      ['p:down', 270, 305],
      ['t:up', 294, 329, 42],
      ['t:down', 294, 305, 43],
      ['p:up', 294, 329],
      ['t:up', 270, 329, 43],
      ['p:down', 320, 305],
      ['t:down', 320, 305, 44],
      ['p:up', 344, 329],
      ['t:move', 344, 329, 44],
      ['t:up', 344, 329, 44],
      ['p:down', 344, 305],
      ['t:down', 344, 305, 44],
      ['t:up', 320, 329, 44],
      ['p:up', 320, 329],
    ]);
    const expected = Array.from({ length: 3 }, () => ['M0 0 L24 24', 'M0 0 L-24 24']).flat();
    for (const p of [page, peer]) {
      await expect(p.locator(shapes)).toHaveCount(6);
      expect(await lines(p)).toEqual(expected);
    }
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Safari · после отмены указателя последние измерения пера могут прийти в следующем кадре', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    await write(page, [
      ['p:down', 210, 305],
      ['t:down', 210, 305, 51],
      ['p:move', 220, 315],
      ['p:cancel', 0, 0],
    ]);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await write(page, [
      ['t:move', 230, 325, 51],
      ['t:up', 240, 335, 51],
      ['p:down', 240, 305],
      ['p:up', 210, 335],
    ]);
    const expected = ['M0 0 L5 5 Q10 10 15 15 Q20 20 25 25 L30 30', 'M0 0 L-30 30'];
    expect(await lines(page)).toEqual(expected);
    await expect(peer.locator(shapes)).toHaveCount(2);
    expect(await lines(peer)).toEqual(expected);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});

test('Проверка пера считает только локальное письмо и обнуляется без удаления штрихов', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL });
  try {
    const errors = await pair(page, peer, baseURL!);
    const open = async (client: Page) => {
      await client.getByLabel('Настройки Apple Pencil').click();
      await client.getByText('Проверка пера', { exact: true }).click({ timeout: 3000 });
      return client.locator('.pencil-settings output');
    };
    await write(page, [
      ['hover:move', 237, 315],
      ['p:down', 210, 305],
      ['t:down', 210, 305],
      ['p:up', 234, 329],
      ['t:up', 234, 329],
      ['finger:down', 311, 399, 12],
      ['t:down', 234, 305, 8],
      ['t:up', 210, 329, 8],
      ['finger:up', 311, 399, 12],
      ['p:move', 270, 305],
      ['p:move', 294, 329],
      ['p:cancel', 0, 0],
      ['p:down', 294, 305],
      ['p:cancel', 0, 0],
    ]);
    await expect(peer.locator(shapes)).toHaveCount(3);
    const count = await open(page);
    await expect(count).toHaveText(/Касаний\s*4\s*Штрихов\s*3/);
    await page.getByRole('button', { name: 'Сбросить счётчик' }).tap();
    await expect(count).toHaveText(/Касаний\s*0\s*Штрихов\s*0/);
    await page.getByLabel('Закрыть настройки стилуса').tap();
    await write(page, [
      ['p:down', 300, 410],
      ['p:up', 300, 410],
    ]);
    await expect(await open(page)).toHaveText(/Касаний\s*1\s*Штрихов\s*1/);
    await expect(page.locator(shapes)).toHaveCount(4);
    await expect(peer.locator(shapes)).toHaveCount(4);
    await write(peer, [
      ['p:down', 400, 390],
      ['p:up', 410, 410],
    ]);
    await expect(await open(peer)).toHaveText(/Касаний\s*1\s*Штрихов\s*1/);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});
