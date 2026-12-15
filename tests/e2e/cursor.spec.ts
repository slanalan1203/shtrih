import { expect, test, type Page } from '@playwright/test';
import { apiPair, checkMedia, closePages } from './helpers';

const pointer = (page: Page) => page.getByTestId('peer-cursor');
const tip = (page: Page) =>
  pointer(page).evaluate((el) => {
    const transform = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return [Math.round(transform.e), Math.round(transform.f)];
  });
async function moves(page: Page, xs: number[], interval = 0) {
  await page.getByTestId('canvas').evaluate(
    async (svg, { xs, interval }) => {
      for (const x of xs) {
        if (interval) await new Promise((resolve) => setTimeout(resolve, interval));
        svg.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerType: 'mouse',
            pointerId: 1,
            isPrimary: true,
            bubbles: true,
            cancelable: true,
            button: -1,
            buttons: 0,
            clientX: x,
            clientY: 314,
          }),
        );
      }
    },
    { xs, interval },
  );
}

test('Указатель останавливается точно на последней точке короткого движения и следует за масштабом доски', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  try {
    for (const p of [t, s]) {
      await p.goto('/room/' + id + '/board');
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    }
    await moves(t, [254, 260, 271, 282, 296]);
    await expect(pointer(s)).toHaveText('Анна');
    await expect.poll(() => tip(s), { timeout: 1700 }).toEqual([296, 314]);
    await s.mouse.move(350, 410);
    await s.mouse.wheel(94, -27);
    await expect.poll(() => tip(s)).toEqual([202, 341]);
    await s.getByRole('button', { name: 'Увеличить', exact: true }).click();
    await expect
      .poll(async () => {
        const screen = await s.locator('[data-drawings]').evaluate((el) => {
          const p = new DOMPoint(296, 314).matrixTransform((el as SVGGElement).getCTM()!);
          return [Math.round(p.x), Math.round(p.y)];
        });
        return (await tip(s)).every((n, i) => n === screen[i]);
      })
      .toBe(true);
    await t.mouse.move(400, 310);
    await t.locator('.room-exit').hover();
    await expect(pointer(s)).toHaveCount(0, { timeout: 1500 });
  } finally {
    await closePages(t, s);
  }
});

test('Указатель собеседника движется между сообщениями при неровной связи и не сдвигает доску', async ({
  browser,
  baseURL,
}) => {
  const { t, s, id } = await apiPair(browser, baseURL!);
  const packets: number[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  try {
    await s.routeWebSocket(/socket\.io\//, (socket) => {
      const server = socket.connectToServer();
      const ordered: string[] = [];
      let delivered = 0;
      server.onMessage((frame) => {
        if (typeof frame === 'string' && frame.startsWith('42["cursor",{')) {
          const cursor = JSON.parse(frame.slice(2))[1];
          packets.push(cursor.x);
          const delay = [0, 25, 11, 45, 2, 16, 6][packets.length % 7];
          // Keep the delivery order of a real WebSocket, even if a later
          // timer wakes before the one for an earlier packet.
          const index = ordered.push(frame) - 1;
          timers.push(
            setTimeout(() => {
              while (delivered <= index) socket.send(ordered[delivered++]);
            }, delay),
          );
        } else socket.send(frame);
      });
    });
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    await moves(t, [200]);
    await expect(pointer(s)).toBeVisible();
    const trajectory = await pointer(s).evaluateHandle((el) => {
      const trace = { positions: [] as number[], stopped: false };
      const read = () => {
        trace.positions.push(
          Math.round(new DOMMatrixReadOnly(getComputedStyle(el).transform).e * 10) / 10,
        );
        if (!trace.stopped) requestAnimationFrame(read);
      };
      read();
      return trace;
    });
    await moves(
      t,
      Array.from({ length: 18 }, (_, i) => 230 + i * 30),
      60,
    );
    await expect.poll(() => tip(s), { timeout: 2000 }).toEqual([740, 314]);
    // The style can be committed one frame before the observer's next read.
    await expect
      .poll(() => trajectory.evaluate((trace) => trace.positions.at(-1)), { timeout: 1600 })
      .toBe(740);
    const path = await trajectory.evaluate((trace) => {
      trace.stopped = true;
      return trace.positions;
    });
    const steps = path.slice(1).map((x, i) => x - path[i]);
    const intermediate = new Set(path.filter((x) => !packets.includes(x)));
    console.log(
      'Движение курсора',
      JSON.stringify({
        network: packets.length,
        visible: new Set(path).size,
        intermediate: intermediate.size,
        max: Math.round(Math.max(...steps) * 10) / 10,
      }),
    );
    expect(packets.length).toBeGreaterThanOrEqual(15);
    expect(steps.every((dx) => dx >= -0.1)).toBe(true);
    expect(intermediate.size).toBeGreaterThan(packets.length);
    expect(Math.min(...path)).toBe(200);
    expect(Math.max(...path)).toBe(740);
    await expect(s.locator('[data-drawings] [data-shape-id]')).toHaveCount(0);
    expect(await s.locator('[data-drawings]').evaluate((el) => (el as SVGGElement).getCTM()!.e)).toBe(0);
    await Promise.all([t, s].map(checkMedia));
  } finally {
    for (const timer of timers) clearTimeout(timer);
    await closePages(t, s);
  }
});
