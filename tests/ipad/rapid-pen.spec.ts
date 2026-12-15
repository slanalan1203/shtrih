import { expect, test } from '@playwright/test';
import { setupPair } from '../e2e/helpers';

test('Быстрые штрихи переживают смену захвата без точек от ладони и линий к координатам отмены', async ({
  page,
  browser,
  baseURL,
}) => {
  const peer = await browser.newPage({ baseURL, hasTouch: true });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    const { id } = await setupPair(page, peer, baseURL!);
    await page.addInitScript(() => localStorage.setItem('shtrih.pencil.only', '0'));
    await Promise.all([page, peer].map((p) => p.goto('/room/' + id + '/board')));
    for (const p of [page, peer])
      await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved');

    await page.getByTestId('canvas').evaluate(async (svg) => {
      const make = (
        type: string,
        x: number,
        y: number,
        pointerId = 1,
        pointerType = pointerId === 1 ? 'pen' : 'touch',
      ) => {
        const writing = type === 'pointerdown' || type === 'pointermove';
        return new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId,
          pointerType,
          button: type === 'pointermove' ? -1 : 0,
          buttons: writing ? 1 : 0,
          pressure: writing ? 0.6 : 0,
          clientX: x,
          clientY: y,
        });
      };
      const send = (...args: Parameters<typeof make>) => svg.dispatchEvent(make(...args));
      // The first X finishes before the browser delivers any intermediate move.
      send('pointerdown', 210, 302);
      send('pointerup', 230, 326);
      send('pointerdown', 230, 302);
      send('lostpointercapture', 0, 0, 1, '');
      send('pointerdown', 472, 420, 10);
      document.body.dispatchEvent(make('pointerup', 210, 326));
      send('pointerup', 488, 437, 10);
      send('pointerdown', 248, 326);
      send('pointerup', 248, 326);
      send('lostpointercapture', 0, 0);

      send('pointerdown', 310, 340);
      send('pointermove', 326, 350);
      send('pointercancel', 0, 0, 1, '');
      send('pointerdown', 331, 340, 11);
      send('lostpointercapture', 0, 0, 11);
      document.body.dispatchEvent(make('pointerup', 355, 332, 11));
      send('pointerdown', 350, 370, 12);
      send('pointermove', 366, 382, 12);
      send('pointercancel', 0, 0, 12, '');
      send('pointerdown', 376, 380);
      send('pointercancel', 0, 0);

      send('pointerdown', 370, 410);
      send('pointermove', 382, 424);
      window.dispatchEvent(new Event('blur'));
      send('pointerup', 0, 0);
      send('pointerdown', 390, 410);
      send('pointermove', 402, 425);
      svg.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      send('pointerup', 402, 425);

      // A tiny loop returns to its starting point in a single event. Waiting
      // past the palette delay should leave it intact.
      send('pointerdown', 410, 410);
      const loop = make('pointermove', 410, 410);
      Object.defineProperty(loop, 'getCoalescedEvents', {
        value: () => [
          make('pointermove', 412, 408),
          make('pointermove', 414, 410),
          make('pointermove', 412, 412),
          make('pointermove', 410, 410),
        ],
      });
      svg.dispatchEvent(loop);
      await new Promise((resolve) => setTimeout(resolve, 600));
      send('pointerup', 410, 410);
    });

    await expect(page.locator('.quick-palette, [data-live-ink][d]')).toHaveCount(0);
    const mark = '[data-drawings] [data-shape-id]';
    const paths = mark + ' path[stroke="transparent"]';
    for (const p of [page, peer]) {
      await expect(p.locator(mark)).toHaveCount(7);
      await expect(p.locator(mark + ' circle')).toHaveCount(1);
      const traces = await p.locator(paths).evaluateAll((els) => els.map((el) => el.getAttribute('d')));
      expect(traces).toEqual([
        'M0 0 L20 24',
        'M0 0 L-20 24',
        'M0 0 L16 10',
        'M0 0 L24 -8',
        'M0 0 L12 14',
        expect.stringMatching(/^M0 0 .*Q.* L0 0$/),
      ]);
    }
    await expect(page.locator('.classroom')).toHaveAttribute('data-sync', 'saved');
    await page.reload();
    await expect(page.locator(mark)).toHaveCount(7);
    expect(errors).toEqual([]);
  } finally {
    await peer.close();
  }
});
